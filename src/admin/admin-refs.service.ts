import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { Campus } from 'src/campus/entities/campus.entity';
import { Product } from 'src/product/entities/product.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';

export interface CampusRef {
  id: string;
  name: string;
  abbreviation: string;
}

export interface UserRef {
  id: string;
  name: string;
  email?: string;
}

export interface PartyRef {
  type: 'user' | 'product-store' | 'service-store';
  id: string;
  name: string;
}

export const fullName = (user: Pick<User, 'firstName' | 'lastName'>) =>
  [user.firstName, user.lastName].filter(Boolean).join(' ').trim();

const unique = (ids: (string | null | undefined)[]) => [
  ...new Set(ids.filter((id): id is string => !!id)),
];

// Loads what a page of results points at (campuses, users, stores, products)
// in one query per kind, not one per row
@Injectable()
export class AdminRefsService {
  constructor(
    @InjectRepository(Campus) private readonly campusRepo: Repository<Campus>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(ProductStore)
    private readonly productStoreRepo: Repository<ProductStore>,
    @InjectRepository(ServiceStore)
    private readonly serviceStoreRepo: Repository<ServiceStore>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Wallet) private readonly walletRepo: Repository<Wallet>,
  ) {}

  async campuses(ids: (string | null | undefined)[]) {
    const wanted = unique(ids);
    const rows = wanted.length
      ? await this.campusRepo.find({
          where: { id: In(wanted) },
          select: ['id', 'name', 'abbreviation'],
        })
      : [];
    return new Map<string, CampusRef>(
      rows.map((campus) => [
        campus.id,
        { id: campus.id, name: campus.name, abbreviation: campus.abbreviation },
      ]),
    );
  }

  async users(ids: (string | null | undefined)[]) {
    const wanted = unique(ids);
    const rows = wanted.length
      ? await this.userRepo.find({
          where: { id: In(wanted) },
          select: ['id', 'firstName', 'lastName', 'email'],
        })
      : [];
    return new Map<string, UserRef>(
      rows.map((user) => [
        user.id,
        { id: user.id, name: fullName(user), email: user.email },
      ]),
    );
  }

  async productStores(ids: (string | null | undefined)[]) {
    const wanted = unique(ids);
    const rows = wanted.length
      ? await this.productStoreRepo.find({
          where: { id: In(wanted) },
          select: ['id', 'name'],
        })
      : [];
    return new Map(rows.map((store) => [store.id, store.name ?? '']));
  }

  async serviceStores(ids: (string | null | undefined)[]) {
    const wanted = unique(ids);
    const rows = wanted.length
      ? await this.serviceStoreRepo.find({
          where: { id: In(wanted) },
          select: ['id', 'name'],
        })
      : [];
    return new Map(rows.map((store) => [store.id, store.name ?? '']));
  }

  async products(ids: (string | null | undefined)[]) {
    const wanted = unique(ids);
    return wanted.length
      ? new Map(
          (
            await this.productRepo.find({
              where: { id: In(wanted) },
              select: ['id', 'name', 'campusId'],
            })
          ).map((product) => [product.id, product]),
        )
      : new Map<string, Product>();
  }

  // walletId -> userId
  async walletOwners(walletIds: (string | null | undefined)[]) {
    const wanted = unique(walletIds);
    const rows = wanted.length
      ? await this.walletRepo.find({
          where: { id: In(wanted) },
          select: ['id', 'userId'],
        })
      : [];
    return new Map(rows.map((wallet) => [wallet.id, wallet.userId]));
  }

  async walletIdsOf(userId: string) {
    const rows = await this.walletRepo.find({
      where: { userId },
      select: ['id'],
    });
    return rows.map((wallet) => wallet.id);
  }
}

// A user, or the store they acted through, as the contract's PartyRef. A
// deleted user or store still gets a ref, with an empty name
export const partyRef = (
  type: PartyRef['type'],
  id: string,
  names: Map<string, string>,
): PartyRef => ({ type, id, name: names.get(id) ?? '' });

export const userParty = (id: string, users: Map<string, UserRef>): PartyRef =>
  partyRef('user', id, new Map([[id, users.get(id)?.name ?? '']]));

export const userRef = (id: string, users: Map<string, UserRef>): UserRef =>
  users.get(id) ?? { id, name: '' };
