# Closed stores and free plans from eCampusMart

Staff can close a store, extend a service store's free plan, or give a service store a free plan
from the admin back office (admin issue #15). This is what the mobile app sees.

## Closed stores

When staff close a store, all its listings are deleted (as deleting a store in the app does), and a
service store's plan is cancelled without a refund. The store itself is kept, closed:

| Field          | Meaning                                                    |
| -------------- | ---------------------------------------------------------- |
| `closedAt`     | When staff closed it, or `null` for an open store           |
| `closedReason` | Why. Show it to the owner. `null` for an open store        |

The staff member's name is never sent to the app.

- **Everyone else:** a closed store is gone. Store lists skip it and its page answers `404`.
- **The owner:** still gets it from `GET /product-stores/my-store` or `GET /service-stores/my-store`.
  When `closedAt` is set, show that eCampusMart closed it, with `closedReason`.
- **What the owner can't do:** edit or delete it, add listings to it, or (for a service store) take
  a plan or start its free plan. Those requests answer:

```
403 Forbidden
{
  "statusCode": 403,
  "message": "eCampusMart closed this store, so it can't be changed",
  "error": "Forbidden",
  "code": "STORE_CLOSED"
}
```

The owner can't open another store of the same kind either: a user has one of each, and the closed
one still counts. Reopening is a support matter.

## Free plan extended

Staff can add days to a service store's free plan while it's running. The days are added to its
current end date. `subscription.trialEndsAt` and `endsAt` from `my-store` show the new date, and the
"ends soon" reminders are sent again before it.

## A free plan given by eCampusMart

Staff can give a service store a plan for free until a date. Nothing is charged. If the store was
paying through Paystack, that plan is set not to renew; the time already paid for isn't lost.

`subscription` from `GET /service-stores/my-store` then shows the given plan:

- `isGranted: true`: given free by eCampusMart. Say so, rather than showing a price.
- `plan`: the plan given. `endsAt`: when it ends. `renews: false`.

When it ends, the store leaves Explore unless the owner subscribes again in the app.
