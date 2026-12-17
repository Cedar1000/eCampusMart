import { IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';
import { DeliveryDurationDto } from 'src/common/delivery-duration/delivery-duration.dto';
import { StoreAddress } from 'src/common/store-address/store-address';

// Products uploaded to the store inherit its delivery duration
export class CreateProductStoreDto extends DeliveryDurationDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsNotEmpty()
  @IsUUID()
  categoryId?: string;

  @IsNotEmpty()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  campusId?: string;

  @StoreAddress()
  address?: string | null;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  logo?: string;

  @IsOptional()
  @IsString()
  logoKey?: string;

  @IsOptional()
  @IsString()
  banner?: string;

  @IsOptional()
  @IsString()
  bannerKey?: string;
}
