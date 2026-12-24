import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import generateReference from 'utils/generateReference';
import { FeesService } from 'src/fees/fees.service';
import { NotificationType } from 'src/notification/entities/notification.entity';
import {
  NotificationService,
  formatNaira,
} from 'src/notification/notification.service';
import {
  Transaction,
  TransactionDescription,
  TransactionStatus,
  TransactionType,
} from 'src/transaction/entities/transaction.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { InjectRepository } from '@nestjs/typeorm';
import type IQuery from 'interfaces/query.Interface';
import * as factory from 'utils/handlerFactory';
import { Repository } from 'typeorm';
import { CreateServiceDto } from './dto/create-service.dto';
import { UpdateServiceDto } from './dto/update-service.dto';
import { Service } from './entities/service.entity';
import { ServiceStatus } from './enums/service-status.enum';
import { ServiceImage } from './entities/service-image.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { SERVICE_QUE, SERVICE_STORE_COUNT_JOB } from './service.constant';
import { ServiceViewService } from 'src/service-view/service-view.service';
import { ListingCleanupService } from 'src/common/listing-cleanup/listing-cleanup.service';
import { toMediaColumns } from 'src/common/listing-media/listing-media';
import {
  assertNotRemoved,
  visibleListingsFor,
} from 'src/suspension/listing-visibility';

interface ServiceStoreCountJobData {
  storeId: string;
}

@Injectable()
export class ServiceService {
  constructor(
    @InjectRepository(Service)
    private readonly serviceRepo: Repository<Service>,

    @InjectRepository(ServiceImage)
    private readonly serviceImageRepo: Repository<ServiceImage>,

    @InjectRepository(ServiceStore)
    private readonly serviceStoreRepo: Repository<ServiceStore>,

    @InjectQueue(SERVICE_QUE)
    private readonly serviceQueue: Queue<ServiceStoreCountJobData>,

    private readonly serviceViewService: ServiceViewService,

    private readonly listingCleanupService: ListingCleanupService,

    private readonly fees: FeesService,

    private readonly notificationService: NotificationService,
  ) {}

  async create(createServiceDto: CreateServiceDto) {
    const { images, ...rest } = createServiceDto;
    const serviceStore = await this.serviceStoreRepo.findOne({
      where: { id: rest.storeId },
      select: ['id', 'hasActiveSubscription'],
    });

    if (!serviceStore) throw new NotFoundException('Service store not found');

    // Services are covered by their store's plan, so free unless a
    // super-admin sets a fee (admin issue #24)
    const fee = (await this.fees.current()).servicePerListing;
    const data =
      fee > 0
        ? await this.createPaid(rest, serviceStore.hasActiveSubscription, fee)
        : await factory.createOne(this.serviceRepo, {
            ...rest,
            isActive: serviceStore.hasActiveSubscription,
          });

    const service = data.data as Service;

    if (images) {
      await this.createProductImage(images, service.id);
    }

    await this.queueStoreCount(serviceStore.id);

    return data;
  }

