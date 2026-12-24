import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Raw } from 'typeorm';

// Who besides the owner sees a listing. Hidden from everyone else when:
// - its owner is suspended or banned (admin issue #13), or
// - staff hid or removed it (admin issue #14).
// The admin back office still sees everything

export type ModerationStatus = 'visible' | 'hidden' | 'removed';

// Where clause for public lists of products, services or housing
export const VISIBLE_LISTINGS = {
  ownerSuspended: false,
  moderationStatus: 'visible',
} as const;

type ListingTable = 'product' | 'service' | 'housing';

// The column holding the listing's owner (a user id) in each table
const OWNER_COLUMN: Record<ListingTable, string> = {
  product: 'userId',
  service: 'ownerId',
  housing: 'userId',
};

// The users the viewer has blocked or been blocked by (admin issue #19), as
// text ids. Blocking works both ways
export const blockedWithSql = (param: string) =>
  `SELECT CAST("blockedId" AS text) FROM "user_block" WHERE "blockerId" = :${param} UNION SELECT CAST("blockerId" AS text) FROM "user_block" WHERE "blockedId" = :${param}`;

// A favourite whose listing is hidden: `<column> NOT IN (hidden listing ids)`.
// Favourites keep only the listing's id, so this is a subquery. With the
// viewer, listings of people they've blocked or been blocked by are left out
// too
export const notHiddenListing = (table: ListingTable, viewerId?: string) =>
  Raw(
    (alias) =>
      `${alias} NOT IN (SELECT CAST("id" AS text) FROM "${table}" WHERE "ownerSuspended" = true OR "moderationStatus" <> 'visible'${
        viewerId
          ? ` OR "${OWNER_COLUMN[table]}" IN (${blockedWithSql('hiddenViewer')})`
          : ''
      })`,
    viewerId ? { hiddenViewer: viewerId } : {},
  );

// For public lists, on the listing's own id: leaves out listings of people the
// viewer has blocked or been blocked by. On the id, so it never replaces a
// ?userId= or ?storeId= filter
export const notFromBlocked = (table: ListingTable, viewerId: string) =>
  Raw(
    (alias) =>
      `${alias} NOT IN (SELECT "id" FROM "${table}" WHERE "${OWNER_COLUMN[table]}" IN (${blockedWithSql('blockViewer')}))`,
    { blockViewer: viewerId },
  );

// VISIBLE_LISTINGS for a signed-in viewer: also without blocked people's
export const visibleListingsFor = (table: ListingTable, viewerId?: string) =>
  viewerId
    ? { ...VISIBLE_LISTINGS, id: notFromBlocked(table, viewerId) }
    : VISIBLE_LISTINGS;

type Listing = {
  ownerSuspended?: boolean;
  moderationStatus?: ModerationStatus;
  userId?: string;
  ownerId?: string;
};

export const isPubliclyVisible = (listing: Listing) =>
  !listing.ownerSuspended &&
  (!listing.moderationStatus || listing.moderationStatus === 'visible');

// A listing page answers like one that doesn't exist for a hidden listing,
// except to its owner, who sees it with moderationStatus and moderationReason
// (the app's "listing removed" screen)
export const assertListingVisible =
  (viewerId?: string) =>
  <R extends { data: unknown }>(result: R): R => {
    const listing = result.data as Listing | undefined;
    if (!listing || isPubliclyVisible(listing)) return result;
    const ownerId = listing.userId ?? listing.ownerId;
    if (viewerId && ownerId === viewerId) return result;
    throw new NotFoundException('No resource with that ID');
  };

// A removed listing can't be changed, restocked or deleted by its owner
export const assertNotRemoved = (
  listing: Pick<Listing, 'moderationStatus'>,
) => {
  if (listing.moderationStatus === 'removed') {
    throw new ForbiddenException({
      statusCode: 403,
      message: "eCampusMart removed this listing, so it can't be changed",
      error: 'Forbidden',
      code: 'LISTING_REMOVED',
    });
  }
};
