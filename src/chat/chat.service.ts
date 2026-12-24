import { BlockService, blockedError } from 'src/block/block.service';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  ArrayContains,
  ArrayOverlap,
  In,
  MoreThan,
  Repository,
  Raw,
} from 'typeorm';
import * as factory from 'utils/handlerFactory';
import IQuery from 'interfaces/query.Interface';
import { CreateChatDto } from './dto/create-chat.dto';
import { MarkAsReadDto } from './dto/mark-as-read.dto';
import { Conversation, ConversationType } from './entities/conversation.entity';
import {
  Message,
  MessageIndentity,
  MessageStatus,
  MessageType,
} from './entities/message.entity';
import {
  MessageSubscriber,
  UNREAD_STATUSES,
} from './entities/message.subscriber';
import { User } from 'src/auth/entities/user.entity';
import { Offer, OfferSellerType } from 'src/offer/entities/offer.entity';
import { Product } from 'src/product/entities/product.entity';
import { ProductStatus } from 'src/product/enums/product-status.enum';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { PushService } from 'src/notification/push.service';
import {
  NotificationService,
  formatExpiresIn,
  formatNaira,
} from 'src/notification/notification.service';
import { NotificationType } from 'src/notification/entities/notification.entity';

export interface ConversationRecipient {
  id: string;
  type: MessageIndentity;
  name: string;
  photo: string | null;
  ratingsAverage: number;
  ratingsCount: number;
}

export interface UserStoreIds {
  productStoreIds: string[];
  serviceStoreIds: string[];
}

// The user's id and their stores' ids: everyone they can chat as
export const onlineIdsOf = (
  userId: string,
  { productStoreIds, serviceStoreIds }: UserStoreIds,
) => [userId, ...productStoreIds, ...serviceStoreIds];

