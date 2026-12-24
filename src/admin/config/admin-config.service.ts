import {
  BadGatewayException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { AxiosError } from 'axios';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Min,
} from 'class-validator';
import { DataSource, EntityManager, ILike, Not } from 'typeorm';
import { updatePaystackPlan } from 'utils/paystack';
import { User } from 'src/auth/entities/user.entity';
import { CampusLocation } from 'src/campus-location/entities/campus-location.entity';
import { Campus } from 'src/campus/entities/campus.entity';
import { FeeSettings } from 'src/fees/entities/fee-settings.entity';
import { FEES_ID, FeesService } from 'src/fees/fees.service';
import type { ListingFees } from 'src/fees/fees.service';
import { Housing } from 'src/housing/entities/housing.entity';
import { ProductCategory } from 'src/product-category/entities/product-category.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { Product } from 'src/product/entities/product.entity';
import { ServiceCategory } from 'src/service-category/entities/service-category.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { Service } from 'src/service/entities/service.entity';
import { SubscriptionPlan } from 'src/subscription-plan/entities/subscription-plan.entity';
import { AdminError, notFound } from '../admin-errors';
import {
  ActionReasonDto,
  listEnvelope,
  validationFailed,
} from '../admin-query';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { AdminSubscriptionPlansService } from '../subscription-plans/admin-subscription-plans.service';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CampusInputDto extends ActionReasonDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 20)
  abbreviation?: string;

  // e.g. federal, state, private
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 40)
  type?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 40)
  state?: string;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  logo?: string;
}

export class LocationInputDto extends ActionReasonDto {
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  name!: string;
}

export const CATEGORY_KINDS = ['product', 'service'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export class CreateCategoryDto extends ActionReasonDto {
  @IsIn(CATEGORY_KINDS)
  kind!: CategoryKind;

  @Transform(trim)
  @IsString()
  @Length(2, 80)
  name!: string;
}

export class RenameCategoryDto extends ActionReasonDto {
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  name!: string;
}

export class UpdateFeesDto extends ActionReasonDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  productPerUnitKobo?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  servicePerListingKobo?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  housingPerListingKobo?: number;
}

export class UpdatePlanDto extends ActionReasonDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  amountKobo?: number;
}

const conflict = (message: string) =>
  new AdminError(HttpStatus.CONFLICT, 'INVALID_STATE', message);

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

// The same name, ignoring case and spaces at the ends
const sameName = (name: string) => ILike(name.replace(/[\\%_]/g, '\\$&'));

const CATEGORY = {
  product: { entity: ProductCategory, listing: Product, store: ProductStore },
  service: { entity: ServiceCategory, listing: Service, store: ServiceStore },
} as const;

