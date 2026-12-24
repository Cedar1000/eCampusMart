import { NotFoundException } from '@nestjs/common';
import { Raw } from 'typeorm';

// A suspended or banned owner's listings are hidden from everyone else
// (admin issue #13). The admin back office still sees them

// Where clause for public lists of products, services or housing
export const VISIBLE_LISTINGS = { ownerSuspended: false } as const;

// A favourite whose listing is hidden: `<column> NOT IN (hidden listing ids)`.
// Favourites keep only the listing's id, so this is a subquery
export const notHiddenListing = (table: 'product' | 'service' | 'housing') =>
  Raw(
    (alias) =>
      `${alias} NOT IN (SELECT CAST("id" AS text) FROM "${table}" WHERE "ownerSuspended" = true)`,
  );

// A listing page for a hidden listing answers like one that doesn't exist
export const assertListingVisible = <
  T extends { ownerSuspended?: boolean },
>(result: {
  data: unknown;
}) => {
  if ((result.data as T | undefined)?.ownerSuspended) {
    throw new NotFoundException('No resource with that ID');
  }
  return result;
};
