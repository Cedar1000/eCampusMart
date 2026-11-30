import { IntersectionType, OmitType, PartialType } from '@nestjs/mapped-types';
import { UpdateDeliveryDurationDto } from 'src/common/delivery-duration/delivery-duration.dto';
import { CreateProductDto } from './create-product.dto';
import { IsNumber, IsOptional } from 'class-validator';

export class UpdateProductDto extends IntersectionType(
  PartialType(
    OmitType(CreateProductDto, [
      'deliveryDuration',
      'deliveryDurationUnit',
    ] as const),
  ),
  UpdateDeliveryDurationDto,
) {
  @IsOptional()
  @IsNumber()
  viewCount?: number;
}
