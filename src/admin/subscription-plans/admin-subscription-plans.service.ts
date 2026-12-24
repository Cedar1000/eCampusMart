import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThan, Repository } from 'typeorm';
import { PAID_STATUSES } from 'src/service-store/store-visibility';
import { SubscriptionPlan } from 'src/subscription-plan/entities/subscription-plan.entity';
import { Subscription } from 'src/subscription/entities/subscription.entity';
import { listEnvelope, nairaToKobo } from '../admin-query';

// The store plans, for the "give a free plan" dialog (listSubscriptionPlans).
// There are few, so the list isn't paged
@Injectable()
export class AdminSubscriptionPlansService {
  constructor(
    @InjectRepository(SubscriptionPlan)
    private readonly planRepo: Repository<SubscriptionPlan>,
    @InjectRepository(Subscription)
    private readonly subscriptionRepo: Repository<Subscription>,
  ) {}

  async list() {
    const plans = await this.planRepo.find({ order: { amount: 'ASC' } });

    // Stores on each plan now, paid or given free
    const rows: { planId: string; stores: string }[] =
      await this.subscriptionRepo
        .createQueryBuilder('subscription')
        .select('subscription.planId', 'planId')
        .addSelect('COUNT(DISTINCT subscription.storeId)', 'stores')
        .where({ status: In(PAID_STATUSES), expiresAt: MoreThan(new Date()) })
        .groupBy('subscription.planId')
        .getRawMany();
    const active = new Map(rows.map((row) => [row.planId, Number(row.stores)]));

    const data = plans.map((plan) => ({
      id: plan.id,
      name: plan.name,
      type: plan.type,
      // Plans are priced in naira
      amountKobo: nairaToKobo(plan.amount),
      paystackId: plan.paystackId,
      activeStores: active.get(plan.id) ?? 0,
    }));
    return listEnvelope(data, data.length, 1, Math.max(data.length, 1));
  }
}
