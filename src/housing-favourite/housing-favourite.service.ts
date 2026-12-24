import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';

import * as factory from 'utils/handlerFactory';
import IQuery from 'interfaces/query.Interface';

import { User } from 'src/auth/entities/user.entity';
import { RedisService } from 'src/redis/redis.service';
import { Housing } from 'src/housing/entities/housing.entity';
import {
  HOUSING_FAVOURITE_JOB,
  HOUSING_QUE,
} from 'src/housing/housing.constants';

import { CreateHousingFavouriteDto } from './dto/create-housing-favourite.dto';
import { HousingFavourite } from './entities/housing-favourite.entity';
import { notHiddenListing } from 'src/suspension/listing-visibility';

interface HousingFavJobData {
  userId: string;
  housingId: string;
}

@Injectable()
export class HousingFavouriteService {
  constructor(
    @InjectRepository(HousingFavourite)
    private readonly housingFavRepo: Repository<HousingFavourite>,

    @InjectRepository(Housing)
    private readonly housingRepo: Repository<Housing>,

    private readonly redisService: RedisService,

    @InjectQueue(HOUSING_QUE)
    private readonly housingFavQueue: Queue<HousingFavJobData>,
  ) {}

  async create(dto: CreateHousingFavouriteDto, user: User) {
    const { housingId } = dto;

    const check = await this.housingFavRepo.findOneBy({
      userId: user.id,
      housingId,
    });

    console.log({ check });

    if (check && housingId) {
      await this.redisService.sadd(`user:${user.id}:liked-housing`, housingId);

      return { status: 'success', message: 'create successful!', data: check };
    }

    const data = await factory.createOne(this.housingFavRepo, {
      ...dto,
      userId: user.id,
    });

    const favourite = data.data as HousingFavourite;

    const { housingId: favouriteHousingId, userId } = favourite;

    if (userId && favouriteHousingId) {
      await this.redisService.sadd(
        `user:${userId}:liked-housing`,
        favouriteHousingId,
      );
    }

    console.log('about to add housing fav to que...');

    await this.housingFavQueue.add(
      HOUSING_FAVOURITE_JOB,
      { housingId, userId: user.id },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    );

    return data;
  }

  // Favourites of a suspended or banned owner's listings are left out, and
  // those of someone the user has blocked or been blocked by
  async findAll(query: IQuery) {
    return await factory.getAll(this.housingFavRepo, query, {
      housingId: notHiddenListing(
        'housing',
        query.userId as string | undefined,
      ),
    });
  }

  async remove(housingId: string, user: User) {
    const result = await this.housingFavRepo.delete({
      userId: user.id,
      housingId,
    });

    if (!result.affected) {
      throw new NotFoundException('Favourite not found');
    }

    await this.redisService.srem(`user:${user.id}:liked-housing`, housingId);

    // Keep the count in sync on unlike too
    await this.housingFavQueue.add(
      HOUSING_FAVOURITE_JOB,
      { housingId, userId: user.id },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    );

    return { status: 'success', message: 'delete successful!' };
  }

  async calculateFavourite(data: { housingId: string; userId: string }) {
    const { housingId } = data;

    const favoriteCount = await this.housingFavRepo.countBy({ housingId });

    console.log({ houseFavoriteCount: favoriteCount });

    await this.housingRepo.update({ id: housingId }, { favoriteCount });
  }
}
