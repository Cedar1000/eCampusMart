# Notifications

The server tells users about events in three ways:

- **Push:** through Expo's push service. Chat pushes only go to users who are offline. Every other push goes out whether the user is online or not; while the app is open, show those as a banner.
- **Saved notifications:** rows for the Notifications screen, kept for later, including ones that arrived while the app was closed.
- **Socket:** each saved notification is also sent as a `notification` event to a user who is connected.

## Contents

- [Saving a token](#saving-a-token)
- [Removing a token](#removing-a-token)
- [What a push looks like](#what-a-push-looks-like)
- [Push types](#push-types)
- [The Notifications screen](#the-notifications-screen)
- [Rating an order](#rating-an-order)
- [Reviews](#reviews)

## Saving a token

`POST /notifications/push-tokens` (Bearer)

```json
{
  "token": "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
  "platform": "android",
  "drawsChatPushes": true
}
```

- `token` must be an Expo push token (`ExponentPushToken[…]`), and `platform` is `ios` or `android`. Anything else gets a `400`.
- `drawsChatPushes` is optional, `false` by default. Send `true` from an Android app that shows chat notifications itself: its chat pushes then come as data only (see [Data-only chat pushes](#data-only-chat-pushes)). It has no effect on iOS or on other push types.
- Send it after every sign-in and whenever the token changes.
- **Response:** `201` for a token the server didn't have, `200` for one it did. No body.
- **Several phones:** a user can have any number of tokens.
- **Shared phones:** a token belongs to one user at a time. If someone else was signed in on the phone, the token moves to the user who just sent it.

## Removing a token

`DELETE /notifications/push-tokens` (Bearer)

```json
{ "token": "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]" }
```

- Send it on sign-out, so the next person on the phone doesn't get this user's pushes.
- **Response:** always `204`, including for a token that's already gone.
- Only removes the signed-in user's own token.

Tokens of phones that uninstalled the app are removed by the server when Expo reports them as `DeviceNotRegistered`.

## What a push looks like

```json
{
  "to": "ExponentPushToken[…]",
  "title": "Grace Drinks",
  "body": "Is this still available?",
  "sound": "default",
  "channelId": "default",
  "richContent": { "image": "https://…" },
  "mutableContent": true,
  "data": {
    "type": "chat-message",
    "conversationId": "…",
    "receiverId": "…",
    "messageId": "…",
    "sender": {
      "id": "…",
      "type": "user",
      "name": "Grace Drinks",
      "photo": "https://…"
    }
  }
}
```

Read `data.type` to decide which screen to open, then use the other `data` fields to open the right item.

### Data-only chat pushes

An Android token saved with `"drawsChatPushes": true` gets `chat-message` pushes as data only, so the phone doesn't show them and the app draws the notification itself:

```json
{
  "to": "ExponentPushToken[…]",
  "priority": "high",
  "contentAvailable": true,
  "data": {
    "type": "chat-message",
    "conversationId": "…",
    "receiverId": "…",
    "messageId": "…",
    "text": "Is this still available?",
    "sender": {
      "id": "…",
      "type": "user",
      "name": "Grace Drinks",
      "photo": "https://…"
    }
  }
}
```

- `title`, `body`, `sound`, `channelId`, `richContent` and `mutableContent` are left out.
- `data.text` is what `body` would have been: the message trimmed to 150 characters, or "Made an offer: ₦5,000" for an offer without a note. Show it as the notification's text. It's only on data-only pushes.
- The rest of `data` is the same as in a normal chat push: the sender's name and photo are in `data.sender`.
- `priority` is `high` so Android delivers it straight away, even while the app is in the background, and `contentAvailable` is `true`.
- Every other push type, and every iPhone, still gets the full push above.

## Push types

Ids are UUIDs and amounts are in naira.

### `chat-message`

Sent when a `new-message` is saved and the receiver isn't connected, so the message's status stays `sent`. Nobody who's online gets one.

| Field            | Meaning                                                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conversationId` | The chat to open                                                                                                                                                                                                        |
| `receiverId`     | Who the message was sent to: the user, or the store when it was sent to a store. A store's messages go to the store's owner.                                                                                            |
| `messageId`      | The message                                                                                                                                                                                                             |
| `sender`         | Who sent it: `{ id, type, name, photo }`, the same as `sender` on the `new-message` event. `type` is `user`, `product-store` or `service-store`, and a store's `photo` is its logo. `photo` is `null` when there's none |

- **`title`:** the sender's name, or the store's name when sent as a store.
- **Photo:** the push carries `"richContent": { "image": "<photo URL>" }` and `"mutableContent": true`. The image is the sender's profile photo, or the store's logo when sent as a store. Both are left out when there's no photo. On iOS the image shows only if the app has a Notification Service Extension to download it; without one the push still arrives, just without the picture. The same URL is in `data.sender.photo`.
- **`body`:** the message `content`, trimmed to 150 characters. An offer sent without a note reads "Made an offer: ₦5,000".

**Opens:** the chat `conversationId`, acting as `receiverId`.

### `order-updated`

An order was placed, accepted, declined, cancelled, completed or expired. It goes to the buyer and the seller, except whoever made the change; an expiry goes to both. It's the same moment as the `order-updated` socket event.

| Field             | Meaning                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `orderId`         | The order                                                                                    |
| `action`          | `placed`, `accepted`, `declined`, `cancelled`, `completed` or `expired`                                              |
| `cancelledBy`     | Only for `cancelled`: who cancelled, a user id or (for a store order's owner) the store's id |
| `cancelledByRole` | Only for `cancelled`: `buyer` or `seller`                                                    |

**Example:** title "New order", body "Ada Obi ordered 2 × iphone 12". A cancellation names who did it: "Gadget Hub cancelled the order for iphone 12".

**Opens:** the order `orderId` (the seller's or buyer's Orders).

### `offer-updated`

An offer was accepted, declined, withdrawn by the seller, or found expired. It goes to the side that didn't make the change. A store's offers go to the store's owner.

| Field            | Meaning                                                                           |
| ---------------- | --------------------------------------------------------------------------------- |
| `offerId`        | The offer; find the chat message whose `offerId` matches                          |
| `status`         | `accepted`, `rejected`, `cancelled` or `expired`                                  |
| `conversationId` | The chat the offer was sent in. `null` only if the offer's message can't be found |

**Example:** title "Offer accepted", body "Your ₦5,000 offer for iphone 12 was accepted".

**Opens:** the chat `conversationId`. The `offer-updated` socket event carries the same `conversationId`, next to `offer`.

### `wallet-funded`

A top-up was credited to the user's wallet. It's sent once per top-up.

| Field       | Meaning                    |
| ----------- | -------------------------- |
| `reference` | The top-up's reference     |
| `amount`    | The amount added, in naira |

**Opens:** the wallet.

### `wallet-withdrawal-success`

A withdrawal to the user's bank account went through. Sent once, when Paystack confirms a transfer that wasn't already `success` when it started.

| Field       | Meaning                          |
| ----------- | -------------------------------- |
| `reference` | The withdrawal's reference       |
| `amount`    | The amount withdrawn, in naira   |

**Example:** title "Withdrawal successful", body "₦5,000 was sent to your bank account".

**Opens:** the withdrawal's transaction.

### `wallet-withdrawal-failed`

A withdrawal didn't reach the bank, or the bank sent it back after it had succeeded. The money is already back in the wallet, and the transaction's `status` is `failed`.

| Field       | Meaning                                                   |
| ----------- | --------------------------------------------------------- |
| `reference` | The withdrawal's reference                                |
| `amount`    | The amount returned to the wallet, in naira               |
| `reversed`  | `true` when the bank returned it after a success          |

**Example:** title "Withdrawal failed", body "₦5,000 couldn't be sent to your bank, so it's back in your wallet".

**Opens:** the withdrawal's transaction.

### `transfer-received`

Another user sent money to this user's wallet with `POST /wallet/transfer`. It's sent once per transfer, only after the money has moved.

| Field        | Meaning                                                  |
| ------------ | -------------------------------------------------------- |
| `reference`  | The reference of the credit in the recipient's wallet    |
| `amount`     | The amount received, in naira                            |
| `senderId`   | The sender's user id                                     |
| `senderName` | The sender's first and last name, or "Someone" if unset  |

**Example:** title "Money received", body "Ada Obi sent you ₦5,000."

**Opens:** the wallet.

### `subscription-updated`

A store subscription event that also sends an email: activated, renewal reminder, not renewing, cancelled or renewal failed. The title and body are the email's subject and text.

| Field     | Meaning                                   |
| --------- | ----------------------------------------- |
| `storeId` | The service store                         |
| `status`  | The subscription's status after the event |

**Opens:** the store's subscription screen.

### `free-plan-ending`

The store's free plan ends in 3 days, ends tomorrow, or has ended. Each stage is sent once, with the same text as the reminder email.

| Field     | Meaning               |
| --------- | --------------------- |
| `storeId` | The service store     |
| `stage`   | `3d`, `1d` or `ended` |

**Opens:** the store's subscription screen.

### `review-received`

Someone reviewed the user or the user's store: the other side of a completed order through `POST /review` (or the older [Rating an order](#rating-an-order)), or a customer reviewing a service store. A store's review goes to the store's owner.

| Field     | Meaning                                              |
| --------- | ---------------------------------------------------- |
| `orderId` | The reviewed order, or `null` for a service store review |
| `stars`   | 1 to 5                                               |

**Example:** title "New review", body "Ada rated you 5 stars". The name is the reviewer's first name, or the store's name when a store wrote it.

**Opens:** the order `orderId`; for a service store review (`orderId` is `null`), the store's reviews.

The same review is also saved as a `review-received` notification in `GET /notifications` (see [The Notifications screen](#the-notifications-screen)) and sent as the `notification` socket event when the user is connected.

### `listing-moderated`

eCampusMart staff hid, unhid or removed one of the user's listings. Sent to the listing's owner (a store listing's owner is the store's owner). See [LISTING-MODERATION.md](LISTING-MODERATION.md).

| Field       | Meaning                                                    |
| ----------- | ---------------------------------------------------------- |
| `kind`      | `product`, `service` or `housing`                          |
| `listingId` | The listing                                                |
| `action`    | `hidden`, `unhidden` or `removed`                          |
| `reason`    | The moderator's reason; `null` for `unhidden`              |

**Example:** title "Listing hidden", body "Your listing "iPhone 12" was hidden by eCampusMart: Fake photos". For `removed`, "Listing removed"; for `unhidden`, "Listing visible again", "Your listing "iPhone 12" is visible to buyers again."

**Opens:** the listing, which the owner can still open: it shows the "listing removed" screen when `moderationStatus` is `hidden` or `removed`.

The same event is also saved as a `listing-moderated` notification in `GET /notifications` and sent as the `notification` socket event when the user is connected.

### `wallet-adjusted`

eCampusMart staff added money to the user's wallet or took money from it. This only happens after two Finance staff agree: one asks, another approves. It's sent once, after the money has moved. Staff's reason isn't included.

| Field       | Meaning                                                   |
| ----------- | --------------------------------------------------------- |
| `reference` | The reference of the transaction in the user's wallet     |
| `amount`    | The amount added or taken, in naira                       |
| `direction` | `credit` (added) or `debit` (taken)                       |

**Example:** title "Money added to your wallet", body "eCampusMart added ₦2,500.00 to your wallet." For a debit, "Money taken from your wallet", "eCampusMart deducted ₦2,500.00 from your wallet. Contact support if you have questions."

**Opens:** the wallet. The transaction is in the wallet history with `description: "adjustment"` and `counterpartyName: "eCampusMart"`.

The same event is also saved as a `wallet-adjusted` notification in `GET /notifications` and sent as the `notification` socket event when the user is connected.

### `report-reviewed`

A report the user made was decided by eCampusMart's moderators. It never says what was done, and the app shouldn't either. See [REPORTS.md](REPORTS.md).

| Field      | Meaning           |
| ---------- | ----------------- |
| `reportId` | The user's report |

**Example:** title "Thanks for your report", body "We've reviewed your report. Thanks for helping keep eCampusMart safe."

**Opens:** nothing in particular; the Notifications screen is enough.

The same event is also saved as a `report-reviewed` notification in `GET /notifications` and sent as the `notification` socket event when the user is connected.

### `account-warned`

eCampusMart's moderators warned the user after a report about something of theirs. The wording is standard; the moderator's reason isn't included.

| Field      | Meaning                                                          |
| ---------- | ---------------------------------------------------------------- |
| `reportId` | The report it was decided on                                     |
| `about`    | `listing`, `message`, `review` or `account`: what was reported    |

**Example:** title "A warning from eCampusMart", body "We received a report about your listing "iPhone 12" and found it breaks eCampusMart's community rules. Please follow the rules: repeated problems can lead to your account being suspended." For a message, "a message you sent"; a review, "a review you wrote"; an account, "your account".

**Opens:** nothing in particular; the Notifications screen is enough.

The same event is also saved as an `account-warned` notification in `GET /notifications` and sent as the `notification` socket event when the user is connected.

### `broadcast`

A message from eCampusMart to everyone or to some campuses, sent by a super-admin from the admin back office (admin issue #25). Suspended and banned accounts don't get it.

| Field         | Meaning           |
| ------------- | ----------------- |
| `broadcastId` | The broadcast     |

**Example:** title "Exams week: handover tips", body "Meet in busy places and check the item before you share your handover code." The title is up to 65 characters and the body up to 240.

**Opens:** the Notifications screen. There's nothing else to open.

It's also saved as a `broadcast` notification in `GET /notifications` for **everyone in the audience**, including people without push turned on.

## The Notifications screen

Each user sees only their own notifications. All three routes need the Bearer token.

### List them

`GET /notifications?page=1`

Newest first, paged like the other lists: `page`, `limit` (10 by default), and `nextPage` is `null` on the last page. Filter on any field, e.g. `isRead=false` for unread only, or `type=offer-received,wallet-funded`.

```json
{
  "status": "success",
  "message": "Get All successful!",
  "total": 1,
  "nextPage": null,
  "prevPage": null,
  "count": 1,
  "pages": 1,
  "currentPage": 1,
  "data": [
    {
      "id": "c3f1a9e2-7b4d-4c8e-9a51-2e6d0b8f4a17",
      "userId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
      "type": "offer-accepted",
      "title": "Offer accepted",
      "body": "₦6,000 · oraimo 20w fast charger · order ORD-L1MK-WQ created",
      "data": {
        "offerId": "5f0c8a52-3f7e-4b8e-9c55-0f6f2a1d7e10",
        "orderId": "102d83e3-cc2a-4757-b056-f5b5e7b3a689",
        "productId": "8fe7a3f2-4faa-4cd3-ad4c-25b7a15014fd",
        "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744"
      },
      "isRead": false,
      "createdAt": "2026-11-06T10:42:18.512Z",
      "updatedAt": "2026-11-06T10:42:18.512Z"
    }
  ]
}
```

Show `title` and `body`, with `createdAt` as the time. Use `type` and `data` to open the right screen. Amounts in `data` are in naira.

### Mark them read

- `PATCH /notifications/{id}/read` marks one read and returns the row. Another user's id, or one that doesn't exist, gets a `404`.
- `PATCH /notifications/read-all` marks all of the user's unread ones read and returns `{ "data": { "updated": 3 } }`.

### Types

**These aren't the push types.** Saved notifications follow the Notifications screen's own types, and some events save a notification with no matching push:

| `type`                 | When                                                       | Who                                               | `data`                                                             | Title, body                                                                                     |
| ---------------------- | ---------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `offer-received`       | A seller sends an offer in chat                            | The buyer (a store's owner, if sent to a store)   | `offerId`, `productId`, `conversationId`, `messageId`, `expiresAt` | "New offer received", "₦6,000 · oraimo 20w fast charger · expires in 24 hrs"                    |
| `offer-accepted`       | The buyer accepts                                          | The seller (a store's owner, for a store's offer) | `offerId`, `orderId`, `productId`, `conversationId`                | "Offer accepted", "₦6,000 · … · order ORD-2113 created"                                         |
| `order-placed`         | Someone orders the seller's item                           | The seller (a store's owner, for a store's item)  | `orderId`, `productId`                                             | "New order", "Ada Obi ordered 2 × iphone 12"                                                    |
| `order-accepted`       | The seller accepts an order                                | The buyer                                         | `orderId`, `productId`                                             | "Order accepted", "Your order for iphone 12 was accepted"                                       |
| `order-declined`       | The seller declines an order                               | The buyer                                         | `orderId`, `productId`                                             | "Order declined", "Your order for iphone 12 was declined"                                       |
| `order-completed`      | An order is completed                                      | The other party                                   | `orderId`, `productId`                                             | "Order completed", "Adaeze marked order ORD-2113 as complete."                                  |
| `order-cancelled`      | An order is cancelled                                      | The other party                                   | `orderId`, `productId`                                             | "Order cancelled", "Adaeze cancelled ORD-2113 before handover."                                 |
| `review-received`      | Someone reviews the user or their store                    | The reviewed user, or the store's owner           | `orderId` (`null` for a service store), `stars`; from `POST /review` also `reviewId`, `receiverId`, `receiverType`; from the older order rating, `ratingId` | "New review", "Ada rated you 5 stars"                                                           |
| `wallet-funded`        | A top-up is credited                                       | The wallet owner                                  | `reference`, `amount`                                              | "Wallet funded", "Paystack confirmed your ₦5,000 top-up. It's ready to spend."                  |
| `wallet-debited`       | A product, service or housing listing fee is taken         | The lister                                        | `reference`, `amount`, `productId`, `serviceId` or `housingId`     | "Wallet debited", "₦300 listing fee debited."                                                   |
| `transfer-received`    | Another user sends money to the user's wallet              | The recipient                                     | `reference`, `amount`, `senderId`, `senderName`                    | "Money received", "Ada Obi sent you ₦5,000."                                                    |
| `subscription-updated` | A store's plan changes (paid, failed, renewing, cancelled) | The store's owner                                 | `storeId`, `status`                                                | Same as the email, e.g. "Subscription will not renew", "Your subscription for Ada Cuts …"       |
| `free-plan-ending`     | A store's free plan ends in 3 days, 1 day, or has ended    | The store's owner                                 | `storeId`, `stage` (`3d`, `1d` or `ended`)                         | Same as the email, e.g. "Your free plan ends tomorrow", "Your free plan for Ada Cuts ends on …" |
| `listing-moderated`    | Staff hide, unhide or remove one of the user's listings     | The listing's owner                               | `kind`, `listingId`, `action` (`hidden`, `unhidden`, `removed`), `reason` | "Listing hidden", "Your listing "iPhone 12" was hidden by eCampusMart: …"                    |
| `wallet-adjusted`      | Staff add money to or take money from the user's wallet    | The wallet owner                                  | `reference`, `amount`, `direction` (`credit` or `debit`)           | "Money added to your wallet", "eCampusMart added ₦2,500.00 to your wallet."                     |
| `report-reviewed`      | A report the user made was decided                         | The reporter                                      | `reportId`                                                         | "Thanks for your report", "We've reviewed your report. …"                                       |
| `account-warned`       | Staff warned the user after a report                       | The person reported                               | `reportId`, `about` (`listing`, `message`, `review`, `account`)    | "A warning from eCampusMart", "We received a report about your listing …"                       |
| `broadcast`            | A super-admin sends a message to everyone or some campuses | Everyone in the audience (not suspended or banned) | `broadcastId`                                                      | The broadcast's own title and body                                                              |

`review-pending` and `wallet-refunded` are reserved but not sent yet. Expired orders, and declined, withdrawn and expired offers, are pushed but not saved.

The text in `body` is fixed when the notification is saved. For an offer's expiry, show the time left from `data.expiresAt` rather than from the body.

### Socket event: `notification`

When a notification is saved and its user is connected, the same row is sent as a `notification` event, so an open Notifications screen can add it without reloading:

```ts
socket.on('notification', (notification) => {
  // Same shape as a row from GET /notifications
  prependToList(notification);
});
```

This only reaches a connected app. The app disconnects in the background, so reload `GET /notifications` when the screen opens.

## Reviews

Reviews are the ratings left on orders, read back for the profile screens. All three take a Bearer token.

| Request                          | Returns                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /reviews/received?userId=…` | Reviews of that user and of their product stores, newest first. Leave out `userId` for your own         |
| `GET /reviews/given`             | Reviews you wrote, newest first                                                                         |
| `GET /reviews/summary?userId=…`  | `average` (1 decimal), `count`, and `breakdown`: how many of each star. Leave out `userId` for your own |

The two lists page like the others (`page`, `limit`, 10 by default). Each review is the rating, plus:

- `rater`: `{ id, name, photo, type: "user" }`
- `ratee`: the user or store rated, `{ id, name, photo, type }`, where `type` is `user` or `product-store` and `photo` is a store's logo
- `order`: `{ id, orderId, product: { id, name } }`

```json
{
  "status": "success",
  "total": 1,
  "count": 1,
  "pages": 1,
  "currentPage": 1,
  "nextPage": null,
  "prevPage": null,
  "data": [
    {
      "id": "9b2e4c1a-5d7f-4e21-8a3b-6c0d9e1f2a47",
      "orderId": "102d83e3-cc2a-4757-b056-f5b5e7b3a689",
      "raterRole": "buyer",
      "stars": 5,
      "comment": "quick pickup, no stress.",
      "createdAt": "2026-11-06T12:00:00.000Z",
      "rater": {
        "id": "48c03f11-…",
        "name": "Ada Obi",
        "photo": "https://…",
        "type": "user"
      },
      "ratee": {
        "id": "91a8ea62-…",
        "name": "Gadget Hub",
        "photo": "https://…",
        "type": "product-store"
      },
      "order": {
        "id": "102d83e3-…",
        "orderId": "ORD-L1MK-WQ",
        "product": { "id": "8fe7a3f2-…", "name": "iphone 12" }
      }
    }
  ]
}
```

Summary:

```json
{
  "status": "success",
  "data": {
    "userId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
    "average": 4.8,
    "count": 4,
    "breakdown": { "1": 0, "2": 0, "3": 0, "4": 1, "5": 3 }
  }
}
```

The profile's `ratingsAverage` and `ratingsCount` on the user are the user's own reviews only; the summary also counts their stores'.
