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
import { OrderGateway } from './order.gateway';
import {
  findDeliveryDuration,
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
  ) {}

  // The seller, store and price come from the product, and the buyer is the
  // logged-in user. Placing an order leaves the product's stock alone: the
  // units are only taken when it's completed. An accepted offer sets the amount,
  // and the delivery duration if it has one (else it's the product's or store's).
  // The order is pending, with no expiresAt or QR, until the seller accepts it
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

    if (product.status !== ProductStatus.ACTIVE) {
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
      metadata,
    });

    const order = created.data as Order;

    await this.orderGateway.notify(order, 'placed', buyerId);

    return { ...created, data: { ...order, amount: order.amount / 100 } };
  }

  // Only the seller can accept, and only while it's pending. This starts the
  // delivery time: the order and its handover QR both expire at its end
  async accept(id: string, userId: string) {
    const order = await this.orderRepo.findOne({ where: { id } });

    if (!order) throw new NotFoundException('No resource with that ID');

    if (order.sellerId !== userId) {
      throw new ForbiddenException('Only the seller can accept this order');
    }

    if (order.status !== OrderStatus.PENDING) {
      throw new BadRequestException(`This order is already ${order.status}`);
    }

    const acceptedAt = new Date();
    const duration = await getOrderDeliveryDuration(
      this.orderRepo.manager,
      order,
    );
    const expiresAt = getDeliveryDeadline(duration, acceptedAt);

    // Made first: an accepted order can't be completed without its QR, so if
    // this fails the order stays pending and the seller can try again
    const qrCode = await this.createHandoverQr(order, expiresAt);

    const changes = {
      status: OrderStatus.ACCEPTED,
      acceptedAt,
      ...duration,
      expiresAt,
      qrCode,
    };

    // Conditional, so an order cancelled meanwhile can't be accepted
    const accepted = await this.orderRepo.manager
      .createQueryBuilder()
      .update(Order)
      .set(changes)
      .where('id = :id AND status = :pending', {
        id,
        pending: OrderStatus.PENDING,
      })
      .execute();

    if (!accepted.affected) {
      throw new ConflictException('This order is no longer pending');
    }

    const data = { ...order, ...changes };

    // Both sides get this event, but only the seller may see the QR
    const { qrCode: _qrCode, ...sharedOrder } = data;
    await this.orderGateway.notify(sharedOrder, 'accepted', userId);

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
        process.env.JWT_SECRET as string,
        { algorithm: 'HS256' },
      );

      console.log({ handoverToken });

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

  // Leaves out the orders this side deleted (see remove)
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

    return result;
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
        'Use the handover QR to complete this order',
      );
    }

    if (updateOrderDto.status === OrderStatus.ACCEPTED) {
      throw new BadRequestException('Use the accept endpoint for this order');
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
      const verified = jwt.verify(token, process.env.JWT_SECRET as string, {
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
