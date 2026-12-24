# Blocking

Users can block another user or store (admin issue #19; mobile issue
ECampusMart/eCampusMartMobile#53). The backend enforces it. The app can hide blocked chats and
listings too, for a smoother experience, but that isn't the check.

## How it works

- **A block is on the person.** Blocking a store blocks its owner, and blocking a person blocks
  all their stores. They can't get around it by messaging from another store or profile.
- **It works both ways.** Once either has blocked the other:
  - neither can message the other (`403 USER_BLOCKED`);
  - neither sees the other's listings: they're left out of product, service and housing lists and
    favourites, and their pages answer `404`;
  - neither can order the other's products, directly or by accepting an offer (`409`, "This
    product is no longer available").
- **What isn't affected:** existing chats stay in the inbox (hide them in the app if you like),
  orders already placed carry on, and profiles and store pages still open.

Unblocking undoes all of it.

## Block

`POST /blocks` with the Bearer token.

```json
{ "targetId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd" }
```

`targetId` is a user's id, or a product or service store's id: whatever the user is looking at,
on a profile or in a chat.

`201` for a new block:

```json
{
  "status": "success",
  "message": "Blocked",
  "data": {
    "id": "5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f",
    "targetType": "product-store",
    "targetId": "8c9d0e1f-2a3b-4c4d-8e5f-6a7b8c9d0e1f",
    "name": "Bola Gadgets",
    "photo": "https://res.cloudinary.com/…/logo.png",
    "blockedAt": "2026-12-24T09:30:00.000Z"
  }
}
```

`200` with the existing block when the person is already blocked, through any of their ids.

| Answer | When                                                      |
| ------ | --------------------------------------------------------- |
| `400`  | `targetId` isn't a UUID, or it's the user or their own store |
| `404`  | No user or store with that id, or a deleted account       |

## Unblock

`DELETE /blocks/:targetId`, with any of the person's ids (a user's or one of their stores'), or the
`targetId` from the block list. `200` `{ "status": "success", "message": "Unblocked", "data": null }`,
or `404` if they aren't blocked.

## The block list

`GET /blocks?page=1&limit=20`: the people the user has blocked, newest first, each as in the
`Block` answer above. `name` and `photo` are the current ones for what the user blocked (the store's
logo for a store). A deleted account still appears, with an empty name, so it can be unblocked.

The list has the usual paging fields (`count`, `pages`, `currentPage`, `nextPage`, `prevPage`).

## Messages

Sending a message, by socket (`new-message`) or `POST /chat`, to or from someone blocked either way
answers:

```json
{
  "statusCode": 403,
  "message": "You can't message this account",
  "error": "Forbidden",
  "code": "USER_BLOCKED"
}
```

Show "You can't message this account". For the person who did the block, offer to unblock.

## After a report

[REPORTS.md](REPORTS.md): after a report of a user or a message is sent, offer "Block". Send the
reported user's or store's id, or for a message its sender's (`senderId`).
