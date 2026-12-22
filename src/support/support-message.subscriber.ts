import { Injectable } from '@nestjs/common';
import {
  DataSource,
  EntityManager,
  EntitySubscriberInterface,
  InsertEvent,
} from 'typeorm';
import { Message, MessageIndentity } from 'src/chat/entities/message.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import {
  SupportConversation,
  SupportStatus,
} from './entities/support-conversation.entity';
import { SupportAccountService } from './support-account.service';

// The user behind a chat participant: the user, or a store's owner
export const ownerOfParticipant = async (
  manager: EntityManager,
  id: string,
  type: MessageIndentity,
) => {
  if (type === MessageIndentity.PRODUCT_STORE) {
    const store = await manager.findOne(ProductStore, {
      where: { id },
      select: ['id', 'userId'],
    });
    return store?.userId ?? null;
  }
  if (type === MessageIndentity.SERVICE_STORE) {
    const store = await manager.findOne(ServiceStore, {
      where: { id },
      select: ['id', 'ownerId'],
    });
    return store?.ownerId ?? null;
  }
  return id;
};

/**
 * Keeps support conversations in step with their messages. Any message to or
 * from the Support account makes its conversation a support conversation,
 * even one started without POST /support/conversation. A message from the
 * user reopens a resolved or waiting conversation; the first one from Support
 * sets firstReplyAt. Runs in the message's own transaction.
 */
@Injectable()
export class SupportMessageSubscriber implements EntitySubscriberInterface<Message> {
  constructor(
    dataSource: DataSource,
    private readonly account: SupportAccountService,
  ) {
    dataSource.subscribers.push(this);
  }

  listenTo() {
    return Message;
  }

  async afterInsert({ entity: message, manager }: InsertEvent<Message>) {
    const supportId = await this.account.id();
    const fromSupport = message.senderId === supportId;
    if (!fromSupport && message.receiverId !== supportId) return;

    const at = message.createdAt ?? new Date();
    const participantId = fromSupport ? message.receiverId : message.senderId;
    const participantType = fromSupport
      ? message.receiverType
      : message.senderType;

    const support = await ensureSupportConversation(
      manager,
      message.conversationId,
      participantId,
      participantType,
    );
    if (!support) return;

    if (fromSupport) {
      await manager.update(SupportConversation, support.id, {
        lastMessageAt: at,
        firstReplyAt: support.firstReplyAt ?? at,
      });
      return;
    }

    const reopen = support.status !== SupportStatus.OPEN;
    await manager.update(SupportConversation, support.id, {
      lastMessageAt: at,
      ...(reopen ? { status: SupportStatus.OPEN, resolvedAt: null } : {}),
    });
  }
}

// The conversation's support row, made if it has none. Null if the
// participant (a store) no longer exists
export const ensureSupportConversation = async (
  manager: EntityManager,
  conversationId: string,
  participantId: string,
  participantType: MessageIndentity,
) => {
  const existing = await manager.findOne(SupportConversation, {
    where: { conversationId },
  });
  if (existing) return existing;

  const userId = await ownerOfParticipant(
    manager,
    participantId,
    participantType,
  );
  if (!userId) return null;

  await manager
    .createQueryBuilder()
    .insert()
    .into(SupportConversation)
    // Set from the start, so the inbox's newest-first sort has no gaps
    .values({
      conversationId,
      participantId,
      userId,
      lastMessageAt: new Date(),
    })
    .orIgnore()
    .execute();

  return manager.findOneOrFail(SupportConversation, {
    where: { conversationId },
  });
};
