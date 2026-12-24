import { BlockService } from 'src/block/block.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as QRCode from 'qrcode';
import * as jwt from 'jsonwebtoken';
import { Repository } from 'typeorm';

import { Offer } from 'src/offer/entities/offer.entity';
import { Product } from 'src/product/entities/product.entity';
import { PendingReview } from 'src/review/entities/pending-review.entity';
import { ProductStatus } from 'src/product/enums/product-status.enum';

import IQuery from 'interfaces/query.Interface';
import { uploadToCloudinary } from 'utils/cloudinary';
import * as factory from 'utils/handlerFactory';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { Order, OrderParty } from './entities/order.entity';
import { OPEN_ORDER_STATUSES, OrderStatus } from './enums/order-status.enum';
import {
  getHandoverCode,
  HANDOVER_CODE_ATTEMPTS_PER_LOCK,
  HANDOVER_CODE_LOCK_MS,
  isHandoverCode,
  MAX_HANDOVER_CODE_ATTEMPTS,
} from './handover-code';
import { OrderGateway } from './order.gateway';
import {
  findDeliveryDuration,
  getAcceptBy,
  getDeliveryDeadline,
  getOrderDeliveryDuration,
} from './order-delivery';
import { takeStock } from './order-stock';

// One review each way: the buyer reviews the seller, the seller the buyer. On
// a store order the store is the seller's side, as with cancelledBy
export const pendingReviewsFor = (
  order: Pick<
    Order,
    'id' | 'buyerId' | 'sellerId' | 'isStoreOrder' | 'storeId' | 'productId'
  >,
): Partial<PendingReview>[] => {
  const isStore = !!(order.isStoreOrder && order.storeId);
  const sellerSide = isStore ? order.storeId : order.sellerId;
  const common = {
    orderId: order.id,
    productId: order.productId,
    buyerId: order.buyerId,
    sellerId: order.sellerId,
  };

  return [
    {
      ...common,
      senderId: order.buyerId,
      senderIsStore: false,
      receiverId: sellerSide,
      receiverIsStore: isStore,
    },
    {
      ...common,
      senderId: sellerSide,
      senderIsStore: isStore,
      receiverId: order.buyerId,
      receiverIsStore: false,
    },
  ];
};

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,

    private readonly orderGateway: OrderGateway,

    private readonly blocks: BlockService,
  ) {}

  // The seller, store and price come from the product, and the buyer is the
  // logged-in user. Placing an order leaves the product's stock alone: the
  // units are only taken when it's completed. An accepted offer sets the amount,
  // and the delivery duration if it has one (else it's the product's or store's).
  // The order is pending, with no expiresAt or QR, until the seller accepts it,
  // and expires if they haven't by acceptBy
  async create(
    createOrderDto: CreateOrderDto,
    buyerId: string,
    offer?: Pick<
      Offer,
      'id' | 'amount' | 'deliveryDuration' | 'deliveryDurationUnit'
    >,
  ) {
    const { productId, metadata, quantity = 1 } = createOrderDto;

    const product = await this.orderRepo.manager.findOne(Product, {
      where: { id: productId },
      select: [
        'id',
        'userId',
        'storeId',
        'isStoreProduct',
        'price',
        'quantity',
        'status',
        'deliveryDuration',
        'deliveryDurationUnit',
      ],
    });

    if (!product) throw new NotFoundException('Product not found');

    if (product.userId === buyerId) {
      throw new BadRequestException("You can't order your own product");
    }

    // Nor from someone they've blocked or been blocked by (admin issue #19),
    // by order or by accepting an offer. Answered like any unavailable product
    if (
      product.status !== ProductStatus.ACTIVE ||
      (await this.blocks.between(buyerId, product.userId))
    ) {
      throw new ConflictException('This product is no longer available');
    }

    if (product.quantity < quantity) {
      throw new ConflictException(
        `Only ${product.quantity} of this product left`,
      );
    }

    const duration = await findDeliveryDuration(
      this.orderRepo.manager,
      product,
      offer,
    );

    const created = await factory.createOne(this.orderRepo, {
      productId,
      buyerId,
      sellerId: product.userId,
      isStoreOrder: product.isStoreProduct,
      storeId: product.isStoreProduct ? product.storeId : undefined,
      offerId: offer?.id,
      quantity,
      // Offers are already kobo; product prices are naira per unit (numeric,
      // read as a string)
      amount:
        offer?.amount ?? Math.round(Number(product.price) * 100) * quantity,
      ...duration,
      acceptBy: getAcceptBy(new Date()),
      metadata,
    });

    const order = created.data as Order;

    await this.orderGateway.notify(order, 'placed', buyerId);

    return { ...created, data: { ...order, amount: order.amount / 100 } };
  }

  // Only the seller can accept, and only while it's pending. This starts the
  // delivery time: the order, its handover QR and its handover code all expire
  // at its end
  async accept(id: string, userId: string) {
    const order = await this.findPendingForSeller(id, userId, 'accept');

    const acceptedAt = new Date();

    // The hourly sweep may not have expired the order yet
    if (order.acceptBy && order.acceptBy <= acceptedAt) {
      throw new BadRequestException('The time to accept this order has passed');
    }

    const duration = await getOrderDeliveryDuration(
      this.orderRepo.manager,
      order,
    );
    const expiresAt = getDeliveryDeadline(duration, acceptedAt);

    // Made first, so if this fails the order stays pending and the seller can
    // try again
    const qrCode = await this.createHandoverQr(order, expiresAt);

    const answered = await this.answer(order, 'accepted', {
      status: OrderStatus.ACCEPTED,
      acceptedAt,
      ...duration,
      expiresAt,
      qrCode,
    });

    // Only the seller gets the code, like the QR, so it's not in the event
    // answer sends both sides
    return {
      ...answered,
      data: { ...answered.data, handoverCode: getHandoverCode(order.id) },
    };
  }

  // Only the seller can decline, and only while it's pending; after accepting
  // they can cancel instead. The product's stock was never taken
  async decline(id: string, userId: string) {
    const order = await this.findPendingForSeller(id, userId, 'decline');

    return await this.answer(order, 'declined', {
      status: OrderStatus.DECLINED,
      declinedAt: new Date(),
    });
  }

  private async findPendingForSeller(
    id: string,
    userId: string,
    action: 'accept' | 'decline',
  ) {
    const order = await this.orderRepo.findOne({ where: { id } });

    if (!order) throw new NotFoundException('No resource with that ID');

    if (order.sellerId !== userId) {
      throw new ForbiddenException(`Only the seller can ${action} this order`);
    }

    if (order.status !== OrderStatus.PENDING) {
      throw new BadRequestException(`This order is already ${order.status}`);
    }

    return order;
  }

  // Saves the seller's answer to a pending order, tells both sides and returns
  // the order in naira
  private async answer(
    order: Order,
    action: 'accepted' | 'declined',
    changes: Partial<Order>,
  ) {
    // Conditional, so an order cancelled or answered meanwhile isn't changed
    const answered = await this.orderRepo.manager
      .createQueryBuilder()
      .update(Order)
      .set(changes)
      .where('id = :id AND status = :pending', {
        id: order.id,
        pending: OrderStatus.PENDING,
      })
      .execute();

    if (!answered.affected) {
      throw new ConflictException('This order is no longer pending');
    }

    const data = { ...order, ...changes };

    // Both sides get this event, but only the seller may see the QR
    const { qrCode: _qrCode, ...sharedOrder } = data;
    await this.orderGateway.notify(sharedOrder, action, order.sellerId);

    return {
      status: 'success',
      message: 'update successful!',
      data: { ...data, amount: Number(data.amount) / 100 },
    };
  }

  // The seller shows this QR at handover and the buyer scans it to complete
  private async createHandoverQr(order: Order, expiresAt: Date) {
    try {
      const handoverToken = jwt.sign(
        {
          orderId: order.id,
          sellerId: order.sellerId,
          purpose: 'order-handover',
          exp: Math.floor(expiresAt.getTime() / 1000),
        },
        process.env.JWT_SECRET,
        { algorithm: 'HS256' },
      );

      const image = await QRCode.toDataURL(handoverToken, {
        width: 512,
        margin: 2,
      });

      return await uploadToCloudinary(image, 'orders', order.id);
    } catch (error) {
      this.logger.error(`QR code for order ${order.id} failed`, error);
      throw new ServiceUnavailableException(
        "Couldn't create the handover QR code, please try again",
      );
    }
  }

  // Leaves out the orders this side deleted (see remove). Only the seller gets
  // the QR and the handover code, the code while the order is accepted
  async findAll(query: IQuery, side: OrderParty, userId: string) {
    const result = await factory.getAll(
      this.orderRepo,
      query,
      side === 'seller'
        ? { sellerId: userId, hiddenBySeller: false }
        : { buyerId: userId, hiddenByBuyer: false },
    );

    if (side === 'buyer') {
      return {
        ...result,
        data: (result.data as Order[]).map(
          ({ qrCode: _qrCode, ...order }) => order,
        ),
      };
    }

    return {
      ...result,
      data: (result.data as Order[]).map((order) =>
        // `fields` can leave out either of these
        order.id && order.status === OrderStatus.ACCEPTED
          ? { ...order, handoverCode: getHandoverCode(order.id) }
          : order,
      ),
    };
  }

  findOne(id: number) {
    return `This action returns a #${id} order`;
  }

  // Only the order's buyer or seller can change it
  async update(id: string, updateOrderDto: UpdateOrderDto, userId: string) {
    const order = await this.orderRepo.findOne({
      where: { id },
      select: ['id', 'buyerId', 'sellerId'],
    });

    if (!order) throw new NotFoundException('No resource with that ID');

    if (order.buyerId !== userId && order.sellerId !== userId) {
      throw new ForbiddenException('This order is not yours');
    }

    if (updateOrderDto.status === OrderStatus.COMPLETED) {
      throw new BadRequestException(
        'Use the handover QR or code to complete this order',
      );
    }

    if (
      updateOrderDto.status === OrderStatus.ACCEPTED ||
      updateOrderDto.status === OrderStatus.DECLINED
    ) {
      throw new BadRequestException(
        'Use the accept or decline endpoint for this order',
      );
    }

    return await factory.updateOne(this.orderRepo, id, updateOrderDto);
  }

  // Cancelling leaves the product alone; completing takes the order's units
  // from its stock
  async cancel(id: string, userId: string) {
    return await this.close(id, userId, OrderStatus.CANCELLED);
  }

  async complete(id: string, userId: string, token: string) {
    let claims: jwt.JwtPayload;
    try {
      const verified = jwt.verify(token, process.env.JWT_SECRET, {
        algorithms: ['HS256'],
      });
      if (typeof verified === 'string') throw new Error('Invalid token claims');
      claims = verified;
    } catch {
      throw new BadRequestException('Invalid or expired handover token');
    }

    if (
      claims.purpose !== 'order-handover' ||
      claims.orderId !== id ||
      typeof claims.sellerId !== 'string'
    ) {
      throw new BadRequestException('Handover token does not match this order');
    }

    const order = await this.orderRepo.findOne({
      where: { id },
      select: ['id', 'sellerId', 'buyerId'],
    });
    if (!order) throw new NotFoundException('No resource with that ID');
    if (claims.sellerId !== order.sellerId) {
      throw new BadRequestException('Handover token does not match this order');
    }
    if (userId !== order.buyerId) {
      throw new ForbiddenException('Only the buyer can submit the handover QR');
    }

    return await this.close(id, userId, OrderStatus.COMPLETED);
  }

  // For when the seller sends a rider: the seller gives the rider the code, and
  // the rider gives it to the buyer, who enters it once they have the item.
  // Like the QR, only the buyer can submit it
  async completeWithCode(id: string, userId: string, code: string) {
    const order = await this.orderRepo.findOne({
      where: { id },
      select: [
        'id',
        'buyerId',
        'status',
        'expiresAt',
        'handoverCodeAttempts',
        'handoverCodeLockedUntil',
      ],
    });

    if (!order) throw new NotFoundException('No resource with that ID');

    if (userId !== order.buyerId) {
      throw new ForbiddenException(
        'Only the buyer can enter the handover code',
      );
    }

    if (order.status === OrderStatus.PENDING) {
      throw new BadRequestException(
        "The seller hasn't accepted this order yet",
      );
    }

    if (order.status !== OrderStatus.ACCEPTED) {
      throw new BadRequestException(`This order is already ${order.status}`);
    }

    // The hourly sweep may not have expired the order yet
    if (!order.expiresAt || order.expiresAt <= new Date()) {
      throw new BadRequestException('This handover code has expired');
    }

    await this.checkHandoverCode(order, code);

    return await this.close(id, userId, OrderStatus.COMPLETED);
  }

  private async checkHandoverCode(
    order: Pick<
      Order,
      'id' | 'handoverCodeAttempts' | 'handoverCodeLockedUntil'
    >,
    code: string,
  ) {
    const { id, handoverCodeAttempts: used } = order;
    const now = new Date();

    if (used >= MAX_HANDOVER_CODE_ATTEMPTS) throw this.handoverCodeLocked(null);

    if (order.handoverCodeLockedUntil && order.handoverCodeLockedUntil > now) {
      throw this.handoverCodeLocked(order.handoverCodeLockedUntil);
    }

    const attempts = used + 1;
    const isLast = attempts === MAX_HANDOVER_CODE_ATTEMPTS;
    const locks = attempts % HANDOVER_CODE_ATTEMPTS_PER_LOCK === 0;
    const lockedUntil =
      locks && !isLast ? new Date(now.getTime() + HANDOVER_CODE_LOCK_MS) : null;

    // Counted before the code is checked, and only if no other attempt has been
    // counted since, so codes sent at the same time can't get past the limit
    const counted = await this.orderRepo.update(
      { id, handoverCodeAttempts: used },
      { handoverCodeAttempts: attempts, handoverCodeLockedUntil: lockedUntil },
    );

    if (!counted.affected) {
      throw new ConflictException(
        'Another code is being checked, please try again',
      );
    }

    if (isHandoverCode(id, code)) {
      // So the right code can be retried if completing fails, e.g. on stock
      await this.orderRepo.update(id, {
        handoverCodeAttempts: used,
        handoverCodeLockedUntil: null,
      });
      return;
    }

    if (locks) throw this.handoverCodeLocked(lockedUntil);

    const left =
      HANDOVER_CODE_ATTEMPTS_PER_LOCK -
      (attempts % HANDOVER_CODE_ATTEMPTS_PER_LOCK);
    throw new BadRequestException(
      `Incorrect handover code. ${left} ${left === 1 ? 'attempt' : 'attempts'} left`,
    );
  }

  // The same details as a locked transaction PIN, or null ones once the code
  // can't be used again
  private handoverCodeLocked(lockedUntil: Date | null) {
    if (!lockedUntil) {
      return new ForbiddenException({
        message:
          "Too many incorrect codes. This order's code can't be used anymore, so scan the seller's QR.",
        lockedUntil: null,
        remainingSeconds: null,
      });
    }

    const remainingSeconds = Math.ceil(
      (lockedUntil.getTime() - Date.now()) / 1000,
    );
    const minutes = Math.max(1, Math.ceil(remainingSeconds / 60));

    return new ForbiddenException({
      message: `Too many incorrect codes. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, or scan the seller's QR.`,
      lockedUntil: lockedUntil.toISOString(),
      remainingSeconds,
    });
  }

  // Only the order's buyer or seller can close it. It can be cancelled while
  // it's pending or accepted, but only completed once it's accepted
  private async close(
    id: string,
    userId: string,
    status: OrderStatus.CANCELLED | OrderStatus.COMPLETED,
  ) {
    const closed = await this.orderRepo.manager.transaction(async (manager) => {
      const order = await manager.findOne(Order, { where: { id } });

      if (!order) throw new NotFoundException('No resource with that ID');

      if (order.buyerId !== userId && order.sellerId !== userId) {
        throw new ForbiddenException('This order is not yours');
      }

      if (
        status === OrderStatus.COMPLETED &&
        order.status === OrderStatus.PENDING
      ) {
        throw new BadRequestException(
          "The seller hasn't accepted this order yet",
        );
      }

      const now = new Date();
      const role: OrderParty = order.buyerId === userId ? 'buyer' : 'seller';
      const changes: Partial<Order> =
        status === OrderStatus.COMPLETED
          ? { status, completedAt: now }
          : {
              status,
              cancelledAt: now,
              cancelledByRole: role,
              cancelledBy:
                role === 'seller' && order.isStoreOrder && order.storeId
                  ? order.storeId
                  : userId,
            };

      // Conditional, so a cancel and a complete at once can't both go through
      const closed = await manager
        .createQueryBuilder()
        .update(Order)
        .set(changes)
        .where('id = :id AND status IN (:...from)', {
          id,
          from:
            status === OrderStatus.COMPLETED
              ? [OrderStatus.ACCEPTED]
              : OPEN_ORDER_STATUSES,
        })
        .execute();

      if (!closed.affected) {
        throw new BadRequestException(`This order is already ${order.status}`);
      }

      if (status === OrderStatus.COMPLETED) {
        await takeStock(manager, order.productId, order.quantity);
        await manager.insert(PendingReview, pendingReviewsFor(order));
      }

      return {
        status: 'success',
        message: 'update successful!',
        data: { ...order, ...changes },
      };
    });

    await this.orderGateway.notify(
      closed.data,
      status === OrderStatus.CANCELLED ? 'cancelled' : 'completed',
      userId,
    );

    // Saved in kobo; shown in naira like the other order responses
    return {
      ...closed,
      data: { ...closed.data, amount: Number(closed.data.amount) / 100 },
    };
  }

  // Hides an expired order from the caller's list; the other side still sees it
  async remove(id: string, userId: string) {
    const order = await this.orderRepo.findOne({
      where: { id },
      select: ['id', 'buyerId', 'sellerId', 'status'],
    });

    if (!order) throw new NotFoundException('No resource with that ID');

    if (order.buyerId !== userId && order.sellerId !== userId) {
      throw new ForbiddenException('This order is not yours');
    }

    if (order.status !== OrderStatus.EXPIRED) {
      throw new BadRequestException('Only an expired order can be deleted');
    }

    await this.orderRepo.update(
      id,
      order.sellerId === userId
        ? { hiddenBySeller: true }
        : { hiddenByBuyer: true },
    );
  }
}
