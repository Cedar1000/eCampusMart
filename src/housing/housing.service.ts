import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type IQuery from 'interfaces/query.Interface';
import * as factory from 'utils/handlerFactory';
import { DataSource, Repository } from 'typeorm';
import { CreateHousingDto } from './dto/create-housing.dto';
import { UpdateHousingDto } from './dto/update-housing.dto';
import { HousingImage } from './entities/housing-image.entity';
import { Housing } from './entities/housing.entity';
import { HousingViewService } from 'src/housing-view/housing-view.service';
import { ListingCleanupService } from 'src/common/listing-cleanup/listing-cleanup.service';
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
import { FeesService } from 'src/fees/fees.service';
import { toMediaColumns } from 'src/common/listing-media/listing-media';
import { assertNotRemoved } from 'src/suspension/listing-visibility';

@Injectable()
export class HousingService {
  constructor(
    @InjectRepository(Housing)
    private readonly housingRepo: Repository<Housing>,

    @InjectRepository(HousingImage)
    private readonly housingImageRepo: Repository<HousingImage>,

    private readonly housingViewService: HousingViewService,

    private readonly dataSource: DataSource,

    private readonly listingCleanupService: ListingCleanupService,

    private readonly notificationService: NotificationService,

    private readonly fees: FeesService,
  ) {}

  async create(createHousingDto: CreateHousingDto) {
    const { images, ...housingData } = createHousingDto;

    const reference = generateReference();
    // The current fee (admin issue #24), in kobo
    const listingFee = (await this.fees.current()).housingPerListing;

    const created = await this.dataSource.transaction(async (manager) => {
      const wallet = await manager.findOne(Wallet, {
        where: { userId: housingData.userId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!wallet) throw new NotFoundException('User does not have a wallet');

      const beforeBalance = Number(wallet.balance);

      if (beforeBalance < listingFee) {
        throw new ForbiddenException(
          'Insufficient wallet balance to upload housing',
        );
      }

      const housing = await manager.save(
        Housing,
        manager.create(Housing, housingData),
      );

      if (images?.length) {
        const housingImages = this.buildHousingImages(images, housing.id);
        await manager.save(HousingImage, housingImages);
      }

      const afterBalance = beforeBalance - listingFee;

      wallet.balance = afterBalance;

      await manager.save(Wallet, wallet);

      await manager.save(
        Transaction,
        manager.create(Transaction, {
          walletId: wallet.id,
          amount: listingFee,
          type: TransactionType.DEBIT,
          status: TransactionStatus.SUCCESS,
          reference,
          description: TransactionDescription.HOUSING_UPLOAD,
          currency: wallet.currency,
          beforeBalance,
          afterBalance,
          expiresAt: new Date(),
        }),
      );

      if (images) housing.images = this.buildHousingImages(images, housing.id);

      return {
        status: 'success',
        message: 'create successful!',
        data: housing,
      };
    });

    // After the commit, so a refused upload doesn't leave a notification
    await this.notificationService.create({
      userId: created.data.userId,
      type: NotificationType.WALLET_DEBITED,
      title: 'Wallet debited',
      body: `${formatNaira(listingFee)} listing fee debited.`,
      data: {
        reference,
        amount: listingFee / 100,
        housingId: created.data.id,
      },
    });

    return created;
  }

  // `where` and `anyOf` are passed to factory.getAll; the admin back office
  // uses them for conditions the query string can't express
  async findAll(
    query: Partial<IQuery>,
    where?: Record<string, unknown>,
    anyOf?: Record<string, unknown>[][],
  ) {
    return await factory.getAll(this.housingRepo, query, where, anyOf);
  }

  // An owner can't change, restock or delete a listing staff removed
  private async assertEditable(id: string) {
    const removed = await this.housingRepo.existsBy({
      id,
      moderationStatus: 'removed',
    });
    if (removed) assertNotRemoved({ moderationStatus: 'removed' });
  }

  async findOne(id: string, query: IQuery) {
    return await factory.getOne(this.housingRepo, id, query);
  }

  async update(id: string, updateHousingDto: UpdateHousingDto, userId: string) {
    await this.assertOwner(id, userId);
    await this.assertEditable(id);

    const { images, ...housingData } = updateHousingDto;

    const data = await factory.updateOne(this.housingRepo, id, housingData);

    if (images?.length) {
      const previous = await this.housingImageRepo.find({
        where: { housingId: id },
        select: ['key', 'type'],
      });

      await this.housingImageRepo.delete({ housingId: id });
      await this.createHousingImages(images, id);
      await this.listingCleanupService.deleteReplacedImages(previous, images);
    }

    const housing = data.data as Housing;

    if (images) housing.images = this.buildHousingImages(images, id);

    return { ...data, data: housing };
  }

  async remove(id: string, userId: string) {
    await this.assertOwner(id, userId);
    await this.assertEditable(id);

    await this.listingCleanupService.deleteListings('housing', { id });

    return { status: 'success', message: 'delete successful!' };
  }

  private async assertOwner(id: string, userId: string) {
    const housing = await this.housingRepo.findOne({
      where: { id },
      select: ['id', 'userId'],
    });

    if (!housing) throw new NotFoundException('No resource with that ID');

    if (housing.userId !== userId) {
      throw new ForbiddenException('You can only modify your own housing');
    }
  }

  async createHousingImages(images: HousingImage[], housingId: string) {
    const housingImages = this.buildHousingImages(images, housingId);

    return await this.housingImageRepo.save(housingImages);
  }

  private buildHousingImages(images: HousingImage[], housingId: string) {
    return images.map((image, index) => {
      return Object.assign(new HousingImage(), {
        housingId,
        ...toMediaColumns(image, index),
      });
    });
  }

  async creatAndCalculateViews(data: { housingId: string; userId: string }) {
    const viewCount = await this.housingViewService.create(data);

    await this.housingRepo.update({ id: data.housingId }, { viewCount });
  }
}
