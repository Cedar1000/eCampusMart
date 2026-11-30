import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ListingCleanupService } from 'src/common/listing-cleanup/listing-cleanup.service';

import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';

import { Product } from './entities/product.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';

import * as factory from 'utils/handlerFactory';
import IQuery from 'interfaces/query.Interface';
import { ProductImage } from './entities/product-image.entity';
import { ProductViewService } from 'src/product-view/product-view.service';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import {
  Transaction,
  TransactionDescription,
  TransactionStatus,
  TransactionType,
} from 'src/transaction/entities/transaction.entity';
import generateReference from 'utils/generateReference';
import {
  NotificationService,
  formatNaira,
} from 'src/notification/notification.service';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { PRODUCT_FEE_PER_UNIT } from 'src/fees/fees.constants';

@Injectable()
export class ProductService {
  constructor(
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,

    @InjectRepository(ProductImage)
    private readonly productImageRepo: Repository<ProductImage>,

    private readonly productViewService: ProductViewService,

    private readonly dataSource: DataSource,

    private readonly listingCleanupService: ListingCleanupService,

    private readonly notificationService: NotificationService,
  ) {}

  async create(createProductDto: CreateProductDto) {
    const { images, ...productData } = createProductDto;
    const uploadAmount = this.getUploadAmount(productData.quantity);

    const reference = generateReference();

    const created = await this.dataSource.transaction(async (manager) => {
      if (productData.storeId) {
        Object.assign(
          productData,
          await this.getStoreDeliveryDuration(manager, productData.storeId),
        );
      }

      const wallet = await manager.findOne(Wallet, {
        where: { userId: productData.userId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!wallet) throw new NotFoundException('User does not have a wallet');

      const beforeBalance = Number(wallet.balance);

      if (beforeBalance < uploadAmount) {
        throw new ForbiddenException(
          'Insufficient wallet balance to upload product',
        );
      }

      const product = await manager.save(
        Product,
        manager.create(Product, productData),
      );

      if (images?.length) {
        const productImages = this.buildProductImages(images, product.id);
        await manager.save(ProductImage, productImages);
      }

      const afterBalance = beforeBalance - uploadAmount;

      wallet.balance = afterBalance;

      await manager.save(Wallet, wallet);

      await manager.save(
        Transaction,
        manager.create(Transaction, {
          walletId: wallet.id,
          amount: uploadAmount,
          type: TransactionType.DEBIT,
          status: TransactionStatus.SUCCESS,
          reference,
          description: TransactionDescription.PRODUCT_UPLOAD,
          currency: wallet.currency,
          beforeBalance,
          afterBalance,
          expiresAt: new Date(),
        }),
      );

      if (images) product.images = images;

      return {
        status: 'success',
        message: 'create successful!',
        data: product,
      };
    });

    // After the commit, so a refused upload doesn't leave a notification
    await this.notificationService.create({
      userId: created.data.userId,
      type: NotificationType.WALLET_DEBITED,
      title: 'Wallet debited',
      body: `${formatNaira(uploadAmount)} listing fee debited.`,
      data: {
        reference,
        amount: uploadAmount / 100,
        productId: created.data.id,
      },
    });

    return created;
  }

  async findAll(query: IQuery) {
    return await factory.getAll(this.productRepo, query);
  }

  async findOne(id: string, query: IQuery) {
    return await factory.getOne(this.productRepo, id, query);
  }

  async update(id: string, updateProductDto: UpdateProductDto) {
    const { images, ...productData } = updateProductDto;

    await this.applyStoreDeliveryDuration(id, productData);

    const data = await factory.updateOne(this.productRepo, id, productData);

    if (images?.length) {
      const previous = await this.productImageRepo.find({
        where: { productId: id },
        select: ['key'],
      });

      await this.productImageRepo.delete({ productId: id });
      await this.createProductImage(images, id);
      await this.listingCleanupService.deleteReplacedImages(
        previous.map(({ key }) => key),
        images,
      );
    }

    return data;
  }

  async remove(id: string) {
    const deleted = await this.listingCleanupService.deleteListings('product', {
      id,
    });

    if (!deleted) throw new NotFoundException('No resource with that ID');

    return { status: 'success', message: 'delete successful!' };
  }

  async createProductImage(images: ProductImage[], productId: string) {
    const productImages = this.buildProductImages(images, productId);

    return await this.productImageRepo.save(productImages);
  }

  private buildProductImages(images: ProductImage[], productId: string) {
    return images.map((image, index: number) => {
      const productImage = new ProductImage();
      productImage.productId = productId;
      productImage.url = image.url;
      productImage.key = image.key;

      productImage.isCoverImage = index === 0 ? true : false;

      return productImage;
    });
  }

  // A product takes the store's delivery duration when it joins the store and
  // keeps it, so later changes to the store only affect products added after
  private async applyStoreDeliveryDuration(
    id: string,
    productData: Omit<UpdateProductDto, 'images'>,
  ) {
    const { storeId, deliveryDuration, deliveryDurationUnit } = productData;

    if (
      storeId === undefined &&
      deliveryDuration === undefined &&
      deliveryDurationUnit === undefined
    ) {
      return;
    }

    const product = await this.productRepo.findOne({
      where: { id },
      select: ['id', 'storeId'],
    });

    if (!product) throw new NotFoundException('No resource with that ID');

    const newStoreId = storeId === undefined ? product.storeId : storeId;

    if (!newStoreId) return;

    if (newStoreId === product.storeId) {
      delete productData.deliveryDuration;
      delete productData.deliveryDurationUnit;
      return;
    }

    Object.assign(
      productData,
      await this.getStoreDeliveryDuration(this.productRepo.manager, newStoreId),
    );
  }

  private async getStoreDeliveryDuration(
    manager: EntityManager,
    storeId: string,
  ) {
    const store = await manager.findOne(ProductStore, {
      where: { id: storeId },
      select: ['id', 'deliveryDuration', 'deliveryDurationUnit'],
    });

    if (!store) throw new NotFoundException('Product store not found');

    const { deliveryDuration, deliveryDurationUnit } = store;

    if (!deliveryDuration || !deliveryDurationUnit) {
      throw new BadRequestException(
        'Set a delivery duration on your store before adding products to it',
      );
    }

    return { deliveryDuration, deliveryDurationUnit };
  }

  private getUploadAmount(quantity = 1) {
    const productQuantity = Number(quantity);

    if (!Number.isFinite(productQuantity) || productQuantity <= 0) {
      throw new BadRequestException('Product quantity must be greater than 0');
    }

    return productQuantity * PRODUCT_FEE_PER_UNIT;
  }

  async creatAndCalculateViews(data: { productId: string; userId: string }) {
    const viewCount = await this.productViewService.create(data);

    await this.update(data.productId, { viewCount });
  }
}
