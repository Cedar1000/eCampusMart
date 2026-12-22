import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ArrayContains, Repository } from 'typeorm';
import { SUPPORT_TAGS } from 'src/support/entities/support-conversation.entity';
import type { SupportTag } from 'src/support/entities/support-conversation.entity';
import * as factory from 'utils/handlerFactory';
import { notFound } from '../admin-errors';
import {
  AdminListQueryDto,
  containing,
  factorySort,
  listEnvelope,
  pageOf,
  parseSort,
} from '../admin-query';
import { AdminSupportService } from './admin-support.service';
import { CannedReply } from './canned-reply.entity';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';

const contentOf = (reply: CannedReply) => ({
  title: reply.title,
  body: reply.body,
  tags: reply.tags ?? [],
});

export class ListCannedRepliesDto extends AdminListQueryDto {
  @IsOptional()
  @IsIn(SUPPORT_TAGS)
  tag?: SupportTag;
}

export class CannedReplyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  title: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(SUPPORT_TAGS, { each: true })
  tags?: SupportTag[];
}

const SORTS = ['updatedAt', 'createdAt', 'title'] as const;

@Injectable()
export class AdminCannedRepliesService {
  constructor(
    @InjectRepository(CannedReply)
    private readonly cannedRepo: Repository<CannedReply>,
    private readonly support: AdminSupportService,
    private readonly audit: AdminAuditService,
  ) {}

  async list(dto: ListCannedRepliesDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort ?? '-updatedAt', SORTS);
    const text = dto.search?.trim();

    const result = await factory.getAll(
      this.cannedRepo,
      {
        page: String(page),
        limit: String(limit),
        sort: factorySort(sort.key, sort.descending),
      },
      dto.tag ? { tags: ArrayContains([dto.tag]) } : {},
      text ? [[{ title: containing(text) }, { body: containing(text) }]] : [],
    );

    return listEnvelope(
      await this.views(result.data as CannedReply[]),
      result.count as number,
      page,
      limit,
    );
  }

  async create(dto: CannedReplyDto, actor: AuditActor) {
    const saved = await this.cannedRepo.manager.transaction(async (manager) => {
      const reply = await manager.save(
        manager.create(CannedReply, {
          title: dto.title,
          body: dto.body,
          tags: dto.tags ?? [],
          updatedById: actor.staff.id,
        }),
      );
      await this.audit.record(
        actor,
        {
          action: 'canned_reply.create',
          target: { type: 'canned_reply', id: reply.id, label: reply.title },
          after: contentOf(reply),
        },
        manager,
      );
      return reply;
    });
    return this.one(saved, 'Canned reply added');
  }

  async update(id: string, dto: CannedReplyDto, actor: AuditActor) {
    const existing = await this.find(id);
    const saved = await this.cannedRepo.manager.transaction(async (manager) => {
      const reply = await manager.save(CannedReply, {
        ...existing,
        title: dto.title,
        body: dto.body,
        tags: dto.tags ?? existing.tags,
        updatedById: actor.staff.id,
      });
      await this.audit.record(
        actor,
        {
          action: 'canned_reply.update',
          target: { type: 'canned_reply', id: reply.id, label: reply.title },
          before: contentOf(existing),
          after: contentOf(reply),
        },
        manager,
      );
      return reply;
    });
    return this.one(saved, 'Canned reply saved');
  }

  // Returns the audit log entry's id, as the contract's Done response does
  async remove(id: string, actor: AuditActor) {
    const existing = await this.find(id);
    const auditLogId = await this.cannedRepo.manager.transaction(
      async (manager) => {
        await manager.delete(CannedReply, { id });
        return this.audit.record(
          actor,
          {
            action: 'canned_reply.delete',
            target: { type: 'canned_reply', id, label: existing.title },
            before: contentOf(existing),
          },
          manager,
        );
      },
    );
    return { status: 'success', message: 'Canned reply deleted', auditLogId };
  }

  private async find(id: string) {
    const reply = await this.cannedRepo.findOne({ where: { id } });
    if (!reply) throw notFound('No canned reply with that id');
    return reply;
  }

  private async one(reply: CannedReply, message: string) {
    const [view] = await this.views([reply]);
    return { status: 'success', message, data: view };
  }

  private async views(replies: CannedReply[]) {
    const staff = await this.support.staffRefs(
      replies.map((reply) => reply.updatedById),
    );
    return replies.map((reply) => ({
      id: reply.id,
      title: reply.title,
      body: reply.body,
      tags: reply.tags ?? [],
      updatedBy: staff.get(reply.updatedById) ?? {
        id: reply.updatedById,
        name: '',
      },
      updatedAt: reply.updatedAt,
    }));
  }
}
