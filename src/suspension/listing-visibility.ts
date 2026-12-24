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

// A favourite whose listing is hidden: `<column> NOT IN (hidden listing ids)`.
// Favourites keep only the listing's id, so this is a subquery
export const notHiddenListing = (table: 'product' | 'service' | 'housing') =>
  Raw(
    (alias) =>
      `${alias} NOT IN (SELECT CAST("id" AS text) FROM "${table}" WHERE "ownerSuspended" = true OR "moderationStatus" <> 'visible')`,
  );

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
