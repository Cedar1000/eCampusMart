import { NotFoundException } from '@nestjs/common';
import { Raw } from 'typeorm';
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
  moderationStatus: (typeof MODERATION_STATUSES)[number];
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
  moderationStatus?: (typeof MODERATION_STATUSES)[number];
  // Match nothing, for filters on data that doesn't exist yet
  nothing?: boolean;
  // Only listings with an open report
  reported?: boolean;
}

export interface ListingPage {
  count: number;
  rows: ListingRow[];
}

// The contract's ListingDetail.moderation: staff's last hide or removal
export interface ListingModeration {
  reason: string | null;
  by: { id: string; name: string } | null;
  at: Date | null;
}

type ModerationColumns = {
  moderationStatus?: string;
  moderationReason?: string | null;
  moderatedAt?: Date | null;
  moderatedById?: string | null;
  moderatedByName?: string | null;
};

// The moderated-by columns aren't selected by default (the app never gets
// them), so the admin detail asks for them
export const MODERATION_COLUMNS = [
  'id',
  'moderationStatus',
  'moderationReason',
  'moderatedAt',
  'moderatedById',
  'moderatedByName',
] as const;

export const moderationOf = (
  row: ModerationColumns | null,
): ListingModeration | null =>
  !row || !row.moderationStatus || row.moderationStatus === 'visible'
    ? null
    : {
        reason: row.moderationReason ?? null,
        by: row.moderatedById
          ? { id: row.moderatedById, name: row.moderatedByName ?? '' }
          : null,
        at: row.moderatedAt ?? null,
      };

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
  moderation: ListingModeration | null;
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

// Listings of this kind with an open report from a user (admin issue #18)
export const withOpenReports = (kind: ListingKind) =>
  Raw(
    (alias) =>
      `CAST(${alias} AS text) IN (SELECT CAST("targetId" AS text) FROM "report" WHERE "targetType" = 'listing' AND "listingKind" = :reportedKind AND "status" = 'open')`,
    { reportedKind: kind },
  );

export const listingAnyOf = (
  titleColumn: string,
  query: ListingQuery,
  kind: ListingKind,
) => [
  ...(query.nothing ? [[]] : []),
  ...(query.reported ? [[{ id: withOpenReports(kind) }]] : []),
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