// Super-admin settings (admin issue #24): campuses and their handover
// locations, product and service categories, listing fees and store plans.
// Each change takes a reason and writes one audit entry in its transaction
@Injectable()
export class AdminConfigService {
  private readonly logger = new Logger('AdminConfig');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
    private readonly fees: FeesService,
    private readonly plans: AdminSubscriptionPlansService,
  ) {}

  // ── Campuses ──

  async createCampus(dto: CampusInputDto, actor: AuditActor) {
    const missing = (['name', 'abbreviation', 'type', 'state'] as const).filter(
      (field) => !dto[field],
    );
    if (missing.length) {
      throw validationFailed(`A new campus needs ${missing.join(', ')}`);
    }
    return this.dataSource.transaction(async (manager) => {
      await this.assertCampusUnique(manager, dto);
      const campus = await manager.save(
        manager.create(Campus, {
          name: dto.name,
          abbreviation: dto.abbreviation,
          type: dto.type,
          state: dto.state,
          logo: dto.logo,
        }),
      );
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'campus.create',
          target: { type: 'campus', id: campus.id, label: campus.name },
          reason: dto.reason,
          after: this.campusFields(campus),
        },
        manager,
      );
      return this.campusAnswer(manager, campus, auditLogId, 'Campus added');
    });
  }

  async updateCampus(id: string, dto: CampusInputDto, actor: AuditActor) {
    const changes = Object.fromEntries(
      (['name', 'abbreviation', 'type', 'state', 'logo'] as const)
        .filter((field) => dto[field] !== undefined)
        .map((field) => [field, dto[field]]),
    );
    if (!Object.keys(changes).length) {
      throw validationFailed(
        'Change at least one of name, abbreviation, type, state or logo',
      );
    }
    return this.dataSource.transaction(async (manager) => {
      const campus = await manager.findOne(Campus, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!campus) throw notFound('No campus with that ID');
      // The contract has no 409 here
      await this.assertCampusUnique(manager, dto, id, validationFailed);
      const before = this.campusFields(campus);
      await manager.update(Campus, { id }, changes);
      const updated = await manager.findOneByOrFail(Campus, { id });
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'campus.update',
          target: { type: 'campus', id, label: updated.name },
          reason: dto.reason,
          before,
          after: this.campusFields(updated),
        },
        manager,
      );
      return this.campusAnswer(manager, updated, auditLogId, 'Campus updated');
    });
  }

  // ── Handover locations ──

  async listLocations(campusId: string) {
    const exists = await this.dataSource.manager.existsBy(Campus, {
      id: campusId,
    });
    if (!exists) throw notFound('No campus with that ID');
    const rows = await this.dataSource.manager.find(CampusLocation, {
      where: { campusId },
      order: { name: 'ASC' },
    });
    const data = rows.map(locationView);
    return listEnvelope(data, data.length, 1, Math.max(data.length, 1));
  }

  async createLocation(
    campusId: string,
    dto: LocationInputDto,
    actor: AuditActor,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const campus = await manager.findOne(Campus, {
        where: { id: campusId },
        select: ['id', 'name'],
      });
      if (!campus) throw notFound('No campus with that ID');
      await this.assertLocationUnique(manager, campusId, dto.name);
      const location = await manager.save(
        manager.create(CampusLocation, { campusId, name: dto.name }),
      );
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'campus_location.create',
          target: {
            type: 'campus_location',
            id: location.id,
            label: location.name,
          },
          reason: dto.reason,
          after: { campusId, campus: campus.name, name: location.name },
        },
        manager,
      );
      return {
        status: 'success',
        message: 'Location added',
        auditLogId,
        data: locationView(location),
      };
    });
  }

  async renameLocation(id: string, dto: LocationInputDto, actor: AuditActor) {
    return this.dataSource.transaction(async (manager) => {
      const location = await manager.findOne(CampusLocation, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!location) throw notFound('No location with that ID');
      await this.assertLocationUnique(manager, location.campusId, dto.name, id);
      await manager.update(CampusLocation, { id }, { name: dto.name });
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'campus_location.update',
          target: { type: 'campus_location', id, label: dto.name },
          reason: dto.reason,
          before: { name: location.name },
          after: { name: dto.name },
        },
        manager,
      );
      return {
        status: 'success',
        message: 'Location renamed',
        auditLogId,
        data: locationView({ ...location, name: dto.name }),
      };
    });
  }

  // Refused while services or housing use it, so no listing points at a
  // missing location. Orders don't store a location
  async deleteLocation(id: string, reason: string, actor: AuditActor) {
    return this.dataSource.transaction(async (manager) => {
      const location = await manager.findOne(CampusLocation, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!location) throw notFound('No location with that ID');
      const [services, housing] = await Promise.all([
        manager.countBy(Service, { locationId: id }),
        manager.countBy(Housing, { locationId: id }),
      ]);
      if (services + housing) {
        throw conflict(
          `${plural(services + housing, 'listing')} use this location (${services} services, ${housing} housing). Rename it instead, or move them first`,
        );
      }
      await manager.delete(CampusLocation, { id });
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'campus_location.delete',
          target: { type: 'campus_location', id, label: location.name },
          reason,
          before: { campusId: location.campusId, name: location.name },
        },
        manager,
      );
      return { status: 'success', message: 'Location deleted', auditLogId };
    });
  }

  // ── Categories ──

  async createCategory(dto: CreateCategoryDto, actor: AuditActor) {
    const { entity } = CATEGORY[dto.kind];
    return this.dataSource.transaction(async (manager) => {
      if (await manager.existsBy(entity, { name: sameName(dto.name) })) {
        throw conflict(
          `There's already a ${dto.kind} category called ${dto.name}`,
        );
      }
      const category = await manager.save(
        manager.create(entity, { name: dto.name }),
      );
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'category.create',
          target: { type: 'category', id: category.id, label: dto.name },
          reason: dto.reason,
          after: { kind: dto.kind, name: dto.name },
        },
        manager,
      );
      return {
        status: 'success',
        message: 'Category added',
        auditLogId,
        data: {
          id: category.id,
          kind: dto.kind,
          name: category.name,
          listingsCount: 0,
        },
      };
    });
  }

  async renameCategory(
    kind: CategoryKind,
    id: string,
    dto: RenameCategoryDto,
    actor: AuditActor,
  ) {
    const { entity, listing } = CATEGORY[kind];
    return this.dataSource.transaction(async (manager) => {
      const category = await manager.findOne(entity, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!category) throw notFound(`No ${kind} category with that ID`);
      if (
        await manager.existsBy(entity, {
          name: sameName(dto.name),
          id: Not(id),
        })
      ) {
        throw validationFailed(
          `There's already a ${kind} category called ${dto.name}`,
        );
      }
      await manager.update(entity, { id }, { name: dto.name });
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'category.update',
          target: { type: 'category', id, label: dto.name },
          reason: dto.reason,
          before: { kind, name: category.name },
          after: { kind, name: dto.name },
        },
        manager,
      );
      return {
        status: 'success',
        message: 'Category renamed',
        auditLogId,
        data: {
          id,
          kind,
          name: dto.name,
          listingsCount: await manager.countBy(listing, { categoryId: id }),
        },
      };
    });
  }

  // Only an empty one: no listings and no stores use it
  async deleteCategory(
    kind: CategoryKind,
    id: string,
    reason: string,
    actor: AuditActor,
  ) {
    const { entity, listing, store } = CATEGORY[kind];
    return this.dataSource.transaction(async (manager) => {
      const category = await manager.findOne(entity, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!category) throw notFound(`No ${kind} category with that ID`);
      const [listings, stores] = await Promise.all([
        manager.countBy(listing, { categoryId: id }),
        manager.countBy(store, { categoryId: id }),
      ]);
      if (listings || stores) {
        throw conflict(
          `${plural(listings, 'listing')} and ${plural(stores, 'store')} use this category, so it can't be deleted. Rename it instead`,
        );
      }
      await manager.delete(entity, { id });
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'category.delete',
          target: { type: 'category', id, label: category.name },
          reason,
          before: { kind, name: category.name },
        },
        manager,
      );
      return { status: 'success', message: 'Category deleted', auditLogId };
    });
  }

  // ── Fees ──

  async getFees() {
    const fees = await this.fees.current();
    return {
      status: 'success',
      message: 'OK',
      auditLogId: await this.lastFeesChange(),
      data: feesView(fees),
    };
  }

  // Applies to listings created after the change
  async updateFees(dto: UpdateFeesDto, actor: AuditActor) {
    if (
      dto.productPerUnitKobo === undefined &&
      dto.servicePerListingKobo === undefined &&
      dto.housingPerListingKobo === undefined
    ) {
      throw validationFailed('Change at least one fee');
    }
    return this.dataSource.transaction(async (manager) => {
      const before = await this.fees.current(manager);
      const after: FeeSettings = {
        id: FEES_ID,
        productPerUnit: dto.productPerUnitKobo ?? before.productPerUnit,
        servicePerListing:
          dto.servicePerListingKobo ?? before.servicePerListing,
        housingPerListing:
          dto.housingPerListingKobo ?? before.housingPerListing,
        updatedById: actor.staff.id,
        updatedByName: actor.staff.name.slice(0, 120),
        updatedAt: new Date(),
      };
      await manager.save(FeeSettings, after);
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'fees.update',
          target: { type: 'fees', id: FEES_ID, label: 'Listing fees' },
          reason: dto.reason,
          before: feesAmounts(before),
          after: feesAmounts(after),
        },
        manager,
      );
      return {
        status: 'success',
        message: 'Fees updated; they apply to new listings',
        auditLogId,
        data: feesView(after),
      };
    });
  }

  // ── Plans ──

  // Paystack first, so the app and Paystack never disagree: if Paystack
  // refuses, nothing changes here. A new price applies from each store's next
  // renewal
  async updatePlan(id: string, dto: UpdatePlanDto, actor: AuditActor) {
    if (dto.name === undefined && dto.amountKobo === undefined) {
      throw validationFailed('Change the name or the price');
    }
    if (dto.amountKobo !== undefined && dto.amountKobo % 100 !== 0) {
      throw validationFailed(
        'amountKobo must be whole naira (a multiple of 100)',
      );
    }
    const plan = await this.dataSource.manager.findOneBy(SubscriptionPlan, {
      id,
    });
    if (!plan) throw notFound('No plan with that ID');

    try {
      await updatePaystackPlan(plan.paystackId, {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.amountKobo !== undefined ? { amount: dto.amountKobo } : {}),
      });
    } catch (error) {
      const message = (error as AxiosError<{ message?: string }>).response?.data
        ?.message;
      this.logger.error(
        `Updating Paystack plan ${plan.paystackId}`,
        error as Error,
      );
      throw new BadGatewayException(
        `Paystack didn't accept the change${message ? `: ${message}` : ''}. Nothing changed`,
      );
    }

    const auditLogId = await this.dataSource.transaction(async (manager) => {
      const before = { name: plan.name, amountKobo: Number(plan.amount) * 100 };
      await manager.update(
        SubscriptionPlan,
        { id },
        {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          // Plans are stored in naira
          ...(dto.amountKobo !== undefined
            ? { amount: dto.amountKobo / 100 }
            : {}),
        },
      );
      return this.audit.record(
        actor,
        {
          action: 'subscription_plan.update',
          target: {
            type: 'subscription_plan',
            id,
            label: dto.name ?? plan.name,
          },
          reason: dto.reason,
          before,
          after: {
            name: dto.name ?? plan.name,
            amountKobo: dto.amountKobo ?? before.amountKobo,
          },
        },
        manager,
      );
    });

    const { data } = await this.plans.list();
    return {
      status: 'success',
      message:
        dto.amountKobo !== undefined
          ? 'Plan updated; the new price applies from each store’s next renewal'
          : 'Plan renamed',
      auditLogId,
      data: data.find((row) => row.id === id),
    };
  }

  // ── Helpers ──

  private async assertCampusUnique(
    manager: EntityManager,
    dto: CampusInputDto,
    exceptId?: string,
    error: (message: string) => Error = conflict,
  ) {
    for (const field of ['name', 'abbreviation'] as const) {
      const value = dto[field];
      if (!value) continue;
      const taken = await manager.existsBy(Campus, {
        [field]: sameName(value),
        ...(exceptId ? { id: Not(exceptId) } : {}),
      });
      if (taken)
        throw error(`Another campus already has the ${field} ${value}`);
    }
  }

  // The contract has no 409 for locations
  private async assertLocationUnique(
    manager: EntityManager,
    campusId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await manager.existsBy(CampusLocation, {
      campusId,
      name: sameName(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken)
      throw validationFailed(
        `This campus already has a location called ${name}`,
      );
  }

  private campusFields(campus: Campus) {
    return {
      name: campus.name,
      abbreviation: campus.abbreviation,
      type: campus.type,
      state: campus.state,
      logo: campus.logo ?? null,
    };
  }

  private async campusAnswer(
    manager: EntityManager,
    campus: Campus,
    auditLogId: string,
    message: string,
  ) {
    const [locationsCount, usersCount] = await Promise.all([
      manager.countBy(CampusLocation, { campusId: campus.id }),
      manager.countBy(User, { campusId: campus.id }),
    ]);
    return {
      status: 'success',
      message,
      auditLogId,
      data: {
        id: campus.id,
        name: campus.name,
        abbreviation: campus.abbreviation,
        type: campus.type ?? null,
        state: campus.state ?? null,
        logo: campus.logo ?? null,
        locationsCount,
        usersCount,
      },
    };
  }

  // The contract's FeesOk carries an auditLogId: the last change's, if any
  private async lastFeesChange() {
    const rows = await this.dataSource.query<{ id: string }[]>(
      `SELECT "id" FROM "admin_audit_log" WHERE "action" = 'fees.update' ORDER BY "createdAt" DESC LIMIT 1`,
    );
    return rows[0]?.id ?? null;
  }
}

const locationView = (
  location: Pick<CampusLocation, 'id' | 'campusId' | 'name'>,
) => ({
  id: location.id,
  campusId: location.campusId,
  name: location.name,
});

const feesAmounts = (
  fees: Pick<
    ListingFees,
    'productPerUnit' | 'servicePerListing' | 'housingPerListing'
  >,
) => ({
  productPerUnitKobo: fees.productPerUnit,
  servicePerListingKobo: fees.servicePerListing,
  housingPerListingKobo: fees.housingPerListing,
});

// The contract's Fees
const feesView = (fees: ListingFees) => ({
  ...feesAmounts(fees),
  updatedBy: fees.updatedById
    ? { id: fees.updatedById, name: fees.updatedByName ?? '' }
    : null,
  updatedAt: fees.updatedAt,
});
