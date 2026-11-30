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

// The largest value the integer column can hold
const MAX_DELIVERY_DURATION = 2147483647;

// Which durations are allowed depends on the unit sent with them
@ValidatorConstraint({ name: 'isDeliveryDuration' })
export class IsDeliveryDuration implements ValidatorConstraintInterface {
  validate(value: unknown, { object }: ValidationArguments) {
    if (typeof value !== 'number' || !Number.isInteger(value)) return false;

    if (this.isInHours(object)) return DELIVERY_DURATION_HOURS.includes(value);

    return value >= 1 && value <= MAX_DELIVERY_DURATION;
  }

  defaultMessage({ object }: ValidationArguments) {
    return this.isInHours(object)
      ? `deliveryDuration in hours must be one of: ${DELIVERY_DURATION_HOURS.join(', ')}`
      : 'deliveryDuration must be a whole number of at least 1';
  }

  private isInHours(object: object) {
    const { deliveryDurationUnit } = object as {
      deliveryDurationUnit?: DeliveryDurationUnit;
    };

    return deliveryDurationUnit === DeliveryDurationUnit.HOURS;
  }
}
