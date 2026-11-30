import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Order } from './entities/order.entity';
import { OPEN_ORDER_STATUSES, OrderStatus } from './enums/order-status.enum';
import { OrderGateway } from './order.gateway';

// Accepted orders past their expiresAt become expired. Their units were never
// taken from the product, so it's left alone. New pending orders have no
// expiresAt, so they wait for the seller; ones placed when it was set at
// creation still expire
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
        .where('status IN (:...open) AND "expiresAt" < now()', {
          open: OPEN_ORDER_STATUSES,
        })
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
