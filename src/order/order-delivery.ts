import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { DeliveryDurationUnit } from 'src/common/delivery-duration/delivery-duration';
import { Offer } from 'src/offer/entities/offer.entity';
import { Product } from 'src/product/entities/product.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { Order } from './entities/order.entity';

const HOUR_MS = 60 * 60 * 1000;

// How long the seller has to accept a new order before it expires
export const ACCEPT_WITHIN_HOURS = 48;

export const getAcceptBy = (placedAt: Date) =>
  new Date(placedAt.getTime() + ACCEPT_WITHIN_HOURS * HOUR_MS);

const UNIT_MS: Record<DeliveryDurationUnit, number> = {
  [DeliveryDurationUnit.HOURS]: HOUR_MS,
  [DeliveryDurationUnit.DAYS]: 24 * HOUR_MS,
};

// Durations saved before days were limited to 14 can be any length, and very
// long ones pass the last valid date
const MAX_DEADLINE = Date.UTC(9999, 11, 31);

interface DeliveryDuration {
  deliveryDuration: number;
  deliveryDurationUnit: DeliveryDurationUnit;
}

type MaybeDuration = {
  [K in keyof DeliveryDuration]?: DeliveryDuration[K] | null;
};

// Both fields, or null unless both are set
const durationOf = (source?: MaybeDuration | null): DeliveryDuration | null =>
  source?.deliveryDuration && source.deliveryDurationUnit
    ? {
        deliveryDuration: source.deliveryDuration,
        deliveryDurationUnit: source.deliveryDurationUnit,
      }
    : null;

// A new order's duration: the one on the offer it came from, if that has one,
// else the product's. Store products have their own copy of the store's
// duration; ones from before durations were added don't, so they use the
// store's current one. Null if none is set
export const findDeliveryDuration = async (
  manager: EntityManager,
  product: MaybeDuration & Pick<Product, 'storeId' | 'isStoreProduct'>,
  offer?: MaybeDuration | null,
) => {
  const duration = durationOf(offer) ?? durationOf(product);

  if (duration || !product.isStoreProduct) return duration;

  return durationOf(
    await manager.findOne(ProductStore, {
      where: { id: product.storeId },
      select: ['id', 'deliveryDuration', 'deliveryDurationUnit'],
    }),
  );
};

// The duration saved on the order when it was placed. Orders without one, from
// before it was saved or because none was set yet, look it up again
export const getOrderDeliveryDuration = async (
  manager: EntityManager,
  order: MaybeDuration & Pick<Order, 'productId' | 'offerId'>,
) => {
  const product = await manager.findOne(Product, {
    where: { id: order.productId },
    select: [
      'id',
      'storeId',
      'isStoreProduct',
      'deliveryDuration',
      'deliveryDurationUnit',
    ],
  });

  if (!product) throw new NotFoundException('Product not found');

  const saved = durationOf(order);
  if (saved) return saved;

  const offer = order.offerId
    ? await manager.findOne(Offer, {
        where: { id: order.offerId },
        select: ['id', 'deliveryDuration', 'deliveryDurationUnit'],
      })
    : null;

  const duration = await findDeliveryDuration(manager, product, offer);

  if (!duration) {
    throw new BadRequestException(
      `Set a delivery duration on your ${product.storeId ? 'store' : 'product'} before accepting this order`,
    );
  }

  return duration;
};

// When an order accepted at `acceptedAt` must be delivered by
export const getDeliveryDeadline = (
  { deliveryDuration, deliveryDurationUnit }: DeliveryDuration,
  acceptedAt: Date,
) =>
  new Date(
    Math.min(
      acceptedAt.getTime() + deliveryDuration * UNIT_MS[deliveryDurationUnit],
      MAX_DEADLINE,
    ),
  );
