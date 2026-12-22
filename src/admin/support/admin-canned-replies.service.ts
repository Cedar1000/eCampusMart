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
import { Staff } from '../entities/staff.entity';
import { AdminSupportService } from './admin-support.service';
import { CannedReply } from './canned-reply.entity';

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

  async create(dto: CannedReplyDto, staff: Staff) {
    const saved = await this.cannedRepo.save(
      this.cannedRepo.create({
        title: dto.title,
        body: dto.body,
        tags: dto.tags ?? [],
        updatedById: staff.id,
      }),
    );
    return this.one(saved, 'Canned reply added');
  }

  async update(id: string, dto: CannedReplyDto, staff: Staff) {
    const existing = await this.find(id);
    const saved = await this.cannedRepo.save({
      ...existing,
      title: dto.title,
      body: dto.body,
      tags: dto.tags ?? existing.tags,
      updatedById: staff.id,
    });
    return this.one(saved, 'Canned reply saved');
  }

  async remove(id: string) {
    await this.find(id);
    await this.cannedRepo.delete({ id });
    return { status: 'success', message: 'Canned reply deleted' };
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
