import { IsEnum, Validate, ValidateIf } from 'class-validator';

import { DeliveryDurationUnit, IsDeliveryDuration } from './delivery-duration';

export class DeliveryDurationDto {
  @Validate(IsDeliveryDuration)
  deliveryDuration?: number;

  @IsEnum(DeliveryDurationUnit)
  deliveryDurationUnit?: DeliveryDurationUnit;
}

const isChangingDuration = (dto: UpdateDeliveryDurationDto) =>
  dto.deliveryDuration !== undefined || dto.deliveryDurationUnit !== undefined;

// Optional, but sent together: changing only one could turn 5 days into 5 hours.
// PartialType can't do this, so leave these fields out of it.
export class UpdateDeliveryDurationDto {
  @ValidateIf(isChangingDuration)
  @Validate(IsDeliveryDuration)
  deliveryDuration?: number;

  @ValidateIf(isChangingDuration)
  @IsEnum(DeliveryDurationUnit)
  deliveryDurationUnit?: DeliveryDurationUnit;
}
