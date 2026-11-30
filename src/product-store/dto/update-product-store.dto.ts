import { IntersectionType, OmitType, PartialType } from '@nestjs/mapped-types';
import { UpdateDeliveryDurationDto } from 'src/common/delivery-duration/delivery-duration.dto';
import { CreateProductStoreDto } from './create-product-store.dto';

export class UpdateProductStoreDto extends IntersectionType(
  PartialType(
    OmitType(CreateProductStoreDto, [
      'deliveryDuration',
      'deliveryDurationUnit',
    ] as const),
  ),
  UpdateDeliveryDurationDto,
) {}
