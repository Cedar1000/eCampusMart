import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Order } from './entities/order.entity';
import { OrderStatus } from './enums/order-status.enum';
import { ACCEPT_WITHIN_HOURS } from './order-delivery';
import { OrderGateway } from './order.gateway';

// Accepted orders past their expiresAt become expired, and so do pending ones
// the seller hasn't accepted by their acceptBy. Orders without an acceptBy, from
// before it was added, get the same time from when they were placed. Units are
// only taken on completion, so the products are left alone
@Injectable()
export class OrderExpirySweep {
  private readonly logger = new Logger(OrderExpirySweep.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,

    private readonly orderGateway: OrderGateway,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweep() {
    try {
      const expired = await this.orderRepo
        .createQueryBuilder()
        .update(Order)
        .set({ status: OrderStatus.EXPIRED, expiredAt: () => 'now()' })
        .where(
          `(status = :accepted AND "expiresAt" < now()) OR (status = :pending AND COALESCE("acceptBy", "createdAt" + interval '${ACCEPT_WITHIN_HOURS} hours') < now())`,
          { accepted: OrderStatus.ACCEPTED, pending: OrderStatus.PENDING },
        )
        .returning('*')
        .execute();

      const orders = expired.raw as Order[];

      if (orders.length) this.logger.log(`Expired ${orders.length} orders`);

      for (const order of orders) {
        await this.orderGateway.notify(order, 'expired');
      }
    } catch (error) {
      this.logger.error('Order expiry sweep failed', error as Error);
    }
  }
}
