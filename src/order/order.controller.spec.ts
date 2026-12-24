import { BlockService } from 'src/block/block.service';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { OrderController } from './order.controller';
import { OrderService } from './order.service';
import { OrderGateway } from './order.gateway';
import { OrderRatingService } from './order-rating.service';
import { Order } from './entities/order.entity';
import { Product } from 'src/product/entities/product.entity';
import { User } from 'src/auth/entities/user.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';

describe('OrderController', () => {
  let controller: OrderController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [
        OrderService,
        { provide: getRepositoryToken(Order), useValue: {} },
        { provide: OrderGateway, useValue: {} },
        { provide: BlockService, useValue: {} },
        { provide: OrderRatingService, useValue: {} },
        { provide: getRepositoryToken(Product), useValue: {} },
        { provide: getRepositoryToken(User), useValue: {} },
        { provide: getRepositoryToken(ProductStore), useValue: {} },
      ],
    }).compile();

    controller = module.get<OrderController>(OrderController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('completes with the code only when no token is sent', async () => {
    const service = { complete: jest.fn(), completeWithCode: jest.fn() };
    const orders = new OrderController(service as never, {} as never);
    const buyer = { id: 'buyer-1' } as User;
    const seller = { id: 'seller-1' } as User;

    await orders.complete('order-1', { code: '482913' }, seller);
    expect(service.completeWithCode).toHaveBeenCalledWith(
      'order-1',
      'seller-1',
      '482913',
    );
    expect(service.complete).not.toHaveBeenCalled();

    await orders.complete('order-1', { token: 'qr', code: '482913' }, buyer);
    expect(service.complete).toHaveBeenCalledWith('order-1', 'buyer-1', 'qr');
    expect(service.completeWithCode).toHaveBeenCalledTimes(1);
  });
});
