import {
  createParamDecorator,
  ExecutionContext,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { IsIn, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import type { Request } from 'express';
import { DataSource, EntityManager, Like, Repository } from 'typeorm';
import * as factory from 'utils/handlerFactory';
import { notFound } from '../admin-errors';
import {
  AdminDateRangeQueryDto,
  createdBetween,
  defined,
  listEnvelope,
  pageOf,
} from '../admin-query';
import type { Staff } from '../entities/staff.entity';
import { AdminAuditLog, AUDIT_TARGET_TYPES } from './admin-audit-log.entity';
import type { AuditTargetType } from './admin-audit-log.entity';

// Who is acting, for the audit log: the signed-in staff member and their IP
export interface AuditActor {
  staff: Pick<Staff, 'id' | 'name' | 'role'>;
  ip: string | null;
}

export const CurrentAuditActor = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuditActor => {
    const request = ctx
      .switchToHttp()
      .getRequest<Request & { staff?: Staff }>();
    return {
      staff: request.staff as Staff,
      ip: request.ip?.slice(0, 100) ?? null,
    };
  },
);

export interface AuditEntryInput {
  action: string;
  target: { type: AuditTargetType; id: string; label?: string | null };
  reason?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

export class ListAuditLogDto extends AdminDateRangeQueryDto {
  @IsOptional()
  @IsUUID()
  actorId?: string;

  // "user.suspend", or a prefix ending in a dot such as "user."
  @IsOptional()
  @IsString()
  @Matches(/^[a-z_]+(\.[a-z_]*)?$/, {
    message:
      'action must be an action such as user.suspend, or a prefix such as user.',
  })
  action?: string;

  @IsOptional()
  @IsIn(AUDIT_TARGET_TYPES)
  targetType?: AuditTargetType;

  @IsOptional()
  @IsString()
  targetId?: string;
}

const TRIGGER_FUNCTION = 'admin_audit_log_append_only';

// The append-only log of admin actions (admin issue #4). Write an entry in the
// same transaction as the change it describes, so an action is never saved
// without its entry, nor an entry without its action
@Injectable()
export class AdminAuditService implements OnApplicationBootstrap {
  private readonly logger = new Logger('AdminAudit');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(AdminAuditLog)
    private readonly auditRepo: Repository<AdminAuditLog>,
  ) {}

  // The database refuses to change or remove entries, whatever the code does
  async onApplicationBootstrap() {
    const table = this.auditRepo.metadata.tableName;
    try {
      await this.dataSource.query(`
        CREATE OR REPLACE FUNCTION ${TRIGGER_FUNCTION}() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'The admin audit log is append-only';
        END;
        $$ LANGUAGE plpgsql`);
      await this.dataSource.query(
        `DROP TRIGGER IF EXISTS ${table}_no_change ON "${table}"`,
      );
      await this.dataSource.query(
        `CREATE TRIGGER ${table}_no_change BEFORE UPDATE OR DELETE ON "${table}" FOR EACH ROW EXECUTE FUNCTION ${TRIGGER_FUNCTION}()`,
      );
      await this.dataSource.query(
        `DROP TRIGGER IF EXISTS ${table}_no_truncate ON "${table}"`,
      );
      await this.dataSource.query(
        `CREATE TRIGGER ${table}_no_truncate BEFORE TRUNCATE ON "${table}" FOR EACH STATEMENT EXECUTE FUNCTION ${TRIGGER_FUNCTION}()`,
      );
    } catch (error) {
      this.logger.error('Could not make the audit log append-only', error);
    }
  }

  // Writes one entry and returns its id. Pass the transaction's manager when
  // the change runs in one
  async record(
    actor: AuditActor,
    entry: AuditEntryInput,
    manager: EntityManager = this.dataSource.manager,
  ) {
    const saved = await manager.save(
      manager.create(AdminAuditLog, {
        actorId: actor.staff.id,
        actorName: actor.staff.name.slice(0, 120),
        actorRole: actor.staff.role,
        action: entry.action,
        targetType: entry.target.type,
        targetId: entry.target.id,
        targetLabel: entry.target.label?.slice(0, 200) ?? null,
        reason: entry.reason ?? null,
        before: entry.before ?? null,
        after: entry.after ?? null,
        ip: actor.ip,
      }),
    );
    return saved.id;
  }

  // Newest first
  async list(dto: ListAuditLogDto) {
    const { page, limit } = pageOf(dto);
    const action = dto.action
      ? dto.action.endsWith('.')
        ? Like(`${dto.action.replace(/[\\%_]/g, '\\$&')}%`)
        : dto.action
      : undefined;

    const result = await factory.getAll(
      this.auditRepo,
      { page: String(page), limit: String(limit), sort: 'desc-createdAt' },
      defined({
        actorId: dto.actorId,
        action,
        targetType: dto.targetType,
        targetId: dto.targetId,
        createdAt: createdBetween(dto.from, dto.to),
      }),
    );

    return listEnvelope(
      (result.data as AdminAuditLog[]).map(toAuditView),
      result.count as number,
      page,
      limit,
    );
  }

  async get(id: string) {
    const entry = await this.auditRepo.findOne({ where: { id } });
    if (!entry) throw notFound('No audit log entry with that id');
    return { status: 'success', message: 'OK', data: toAuditView(entry) };
  }
}

// The contract's AuditLogEntry
export const toAuditView = (entry: AdminAuditLog) => ({
  id: entry.id,
  actor: { id: entry.actorId, name: entry.actorName },
  actorRole: entry.actorRole,
  action: entry.action,
  target: {
    type: entry.targetType,
    id: entry.targetId,
    label: entry.targetLabel,
  },
  reason: entry.reason,
  before: entry.before,
  after: entry.after,
  ip: entry.ip,
  createdAt: entry.createdAt,
});
