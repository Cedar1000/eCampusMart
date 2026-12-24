import { NotFoundException } from '@nestjs/common';
import { moderationNotice } from 'src/admin/listings/admin-listing-actions.service';
import {
  assertListingVisible,
  assertNotRemoved,
  isPubliclyVisible,
} from './listing-visibility';

describe('listing visibility', () => {
  const listing = (fields: object) => ({
    data: { userId: 'owner', ...fields },
  });

  it('shows a listing to everyone only when it is visible and its owner is active', () => {
    expect(
      isPubliclyVisible({ moderationStatus: 'visible', ownerSuspended: false }),
    ).toBe(true);
    expect(isPubliclyVisible({})).toBe(true);
    expect(isPubliclyVisible({ moderationStatus: 'hidden' })).toBe(false);
    expect(isPubliclyVisible({ moderationStatus: 'removed' })).toBe(false);
    expect(isPubliclyVisible({ ownerSuspended: true })).toBe(false);
  });

  it.each(['hidden', 'removed'])(
    'a %s listing is a 404 for others but not for its owner',
    (status) => {
      const result = listing({ moderationStatus: status });
      expect(() => assertListingVisible('someone-else')(result)).toThrow(
        NotFoundException,
      );
      expect(() => assertListingVisible(undefined)(result)).toThrow(
        NotFoundException,
      );
      expect(assertListingVisible('owner')(result)).toBe(result);
    },
  );

  it('finds the owner of a service through ownerId', () => {
    const service = { data: { ownerId: 'owner', moderationStatus: 'hidden' } };
    expect(assertListingVisible('owner')(service)).toBe(service);
  });

  it('refuses changes to a removed listing with LISTING_REMOVED', () => {
    expect(() =>
      assertNotRemoved({ moderationStatus: 'hidden' }),
    ).not.toThrow();
    let response: unknown;
    try {
      assertNotRemoved({ moderationStatus: 'removed' });
    } catch (error) {
      response = (error as { getResponse(): unknown }).getResponse();
    }
    expect(response).toMatchObject({
      statusCode: 403,
      code: 'LISTING_REMOVED',
    });
  });

  it("tells the seller what happened, with the moderator's reason", () => {
    expect(moderationNotice('hide', 'iPhone 12', 'Fake photos')).toEqual({
      title: 'Listing hidden',
      body: 'Your listing "iPhone 12" was hidden by eCampusMart: Fake photos',
    });
    expect(
      moderationNotice('remove', 'iPhone 12', 'Fake photos').body,
    ).toContain('removed by eCampusMart: Fake photos');
    expect(moderationNotice('unhide', 'iPhone 12', 'Fixed').body).toBe(
      'Your listing "iPhone 12" is visible to buyers again.',
    );
  });
});
