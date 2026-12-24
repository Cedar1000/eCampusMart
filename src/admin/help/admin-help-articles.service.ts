import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ArrayContains,
  Brackets,
  DataSource,
  EntityManager,
  MoreThanOrEqual,
  Not,
} from 'typeorm';
import { HelpArticleView } from 'src/help/entities/help-article-view.entity';
import {
  HELP_TOPICS,
  HelpArticle,
} from 'src/help/entities/help-article.entity';
import type { HelpTopic } from 'src/help/entities/help-article.entity';
import { lagosDay } from 'src/help/help.service';
import { AdminError, notFound } from '../admin-errors';
import {
  ActionReasonDto,
  listEnvelope,
  validationFailed,
} from '../admin-query';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class HelpArticleInputDto extends ActionReasonDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  title?: string;

  @IsOptional()
  @IsString()
  @Length(1, 120)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, {
    message: 'slug must be lowercase letters, numbers and single dashes',
  })
  slug?: string;

  @IsOptional()
  @IsIn(HELP_TOPICS)
  topic?: HelpTopic;

  // Markdown
  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  body?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}

export class ListHelpArticlesAdminDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsIn(HELP_TOPICS)
  topic?: HelpTopic;

  @IsOptional()
  @IsIn(['draft', 'published'])
  status?: 'draft' | 'published';
}

// "My withdrawal is pending" -> "my-withdrawal-is-pending"
export const slugOf = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/g, '') || 'article';

const DAY_MS = 24 * 60 * 60 * 1000;

