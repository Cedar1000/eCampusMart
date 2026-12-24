# Hidden and removed listings

eCampusMart staff can hide, unhide or remove a product, service or housing listing from the admin
back office (admin issue #14). This is what the mobile app sees.

## The fields

Every product, service and housing listing has:

| Field              | Meaning                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------- |
| `moderationStatus` | `visible` (the default), `hidden` or `removed`                                            |
| `moderationReason` | Why staff hid or removed it. Show it to the owner. `null` when `visible`                  |
| `moderatedAt`      | When staff hid or removed it, or `null`                                                   |

The staff member's name is never sent to the app.

## Who sees what

- **Everyone else:** a hidden or removed listing is gone. Public lists, searches and other people's
  favourites skip it, its page answers `404`, and it can't be ordered.
- **The owner:** still sees it in their own lists (`my-listings`, or a list filtered to their own
  listings or store) and can open its page. When `moderationStatus` is `hidden` or `removed`, show
  the "listing removed" screen with `moderationReason`.

## What the owner can do

- **Hidden:** the owner can still edit it, for example to fix what staff flagged. It stays hidden
  until staff unhide it; editing doesn't bring it back.
- **Removed:** it's removed for good, and the listing fee isn't refunded. The owner can't edit,
  restock or delete it. Those requests answer:

```
403 Forbidden
{
  "statusCode": 403,
  "message": "eCampusMart removed this listing, so it can't be changed",
  "error": "Forbidden",
  "code": "LISTING_REMOVED"
}
```

## Notification

Each decision sends the owner a `listing-moderated` push and saves a notification, with `kind`,
`listingId`, `action` (`hidden`, `unhidden` or `removed`) and `reason`. See
[NOTIFICATIONS.md](NOTIFICATIONS.md#listing-moderated).

A listing whose owner is suspended or banned is hidden in the same way; see
[ACCOUNT-SUSPENSION.md](ACCOUNT-SUSPENSION.md).
