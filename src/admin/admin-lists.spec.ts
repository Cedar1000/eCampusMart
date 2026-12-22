import { OrderStatus } from 'src/order/enums/order-status.enum';
import {
  TransactionDescription,
  TransactionStatus,
} from 'src/transaction/entities/transaction.entity';
import {
  compareBy,
  listEnvelope,
  mergedWindow,
  nairaToKobo,
  parseSort,
} from './admin-query';
import {
  isLate,
  lateAlternatives,
  orderNumber,
  orderSearch,
} from './orders/admin-orders.service';
import { transferStatusOf } from './transactions/admin-transactions.service';
import { userSearch } from './users/admin-users.service';
import type { Order } from 'src/order/entities/order.entity';

describe('admin list helpers', () => {
  it('parses the contract sort, newest first by default', () => {
    expect(parseSort(undefined, ['createdAt'])).toEqual({
      key: 'createdAt',
      descending: true,
    });
    expect(parseSort('amountKobo', ['createdAt', 'amountKobo'])).toEqual({
      key: 'amountKobo',
      descending: false,
    });
    expect(() => parseSort('-password', ['createdAt'])).toThrow(
      'sort must be one of: createdAt',
    );
  });

  it('builds the list envelope', () => {
    expect(listEnvelope(['a', 'b'], 45, 2, 20)).toEqual({
      status: 'success',
      message: 'OK',
      total: 2,
      count: 45,
      pages: 3,
      currentPage: 2,
      nextPage: 3,
      prevPage: 1,
      data: ['a', 'b'],
    });
  });

  it('caps how deep merged lists can page', () => {
    expect(mergedWindow(5, 100)).toBe(500);
    expect(() => mergedWindow(51, 100)).toThrow(/first 5000/);
  });

  it('sorts merged rows as Postgres does, nulls above every value', () => {
    const rows = [
      { id: 'b', at: 2 },
      { id: 'a', at: null },
      { id: 'c', at: 2 },
      { id: 'd', at: 1 },
    ];
    const up = [...rows].sort(compareBy((r) => r.at, false));
    expect(up.map((r) => r.id)).toEqual(['d', 'b', 'c', 'a']);
    const down = [...rows].sort(compareBy((r) => r.at, true));
    expect(down.map((r) => r.id)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('turns naira columns into kobo', () => {
    expect(nairaToKobo('1500.50')).toBe(150050);
    expect(nairaToKobo(null)).toBe(0);
  });
});

describe('admin order helpers', () => {
  const id = '3f6c2a8e-1b4d-4c1a-9a7e-2f1d6b8c9e01';

  it('derives the order number from the id', () => {
    expect(orderNumber(id)).toBe('ECM-3F6C2A8E');
  });

  it('searches by order number, id prefix or full id only', () => {
    expect(orderSearch('ECM-3F6C2A8E')).toHaveLength(1);
    expect(orderSearch('3f6c2a')).toHaveLength(1);
    expect(orderSearch(id)).toHaveLength(1);
    expect(orderSearch('ada')).toEqual([]);
    expect(orderSearch('3f6c')).toEqual([]);
  });

  it('knows a late order', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    const past = new Date('2026-12-22T11:00:00Z');
    const future = new Date('2026-12-22T13:00:00Z');
    const order = (status: OrderStatus, fields: Partial<Order>) =>
      ({ status, ...fields }) as Order;
    expect(isLate(order(OrderStatus.ACCEPTED, { expiresAt: past }), now)).toBe(
      true,
    );
    expect(
      isLate(order(OrderStatus.ACCEPTED, { expiresAt: future }), now),
    ).toBe(false);
    expect(isLate(order(OrderStatus.PENDING, { acceptBy: past }), now)).toBe(
      true,
    );
    expect(isLate(order(OrderStatus.COMPLETED, { expiresAt: past }), now)).toBe(
      false,
    );
  });

  it('combines the late filter with a status filter', () => {
    expect(lateAlternatives(true, undefined)).toHaveLength(2);
    expect(lateAlternatives(true, OrderStatus.ACCEPTED)).toEqual([
      expect.objectContaining({ status: OrderStatus.ACCEPTED }),
    ]);
    expect(lateAlternatives(true, OrderStatus.COMPLETED)).toEqual([]);
    expect(lateAlternatives(false, OrderStatus.COMPLETED)).toEqual([
      { status: OrderStatus.COMPLETED },
    ]);
    expect(lateAlternatives(false, undefined)).toHaveLength(3);
  });
});

describe('admin transaction and user helpers', () => {
  it('reads a withdrawal transfer status from the transaction', () => {
    expect(
      transferStatusOf({
        description: TransactionDescription.WITHDRAW,
        status: TransactionStatus.PENDING,
      }),
    ).toBe('pending');
    expect(
      transferStatusOf({
        description: TransactionDescription.FUND,
        status: TransactionStatus.SUCCESS,
      }),
    ).toBeNull();
  });

  it('adds phone and id matches only when the term looks like one', () => {
    expect(userSearch('ada')).toHaveLength(4);
    expect(userSearch('+234 803 123 4567')).toHaveLength(7);
    expect(userSearch('3f6c2a8e-1b4d-4c1a-9a7e-2f1d6b8c9e01')).toHaveLength(5);
  });
});
