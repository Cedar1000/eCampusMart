import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  ArrayContains,
  DataSource,
  In,
  IsNull,
  Not,
  Repository,
} from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { ChatGateway } from 'src/chat/chat.gateway';
import { Conversation } from 'src/chat/entities/conversation.entity';
import {
  Message,
  MessageIndentity,
  MessageType,
} from 'src/chat/entities/message.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import {
  SUPPORT_TAGS,
  SupportConversation,
  SupportStatus,
} from 'src/support/entities/support-conversation.entity';
import type { SupportTag } from 'src/support/entities/support-conversation.entity';
import { SupportReply } from 'src/support/entities/support-reply.entity';
import { SupportAccountService } from 'src/support/support-account.service';
import { SUPPORT_NAME } from 'src/support/support.service';
import * as factory from 'utils/handlerFactory';
import { notFound } from '../admin-errors';
import {
  AdminListQueryDto,
  factorySort,
  idEquals,
  isUuid,
  listEnvelope,
  pageOf,
  parseSort,
  validationFailed,
} from '../admin-query';
import { AdminRefsService } from '../admin-refs.service';
import { Staff, StaffStatus } from '../entities/staff.entity';
import {
  toUserSummary,
  USER_SUMMARY_FIELDS,
  userSearch,
} from '../users/admin-users.service';
import { CannedReply } from './canned-reply.entity';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';

export class ListSupportConversationsDto extends AdminListQueryDto {
  @IsOptional()
  @IsEnum(SupportStatus)
  status?: SupportStatus;

  @IsOptional()
  @IsIn(SUPPORT_TAGS)
  tag?: SupportTag;

  // A staff id, "me" or "unassigned"
  @IsOptional()
  @Matches(
    /^(me|unassigned|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    { message: 'assigneeId must be a staff id, me or unassigned' },
  )
  assigneeId?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class UpdateSupportConversationDto {
  @IsOptional()
  @IsEnum(SupportStatus)
  status?: SupportStatus;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(SUPPORT_TAGS, { each: true })
  tags?: SupportTag[];

  // null unassigns
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  assigneeId?: string | null;
}

export class ListSupportMessagesDto {
  // A message id: returns the messages before it
  @IsOptional()
  @IsUUID()
  before?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ReplyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  content: string;

  @IsOptional()
  @IsUUID()
  cannedReplyId?: string;
}

export interface StaffRef {
  id: string;
  name: string;
}

const SORTS = ['lastMessageAt', 'createdAt', 'updatedAt'] as const;

// What shows for a message with no text
const PLACEHOLDERS: Partial<Record<MessageType, string>> = {
  [MessageType.IMAGE]: '📷 Photo',
  [MessageType.VIDEO]: '🎥 Video',
  [MessageType.AUDIO]: '🎵 Audio',
  [MessageType.VOICENOTE]: '🎤 Voice note',
  [MessageType.FILE]: '📎 File',
};

const previewOf = (
  message: Pick<Message, 'content' | 'type' | 'isDeleted'>,
) => {
  if (message.isDeleted) return 'This message was deleted';
  const text = message.content?.trim() || PLACEHOLDERS[message.type] || '';
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
};

// The support inbox. Staff only ever see conversations with the Support
// account (chat privacy): every query starts from a support_conversation row
@Injectable()
export class AdminSupportService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(SupportConversation)
    private readonly supportRepo: Repository<SupportConversation>,
    @InjectRepository(Staff) private readonly staffRepo: Repository<Staff>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
    @InjectRepository(CannedReply)
    private readonly cannedRepo: Repository<CannedReply>,
    private readonly account: SupportAccountService,
    private readonly refs: AdminRefsService,
    private readonly gateway: ChatGateway,
    private readonly audit: AdminAuditService,
  ) {}

