import { Injectable } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { StaffRole } from '../entities/staff.entity';
import { AdminListingsService } from '../listings/admin-listings.service';
import { AdminOrdersService } from '../orders/admin-orders.service';
import { AdminStoresService } from '../stores/admin-stores.service';
import { AdminTransactionsService } from '../transactions/admin-transactions.service';
import { AdminUsersService } from '../users/admin-users.service';

export class SearchDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  q: string;
}

export const SEARCH_LIMIT = 5;

// Who sees which kind, as on the list endpoints (the contract's x-roles).
// Super-admins see everything
export const TRANSACTION_ROLES = [StaffRole.SUPPORT, StaffRole.FINANCE];
export const LISTING_ROLES = [StaffRole.SUPPORT, StaffRole.MODERATOR];

const allows = (roles: StaffRole[], role: StaffRole) =>
  role === StaffRole.SUPER_ADMIN || roles.includes(role);

// One search box across users, stores, orders, transactions and listings: the
// first few of each, through the same list services
@Injectable()
export class AdminSearchService {
  constructor(
    private readonly users: AdminUsersService,
    private readonly stores: AdminStoresService,
    private readonly listings: AdminListingsService,
    private readonly orders: AdminOrdersService,
    private readonly transactions: AdminTransactionsService,
  ) {}

  async search(q: string, role: StaffRole) {
    const query = { search: q, page: 1, limit: SEARCH_LIMIT };

    const [users, stores, orders, transactions, listings] = await Promise.all([
      this.users.list(query),
      this.stores.list(query),
      this.orders.list(query),
      allows(TRANSACTION_ROLES, role)
        ? this.transactions.list(query)
        : { data: [] },
      allows(LISTING_ROLES, role) ? this.listings.list(query) : { data: [] },
    ]);

    return {
      users: users.data,
      stores: stores.data,
      orders: orders.data,
      transactions: transactions.data,
      listings: listings.data,
    };
  }
}
