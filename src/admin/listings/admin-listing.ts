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

// Each kind's listing lookup, used by AdminListingsService
export interface ListingSource {
  readonly kind: ListingKind;
  find(query: ListingQuery): Promise<ListingPage>;
}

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

type ImageRow = { url?: string; isCoverImage?: boolean };

export const coverOf = (images: ImageRow[] | undefined) =>
  (images?.find((image) => image.isCoverImage) ?? images?.[0])?.url ?? null;
