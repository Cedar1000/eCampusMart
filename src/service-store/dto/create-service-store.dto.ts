import {
  IsUUID,
  IsObject,
  IsString,
  IsOptional,
  IsNotEmpty,
  IsNumber,
} from 'class-validator';

import type { ServiceAvailability } from '../entities/service-store.entity';
import { StoreAddress } from 'src/common/store-address/store-address';

export class CreateServiceStoreDto {
  @IsOptional()
  @IsUUID()
  ownerId: string;

  @IsNotEmpty()
  @IsUUID()
  categoryId: string;

  @IsOptional()
  @IsNumber()
  basePrice: number;

  @IsOptional()
  @IsUUID()
  campusId: string;

  @IsNotEmpty()
  @IsString()
  name: string;

  @StoreAddress()
  address?: string | null;

  @IsOptional()
  @IsString()
  description: string;

  @IsOptional()
  @IsString()
  logo: string;

  @IsOptional()
  @IsString()
  logoKey: string;

  @IsOptional()
  @IsString()
  banner: string;

  @IsOptional()
  @IsString()
  bannerKey: string;

  @IsNotEmpty()
  @IsObject()
  availability?: ServiceAvailability;
}
