import { ValidationPipe } from '@nestjs/common';

import { CreateChatDto } from 'src/chat/dto/create-chat.dto';
import { CreateProductDto } from 'src/product/dto/create-product.dto';
import { UpdateProductDto } from 'src/product/dto/update-product.dto';
import { CreateProductStoreDto } from 'src/product-store/dto/create-product-store.dto';
import { UpdateProductStoreDto } from 'src/product-store/dto/update-product-store.dto';

// Same options as the global pipe in main.ts
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

const validate = (metatype: new () => object, value: object) =>
  pipe.transform(value, { type: 'body', metatype });

const id = '3253bb0e-8c0a-4376-aaa5-f2482d3e0b76';

const product = {
  name: 'iPhone 12',
  description: 'Clean',
  categoryId: id,
  price: 75000,
  images: [],
};

const store = { name: 'Phones', categoryId: id };

const offer = {
  senderId: id,
  receiverId: id,
  productId: id,
  type: 'offer',
  amount: 5000,
};

describe('delivery duration', () => {
  describe.each([
    ['creating a product', CreateProductDto, product],
    ['updating a product', UpdateProductDto, {}],
    ['creating a store', CreateProductStoreDto, store],
    ['updating a store', UpdateProductStoreDto, {}],
    ['sending an offer', CreateChatDto, offer],
  ])('when %s', (_, dto, body) => {
    it.each([
      [24, 'hours'],
      [48, 'hours'],
      [72, 'hours'],
      [1, 'days'],
      [5, 'days'],
      [14, 'days'],
    ])('accepts %s %s', async (deliveryDuration, deliveryDurationUnit) => {
      const duration = { deliveryDuration, deliveryDurationUnit };

      await expect(
        validate(dto, { ...body, ...duration }),
      ).resolves.toMatchObject(duration);
    });

    it.each([
      [5, 'hours'],
      [96, 'hours'],
      ['24', 'hours'],
      [1.5, 'days'],
      [0, 'days'],
      [-1, 'days'],
      [15, 'days'],
      [100, 'days'],
      [null, 'days'],
      [24, null],
      [2, 'weeks'],
      [24, undefined],
      [undefined, 'hours'],
    ])('rejects %s %s', async (deliveryDuration, deliveryDurationUnit) => {
      await expect(
        validate(dto, { ...body, deliveryDuration, deliveryDurationUnit }),
      ).rejects.toThrow();
    });
  });

  it('is required for a product outside a store', async () => {
    await expect(validate(CreateProductDto, product)).rejects.toThrow();
  });

  it('is not required for a store product', async () => {
    await expect(
      validate(CreateProductDto, { ...product, storeId: id }),
    ).resolves.toMatchObject({ storeId: id });
  });

  it('is required when creating a store', async () => {
    await expect(validate(CreateProductStoreDto, store)).rejects.toThrow();
  });

  it('is optional on updates, which keep their other rules', async () => {
    await expect(
      validate(UpdateProductDto, { name: 'IPHONE' }),
    ).resolves.toMatchObject({ name: 'iphone' });
    await expect(
      validate(UpdateProductStoreDto, { name: 'Laptops' }),
    ).resolves.toMatchObject({ name: 'Laptops' });
    await expect(
      validate(UpdateProductStoreDto, { name: 5 }),
    ).rejects.toThrow();
  });

  it('is optional on offers, which keep their other rules', async () => {
    await expect(validate(CreateChatDto, offer)).resolves.toMatchObject(offer);
    await expect(
      validate(CreateChatDto, { ...offer, amount: 0 }),
    ).rejects.toThrow();
  });
});
