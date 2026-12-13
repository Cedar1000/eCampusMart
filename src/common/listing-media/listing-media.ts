import {
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

// A listing's photos and videos share the `images` array; the first item is
// the cover and must be a photo. Items without a type are photos, so
// photo-only requests work as before
export type ListingMediaType = 'image' | 'video';

export const MAX_LISTING_MEDIA = 6;
export const MAX_VIDEO_SECONDS = 60;

export interface ListingMediaInput {
  key?: string;
  url?: string;
  type?: unknown;
  duration?: unknown;
  thumbnail?: unknown;
}

export const LISTING_MEDIA_MESSAGES = {
  tooMany: `A listing can have at most ${MAX_LISTING_MEDIA} photos and videos.`,
  badType: "Each item's type must be image or video.",
  videoCover: 'The cover must be a photo.',
  videoDetails: 'Each video needs its duration and thumbnail.',
  tooLong: 'Videos can be at most 1 minute.',
} as const;

const isVideo = (item: ListingMediaInput) => item?.type === 'video';

// The first rule the items break, or null when they're fine
export const listingMediaError = (items: unknown): string | null => {
  if (!Array.isArray(items)) return null;

  const media = items as ListingMediaInput[];

  if (media.length > MAX_LISTING_MEDIA) return LISTING_MEDIA_MESSAGES.tooMany;

  if (
    media.some(
      (item) =>
        item?.type !== undefined &&
        item?.type !== 'image' &&
        item?.type !== 'video',
    )
  ) {
    return LISTING_MEDIA_MESSAGES.badType;
  }

  if (media[0] && isVideo(media[0])) return LISTING_MEDIA_MESSAGES.videoCover;

  const videos = media.filter(isVideo);

  if (
    videos.some(
      ({ duration, thumbnail }) =>
        typeof duration !== 'number' ||
        !Number.isInteger(duration) ||
        duration < 1 ||
        typeof thumbnail !== 'string' ||
        !thumbnail.trim(),
    )
  ) {
    return LISTING_MEDIA_MESSAGES.videoDetails;
  }

  if (videos.some(({ duration }) => (duration as number) > MAX_VIDEO_SECONDS)) {
    return LISTING_MEDIA_MESSAGES.tooLong;
  }

  return null;
};

// On a DTO's `images`, so the ValidationPipe answers 400 with the message
@ValidatorConstraint({ name: 'validListingMedia' })
export class ValidListingMedia implements ValidatorConstraintInterface {
  validate(items: unknown) {
    return listingMediaError(items) === null;
  }

  defaultMessage(args?: ValidationArguments) {
    return listingMediaError(args?.value) ?? 'Invalid photos and videos.';
  }
}

// The columns an item is saved with
export const toMediaColumns = (item: ListingMediaInput, index: number) => {
  const video = isVideo(item);

  return {
    url: item.url as string,
    key: item.key as string,
    isCoverImage: index === 0,
    type: video ? 'video' : 'image',
    duration: video ? (item.duration as number) : null,
    thumbnail: video ? (item.thumbnail as string) : null,
  };
};