// The Help Centre editor (admin issue #26), for Support. Articles start as
// drafts; publishing puts them in the app. Edits to a published article go
// live at once. Each change takes a reason and is audited
@Injectable()
export class AdminHelpArticlesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
  ) {}

  private get articles() {
    return this.dataSource.getRepository(HelpArticle);
  }

  // By topic, then position. Few, so not paged
  async list(dto: ListHelpArticlesAdminDto) {
    const query = this.articles.createQueryBuilder('article');
    if (dto.topic)
      query.andWhere('article.topic = :topic', { topic: dto.topic });
    if (dto.status) {
      query.andWhere('article.status = :status', { status: dto.status });
    }
    const term = dto.search?.trim();
    if (term) {
      const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
      query.andWhere(
        new Brackets((q) =>
          q
            .where('article.title ILIKE :like', { like })
            .orWhere('article.body ILIKE :like', { like })
            .orWhere('article.slug ILIKE :like', { like }),
        ),
      );
    }
    const rows = await query
      .orderBy('article.topic', 'ASC')
      .addOrderBy('article.position', 'ASC')
      .addOrderBy('article.title', 'ASC')
      .getMany();
    const data = await this.views(rows);
    return listEnvelope(data, data.length, 1, Math.max(data.length, 1));
  }

  async get(id: string) {
    const row = await this.articles.findOneBy({ id });
    if (!row) throw notFound('No article with that ID');
    const [data] = await this.views([row]);
    return { status: 'success', message: 'OK', data };
  }

  // Always a draft first
  async create(dto: HelpArticleInputDto, actor: AuditActor) {
    const missing = (['title', 'topic', 'body'] as const).filter(
      (field) => !dto[field],
    );
    if (missing.length) {
      throw validationFailed(`A new article needs ${missing.join(', ')}`);
    }
    const slug = dto.slug ?? slugOf(dto.title as string);
    return this.dataSource.transaction(async (manager) => {
      if (await this.slugTaken(manager, slug)) {
        throw new AdminError(
          HttpStatus.CONFLICT,
          'INVALID_STATE',
          `Another article already uses the address ${slug}`,
        );
      }
      const row = await manager.save(
        manager.create(HelpArticle, {
          slug,
          topic: dto.topic,
          title: dto.title,
          body: dto.body,
          position: dto.position ?? 0,
          status: 'draft',
          updatedById: actor.staff.id,
          updatedByName: actor.staff.name.slice(0, 120),
        }),
      );
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'help_article.create',
          target: { type: 'help_article', id: row.id, label: row.title },
          reason: dto.reason,
          after: { slug, topic: row.topic, title: row.title },
        },
        manager,
      );
      return this.answer(manager, row.id, auditLogId, 'Draft saved');
    });
  }

  // A published article's old address keeps opening it in the app
  async update(id: string, dto: HelpArticleInputDto, actor: AuditActor) {
    const fields = (
      ['title', 'slug', 'topic', 'body', 'position'] as const
    ).filter((field) => dto[field] !== undefined);
    if (!fields.length) {
      throw validationFailed(
        'Change at least one of title, slug, topic, body or position',
      );
    }
    return this.dataSource.transaction(async (manager) => {
      const row = await this.lock(manager, id);
      const before = this.fieldsOf(row);
      const changes: Partial<HelpArticle> = {
        ...Object.fromEntries(fields.map((field) => [field, dto[field]])),
        updatedById: actor.staff.id,
        updatedByName: actor.staff.name.slice(0, 120),
      };
      if (dto.slug && dto.slug !== row.slug) {
        if (await this.slugTaken(manager, dto.slug, id)) {
          // The contract has no 409 here
          throw validationFailed(
            `Another article already uses the address ${dto.slug}`,
          );
        }
        changes.previousSlugs = [
          ...row.previousSlugs.filter((old) => old !== dto.slug),
          // Only an address people could have seen needs to keep working
          ...(row.publishedAt ? [row.slug] : []),
        ];
      }
      await manager.update(HelpArticle, { id }, changes);
      const after = this.fieldsOf({ ...row, ...changes });
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'help_article.update',
          target: { type: 'help_article', id, label: after.title },
          reason: dto.reason,
          before,
          after,
        },
        manager,
      );
      return this.answer(
        manager,
        id,
        auditLogId,
        row.status === 'published'
          ? 'Saved; live in the app now'
          : 'Draft saved',
      );
    });
  }

  async remove(id: string, reason: string, actor: AuditActor) {
    return this.dataSource.transaction(async (manager) => {
      const row = await this.lock(manager, id);
      await manager.delete(HelpArticleView, { articleId: id });
      await manager.delete(HelpArticle, { id });
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'help_article.delete',
          target: { type: 'help_article', id, label: row.title },
          reason,
          before: { ...this.fieldsOf(row), status: row.status },
        },
        manager,
      );
      return { status: 'success', message: 'Article deleted', auditLogId };
    });
  }

  // Doing it twice changes nothing (the contract has no 409 for either)
  async setStatus(
    id: string,
    status: 'draft' | 'published',
    reason: string,
    actor: AuditActor,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const row = await this.lock(manager, id);
      const action = status === 'published' ? 'publish' : 'unpublish';
      if (row.status !== status) {
        await manager.update(
          HelpArticle,
          { id },
          {
            status,
            ...(status === 'published' ? { publishedAt: new Date() } : {}),
            updatedById: actor.staff.id,
            updatedByName: actor.staff.name.slice(0, 120),
          },
        );
      }
      const auditLogId = await this.audit.record(
        actor,
        {
          action: `help_article.${action}`,
          target: { type: 'help_article', id, label: row.title },
          reason,
          before: { status: row.status },
          after: { status },
        },
        manager,
      );
      return this.answer(
        manager,
        id,
        auditLogId,
        status === 'published'
          ? 'Published; live in the app now'
          : 'Back to draft; out of the app',
      );
    });
  }

  private async lock(manager: EntityManager, id: string) {
    const row = await manager.findOne(HelpArticle, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!row) throw notFound('No article with that ID');
    return row;
  }

  // Another article's address, now or before
  private async slugTaken(
    manager: EntityManager,
    slug: string,
    exceptId?: string,
  ) {
    const other = exceptId ? { id: Not(exceptId) } : {};
    return (
      (await manager.existsBy(HelpArticle, { slug, ...other })) ||
      (await manager.existsBy(HelpArticle, {
        previousSlugs: ArrayContains([slug]),
        ...other,
      }))
    );
  }

  private fieldsOf(row: HelpArticle) {
    return {
      title: row.title,
      slug: row.slug,
      topic: row.topic,
      position: row.position,
      bodyLength: row.body.length,
    };
  }

  private async answer(
    manager: EntityManager,
    id: string,
    auditLogId: string,
    message: string,
  ) {
    const row = await manager.findOneByOrFail(HelpArticle, { id });
    const [data] = await this.views([row], manager);
    return { status: 'success', message, auditLogId, data };
  }

  // The contract's HelpArticle, with views in the last 30 days
  private async views(rows: HelpArticle[], manager = this.dataSource.manager) {
    if (!rows.length) return [];
    const since = lagosDay(new Date(Date.now() - 29 * DAY_MS));
    const counts = await manager
      .getRepository(HelpArticleView)
      .createQueryBuilder('view')
      .select('view.articleId', 'id')
      .addSelect('COUNT(*)', 'count')
      .where('view.articleId IN (:...ids)', { ids: rows.map((row) => row.id) })
      .andWhere({ day: MoreThanOrEqual(since) })
      .groupBy('view.articleId')
      .getRawMany<{ id: string; count: string }>();
    const byId = new Map(counts.map((row) => [row.id, Number(row.count)]));
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      topic: row.topic,
      title: row.title,
      body: row.body,
      status: row.status,
      position: row.position,
      views30d: byId.get(row.id) ?? 0,
      updatedBy: { id: row.updatedById, name: row.updatedByName },
      updatedAt: row.updatedAt,
      publishedAt: row.publishedAt,
    }));
  }
}
