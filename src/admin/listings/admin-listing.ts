import { NotFoundException } from '@nestjs/common';
import { AdminSort, containing, idEquals, isUuid } from '../admin-query';

// What the three listing kinds (products, services, housing) share in the
// admin back office. Each kind has its own folder; /admin/listings combines them

export const LISTING_KINDS = ['product', 'service', 'housing'] as const;
export type ListingKind = (typeof LISTING_KINDS)[number];
export const MODERATION_STATUSES = ['visible', 'hidden', 'removed'] as const;

export const LISTING_SORTS = ['createdAt', 'priceKobo', 'title'] as const;
export type ListingSortKey = (typeof LISTING_SORTS)[number];

// One listing before its owner and campus are looked up
export interface ListingRow {
  kind: ListingKind;
  id: string;
  title: string;
  priceKobo: number;
  priceUnit: string | null;
  status: string;
  userId: string;
  storeId: string | null;
  campusId: string | null;
  coverImage: string | null;
  createdAt: Date;
}

export interface ListingQuery {
  // page and limit as passed to factory.getAll
  page: number;
  limit: number;
  sort: AdminSort<ListingSortKey>;
  campusId?: string;
  // The owner, directly or through their store
  userId?: string;
  storeId?: string;
  search?: string;
  // Match nothing, for filters on data that doesn't exist yet
  nothing?: boolean;
}

export interface ListingPage {
  count: number;
  rows: ListingRow[];
}

export interface ListingMedia {
  type: 'image' | 'video';
  url: string;
  thumbnail: string | null;
}

// One listing with what the detail page shows besides the summary
export interface ListingDetailRow extends ListingRow {
  description: string | null;
  category: string | null;
  condition: 'brand-new' | 'fairly-used' | null;
  quantity: number | null;
  media: ListingMedia[];
}

// Each kind's listing lookup, used by AdminListingsService
export interface ListingSource {
  readonly kind: ListingKind;
  find(query: ListingQuery): Promise<ListingPage>;
  // Null when there's no listing of this kind with that ID
  get(id: string): Promise<ListingDetailRow | null>;
}

// The app's findOne answers a missing ID with NotFoundException; here that's null
export const orNull = async <T>(lookup: Promise<{ data: unknown }>) => {
  try {
    return (await lookup).data as T;
  } catch (error) {
    if (error instanceof NotFoundException) return null;
    throw error;
  }
};

// The title column holds the search; a full ID matches too
export const titleOrId = (
  titleColumn: string,
  term: string,
): Record<string, unknown>[] => {
  const text = term.trim();
  return [
    { [titleColumn]: containing(text) },
    ...(isUuid(text) ? [{ id: idEquals(text) }] : []),
  ];
};

export const listingAnyOf = (titleColumn: string, query: ListingQuery) => [
  ...(query.nothing ? [[]] : []),
  ...(query.search?.trim() ? [titleOrId(titleColumn, query.search)] : []),
];

type ImageRow = {
  url?: string;
  isCoverImage?: boolean;
  type?: string | null;
  thumbnail?: string | null;
  createdAt?: Date;
};

// Photos and videos, the cover first, then in the order they were added
export const mediaOf = (images: ImageRow[] | undefined): ListingMedia[] =>
  [...(images ?? [])]
    .filter((image) => !!image.url)
    .sort(
      (a, b) =>
        Number(!!b.isCoverImage) - Number(!!a.isCoverImage) ||
        (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
    )
    .map((image) => ({
      type: image.type === 'video' ? 'video' : 'image',
      url: image.url as string,
      thumbnail: image.type === 'video' ? (image.thumbnail ?? null) : null,
    }));

export const coverOf = (images: ImageRow[] | undefined) =>
  (images?.find((image) => image.isCoverImage) ?? images?.[0])?.url ?? null;
