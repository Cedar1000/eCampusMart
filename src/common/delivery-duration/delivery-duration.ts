import {
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

export enum DeliveryDurationUnit {
  HOURS = 'hours',
  DAYS = 'days',
}

export const DELIVERY_DURATION_HOURS = [24, 48, 72];

export const MAX_DELIVERY_DURATION_DAYS = 14;

// Which durations are allowed depends on the unit sent with them
@ValidatorConstraint({ name: 'isDeliveryDuration' })
export class IsDeliveryDuration implements ValidatorConstraintInterface {
  validate(value: unknown, { object }: ValidationArguments) {
    if (typeof value !== 'number' || !Number.isInteger(value)) return false;

    if (this.isInHours(object)) return DELIVERY_DURATION_HOURS.includes(value);

    return value >= 1 && value <= MAX_DELIVERY_DURATION_DAYS;
  }

  defaultMessage({ object }: ValidationArguments) {
    return this.isInHours(object)
      ? `deliveryDuration in hours must be one of: ${DELIVERY_DURATION_HOURS.join(', ')}`
      : `deliveryDuration in days must be a whole number from 1 to ${MAX_DELIVERY_DURATION_DAYS}`;
  }

  private isInHours(object: object) {
    const { deliveryDurationUnit } = object as {
      deliveryDurationUnit?: DeliveryDurationUnit;
    };

    return deliveryDurationUnit === DeliveryDurationUnit.HOURS;
  }
}