  async list(dto: ListSupportConversationsDto, staffId: string) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort ?? '-lastMessageAt', SORTS);
    const anyOf: Record<string, unknown>[][] = [];

    if (dto.search?.trim()) {
      // The user's name, email or phone, or the conversation's id
      const users = await this.userRepo.find({
        where: userSearch(dto.search),
        select: ['id'],
        take: 500,
      });
      anyOf.push([
        ...(users.length ? [{ userId: In(users.map((u) => u.id)) }] : []),
        ...(isUuid(dto.search.trim())
          ? [
              { id: idEquals(dto.search.trim()) },
              { conversationId: idEquals(dto.search.trim()) },
            ]
          : []),
      ]);
    }

    const assignee =
      dto.assigneeId === 'unassigned'
        ? IsNull()
        : dto.assigneeId === 'me'
          ? staffId
          : dto.assigneeId;

    const result = await factory.getAll(
      this.supportRepo,
      {
        page: String(page),
        limit: String(limit),
        sort: factorySort(sort.key, sort.descending),
      },
      Object.fromEntries(
        Object.entries({
          status: dto.status,
          tags: dto.tag ? ArrayContains([dto.tag]) : undefined,
          assigneeId: assignee,
          userId: dto.userId,
        }).filter(([, value]) => value !== undefined),
      ),
      anyOf,
    );

    return listEnvelope(
      await this.views(result.data as SupportConversation[]),
      result.count as number,
      page,
      limit,
    );
  }

  async get(id: string) {
    const [view] = await this.views([await this.find(id)]);
    return { status: 'success', message: 'OK', data: view };
  }

  // Assign, tag or change status. Resolving sets resolvedAt; reopening clears
  // it. Each real change is written to the audit log, with what it was before
  async update(
    id: string,
    dto: UpdateSupportConversationDto,
    actor: AuditActor,
  ) {
    if (
      dto.status === undefined &&
      dto.tags === undefined &&
      dto.assigneeId === undefined
    ) {
      throw validationFailed('Send status, tags or assigneeId');
    }

    const support = await this.find(id);

    if (dto.assigneeId) {
      const active = await this.staffRepo.exists({
        where: { id: dto.assigneeId, status: Not(StaffStatus.DISABLED) },
      });
      if (!active) {
        throw validationFailed(
          'assigneeId must be a staff member who is not disabled',
        );
      }
    }

    const before: Record<string, unknown> = {};
    const changes: Partial<SupportConversation> = {};
    const sameTags =
      dto.tags !== undefined &&
      [...dto.tags].sort().join() === [...(support.tags ?? [])].sort().join();
    if (dto.tags !== undefined && !sameTags) {
      before.tags = support.tags ?? [];
      changes.tags = dto.tags;
    }
    if (dto.assigneeId !== undefined && dto.assigneeId !== support.assigneeId) {
      before.assigneeId = support.assigneeId;
      changes.assigneeId = dto.assigneeId;
    }
    if (dto.status !== undefined && dto.status !== support.status) {
      before.status = support.status;
      before.resolvedAt = support.resolvedAt;
      changes.status = dto.status;
      changes.resolvedAt =
        dto.status === SupportStatus.RESOLVED ? new Date() : null;
    }

    if (Object.keys(changes).length) {
      const label = await this.userLabel(support.userId);
      await this.dataSource.transaction(async (manager) => {
        await manager.update(SupportConversation, support.id, changes);
        await this.audit.record(
          actor,
          {
            action: 'support_conversation.update',
            target: { type: 'support_conversation', id: support.id, label },
            before,
            after: { ...changes },
          },
          manager,
        );
      });
    }
    return this.get(id);
  }

  private async userLabel(userId: string) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'firstName', 'lastName'],
    });
    return user
      ? [user.firstName, user.lastName].filter(Boolean).join(' ')
      : null;
  }

  // Newest first. nextBefore is the id to pass as `before` for older ones
  async messages(id: string, dto: ListSupportMessagesDto) {
    const support = await this.find(id);
    const limit = dto.limit ?? 30;

    const query = this.messageRepo
      .createQueryBuilder('message')
      .where('message.conversationId = :conversationId', {
        conversationId: support.conversationId,
      })
      .orderBy('message.createdAt', 'DESC')
      .addOrderBy('message.id', 'DESC')
      .take(limit + 1);

    if (dto.before) {
      const exists = await this.messageRepo.exists({
        where: { id: dto.before, conversationId: support.conversationId },
      });
      if (!exists) {
        throw notFound('No message with that id in this conversation');
      }
      // Compared with the stored values in SQL: createdAt has no time zone,
      // so a Date passed back in could shift by the server's offset
      const table = this.messageRepo.metadata.tableName;
      query.andWhere(
        `(message.createdAt, message.id) < (SELECT "createdAt", "id" FROM "${table}" WHERE "id" = :beforeId)`,
        { beforeId: dto.before },
      );
    }

    const rows = await query.getMany();
    const page = rows.slice(0, limit);

    return {
      status: 'success',
      message: 'OK',
      data: await this.messageViews(page),
      nextBefore: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  // Sends a reply as the Support account. The user sees it from "eCampusMart
  // Support"; which staff member sent it is kept in support_reply. Replying
  // also marks the user's messages read and, if the conversation was open,
  // sets it to waiting on the user
  async reply(id: string, dto: ReplyDto, actor: AuditActor) {
    const { staff } = actor;
    const support = await this.find(id);
    const supportId = await this.account.id();

    if (
      dto.cannedReplyId &&
      !(await this.cannedRepo.exists({ where: { id: dto.cannedReplyId } }))
    ) {
      throw validationFailed('cannedReplyId is not a canned reply');
    }

    const receiverType = await this.participantType(support);

    const saved = await this.dataSource.transaction(async (manager) => {
      const message = await manager.save(
        manager.create(Message, {
          conversationId: support.conversationId,
          senderId: supportId,
          senderType: MessageIndentity.USER,
          receiverId: support.participantId,
          receiverType,
          type: MessageType.TEXT,
          content: dto.content,
        }),
      );
      await manager.save(
        manager.create(SupportReply, {
          messageId: message.id,
          conversationId: support.conversationId,
          staffId: staff.id,
          cannedReplyId: dto.cannedReplyId ?? null,
        }),
      );
      const waiting = support.status === SupportStatus.OPEN;
      if (waiting) {
        await manager.update(SupportConversation, support.id, {
          status: SupportStatus.WAITING_ON_USER,
        });
      }
      await this.audit.record(
        actor,
        {
          action: 'support_conversation.reply',
          target: {
            type: 'support_conversation',
            id: support.id,
            label: await this.userLabel(support.userId),
          },
          before: waiting ? { status: support.status } : null,
          after: {
            messageId: message.id,
            content: dto.content,
            cannedReplyId: dto.cannedReplyId ?? null,
            ...(waiting ? { status: SupportStatus.WAITING_ON_USER } : {}),
          },
        },
        manager,
      );
      return message;
    });

    // Live to the user if they're connected, otherwise a push
    await this.gateway.deliver(saved);
    await this.gateway.markReadFor(
      support.conversationId,
      supportId,
      support.participantId,
    );

    const [view] = await this.messageViews([saved]);
    return { status: 'success', message: 'Sent', data: view };
  }

  private async find(id: string) {
    const support = await this.supportRepo.findOne({ where: { id } });
    if (!support) throw notFound('No support conversation with that id');
    return support;
  }

  private async participantType(support: SupportConversation) {
    if (support.participantId === support.userId) return MessageIndentity.USER;
    const isProductStore = await this.dataSource.manager.exists(ProductStore, {
      where: { id: support.participantId },
    });
    return isProductStore
      ? MessageIndentity.PRODUCT_STORE
      : MessageIndentity.SERVICE_STORE;
  }

  async staffRefs(ids: (string | null | undefined)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    const rows = wanted.length
      ? await this.staffRepo.find({
          where: { id: In(wanted) },
          select: ['id', 'name'],
        })
      : [];
    return new Map<string, StaffRef>(
      rows.map((staff) => [staff.id, { id: staff.id, name: staff.name }]),
    );
  }

  // The contract's SupportConversation
  private async views(rows: SupportConversation[]) {
    if (!rows.length) return [];
    const supportId = await this.account.id();

    const [users, staff, conversations] = await Promise.all([
      this.userRepo.find({
        where: { id: In(rows.map((row) => row.userId)) },
        select: USER_SUMMARY_FIELDS.split(',') as (keyof User)[],
      }),
      this.staffRefs(rows.map((row) => row.assigneeId)),
      this.dataSource.manager.find(Conversation, {
        where: { id: In(rows.map((row) => row.conversationId)) },
        relations: { lastMessage: true },
      }),
    ]);
    const campuses = await this.refs.campuses(users.map((u) => u.campusId));
    const userById = new Map(users.map((user) => [user.id, user]));
    const conversationById = new Map(conversations.map((c) => [c.id, c]));

    return rows.map((row) => {
      const user = userById.get(row.userId);
      const conversation = conversationById.get(row.conversationId);
      const last = conversation?.lastMessage;
      return {
        id: row.id,
        conversationId: row.conversationId,
        user: user
          ? toUserSummary(user, campuses)
          : { id: row.userId, name: '', email: '' },
        status: row.status,
        tags: row.tags ?? [],
        assignee: (row.assigneeId && staff.get(row.assigneeId)) || null,
        context: {
          orderId: row.orderId,
          transactionId: row.transactionId,
          screen: row.screen,
        },
        lastMessage: last
          ? {
              preview: previewOf(last),
              from: last.senderId === supportId ? 'staff' : 'user',
              at: last.createdAt,
            }
          : null,
        unreadCount: conversation?.unReadCount?.[supportId] ?? 0,
        firstReplyAt: row.firstReplyAt,
        resolvedAt: row.resolvedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });
  }

  // The contract's ChatMessage
  private async messageViews(messages: Message[]) {
    if (!messages.length) return [];
    const supportId = await this.account.id();

    const replies = await this.dataSource.manager.find(SupportReply, {
      where: { messageId: In(messages.map((m) => m.id)) },
    });
    const staffByMessage = new Map(
      replies.map((r) => [r.messageId, r.staffId]),
    );

    const senders = messages.filter((m) => m.senderId !== supportId);
    const [users, productStores, serviceStores, staff] = await Promise.all([
      this.refs.users(
        senders
          .filter((m) => m.senderType === MessageIndentity.USER)
          .map((m) => m.senderId),
      ),
      this.refs.productStores(
        senders
          .filter((m) => m.senderType === MessageIndentity.PRODUCT_STORE)
          .map((m) => m.senderId),
      ),
      this.refs.serviceStores(
        senders
          .filter((m) => m.senderType === MessageIndentity.SERVICE_STORE)
          .map((m) => m.senderId),
      ),
      this.staffRefs(replies.map((r) => r.staffId)),
    ]);

    return messages.map((message) => {
      const fromSupport = message.senderId === supportId;
      const name = fromSupport
        ? SUPPORT_NAME
        : message.senderType === MessageIndentity.PRODUCT_STORE
          ? (productStores.get(message.senderId) ?? '')
          : message.senderType === MessageIndentity.SERVICE_STORE
            ? (serviceStores.get(message.senderId) ?? '')
            : (users.get(message.senderId)?.name ?? '');
      const staffId = staffByMessage.get(message.id);

      return {
        id: message.id,
        from: {
          kind: fromSupport ? 'support' : message.senderType,
          id: fromSupport ? null : message.senderId,
          name,
        },
        staff: (staffId && staff.get(staffId)) || null,
        type: message.type,
        content: message.isDeleted ? null : (message.content ?? null),
        media: message.isDeleted
          ? []
          : (message.media ?? []).map((item) => ({
              url: item.url,
              thumbnail: item.thumbnail ?? null,
            })),
        createdAt: message.createdAt,
      };
    });
  }
}
