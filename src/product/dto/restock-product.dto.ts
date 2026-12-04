import { IsInt, Max, Min } from 'class-validator';

// Units are capped so the fee always fits the transaction's amount column
export const MAX_RESTOCK_QUANTITY = 10_000;

export class RestockProductDto {
  @IsInt({ message: 'quantity must be a whole number' })
  @Min(1, { message: 'quantity must be at least 1' })
  @Max(MAX_RESTOCK_QUANTITY, {
    message: `quantity can't be more than ${MAX_RESTOCK_QUANTITY}`,
  })
  quantity: number;
}
