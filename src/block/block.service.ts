import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, QueryFailedError, Repository } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import type IQuery from 'interfaces/query.Interface';
import { UserBlock } from './entities/user-block.entity';
import type { BlockTargetType } from './entities/user-block.entity';

// What the user tapped: a person or one of their stores, and the person
interface Target {
  type: BlockTargetType;
  id: string;
  userId: string;
}

const missing = () => new NotFoundException('No resource with that ID');

// 403 for a message either way between two people when one blocked the other.
// The app shows "You can't message this account"
export const blockedError = () =>
  new ForbiddenException({
    statusCode: 403,
    message: "You can't message this account",
    error: 'Forbidden',
    code: 'USER_BLOCKED',
  });

// Blocking (admin issue #19). A block is on the person behind a user or store,
// and works both ways: neither can message the other, and neither sees the
// other's listings
@Injectable()
export class BlockService {
  constructor(
    @InjectRepository(UserBlock)
    private readonly blockRepo: Repository<UserBlock>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(ProductStore)
    private readonly productStoreRepo: Repository<ProductStore>,
    @InjectRepository(ServiceStore)
    private readonly serviceStoreRepo: Repository<ServiceStore>,
  ) {}

  // created is false when the person was already blocked: that block is
  // returned and nothing new is saved
  async block(blockerId: string, targetId: string) {
    const target = await this.resolve(targetId);
    if (!target) throw missing();
    if (target.userId === blockerId) {
      throw new BadRequestException("You can't block yourself");
    }

    const earlier = await this.blockRepo.findOneBy({
      blockerId,
      blockedId: target.userId,
    });
    if (earlier) return { created: false, data: await this.view(earlier) };

    try {
      const saved = await this.blockRepo.save(
        this.blockRepo.create({
          blockerId,
          blockedId: target.userId,
          targetType: target.type,
          targetId: target.id,
        }),
      );
      return { created: true, data: await this.view(saved) };
    } catch (error) {
      // Blocked twice at once: the other one was saved
      const again =
        error instanceof QueryFailedError &&
        (error as QueryFailedError & { code?: string }).code === '23505'
          ? await this.blockRepo.findOneBy({
              blockerId,
              blockedId: target.userId,
            })
          : null;
      if (again) return { created: false, data: await this.view(again) };
      throw error;
    }
  }

  // By the id the user tapped (a user or one of their stores) or the one in
  // their block list. Unblocking the person unblocks all their stores
  async unblock(blockerId: string, targetId: string) {
    const target = await this.resolve(targetId);
    const result = await this.blockRepo
      .createQueryBuilder()
      .delete()
      .where('"blockerId" = :blockerId', { blockerId })
      .andWhere(
        target
          ? '("blockedId" = :blockedId OR "targetId" = :targetId)'
          : '"targetId" = :targetId',
        { blockedId: target?.userId, targetId },
      )
      .execute();
    if (!result.affected)
      throw new NotFoundException("You haven't blocked them");
  }

  // The people the user has blocked, newest first, by the name they blocked
  async list(blockerId: string, query: Partial<IQuery>) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const [rows, count] = await this.blockRepo.findAndCount({
      where: { blockerId },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const data = await this.views(rows);
    const pages = Math.ceil(count / limit);
    return {
      status: 'success',
      message: 'Get All successful!',
      total: data.length,
      nextPage: page < pages ? page + 1 : null,
      prevPage: page > 1 ? page - 1 : null,
      count,
      pages,
      currentPage: page,
      data,
    };
  }

  // Whether either of two people has blocked the other
  async between(a: string | null | undefined, b: string | null | undefined) {
    if (!a || !b || a === b) return false;
    return this.blockRepo.exists({
      where: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    });
  }

  // For a listing page: a blocked person's listing answers like one that
  // doesn't exist
  hideFrom =
    (viewerId?: string) =>
    async <R extends { data: unknown }>(result: R): Promise<R> => {
      const listing = result.data as
        { userId?: string; ownerId?: string } | undefined;
      const ownerId = listing?.userId ?? listing?.ownerId;
      if (await this.between(viewerId, ownerId)) throw missing();
      return result;
    };

  // The person behind a user or store id, or null
  private async resolve(id: string): Promise<Target | null> {
    const user = await this.userRepo.findOne({
      where: { id, isActive: true },
      select: ['id'],
    });
    if (user) return { type: 'user', id, userId: user.id };
    const productStore = await this.productStoreRepo.findOne({
      where: { id },
      select: ['id', 'userId'],
    });
    if (productStore?.userId) {
      return { type: 'product-store', id, userId: productStore.userId };
    }
    const serviceStore = await this.serviceStoreRepo.findOne({
      where: { id },
      select: ['id', 'ownerId'],
    });
    if (serviceStore?.ownerId) {
      return { type: 'service-store', id, userId: serviceStore.ownerId };
    }
    return null;
  }

  private async view(row: UserBlock) {
    const [view] = await this.views([row]);
    return view;
  }

  // Each block with the current name and photo of what was blocked. A deleted
  // account or store still shows, with an empty name, so it can be unblocked
  private async views(rows: UserBlock[]) {
    const ids = (type: BlockTargetType) =>
      rows.filter((row) => row.targetType === type).map((row) => row.targetId);
    const [users, productStores, serviceStores] = await Promise.all([
      ids('user').length
        ? this.userRepo.find({
            where: { id: In(ids('user')) },
            select: ['id', 'firstName', 'lastName', 'photo'],
          })
        : [],
      ids('product-store').length
        ? this.productStoreRepo.find({
            where: { id: In(ids('product-store')) },
            select: ['id', 'name', 'logo'],
          })
        : [],
      ids('service-store').length
        ? this.serviceStoreRepo.find({
            where: { id: In(ids('service-store')) },
            select: ['id', 'name', 'logo'],
          })
        : [],
    ]);
    const shown = new Map<string, { name: string; photo: string | null }>();
    for (const user of users) {
      shown.set(user.id, {
        name: [user.firstName, user.lastName].filter(Boolean).join(' '),
        photo: user.photo ?? null,
      });
    }
    for (const store of [...productStores, ...serviceStores]) {
      shown.set(store.id, {
        name: store.name ?? '',
        photo: store.logo ?? null,
      });
    }
    return rows.map((row) => ({
      id: row.id,
      targetType: row.targetType,
      targetId: row.targetId,
      name: shown.get(row.targetId)?.name ?? '',
      photo: shown.get(row.targetId)?.photo ?? null,
      blockedAt: row.createdAt,
    }));
  }
}
