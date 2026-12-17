import { BadRequestException, ValidationPipe } from '@nestjs/common';

import { CreateProductStoreDto } from 'src/product-store/dto/create-product-store.dto';
import { UpdateProductStoreDto } from 'src/product-store/dto/update-product-store.dto';
import { CreateServiceStoreDto } from 'src/service-store/dto/create-service-store.dto';
import { UpdateServiceStoreDto } from 'src/service-store/dto/update-service-store.dto';

// Same options as the global pipe in main.ts
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const addressOf = async (metatype: new () => object, address: unknown) =>
  (
    (await pipe.transform({ address }, { type: 'body', metatype })) as {
      address?: unknown;
    }
  ).address;

describe.each([
  ['product store update', UpdateProductStoreDto],
  ['service store update', UpdateServiceStoreDto],
])('store address on %s', (_name, dto) => {
  it('is trimmed', async () => {
    await expect(addressOf(dto, '  12 Moremi Road, Akoka  ')).resolves.toBe(
      '12 Moremi Road, Akoka',
    );
  });

  it.each([null, '', '   '])('is cleared by %j', async (value) => {
    await expect(addressOf(dto, value)).resolves.toBeNull();
  });

  it('is at most 200 characters', async () => {
    await expect(addressOf(dto, 'a'.repeat(200))).resolves.toHaveLength(200);
    const error: unknown = await addressOf(dto, 'a'.repeat(201)).catch(
      (e: BadRequestException) => e,
    );
    expect(
      ((error as BadRequestException).getResponse() as { message: string[] })
        .message,
    ).toContain('address must be at most 200 characters');
  });

  it('must be text', async () => {
    await expect(addressOf(dto, 42)).rejects.toThrow(BadRequestException);
  });
});

// Creates take the same rule; checked on the property alone, since the other
// required fields aren't sent here
describe.each([
  ['product store create', CreateProductStoreDto],
  ['service store create', CreateServiceStoreDto],
])('store address on %s', (_name, dto) => {
  it('rejects more than 200 characters', async () => {
    const error: unknown = await pipe
      .transform({ address: 'a'.repeat(201) }, { type: 'body', metatype: dto })
      .catch((e: BadRequestException) => e);
    expect(
      ((error as BadRequestException).getResponse() as { message: string[] })
        .message,
    ).toContain('address must be at most 200 characters');
  });
});