// The participant's conversations whose other side (a user's full name, or a
// product or service store's name) or last message matches the search. A last
// message the participant cleared isn't shown to them, so it isn't searched
export const inboxSearch = (participantId: string, search: string) => {
  const term = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

  return Raw(
    (participants) => {
      // TypeORM passes "Alias.participants", quoted or not
      const table = participants.replace(/"/g, '').split('.')[0];
      const column = (name: string) => `"${table}"."${name}"`;
      const own = column('participants');

      return `${own} @> ARRAY[:inboxMe]::text[] AND (
        EXISTS (
          SELECT 1 FROM "user" u
          WHERE u.id::text = ANY(${own}) AND u.id::text <> :inboxMe
            AND concat_ws(' ', u."firstName", u."lastName") ILIKE :inboxTerm
        )
        OR EXISTS (
          SELECT 1 FROM product_store ps
          WHERE ps.id::text = ANY(${own}) AND ps.id::text <> :inboxMe
            AND ps.name ILIKE :inboxTerm
        )
        OR EXISTS (
          SELECT 1 FROM service_store ss
          WHERE ss.id::text = ANY(${own}) AND ss.id::text <> :inboxMe
            AND ss.name ILIKE :inboxTerm
        )
        OR EXISTS (
          SELECT 1 FROM message m
          WHERE m.id = ${column('lastMessageId')}
            AND m.content ILIKE :inboxTerm
            AND NOT (
              ${column('clearedAt')} ? :inboxMe
              AND m."createdAt" <= (${column('clearedAt')} ->> :inboxMe)::timestamptz
            )
        )
      )`;
    },
    { inboxMe: participantId, inboxTerm: term },
  );
};

// A message staff removed after a report (admin issue #21) stays in the chat,
// marked isDeleted, without its text or media
export const withoutRemoved = (message: Message): Message =>
  message.isDeleted ? { ...message, content: null, media: null } : message;

@Injectable()
export class ChatService {
  constructor(
    @InjectRepository(Conversation)
    private readonly conversationRepo: Repository<Conversation>,

    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,

    @InjectRepository(User)
    private readonly userRepo: Repository<User>,

    @InjectRepository(ProductStore)
    private readonly productStoreRepo: Repository<ProductStore>,

    @InjectRepository(ServiceStore)
    private readonly serviceStoreRepo: Repository<ServiceStore>,

    private readonly messageSubscriber: MessageSubscriber,

    private readonly pushService: PushService,

    private readonly notificationService: NotificationService,

    private readonly blocks: BlockService,
  ) {}

  // Who sent a message, as shown with it: a user, or a store (its logo as
  // photo). Null if they no longer exist
  async findSender(senderId: string) {
    const sender = (await this.findRecipients([senderId])).get(senderId);

    return sender
      ? {
          id: sender.id,
          type: sender.type,
          name: sender.name,
          photo: sender.photo,
        }
      : null;
  }

  // Pushes a message to a receiver who's offline, so it shows in their phone's
  // notification tray. A message to a store goes to the store's owner. Never
  // throws, like PushService.send
  async pushOffline(message: Message & { offer?: Pick<Offer, 'amount'> }) {
    try {
      const [ownerId, sender] = await Promise.all([
        this.findOwnerId(message.receiverId, message.receiverType),
        this.findSender(message.senderId),
      ]);

      if (!ownerId) return;

      // Offer amounts on a returned message are already naira
      const body =
        message.content?.trim() ||
        (message.offer
          ? `Made an offer: ₦${message.offer.amount.toLocaleString('en-NG')}`
          : 'New message');

      await this.pushService.send([ownerId], {
        title: sender?.name || 'New message',
        body: body.length > 150 ? `${body.slice(0, 149)}…` : body,
        data: {
          type: 'chat-message',
          conversationId: message.conversationId,
          receiverId: message.receiverId,
          messageId: message.id,
          sender,
        },
        // A user's photo, or a store's logo
        image: sender?.photo,
      });
    } catch (error) {
      console.error('Chat push failed', message.id, error);
    }
  }

  // The user behind a participant: the user themself, or a store's owner
  private async findOwnerId(id: string, type: MessageIndentity) {
    if (type === MessageIndentity.PRODUCT_STORE) {
      const store = await this.productStoreRepo.findOne({
        where: { id },
        select: ['id', 'userId'],
      });
      return store?.userId ?? null;
    }

    if (type === MessageIndentity.SERVICE_STORE) {
      const store = await this.serviceStoreRepo.findOne({
        where: { id },
        select: ['id', 'ownerId'],
      });
      return store?.ownerId ?? null;
    }

    return id;
  }

  // Saves a message, with the sender and receiver types looked up from their ids.
  // The sender must be the user or one of their stores. An offer message also creates
  // the offer, which comes back on the message
  async create(createChatDto: CreateChatDto, userId: string) {
    const {
      senderId,
      receiverId,
      amount,
      deliveryDuration,
      deliveryDurationUnit,
      ...messageFields
    } = createChatDto;

    await this.assertOwnParticipant(userId, senderId);

    if (senderId === receiverId) {
      throw new BadRequestException("You can't send a message to yourself");
    }

    if (
      createChatDto.conversationId &&
      !(await this.conversationRepo.exists({
        where: {
          id: createChatDto.conversationId,
          participants: ArrayContains([senderId, receiverId]),
        },
      }))
    ) {
      throw new ForbiddenException(
        'The conversation is not between the sender and receiver',
      );
    }

    const participants = await this.findRecipients([senderId, receiverId]);
    const sender = participants.get(senderId);
    const receiver = participants.get(receiverId);

    if (!sender) throw new NotFoundException(`Sender ${senderId} not found`);

    if (!receiver) {
      throw new NotFoundException(`Receiver ${receiverId} not found`);
    }

    // Neither can message the other once one has blocked the other (admin
    // issue #19), whichever store either of them sends as
    const receiverUserId = await this.findOwnerId(receiverId, receiver.type);
    if (await this.blocks.between(userId, receiverUserId)) {
      throw blockedError();
    }

    const isOffer = createChatDto.type === MessageType.OFFER;

    console.log('before assertCanOffer', {
      isOffer,
      amount,
      productId: createChatDto.productId,
    });
    // Before the conversation, so a refused offer doesn't leave an empty one behind
    const product = isOffer
      ? await this.assertCanOffer(createChatDto.productId, senderId)
      : null;

    console.log('after assertCanOffer', {
      isOffer,
      amount,
      productId: createChatDto.productId,
    });

    const conversationId =
      createChatDto.conversationId ??
      (await this.findOrCreateConversation(senderId, receiverId)).id;

    const message = {
      ...messageFields,
      senderId,
      receiverId,
      conversationId,
      senderType: sender.type,
      receiverType: receiver.type,
    };

    if (!isOffer) {
      return this.messageRepo.save(this.messageRepo.create(message));
    }

    const sent = await this.messageRepo.manager.transaction(async (manager) => {
      const offer = await manager.save(
        manager.create(Offer, {
          sellerId: senderId,
          buyerId: receiverId,
          sellerType: sender.type as string as OfferSellerType,
          productId: createChatDto.productId,
          amount: Math.round(Number(amount) * 100), // Store in kobo
          deliveryDuration,
          deliveryDurationUnit,
        }),
      );

      const saved = await manager.save(
        manager.create(Message, { ...message, offerId: offer.id }),
      );

      // Naira, like the rest of the API's amounts
      return { ...saved, offer: { ...offer, amount: offer.amount / 100 } };
    });

    // The buyer may be a store: the notification goes to its owner
    const buyerUserId = await this.findOwnerId(receiverId, receiver.type);

    await this.notificationService.create({
      userId: buyerUserId ?? '',
      type: NotificationType.OFFER_RECEIVED,
      title: 'New offer received',
      body: `${formatNaira(sent.offer.amount * 100)} · ${product?.name ?? 'a product'} · ${formatExpiresIn(sent.offer.expiresAt)}`,
      data: {
        offerId: sent.offer.id,
        productId: sent.offer.productId,
        conversationId,
        messageId: sent.id,
        expiresAt: new Date(sent.offer.expiresAt).toISOString(),
      },
    });

    return sent;
  }

  // Only the product's seller (its store, for a store product) can make an offer on it,
  // and only while it's for sale. Returns the product
  private async assertCanOffer(productId: string, senderId: string) {
    const product = await this.messageRepo.manager.findOne(Product, {
      where: { id: productId },
      select: ['id', 'name', 'userId', 'storeId', 'isStoreProduct', 'status'],
    });

    if (!product) throw new NotFoundException('Product not found');

    const seller = product.isStoreProduct ? product.storeId : product.userId;

    if (seller !== senderId) {
      throw new BadRequestException(
        'Only the seller of this product can make an offer on it',
      );
    }

    if (product.status !== ProductStatus.ACTIVE) {
      throw new BadRequestException('This product is no longer available');
    }

    return product;
  }

  // Marks the receivers' sent messages (optionally only messageIds) as delivered and
  // returns the ones that changed. Delivered still counts as unread, so skipping
  // MessageSubscriber here is fine
  async markDelivered(receiverIds: string[], messageIds?: string[]) {
    if (!receiverIds.length) return [];

    const result = await this.messageRepo
      .createQueryBuilder()
      .update(Message)
      .set({ status: MessageStatus.DELIVERED })
      .where({
        receiverId: In(receiverIds),
        status: MessageStatus.SENT,
        ...(messageIds && { id: In(messageIds) }),
      })
      .returning(['id', 'senderId', 'conversationId'])
      .execute();

    return result.raw as Pick<Message, 'id' | 'senderId' | 'conversationId'>[];
  }

  private async findOrCreateConversation(senderId: string, receiverId: string) {
    const conversation = await this.conversationRepo.findOne({
      where: {
        type: ConversationType.PRIVATE,
        participants: ArrayContains([senderId, receiverId]),
      },
    });

    return (
      conversation ??
      this.conversationRepo.save(
        this.conversationRepo.create({
          participants: [senderId, receiverId],
          createdBy: senderId,
        }),
      )
    );
  }

  // Conversations the participant is in, most recently active first
  async findAllConversations(participantId: string, query: Partial<IQuery>) {
    // participants is an array column, so filter it here rather than via the query
    delete query['participants'];
    query.sort ??= 'desc-updatedAt';

    // The shared search wants "field,term"; the inbox searches its own way
    const search = query.search?.trim();
    delete query.search;

    const result = await factory.getAll(this.conversationRepo, query, {
      participants: search
        ? inboxSearch(participantId, search)
        : ArrayContains([participantId]),
    });

    const conversations = result.data as Conversation[];
    const recipients = await this.findRecipients(
      conversations.flatMap((c) =>
        (c.participants ?? []).filter((id) => id !== participantId),
      ),
    );

    result.data = conversations.map((conversation) => {
      const recipientId = conversation.participants?.find(
        (id) => id !== participantId,
      );
      const clearedAt = conversation.clearedAt?.[participantId];
      const { lastMessage } = conversation;

      return {
        ...conversation,
        // A cleared chat has no last message until a new one arrives
        lastMessage:
          lastMessage &&
          clearedAt &&
          lastMessage.createdAt <= new Date(clearedAt)
            ? null
            : lastMessage && withoutRemoved(lastMessage),
        recipient: (recipientId && recipients.get(recipientId)) || null,
      };
    });

    return result;
  }

  // Messages in the conversation, newest first, leaving out ones the user cleared.
  // The user, or one of their stores, must be a participant
  async findAllMessages(
    userId: string,
    conversationId: string,
    query: Partial<IQuery>,
  ) {
    const { conversation, ownIds } = await this.findOwnConversation(
      userId,
      conversationId,
    );

    delete query['conversationId'];
    query.sort ??= 'desc-createdAt';

    const clearedAt = this.clearedAtFor(conversation, ownIds);

    const result = await factory.getAll(this.messageRepo, query, {
      conversationId,
      ...(clearedAt && { createdAt: MoreThan(clearedAt) }),
    });
    result.data = (result.data as Message[]).map(withoutRemoved);
    return result;
  }

  // Hides the conversation's messages so far from the user and their stores in it.
  // The other participant still sees them
  async clearConversation(userId: string, conversationId: string) {
    const { ownIds } = await this.findOwnConversation(userId, conversationId);

    const clearedAt = new Date().toISOString();
    const cleared = Object.fromEntries(ownIds.map((id) => [id, clearedAt]));

    // Merges only these keys, so a clear by the other participant isn't overwritten
    await this.conversationRepo
      .createQueryBuilder()
      .update(Conversation)
      .set({
        clearedAt: () =>
          `COALESCE("clearedAt", '{}'::jsonb) || :cleared::jsonb`,
      })
      .where('id = :conversationId', { conversationId })
      .setParameters({ cleared: JSON.stringify(cleared) })
      .execute();

    return {
      status: 'success',
      message: 'Chat cleared',
      data: { conversationId, clearedAt },
    };
  }

  // The conversation and which of its participants are the user or their stores;
  // 403 if neither is in it
  private async findOwnConversation(userId: string, conversationId: string) {
    const stores = await this.findUserStoreIds(userId);
    const userIds = stores ? onlineIdsOf(userId, stores) : [];

    const conversation =
      userIds.length &&
      (await this.conversationRepo.findOne({
        where: { id: conversationId, participants: ArrayOverlap(userIds) },
      }));

    if (!conversation) {
      throw new ForbiddenException('You are not in this conversation');
    }

    const ownIds = conversation.participants.filter((id) =>
      userIds.includes(id),
    );

    return { conversation, ownIds };
  }

  // The latest time any of the ids cleared the conversation
  private clearedAtFor(conversation: Conversation, ids: string[]) {
    const times = ids
      .map((id) => conversation.clearedAt?.[id])
      .filter((time): time is string => !!time)
      .map((time) => new Date(time));

    return times.length
      ? new Date(Math.max(...times.map((time) => time.getTime())))
      : null;
  }

  // Throws unless participantId is the user or one of their stores
  async assertOwnParticipant(userId: string, participantId: string) {
    if (participantId === userId) return;

    const stores = await this.findUserStoreIds(userId);

    if (!stores || !onlineIdsOf(userId, stores).includes(participantId)) {
      throw new ForbiddenException(
        'You can only send as yourself or one of your stores',
      );
    }
  }

  // Participant ids can be users, product stores or service stores; look each up
  // in all three, one query per table
  private async findRecipients(ids: string[]) {
    const recipients = new Map<string, ConversationRecipient>();
    const uniqueIds = [...new Set(ids)];

    if (!uniqueIds.length) return recipients;

    const [users, productStores, serviceStores] = await Promise.all([
      this.userRepo.find({
        where: { id: In(uniqueIds) },
        select: [
          'id',
          'firstName',
          'lastName',
          'photo',
          'ratingsAverage',
          'ratingsCount',
        ],
      }),
      this.productStoreRepo.find({
        where: { id: In(uniqueIds) },
        select: ['id', 'name', 'logo', 'ratingsAverage', 'ratingsCount'],
      }),
      this.serviceStoreRepo.find({
        where: { id: In(uniqueIds) },
        select: ['id', 'name', 'logo', 'ratingsAverage', 'ratingsCount'],
      }),
    ]);

    const ratings = (participant: {
      ratingsAverage?: number;
      ratingsCount?: number;
    }) => ({
      ratingsAverage: participant.ratingsAverage ?? 0,
      ratingsCount: participant.ratingsCount ?? 0,
    });

    users.forEach((user) =>
      recipients.set(user.id, {
        id: user.id,
        type: MessageIndentity.USER,
        name: [user.firstName, user.lastName].filter(Boolean).join(' '),
        photo: user.photo ?? null,
        ...ratings(user),
      }),
    );

    productStores.forEach((store) =>
      recipients.set(store.id, {
        id: store.id,
        type: MessageIndentity.PRODUCT_STORE,
        name: store.name ?? '',
        photo: store.logo ?? null,
        ...ratings(store),
      }),
    );

    serviceStores.forEach((store) =>
      recipients.set(store.id, {
        id: store.id,
        type: MessageIndentity.SERVICE_STORE,
        name: store.name,
        photo: store.logo ?? null,
        ...ratings(store),
      }),
    );

    return recipients;
  }

  // Ids of the user's product and service stores, or null if the user doesn't
  // exist, has been deleted, or has logged out since the token with this
  // tokenVersion was made
  async findUserStoreIds(userId: string, tokenVersion?: number) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'tokenVersion', 'isActive'],
    });

    if (!user || user.isActive === false) return null;

    if (
      tokenVersion !== undefined &&
      tokenVersion !== (user.tokenVersion ?? 0)
    ) {
      return null;
    }

    const [productStores, serviceStores] = await Promise.all([
      this.productStoreRepo.find({ where: { userId }, select: ['id'] }),
      this.serviceStoreRepo.find({
        where: { ownerId: userId },
        select: ['id'],
      }),
    ]);

    return {
      productStoreIds: productStores.map((store) => store.id),
      serviceStoreIds: serviceStores.map((store) => store.id),
    };
  }

  // Sets isOnline on the user and all their stores
  async setOnline(
    userId: string,
    { productStoreIds, serviceStoreIds }: UserStoreIds,
    isOnline: boolean,
  ) {
    await Promise.all([
      this.userRepo.update({ id: userId }, { isOnline }),
      productStoreIds.length &&
        this.productStoreRepo.update({ id: In(productStoreIds) }, { isOnline }),
      serviceStoreIds.length &&
        this.serviceStoreRepo.update({ id: In(serviceStoreIds) }, { isOnline }),
    ]);
  }

  findOne(id: number) {
    return `This action returns a #${id} chat`;
  }

  // Marks every unread message the receiver got in the conversation as read and
  // returns them
  markAsRead({ conversationId, senderId }: MarkAsReadDto) {
    return this.messageRepo.manager.transaction(async (manager) => {
      const result = await manager
        .createQueryBuilder()
        .update(Message)
        .set({ status: MessageStatus.READ })
        .where({
          conversationId,
          receiverId: senderId,
          status: In(UNREAD_STATUSES),
        })
        .returning(['id', 'senderId', 'receiverType'])
        .execute();

      const read = result.raw as Pick<
        Message,
        'id' | 'senderId' | 'receiverType'
      >[];

      if (read.length) {
        await this.messageSubscriber.syncUnreadCounts(manager, {
          conversationId,
          receiverId: senderId,
          receiverType: read[0].receiverType,
        });
      }

      return read;
    });
  }

  remove(id: number) {
    return `This action removes a #${id} chat`;
  }
}
