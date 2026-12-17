import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export const STORE_ADDRESS_MAX = 200;

// A store's address: optional free text, trimmed, at most 200 characters.
// null, "" or only spaces clears it (saved as null)
export const StoreAddress = () =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() || null : value,
    ),
    IsOptional(),
    IsString(),
    MaxLength(STORE_ADDRESS_MAX, {
      message: `address must be at most ${STORE_ADDRESS_MAX} characters`,
    }),
  );
