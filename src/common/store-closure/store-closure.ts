import { ForbiddenException } from '@nestjs/common';

// A store staff closed (admin issue #15) can't be changed by its owner:
// no new listings, edits, deletion or subscriptions
export const assertStoreOpen = (
  store: { closedAt?: Date | null } | null | undefined,
) => {
  if (store?.closedAt) {
    throw new ForbiddenException({
      statusCode: 403,
      message: "eCampusMart closed this store, so it can't be changed",
      error: 'Forbidden',
      code: 'STORE_CLOSED',
    });
  }
};
