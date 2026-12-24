import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DataSource, In } from 'typeorm';
import {
  APP_CONFIG_ID,
  AppConfigService,
  appConfigView,
} from 'src/app-config/app-config.service';
import { AppConfig } from 'src/app-config/entities/app-config.entity';
import { Campus } from 'src/campus/entities/campus.entity';
import { ActionReasonDto, validationFailed } from '../admin-query';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const VERSION = /^\d+\.\d+\.\d+$/;

class MinAppVersionDto {
  @IsOptional()
  @Matches(VERSION, { message: 'ios must look like 1.4.0' })
  ios?: string;

  @IsOptional()
  @Matches(VERSION, { message: 'android must look like 1.4.0' })
  android?: string;
}

class MaintenanceDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  // Empty clears it, for the standard message
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(240)
  message?: string;
}

class BannerDto {
  @Transform(trim)
  @IsString()
  @Length(1, 240)
  message!: string;

  // Left out or empty: every campus
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  campusIds?: string[];
}

export class UpdateAppConfigDto extends ActionReasonDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => MinAppVersionDto)
  minAppVersion?: MinAppVersionDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => MaintenanceDto)
  maintenance?: MaintenanceDto;

  // null takes the banner down
  @IsOptional()
  @ValidateIf((dto: UpdateAppConfigDto) => dto.banner !== null)
  @ValidateNested()
  @Type(() => BannerDto)
  banner?: BannerDto | null;
}

// The force-update and maintenance switches in the admin back office (admin
// issue #27). Reading is for every role; changing is super-admin only
@Injectable()
export class AdminAppConfigService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
    private readonly appConfig: AppConfigService,
  ) {}

  async get() {
    const config = await this.appConfig.read();
    return {
      status: 'success',
      message: 'OK',
      auditLogId: await this.lastChange(),
      data: appConfigView(config),
    };
  }

  async update(dto: UpdateAppConfigDto, actor: AuditActor) {
    if (
      dto.minAppVersion === undefined &&
      dto.maintenance === undefined &&
      dto.banner === undefined
    ) {
      throw validationFailed(
        'Change at least one of minAppVersion, maintenance or banner',
      );
    }
    const campusIds = [...new Set(dto.banner?.campusIds ?? [])];
    if (campusIds.length) {
      const found = await this.dataSource.manager.countBy(Campus, {
        id: In(campusIds),
      });
      if (found !== campusIds.length) {
        throw validationFailed('One of the banner’s campuses doesn’t exist');
      }
    }

    const result = await this.dataSource.transaction(async (manager) => {
      const before = await this.appConfig.read(manager);
      const after: AppConfig = {
        ...before,
        id: APP_CONFIG_ID,
        minIos: dto.minAppVersion?.ios ?? before.minIos,
        minAndroid: dto.minAppVersion?.android ?? before.minAndroid,
        maintenanceEnabled:
          dto.maintenance?.enabled ?? before.maintenanceEnabled,
        maintenanceMessage:
          dto.maintenance?.message !== undefined
            ? dto.maintenance.message || null
            : before.maintenanceMessage,
        bannerMessage:
          dto.banner === undefined
            ? before.bannerMessage
            : (dto.banner?.message ?? null),
        bannerCampusIds:
          dto.banner === undefined ? before.bannerCampusIds : campusIds,
        updatedById: actor.staff.id,
        updatedByName: actor.staff.name.slice(0, 120),
        updatedAt: new Date(),
      };
      await manager.save(AppConfig, after);
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'app_config.update',
          target: {
            type: 'app_config',
            id: APP_CONFIG_ID,
            label: 'App switches',
          },
          reason: dto.reason,
          before: appConfigView(before),
          after: appConfigView(after),
        },
        manager,
      );
      return { after, auditLogId };
    });
    this.appConfig.forget();

    return {
      status: 'success',
      message: result.after.maintenanceEnabled
        ? 'Saved. Maintenance is on: the app is closed to users'
        : 'Saved',
      auditLogId: result.auditLogId,
      data: appConfigView(result.after),
    };
  }

  // The contract's AppConfigOk carries an auditLogId: the last change's
  private async lastChange() {
    const rows = await this.dataSource.query<{ id: string }[]>(
      `SELECT "id" FROM "admin_audit_log" WHERE "action" = 'app_config.update' ORDER BY "createdAt" DESC LIMIT 1`,
    );
    return rows[0]?.id ?? null;
  }
}