  // Takes the listing fee from the owner's wallet with the service, in one
  // transaction, as housing does
  private async createPaid(
    fields: Omit<CreateServiceDto, 'images'>,
    isActive: boolean,
    fee: number,
  ) {
    const reference = generateReference();
    const service = await this.serviceRepo.manager.transaction(
      async (manager) => {
        const wallet = await manager.findOne(Wallet, {
          where: { userId: fields.ownerId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!wallet) throw new NotFoundException('User does not have a wallet');

        const beforeBalance = Number(wallet.balance);
        if (beforeBalance < fee) {
          throw new ForbiddenException(
            'Insufficient wallet balance to list a service',
          );
        }

        const saved = await manager.save(
          manager.create(Service, { ...fields, isActive }),
        );
        wallet.balance = beforeBalance - fee;
        await manager.save(wallet);
        await manager.save(
          manager.create(Transaction, {
            walletId: wallet.id,
            amount: fee,
            type: TransactionType.DEBIT,
            status: TransactionStatus.SUCCESS,
            reference,
            description: TransactionDescription.SERVICE_UPLOAD,
            currency: wallet.currency,
            beforeBalance,
            afterBalance: beforeBalance - fee,
            expiresAt: new Date(),
          }),
        );
        return saved;
      },
    );

    // After the commit, so a refused listing doesn't leave a notification
    await this.notificationService.create({
      userId: fields.ownerId ?? '',
      type: NotificationType.WALLET_DEBITED,
      title: 'Wallet debited',
      body: `${formatNaira(fee)} listing fee debited.`,
      data: { reference, amount: fee / 100, serviceId: service.id },
    });

    return { status: 'success', message: 'create successful!', data: service };
  }

  // `where` and `anyOf` are passed to factory.getAll; the admin back office
  // uses them for conditions the query string can't express
  async findAll(
    query: Partial<IQuery>,
    where?: Record<string, unknown>,
    anyOf?: Record<string, unknown>[][],
  ) {
    return await factory.getAll(this.serviceRepo, query, where, anyOf);
  }

  // Buyers see listed, active services; sellers see all of their own, by owner or store
  async findListed(
    query: Partial<IQuery> & {
      ownerId?: string;
      storeId?: string;
      isActive?: boolean;
      status?: string;
    },
    userId: string,
  ) {
    const isOwnView =
      query.ownerId === userId ||
      (!!query.storeId &&
        (await this.serviceStoreRepo.exists({
          where: { id: query.storeId, ownerId: userId },
        })));

    if (!isOwnView) {
      query.isActive = true;
      query.status = ServiceStatus.ACTIVE;
    }

    // Others never see a suspended or banned owner's services, nor those of
    // someone they've blocked or been blocked by
    return await factory.getAll(
      this.serviceRepo,
      query,
      isOwnView ? {} : visibleListingsFor('service', userId),
    );
  }

  // An owner can't change, restock or delete a listing staff removed
  private async assertEditable(id: string) {
    const removed = await this.serviceRepo.existsBy({
      id,
      moderationStatus: 'removed',
    });
    if (removed) assertNotRemoved({ moderationStatus: 'removed' });
  }

  async findOne(id: string, query: IQuery) {
    return await factory.getOne(this.serviceRepo, id, query);
  }

  async update(id: string, updateServiceDto: UpdateServiceDto) {
    await this.assertEditable(id);
    const { images, ...serviceData } = updateServiceDto;

    const data = await factory.updateOne(this.serviceRepo, id, serviceData);

    if (images?.length) {
      const previous = await this.serviceImageRepo.find({
        where: { serviceId: id },
        select: ['key', 'type'],
      });

      await this.serviceImageRepo.delete({ serviceId: id });
      await this.createProductImage(images, id);
      await this.listingCleanupService.deleteReplacedImages(previous, images);
    }

    return data;
  }

  async remove(id: string) {
    const service = await this.serviceRepo.findOne({
      where: { id },
      select: ['id', 'storeId', 'moderationStatus'],
    });

    if (!service) throw new NotFoundException('No resource with that ID');
    assertNotRemoved(service);

    await this.listingCleanupService.deleteListings('service', { id });

    if (service.storeId) await this.queueStoreCount(service.storeId);

    return { status: 'success', message: 'delete successful!' };
  }

  // Recounts instead of incrementing, so retries or out-of-order jobs can't skew it
  async calculateStoreServicesCount({ storeId }: ServiceStoreCountJobData) {
    const servicesCount = await this.serviceRepo.countBy({ storeId });

    await this.serviceStoreRepo.update({ id: storeId }, { servicesCount });
  }

  private async queueStoreCount(storeId: string) {
    await this.serviceQueue.add(
      SERVICE_STORE_COUNT_JOB,
      { storeId },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    );
  }

  async createProductImage(images: ServiceImage[], serviceId: string) {
    const serviceImages = images.map((image, index: number) => {
      return Object.assign(new ServiceImage(), {
        serviceId,
        ...toMediaColumns(image, index),
      });
    });

    return await this.serviceImageRepo.save(serviceImages);
  }

  async calculateViews(data: { serviceId: string; userId: string }) {
    const viewCount = await this.serviceViewService.create(data);

    const { serviceId } = data;

    await this.serviceRepo.update({ id: serviceId }, { viewCount });
  }
}
