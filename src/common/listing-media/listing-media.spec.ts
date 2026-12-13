import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';

import { CreateHousingDto } from 'src/housing/dto/create-housing.dto';
import { CreateProductDto } from 'src/product/dto/create-product.dto';
import { UpdateProductDto } from 'src/product/dto/update-product.dto';
import { CreateServiceDto } from 'src/service/dto/create-service.dto';
import { UpdateServiceDto } from 'src/service/dto/update-service.dto';
import { ListingCleanupService } from 'src/common/listing-cleanup/listing-cleanup.service';
import {
  deleteCloudinaryImages,
  deleteCloudinaryMedia,
} from 'utils/cloudinary';
import {
  LISTING_MEDIA_MESSAGES as M,
  listingMediaError,
  toMediaColumns,
} from './listing-media';

jest.mock('cloudinary', () => ({
  v2: { config: jest.fn(), api: { delete_resources: jest.fn() } },
}));
const deleteResources = cloudinary.api.delete_resources as jest.Mock;

const photo = (n = 1) => ({
  key: `ECampusMart/p${n}`,
  url: `https://res.cloudinary.com/x/image/upload/v1/ECampusMart/p${n}.jpg`,
});
const video = (extra: object = {}) => ({
  key: 'ECampusMart/clip',
  url: 'https://res.cloudinary.com/x/video/upload/v1/ECampusMart/clip.mp4',
  type: 'video',
  duration: 42,
  thumbnail:
    'https://res.cloudinary.com/x/video/upload/v1/ECampusMart/clip.jpg',
  ...extra,
});

describe('listingMediaError', () => {
  it('accepts photos with no type, as the app sends them today', () => {
    expect(listingMediaError([photo(1), photo(2)])).toBeNull();
  });

  it('accepts a photo cover with a video, and ignores extra fields', () => {
    expect(
      listingMediaError([
        { ...photo(), type: 'image', id: 'x', isCoverImage: true },
        video(),
      ]),
    ).toBeNull();
  });

  it('accepts a video of exactly 60 seconds and 6 items in all', () => {
    expect(
      listingMediaError([
        photo(1),
        photo(2),
        photo(3),
        photo(4),
        photo(5),
        video({ duration: 60 }),
      ]),
    ).toBeNull();
  });

  it.each([
    ['a video cover', [video(), photo()], M.videoCover],
    ['a video over a minute', [photo(), video({ duration: 61 })], M.tooLong],
    [
      'a video with no duration',
      [photo(), video({ duration: undefined })],
      M.videoDetails,
    ],
    [
      'a video with a fractional duration',
      [photo(), video({ duration: 4.5 })],
      M.videoDetails,
    ],
    [
      'a video with no thumbnail',
      [photo(), video({ thumbnail: undefined })],
      M.videoDetails,
    ],
    [
      'more than 6 items',
      [1, 2, 3, 4, 5, 6, 7].map((n) => photo(n)),
      M.tooMany,
    ],
    ['an unknown type', [photo(), { ...photo(2), type: 'gif' }], M.badType],
  ])('rejects %s', (_name, items, message) => {
    expect(listingMediaError(items)).toBe(message);
  });
});

describe('toMediaColumns', () => {
  it('saves a photo as the cover, with no video fields', () => {
    expect(toMediaColumns({ ...photo(), duration: 9 }, 0)).toEqual({
      ...photo(),
      isCoverImage: true,
      type: 'image',
      duration: null,
      thumbnail: null,
    });
  });

  it('saves a video with its duration and thumbnail', () => {
    expect(toMediaColumns(video(), 1)).toMatchObject({
      isCoverImage: false,
      type: 'video',
      duration: 42,
      thumbnail: video().thumbnail,
    });
  });
});

describe('listing DTOs', () => {
  // Same options as the global pipe in main.ts
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const messagesFor = async (metatype: new () => object, value: object) => {
    try {
      await pipe.transform(value, { type: 'body', metatype });
      return [];
    } catch (error) {
      return (
        (error as BadRequestException).getResponse() as { message: string[] }
      ).message;
    }
  };

  it.each([
    ['product create', CreateProductDto],
    ['product update', UpdateProductDto],
    ['service create', CreateServiceDto],
    ['service update', UpdateServiceDto],
    ['housing create', CreateHousingDto],
  ])('400s a video cover on %s, with the message', async (_name, dto) => {
    const messages = await messagesFor(dto, { images: [video(), photo()] });
    expect(messages).toContain('The cover must be a photo.');
  });

  it('keeps photo-only product updates working', async () => {
    expect(
      await messagesFor(UpdateProductDto, {
        images: [{ ...photo(), id: 'old-row', isCoverImage: true }],
      }),
    ).toEqual([]);
  });

  it('passes a photo cover with a video on product update', async () => {
    expect(
      await messagesFor(UpdateProductDto, { images: [photo(), video()] }),
    ).toEqual([]);
  });
});

describe('Cloudinary deletes', () => {
  beforeEach(() => deleteResources.mockReset());

  it('deletes videos as videos and photos as images', async () => {
    await deleteCloudinaryMedia([
      { key: 'p1', type: 'image' },
      { key: 'clip', type: 'video' },
      { key: 'p2' },
    ]);

    expect(deleteResources).toHaveBeenCalledWith(['p1', 'p2'], {
      resource_type: 'image',
    });
    expect(deleteResources).toHaveBeenCalledWith(['clip'], {
      resource_type: 'video',
    });
  });

  it('keeps deleteCloudinaryImages for photos', async () => {
    await deleteCloudinaryImages(['logo']);

    expect(deleteResources).toHaveBeenCalledTimes(1);
    expect(deleteResources).toHaveBeenCalledWith(['logo'], {
      resource_type: 'image',
    });
  });

  it('deletes a video an edit dropped, as a video', async () => {
    const cleanup = new ListingCleanupService({} as never);

    await cleanup.deleteReplacedImages(
      [
        { key: 'p1', type: 'image' },
        { key: 'clip', type: 'video' },
      ],
      [{ key: 'p1' }],
    );

    expect(deleteResources).toHaveBeenCalledTimes(1);
    expect(deleteResources).toHaveBeenCalledWith(['clip'], {
      resource_type: 'video',
    });
  });

  it('deletes a listing’s video as a video, and store logos as images', async () => {
    const manager = {
      find: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'prod-1' }])
        .mockResolvedValueOnce([
          { key: 'p1', type: 'image' },
          { key: 'clip', type: 'video' },
        ]),
      delete: jest.fn(),
    };
    const cleanup = new ListingCleanupService({
      transaction: (fn: (m: typeof manager) => unknown) => fn(manager),
    } as never);

    await cleanup.deleteListings('product', { id: 'prod-1' }, () =>
      Promise.resolve(['store-logo']),
    );

    expect(deleteResources).toHaveBeenCalledWith(['p1', 'store-logo'], {
      resource_type: 'image',
    });
    expect(deleteResources).toHaveBeenCalledWith(['clip'], {
      resource_type: 'video',
    });
  });
});
