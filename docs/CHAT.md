# Chat API

Chat has two parts:

- **Socket.IO** for everything live: connecting, sending messages, typing and recording indicators, delivery and read receipts.
- **REST** for loading history: the conversation list and the messages in a conversation.

Base URL in development: `http://localhost:3000` (Socket.IO on `ws://localhost:3000`).

## Changelog

Newest first. Each entry says what changed for the app.

**22 Dec 2026**

- **Contact support.** `POST /support/conversation` opens the user's chat with the official eCampusMart Support account, or returns the one they have. Send messages there as usual, with `receiverId` set to the `support.id` it returns. Opened from an order or a transaction, send its id so support staff see it. See [Contact support](#contact-support).

**17 Dec 2026**

- **Searching the inbox.** `GET /chat/conversations/:participantId?search=collins` matches the other participant's name or the last message's text, paged like the rest of the list. Before, any `search` answered `500`.
- **Unknown query parameters are a `400`**, such as "property foo should not exist", instead of a `500`. The list accepts `search`, `page`, `limit`, `sort` and `relations`. See [List conversations](#list-conversations).

**12 Nov 2026**

- **The access token is required to connect.** The `userid` header is no longer accepted; a socket without a valid token is disconnected at once. Connect with `io(url, { auth: { token } })`. See [Connecting](#connecting).
- **The sender on `new-message`.** The event and the sender's acknowledgement carry `sender`: `{ id, type, name, photo }`, the user's or store's name and photo (a store's logo). See [`new-message`](#new-message-1).
- **The sender on the chat push.** The `chat-message` push's `data` carries the same `sender`, and the push shows the sender's photo (or the store's logo) through `richContent.image`; see `docs/NOTIFICATIONS.md`.

**8 Nov 2026**

- **Connecting with the access token.** Pass the same token as the REST API: `io(url, { auth: { token } })`. The `userid` header still works for now, but it will be refused once `CHAT_REQUIRE_TOKEN` is turned on before launch. A bad or expired token is refused even if a `userid` header is sent too. See [Connecting](#connecting).
- **`mark-all-as-read` checks `senderId`.** It must be you or one of your stores, like `new-message`. Otherwise the server answers with an `exception`, marks nothing read and tells nobody.
- **Listings on `new-message`.** The event and the sender's acknowledgement now carry the same `product`, `service` or `housing` summary (and `offer`) as `GET` messages.
- **`order-updated` for a cancellation** says who cancelled: `order.cancelledBy` (a user id, or the store's id for a store order) and `order.cancelledByRole` (`buyer` or `seller`). Orders also have `completedAt`, `cancelledAt` and `expiredAt`.
- **Chat uploads.** Ask for the upload signature with `{ "purpose": "chat" }` so chat files go to their own folder. See [`ChatMedia`](#chatmedia).

**7 Nov 2026**

- `offer-updated` carries `conversationId`.
- New `notification` event; see `docs/NOTIFICATIONS.md`.

## Contents

- [Changelog](#changelog)
- [Concepts](#concepts)
- [Connecting](#connecting)
- [Socket events: client → server](#socket-events-client--server)
  - [`new-message`](#new-message)
  - [`typing` / `stop-typing`](#typing--stop-typing)
  - [`recording` / `stop-recording`](#recording--stop-recording)
  - [`mark-all-as-read`](#mark-all-as-read)
- [Socket events: server → client](#socket-events-server--client)
  - [`offer-updated`](#offer-updated)
  - [`order-updated`](#order-updated)
- [REST endpoints](#rest-endpoints)
  - [List conversations](#list-conversations)
  - [List messages in a conversation](#list-messages-in-a-conversation)
  - [Clear a chat](#clear-a-chat)
- [Data shapes](#data-shapes)
- [Errors](#errors)
- [Typical flows](#typical-flows)
- [Contact support](#contact-support)

---

## Concepts

### Participants: users and stores

A conversation is between two **participants**. A participant is one of:

| Type            | `MessageIndentity` value | Example                                  |
| --------------- | ------------------------ | ---------------------------------------- |
| A user          | `user`                   | A buyer messaging a seller               |
| A product store | `product-store`          | A buyer messaging a store about an item  |
| A service store | `service-store`          | A user messaging a service provider      |

All ids are UUIDs. When a user owns stores, they are online for all of them: one socket connection receives messages sent to the user **and** to every store they own.

Send `senderId` and `receiverId` as the participants' ids. The server works out whether each is a user, product store or service store; you never send `senderType` / `receiverType`.

### Message status

Each message moves forward through these statuses and never goes back:

```
sent ──► delivered ──► read
```

| Status      | Meaning                                                                   |
| ----------- | ------------------------------------------------------------------------- |
| `sent`      | Saved on the server; the receiver hasn't been online since it was sent.   |
| `delivered` | The receiver was online when it arrived, or has connected since.          |
| `read`      | The receiver opened the conversation and marked it as read.               |
| `failed`    | Reserved; the server doesn't currently set it.                            |

`sent` and `delivered` messages both count as **unread**.

### Message type

Send the message's `type` with [`new-message`](#new-message). It's one of `text`, `image`, `video`, `audio`, `file`, `system`, `voicenote` or `offer`. If you leave it out, the message is saved as `text`. Use the type to decide how to render the message: a bubble for `text`, an image grid for `image`, a player for `voicenote`, and so on.

**`content` is required on every message except offers, including ones with media**, and a message without it is refused. Use a caption, or a placeholder such as `"📷 Photo"` or `"🎤 Voice note"`. The placeholder is also what shows as the conversation's last message.

### Listings in a message

A message can reference **one** listing the conversation is about:

| Field       | References          |
| ----------- | ------------------- |
| `productId` | A product           |
| `serviceId` | A service           |
| `housingId` | A housing listing   |

The server adds a short summary of the listing (`product`, `service` or `housing`) so you can render a card: on messages loaded over REST (see [List messages in a conversation](#list-messages-in-a-conversation)), on the `new-message` event, and on the sender's acknowledgement.

---

## Connecting

Connect with the Socket.IO **v4** client and pass the logged-in user's access token, the same one the REST API takes:

```ts
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000', {
  transports: ['websocket'],
  auth: { token: accessToken }, // the JWT from login, without "Bearer "
});

socket.on('connect', () => console.log('connected', socket.id));
socket.on('disconnect', (reason) => console.log('disconnected', reason));
socket.on('exception', (error) => console.error('chat error', error));
```

The server takes the user from the token. An `Authorization: Bearer …` header works too.

The server **disconnects the socket immediately** if:

- there's no token,
- the token is invalid or expired (refresh it, then reconnect), or
- the token's user no longer exists.

> **The old `userid` header** (`extraHeaders: { userid: currentUser.id }`) is no longer accepted: anyone who knew a user's id could connect as them with it. A socket that sends only the header is disconnected straight away.

### What happens on connect

1. The user and all their stores are marked online (`isOnline: true`).
2. Every message sent to them, or to their stores, while they were offline moves from `sent` to `delivered`.
3. Each sender of those messages gets a [`message-delivered`](#message-delivered) event, if they are online.

On disconnect, the user and their stores are marked offline (`isOnline: false`).

### Postman

1. **New → WebSocket**, then change the type from **Raw** to **Socket.IO**.
2. URL: `ws://localhost:3000`.
3. **Settings:** client version **v4**.
4. **Settings → Handshake auth:** `{ "token": "<access token>" }`, the `jwt` from Email Login.
5. **Events:** listen for `new-message`, `message-delivered`, `mark-all-as-read`, `typing`, `stop-typing`, `recording`, `stop-recording` and `exception`.
6. **Acknowledgement:** tick **Acknowledgement** when sending `new-message` to see the saved message, with `sender` and the listing summary.

Socket.IO requests can't be saved into the shared collection through Postman's API, so the collection's **Chat** folder has only the REST requests. Their descriptions point back here for the socket events.

---

## Socket events: client → server

Every payload is validated strictly. **Unknown fields are rejected**, so send only the fields listed for each event. A rejected payload comes back as an [`exception`](#errors) event that says which field is wrong.

**You can only act as yourself.** `senderId` on `new-message`, `typing`, `stop-typing`, `recording`, `stop-recording` and `mark-all-as-read` must be the connected user's id or the id of one of their stores. Anything else is refused.

Only `new-message` returns data. It comes back through a Socket.IO **acknowledgement**: pass a callback as the last argument to `emit`, or use `emitWithAck`. Send every other event with a plain `emit`; they don't acknowledge, so `emitWithAck` would wait forever.

### `new-message`

Send a message. The server saves it, sends it to the receiver if they are online, and returns the saved message.

**Payload**

| Field            | Type          | Required | Notes                                                                                   |
| ---------------- | ------------- | -------- | --------------------------------------------------------------------------------------- |
| `senderId`       | UUID          | Yes      | The current user's id, or the id of one of their stores if they're replying as a store. |
| `receiverId`     | UUID          | Yes      | A user, product store or service store id.                                              |
| `content`        | string        | Yes      | Not empty; see [Message type](#message-type).                                           |
| `type`           | string        | No       | `text` (default), `image`, `video`, `audio`, `file`, `system`, `voicenote` or `offer`.    |
| `amount`         | number        | Offers   | The price offered, in naira. See [Making an offer](#making-an-offer).                   |
| `deliveryDuration`, `deliveryDurationUnit` | number, string | No | Only saved on offers. See [Making an offer](#making-an-offer). |
| `conversationId` | UUID          | No       | Leave out for a new chat; the server finds or creates the conversation between the two.  |
| `productId`      | UUID          | No       | The product this message is about.                                                      |
| `serviceId`      | UUID          | No       | The service this message is about.                                                      |
| `housingId`      | UUID          | No       | The housing listing this message is about.                                              |
| `media`          | `ChatMedia[]` | No       | Already-uploaded files; see [`ChatMedia`](#chatmedia).                                  |

**Text message**

```ts
const message = await socket.emitWithAck('new-message', {
  conversationId: '0b2ff029-745f-4c0b-a0f4-040d0870e744',
  senderId: 'fa98a8f0-fc09-49c3-9cab-91e19b9dabc3',
  receiverId: '48c03f11-8cf5-4249-b1fe-304e3197f9bd',
  content: 'Hi, is this still available?',
});
```

**First message about a product** (no conversation yet)

```json
{
  "senderId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
  "receiverId": "7d1c2e44-5b0a-4f7e-9a51-2f3c8e6d9b10",
  "productId": "c3a9e1f2-6b7d-4c8e-9f01-23456789abcd",
  "content": "Hi, is this laptop still available?"
}
```

**Message with media**

Upload files first; the chat API only stores their URLs.

```json
{
  "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
  "senderId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
  "receiverId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
  "content": "Here are the photos",
  "type": "image",
  "media": [
    {
      "url": "https://cdn.example.com/chat/photo-1.jpg",
      "thumbnail": "https://cdn.example.com/chat/photo-1-thumb.jpg",
      "size": 245760,
      "mimeType": "image/jpeg",
      "type": "image"
    },
    {
      "url": "https://cdn.example.com/chat/photo-2.jpg",
      "thumbnail": "https://cdn.example.com/chat/photo-2-thumb.jpg",
      "size": 198400,
      "mimeType": "image/jpeg",
      "type": "image"
    }
  ]
}
```

**Voice note**

```json
{
  "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
  "senderId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
  "receiverId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
  "content": "🎤 Voice note",
  "type": "voicenote",
  "media": [
    {
      "url": "https://cdn.example.com/chat/voice-note.m4a",
      "size": 98304,
      "duration": 12,
      "mimeType": "audio/mp4",
      "type": "voicenote"
    }
  ]
}
```

Send one kind of media per message, and set `type` to match it.

#### Making an offer

A seller makes an offer on their product to a buyer by sending a `new-message` with `type: "offer"`. The server creates the offer and the message together, and both sides get the message with the offer attached.

| Field            | Required | Notes                                                                                     |
| ---------------- | -------- | ----------------------------------------------------------------------------------------- |
| `type`           | Yes      | `"offer"`.                                                                                |
| `senderId`       | Yes      | The seller: the store's id for a store product, otherwise the owner's user id.            |
| `receiverId`     | Yes      | The buyer the offer is for.                                                               |
| `productId`      | Yes      | The product the offer is for.                                                             |
| `amount`         | Yes      | Naira, greater than 0, at most 2 decimal places, up to `21000000`.                        |
| `deliveryDuration` | No     | `24`, `48` or `72` for hours; any whole number from 1 to 14 for days. Send it with `deliveryDurationUnit`, or leave out both (don't send `null`). |
| `deliveryDurationUnit` | No | `"hours"` or `"days"`.                                                                   |
| `content`        | No       | An optional note, such as "Would you take this?".                                         |
| `conversationId` | No       | Leave out for a new chat.                                                                 |

Don't send `buyerId`, `sellerId` or `sellerType`; the server works them out, and unknown fields are refused.

```ts
const message = await socket.timeout(10_000).emitWithAck('new-message', {
  type: 'offer',
  senderId: 'fa98a8f0-fc09-49c3-9cab-91e19b9dabc3',
  receiverId: '48c03f11-8cf5-4249-b1fe-304e3197f9bd',
  productId: 'c3a9e1f2-6b7d-4c8e-9f01-23456789abcd',
  amount: 120000,
  deliveryDuration: 3,
  deliveryDurationUnit: 'days',
});
```

The acknowledgement and the receiver's `new-message` event are the usual [`Message`](#message), plus `offerId` and `offer`:

```json
{
  "id": "3e4cff2a-84a7-4fb9-b566-3ea6aac08082",
  "type": "offer",
  "content": null,
  "productId": "c3a9e1f2-6b7d-4c8e-9f01-23456789abcd",
  "offerId": "5d0e7a11-2c3b-4f6a-8e90-1b2c3d4e5f60",
  "status": "delivered",
  "offer": {
    "id": "5d0e7a11-2c3b-4f6a-8e90-1b2c3d4e5f60",
    "sellerId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
    "buyerId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
    "sellerType": "user",
    "productId": "c3a9e1f2-6b7d-4c8e-9f01-23456789abcd",
    "amount": 120000,
    "deliveryDuration": 3,
    "deliveryDurationUnit": "days",
    "status": "pending",
    "expiresAt": "2026-11-03T09:14:03.512Z"
  }
}
```

`offer.amount` is in naira. An offer expires 24 hours after it's made, whatever its delivery duration. Both delivery fields are `null` if the offer has no duration; its order then uses the product's. `content` is `null` if you didn't send a note, so render offer messages from `offer`, not `content`.

**Loading history:** messages from [List messages in a conversation](#list-messages-in-a-conversation) carry the same `offer` object, with its current `status`.

An offer is refused with an [`exception`](#socket-errors) if the product doesn't exist, isn't `active`, or `senderId` isn't its seller.

**Answering an offer** is over REST. Each route takes no body, works only while the offer is `pending`, and returns the offer with `amount` in naira:

| Route | Who | New `status` |
| --- | --- | --- |
| `PATCH /offer/{id}/accept` | the buyer | `accepted` |
| `PATCH /offer/{id}/reject` | the buyer (declining) | `rejected` |
| `PATCH /offer/{id}/cancel` | the seller: the selling user, or the owner of the selling store | `cancelled` |

- **Errors:** `403` for anyone else, and `400` once the offer is no longer pending ("This offer is already accepted") or is past its 24 hours (it's then marked `expired`).
- **Accepting places an order:** one unit of the product at the offer's amount, the same as `POST /orders` with `quantity: 1`. The response's `data.order` is the new order, which is `pending` with no `expiresAt` or `qrCode`. Both are set when the seller accepts the order with `PATCH /orders/{id}/accept`. `expiresAt` is that time plus the order's delivery duration. The order's `deliveryDuration` and `deliveryDurationUnit` are saved when it's created: the offer's, or the product's (then its store's) if the offer has none. If none of them has one, the order has none either, and the seller must set one before accepting. The product's stock only goes down when the order is completed. If the product is no longer available, the request gets a `409` and the offer stays `pending`.

Every change is sent to both sides as [`offer-updated`](#offer-updated), so offer cards update without reopening the chat.

**Acknowledgement:** the saved [`Message`](#message)

```json
{
  "id": "3e4cff2a-84a7-4fb9-b566-3ea6aac08082",
  "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
  "senderId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
  "senderType": "user",
  "receiverId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
  "receiverType": "user",
  "productId": null,
  "serviceId": null,
  "housingId": null,
  "type": "text",
  "content": "Hi, is this still available?",
  "media": null,
  "status": "delivered",
  "replyToId": null,
  "isDeleted": false,
  "isEdited": false,
  "metadata": null,
  "createdAt": "2026-10-20T09:14:03.512Z",
  "updatedAt": "2026-10-20T09:14:03.512Z"
}
```

`status` is `delivered` if the receiver was online, otherwise `sent`. Save `conversationId` from the first message of a new chat and send it with the rest.

**What the server sends**

| To                         | Event                                     | When                     |
| -------------------------- | ----------------------------------------- | ------------------------ |
| Receiver                   | [`new-message`](#new-message-1)           | If they're online        |
| Sender                     | [`message-delivered`](#message-delivered) | If the receiver's online |

### `typing` / `stop-typing`

Show or hide a "typing…" indicator for the other participant. Nothing is saved.

```ts
socket.emit('typing', {
  conversationId: '0b2ff029-745f-4c0b-a0f4-040d0870e744',
  senderId: 'fa98a8f0-fc09-49c3-9cab-91e19b9dabc3',
  receiverId: '48c03f11-8cf5-4249-b1fe-304e3197f9bd',
});

socket.emit('stop-typing', { /* same payload */ });
```

| Field            | Type | Required |
| ---------------- | ---- | -------- |
| `conversationId` | UUID | Yes      |
| `senderId`       | UUID | Yes      |
| `receiverId`     | UUID | Yes      |

The receiver gets the same payload on the event of the same name, if they're online. Emit `stop-typing` when the input is cleared, the message is sent, or after a few seconds without keystrokes.

### `recording` / `stop-recording`

Same as typing, for a "recording a voice note…" indicator. The payload is identical.

```ts
socket.emit('recording', {
  conversationId: '0b2ff029-745f-4c0b-a0f4-040d0870e744',
  senderId: 'fa98a8f0-fc09-49c3-9cab-91e19b9dabc3',
  receiverId: '48c03f11-8cf5-4249-b1fe-304e3197f9bd',
});

socket.emit('stop-recording', { /* same payload */ });
```

### `mark-all-as-read`

Tell the server the user has read a conversation. It marks every unread message they received there as `read`, and tells the other participant so their ticks turn blue.

Emit it when the user opens a conversation, and when a new message arrives in the conversation they have open.

> **Watch the field names.** In this event, `senderId` is **you, the reader**, and `receiverId` is **the other participant**: the one being told their messages were read. Think of it as "I (`senderId`) am telling them (`receiverId`) that I've read the chat". It's the opposite way round from the `senderId` / `receiverId` on the messages being marked.

**Payload**

| Field            | Type | Required | Notes                                                                                 |
| ---------------- | ---- | -------- | ------------------------------------------------------------------------------------- |
| `conversationId` | UUID | Yes      | The open conversation.                                                                |
| `senderId`       | UUID | Yes      | **You, the reader:** the current user's id, or their store's id if reading as a store. |
| `receiverId`     | UUID | Yes      | **The other participant**, from the conversation's `recipient.id`.                    |

```ts
// The current user (or their store) has just opened the conversation
socket.emit('mark-all-as-read', {
  conversationId: conversation.id,
  senderId: currentParticipantId,   // you
  receiverId: conversation.recipient.id, // them
});
```

Use a plain `emit`. There's **no acknowledgement**, so `emitWithAck` would never resolve.

**What the server does**

If `senderId` isn't you or one of your stores, the server answers with an [`exception`](#errors) and does nothing else: no messages are marked read and the other participant isn't told.

1. Sends [`mark-all-as-read`](#mark-all-as-read-1) to `receiverId` if they're online, with `{ conversationId }`.
2. Marks every `sent` or `delivered` message in the conversation whose `receiverId` is your `senderId` as `read`.
3. Sets your unread count for the conversation (`unReadCount[senderId]`) to `0`, and recalculates your total unread count.

Your own screen doesn't get an event back, so update it yourself straight after emitting:
- Clear the conversation's unread badge.
- Lower the total unread badge by the same amount.

Step 1 runs every time you emit, even when there was nothing unread. The other participant can get the event more than once, and setting their messages to `read` again is harmless.

| To                                | Event                                       | When                 |
| --------------------------------- | ------------------------------------------- | -------------------- |
| The other participant (`receiverId`) | [`mark-all-as-read`](#mark-all-as-read-1) | Every time, if they're online |

---

## Socket events: server → client

### `new-message`

A message was sent to you or one of your stores. The payload is the full [`Message`](#message), the same as the sender's acknowledgement, with the listing summary (`product`, `service` or `housing`) and `offer` when the message has one, as in [List messages in a conversation](#list-messages-in-a-conversation).

It also has `sender`, so a message from someone not in the conversation list yet can be shown without loading them:

```json
"sender": {
  "id": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
  "type": "user",
  "name": "Ada Obi",
  "photo": "https://res.cloudinary.com/…/ada.jpg"
}
```

`type` is `user`, `product-store` or `service-store`, as in `senderType`. A store's `photo` is its logo, and `photo` is `null` when there's none. `sender` is only on this event and the acknowledgement, not on messages loaded over REST.

```ts
socket.on('new-message', (message) => {
  // append to the open conversation, or bump the conversation list
});
```

### `message-delivered`

Messages you sent have reached the receiver. You get one event per conversation; when the receiver comes back online after a while, it can list several messages.

```json
{
  "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
  "messageIds": [
    "3e4cff2a-84a7-4fb9-b566-3ea6aac08082",
    "22294aa6-16e7-4bfe-8e21-d66f351bb944"
  ]
}
```

Set those messages' `status` to `delivered`, unless you have already shown them as `read`.

### `mark-all-as-read`

The other participant has read the conversation. Set every message **you** sent in that conversation to `read`, so their ticks turn blue.

**Payload**: an object with the conversation id:

```json
{ "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744" }
```

```ts
socket.on('mark-all-as-read', ({ conversationId }) => {
  // In that conversation, mark every message whose senderId is you
  // (or your store) as read
  markMySentMessagesRead(conversationId);
});
```

You can get it more than once for the same conversation, so handle it idempotently.

> **Offline senders:** if you weren't connected when they read the chat, you won't get this event later. The messages' `status` from [List messages in a conversation](#list-messages-in-a-conversation) is always up to date, so reload it when the conversation is opened.

### `typing`, `stop-typing`, `recording`, `stop-recording`

The other participant started or stopped typing or recording. The payload is what they sent:

```json
{
  "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
  "senderId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
  "receiverId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd"
}
```

### `offer-updated`

An offer you're the buyer or seller of changed status: `accepted`, `rejected`, `cancelled` or `expired`. A store's offers reach the store's owner. The payload is the offer, with `amount` in naira, and its chat:

```json
{
  "offer": {
    "id": "5f0c8a52-3f7e-4b8e-9c55-0f6f2a1d7e10",
    "sellerId": "91a8ea62-98ce-4168-9a4a-61fc93aaf2dc",
    "sellerType": "product-store",
    "buyerId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
    "productId": "8fe7a3f2-4faa-4cd3-ad4c-25b7a15014fd",
    "amount": 5000,
    "deliveryDuration": null,
    "deliveryDurationUnit": null,
    "status": "accepted",
    "metadata": null,
    "expiresAt": "2026-11-06T10:15:00.000Z",
    "createdAt": "2026-11-05T10:15:00.000Z",
    "updatedAt": "2026-11-05T11:02:00.000Z"
  },
  "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744"
}
```

`conversationId` is the chat the offer was sent in, or `null` if its message can't be found.

```ts
socket.on('offer-updated', ({ offer, conversationId }) => {
  // Find the message whose offerId is offer.id and update its card
  updateOfferCard(offer);
});
```

You also get it for your own actions. It's only sent while you're connected; [List messages in a conversation](#list-messages-in-a-conversation) always has the current status.

### `order-updated`

An order you're the seller or buyer of was placed, accepted, declined, cancelled, completed or expired. Orders for a store's products reach the store's owner. `action` is one of `placed`, `accepted`, `declined`, `cancelled`, `completed` or `expired`, and `order` is the order with `amount` in naira. A new order has no `expiresAt` or `qrCode` until the seller accepts it. They have until its `acceptBy`, 48 hours after it's placed, so use that for a countdown. If they don't accept by then, accepting returns a 400 ("The time to accept this order has passed"), and the next hourly check changes the order to `expired` and tells both sides. `acceptBy` is `null` on older orders; pending ones still expire 48 hours after `createdAt`. The `accepted` event has `expiresAt` but not `qrCode` or `handoverCode`. The seller gets `qrCode` and `handoverCode` from the accept response or `GET /orders/seller` (see [Completing an order](#completing-an-order)). The seller can refuse a pending order with `PATCH /orders/{id}/decline`, which sets its `status` to `declined` and its `declinedAt`:

```json
{
  "action": "placed",
  "order": {
    "id": "102d83e3-cc2a-4757-b056-f5b5e7b3a689",
    "orderId": "ORD-L1MK-WQ",
    "productId": "8fe7a3f2-4faa-4cd3-ad4c-25b7a15014fd",
    "buyerId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
    "sellerId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
    "isStoreOrder": true,
    "storeId": "91a8ea62-98ce-4168-9a4a-61fc93aaf2dc",
    "offerId": null,
    "quantity": 1,
    "amount": 75000.5,
    "deliveryDuration": 72,
    "deliveryDurationUnit": "hours",
    "status": "pending",
    "qrCode": null,
    "metadata": null,
    "acceptBy": "2026-11-07T10:15:00.000Z",
    "expiresAt": null,
    "createdAt": "2026-11-05T10:15:00.000Z",
    "updatedAt": "2026-11-05T10:15:00.000Z"
  }
}
```

```ts
socket.on('order-updated', ({ action, order }) => {
  // The payload has no buyer, seller or product details: reload
  // GET /orders/seller (or /orders/buyer) to show the order as a list item
  refreshOrders();
});
```

You also get it for your own actions, e.g. the buyer gets `placed` after placing an order. For `cancelled`, `order.cancelledBy` and `order.cancelledByRole` say who cancelled, so a phone can tell its own cancellation from the other side's:

```json
{
  "action": "cancelled",
  "order": {
    "id": "102d83e3-cc2a-4757-b056-f5b5e7b3a689",
    "status": "cancelled",
    "cancelledBy": "91a8ea62-98ce-4168-9a4a-61fc93aaf2dc",
    "cancelledByRole": "seller",
    "cancelledAt": "2026-11-06T09:02:11.000Z"
  }
}
```

`cancelledBy` is the buyer's user id, the seller's user id, or the store's id when a store order's owner cancels.

It's only sent while you're connected: reload the orders list when the Orders screen opens.

#### Completing an order

An accepted order is completed by the buyer with `PATCH /orders/{id}/complete`, once they have the item. How depends on how it's handed over:

| Handover                                         | Body                        |
| ------------------------------------------------ | --------------------------- |
| In person: the buyer scans the seller's `qrCode` | `{ "token": "<QR token>" }` |
| By a rider: the buyer enters the seller's code   | `{ "code": "482913" }`      |

For a rider delivery, the seller gives the rider the order's 6-digit `handoverCode`. The rider tells the buyer, who enters it after checking the item. Show the buyer a warning beside the code field, such as "Only enter this code once you have your item". Either way the seller gets the `completed` notification. If both are sent, `token` is used.

- **Who can see it:** only the seller gets `handoverCode`, like `qrCode`: in the accept response, and in `GET /orders/seller` while the order is `accepted`. The `accepted` event doesn't include it, and buyers never get it from the API. With `?fields=`, include `id` and `status` or it's left out.
- **Format:** always a string, as it can start with zeros.
- **Expiry:** it stops working at the order's `expiresAt`, like the QR, so the buyer must enter it before then.
- **Wrong codes:** each one returns a 400 with the attempts left before the next lock. Every fifth wrong code for an order locks its code for 30 minutes, with a 403 that has `message`, `lockedUntil` and `remainingSeconds`. The 20th stops the code working for good: `lockedUntil` and `remainingSeconds` are then `null`. The QR still works in both cases.
- **Other errors:** 400 if the code has expired or the order isn't `accepted`, 403 if a code or QR token isn't sent by the buyer, 404 for an unknown order, and 409 if another code for the order is being checked or there isn't enough stock.

### `exception`

Something went wrong with an event you sent. See [Errors](#errors).

> **Offline senders:** live events are only sent to participants who are connected at the time. A sender who is offline when their message is delivered or read won't get the event later. Load the latest statuses over REST when a conversation is opened.

---

## REST endpoints

All REST endpoints need the logged-in user's access token:

```
Authorization: Bearer <accessToken>
```

### List conversations

```
GET /chat/conversations/:participantId
```

The conversations a participant is in, most recently active first, each with the other participant's details and the last message.

`participantId` must be the logged-in user's id or the id of one of their stores. Any other id returns `403`.

**Query parameters**

| Param    | Default          | Example          | Notes                                   |
| -------- | ---------------- | ---------------- | --------------------------------------- |
| `search` |                  | `collins`        | Up to 100 characters. Matches, ignoring case, the other participant's name (a user's full name or a store's name) or the last message's text. A last message the user cleared isn't searched |
| `page`   | `1`              | `2`              | A whole number from 1                   |
| `limit`  | `10`             | `20`             | A whole number from 1                   |
| `sort`   | `desc-updatedAt` | `asc-createdAt`  | `desc-updatedAt`, `asc-updatedAt`, `desc-createdAt` or `asc-createdAt` |

Any other query parameter is a `400`, for example "property foo should not exist". Search results are paged like the rest of the list.

**Example**

```
GET /chat/conversations/48c03f11-8cf5-4249-b1fe-304e3197f9bd?page=1&limit=20
```

**Response `200`**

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
      "id": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
      "type": "private",
      "participants": [
        "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
        "48c03f11-8cf5-4249-b1fe-304e3197f9bd"
      ],
      "createdBy": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
      "isArchived": false,
      "unReadCount": {
        "48c03f11-8cf5-4249-b1fe-304e3197f9bd": 2,
        "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3": 0
      },
      "mutedBy": {},
      "mutedUntil": {},
      "clearedAt": {},
      "createdAt": "2026-10-19T14:02:11.004Z",
      "updatedAt": "2026-10-20T09:14:03.540Z",
      "lastMessage": {
        "id": "3e4cff2a-84a7-4fb9-b566-3ea6aac08082",
        "senderId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
        "receiverId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
        "content": "Hi, is this still available?",
        "type": "text",
        "status": "delivered",
        "createdAt": "2026-10-20T09:14:03.512Z"
      },
      "recipient": {
        "id": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
        "type": "user",
        "name": "Ada Obi",
        "photo": "https://cdn.example.com/users/ada.jpg",
        "ratingsAverage": 4.5,
        "ratingsCount": 12
      }
    }
  ]
}
```

`lastMessage` is the full [`Message`](#message); it's shortened here.

- **`recipient`** is the *other* participant. `name` is a user's full name or a store's name, and `photo` is a user's photo or a store's logo (`null` if none). `ratingsAverage` and `ratingsCount` are the user's or store's rating (`0` if unrated).
- **Unread badge:** use `unReadCount[participantId]`, the number of unread messages for the participant whose conversations you're listing.
- **Cleared chats:** `lastMessage` is `null` if the participant [cleared the chat](#clear-a-chat) after it was sent. The conversation itself stays in the list. `clearedAt` maps participant ids to when they last cleared it.

### List messages in a conversation

```
GET /chat/conversations/:conversationId/messages
```

Messages in a conversation, **newest first**. The logged-in user, or one of their stores, must be a participant; otherwise the response is `403`.

**Query parameters**

| Param   | Default          | Example          | Notes                              |
| ------- | ---------------- | ---------------- | ---------------------------------- |
| `page`  | `1`              | `2`              | Load older messages with `page+1`. |
| `limit` | `10`             | `30`             |                                    |
| `sort`  | `desc-createdAt` | `asc-createdAt`  |                                    |

**Example**

```
GET /chat/conversations/0b2ff029-745f-4c0b-a0f4-040d0870e744/messages?page=1&limit=30
```

**Response `200`**

```json
{
  "status": "success",
  "message": "Get All successful!",
  "total": 3,
  "nextPage": null,
  "prevPage": null,
  "count": 3,
  "pages": 1,
  "currentPage": 1,
  "data": [
    {
      "id": "3e4cff2a-84a7-4fb9-b566-3ea6aac08082",
      "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
      "senderId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
      "senderType": "user",
      "receiverId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
      "receiverType": "user",
      "productId": "c3a9e1f2-6b7d-4c8e-9f01-23456789abcd",
      "serviceId": null,
      "housingId": null,
      "type": "text",
      "content": "Is this laptop still available?",
      "media": null,
      "status": "read",
      "replyToId": null,
      "isDeleted": false,
      "isEdited": false,
      "metadata": null,
      "createdAt": "2026-10-20T09:14:03.512Z",
      "updatedAt": "2026-10-20T09:20:41.118Z",
      "product": {
        "id": "c3a9e1f2-6b7d-4c8e-9f01-23456789abcd",
        "name": "HP EliteBook 840",
        "description": "Barely used, 16GB RAM, 512GB SSD",
        "price": "150000.00",
        "photo": "https://cdn.example.com/products/elitebook-cover.jpg"
      }
    },
    {
      "id": "be638a70-bebc-4709-9e4f-8af038b1827a",
      "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
      "senderId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
      "senderType": "user",
      "receiverId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
      "receiverType": "user",
      "productId": null,
      "serviceId": null,
      "housingId": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
      "type": "text",
      "content": "Is the self-contain near the main gate still free?",
      "media": null,
      "status": "delivered",
      "replyToId": null,
      "isDeleted": false,
      "isEdited": false,
      "metadata": null,
      "createdAt": "2026-10-20T08:55:10.002Z",
      "updatedAt": "2026-10-20T08:55:10.002Z",
      "housing": {
        "id": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
        "title": "Self-contain near main gate",
        "description": "Tiled, running water, 5 minutes from campus",
        "price": "350000.00",
        "photo": "https://cdn.example.com/housing/self-contain-cover.jpg"
      }
    },
    {
      "id": "81cff556-4b26-42fd-b78a-9f42591e0b99",
      "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
      "senderId": "fa98a8f0-fc09-49c3-9cab-91e19b9dabc3",
      "senderType": "user",
      "receiverId": "48c03f11-8cf5-4249-b1fe-304e3197f9bd",
      "receiverType": "user",
      "productId": null,
      "serviceId": null,
      "housingId": null,
      "type": "text",
      "content": "🎤 Voice note",
      "media": [
        {
          "url": "https://cdn.example.com/chat/voice-note.m4a",
          "size": 98304,
          "duration": 12,
          "mimeType": "audio/mp4",
          "type": "voicenote"
        }
      ],
      "status": "read",
      "replyToId": null,
      "isDeleted": false,
      "isEdited": false,
      "metadata": null,
      "createdAt": "2026-10-20T08:40:00.000Z",
      "updatedAt": "2026-10-20T09:20:41.118Z"
    }
  ]
}
```

**Listing summaries**

A message with a `productId`, `serviceId` or `housingId` gets a matching `product`, `service` or `housing` object. Messages without one don't get the key.

| Key       | Fields                                             |
| --------- | -------------------------------------------------- |
| `product` | `id`, `name`, `description`, `price`, `photo`      |
| `service` | `id`, `title`, `description`, `price`, `photo`     |
| `housing` | `id`, `title`, `description`, `price`, `photo`     |

A message with an `offerId` also gets the full `offer`, with `amount` in naira. It's `null` if the offer no longer exists.

- Products use **`name`**; services and housing use **`title`**.
- **`price`** is a **string** with two decimals (for example `"150000.00"`). Convert it with `Number(price)` before formatting.
- **`photo`** is the listing's cover image, or its first image, or `null`.
- The value is **`null`** if the listing has been deleted since the message was sent.

**Deleted messages:** messages with `isDeleted: true` are still returned. Show them as "This message was deleted".

**Cleared chats:** messages sent before the logged-in user (or their store in the conversation) [cleared the chat](#clear-a-chat) are left out, and `total` counts only the rest.

### Clear a chat

```
POST /chat/conversations/:conversationId/clear
```

Hides every message in the conversation so far, **for the logged-in user only**: the other participant still sees them. Messages sent after this show as normal. There's no body. The logged-in user, or one of their stores, must be a participant; otherwise the response is `403`.

Clearing doesn't mark messages as read and doesn't delete anything.

**Response `200`**

```json
{
  "status": "success",
  "message": "Chat cleared",
  "data": {
    "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
    "clearedAt": "2026-10-20T10:02:44.120Z"
  }
}
```

After it succeeds, empty the open conversation in the UI. Reloading the messages returns only ones newer than `clearedAt`.

---

## Data shapes

### `Message`

| Field            | Type                                              | Notes                                         |
| ---------------- | ------------------------------------------------- | --------------------------------------------- |
| `id`             | UUID                                              |                                               |
| `conversationId` | UUID                                              |                                               |
| `senderId`       | UUID                                              |                                               |
| `senderType`     | `"user" \| "product-store" \| "service-store"`    | Set by the server.                            |
| `receiverId`     | UUID                                              |                                               |
| `receiverType`   | `"user" \| "product-store" \| "service-store"`    | Set by the server.                            |
| `productId`      | UUID \| null                                      |                                               |
| `serviceId`      | UUID \| null                                      |                                               |
| `housingId`      | UUID \| null                                      |                                               |
| `offerId`        | UUID \| null                                      | Set on `offer` messages.                      |
| `type`           | `"text" \| "image" \| "video" \| "audio" \| "file" \| "system" \| "voicenote" \| "offer"` | As sent; `"text"` if it wasn't. |
| `content`        | string \| null                                    |                                               |
| `media`          | `ChatMedia[]` \| null                             |                                               |
| `status`         | `"sent" \| "delivered" \| "read" \| "failed"`     |                                               |
| `replyToId`      | UUID \| null                                      | Reserved; replies aren't supported yet.       |
| `isDeleted`      | boolean                                           |                                               |
| `isEdited`       | boolean                                           |                                               |
| `metadata`       | `{ editedAt?, deletedAt?, forwardedFrom? }` \| null |                                             |
| `createdAt`      | ISO date string                                   |                                               |
| `updatedAt`      | ISO date string                                   |                                               |

### `ChatMedia`

| Field       | Type   | Required | Notes                                                    |
| ----------- | ------ | -------- | -------------------------------------------------------- |
| `url`       | string | Yes      | Public URL of the uploaded file. Upload chat files with a signature from `POST /uploads/signature` `{ "purpose": "chat" }`, so they go to the `ECampusMart/chat` folder, not with listing photos. |
| `thumbnail` | string | No       | Preview image for images and videos.                     |
| `size`      | number | No       | Bytes.                                                   |
| `duration`  | number | No       | Seconds, for audio, video and voice notes.               |
| `mimeType`  | string | No       | For example `image/jpeg`, `audio/mp4`.                   |
| `type`      | string | No       | `image`, `video`, `audio`, `file` or `voicenote`.         |

### TypeScript types

```ts
type ParticipantType = 'user' | 'product-store' | 'service-store';
type MessageStatus = 'sent' | 'delivered' | 'read' | 'failed';
type MessageType =
  | 'text' | 'image' | 'video' | 'audio' | 'file' | 'system' | 'voicenote' | 'offer';

interface ChatMedia {
  url: string;
  thumbnail?: string;
  size?: number;
  duration?: number;
  mimeType?: string;
  type?: string;
}

interface ListingSummary {
  id: string;
  description: string;
  price: string;
  photo: string | null;
}

interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  senderType: ParticipantType;
  receiverId: string;
  receiverType: ParticipantType;
  productId: string | null;
  serviceId: string | null;
  housingId: string | null;
  type: MessageType;
  content: string | null;
  media: ChatMedia[] | null;
  status: MessageStatus;
  replyToId: string | null;
  isDeleted: boolean;
  isEdited: boolean;
  metadata: { editedAt?: string; deletedAt?: string; forwardedFrom?: string } | null;
  createdAt: string;
  updatedAt: string;
  // Only on GET /chat/conversations/:conversationId/messages
  product?: (ListingSummary & { name: string }) | null;
  service?: (ListingSummary & { title: string }) | null;
  housing?: (ListingSummary & { title: string }) | null;
  // On GET …/messages for messages with an offerId, and on new offer messages
  offer?: {
    id: string;
    sellerId: string;
    sellerType: ParticipantType;
    buyerId: string;
    productId: string;
    amount: number; // naira
    // Both null if the offer has no duration
    deliveryDuration: number | null;
    deliveryDurationUnit: 'hours' | 'days' | null;
    status: 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'expired' | 'expired-by-acceptance';
    metadata: string | null;
    expiresAt: string;
    createdAt: string;
    updatedAt: string;
  } | null;
  // Only on the new-message event and its acknowledgement, not over REST
  sender?: MessageSender | null;
}

// Who sent a message. A store's photo is its logo
interface MessageSender {
  id: string;
  type: ParticipantType;
  name: string;
  photo: string | null;
}

interface Conversation {
  id: string;
  type: 'private' | 'group';
  participants: string[];
  createdBy: string | null;
  isArchived: boolean;
  unReadCount: Record<string, number>;
  mutedBy: Record<string, boolean>;
  mutedUntil: Record<string, string>;
  clearedAt: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  lastMessage: Message | null;
  recipient: {
    id: string;
    type: ParticipantType;
    name: string;
    photo: string | null;
    ratingsAverage: number;
    ratingsCount: number;
  } | null;
}

// Client → server payloads
interface NewMessagePayload {
  senderId: string;
  receiverId: string;
  content?: string;   // required unless type is 'offer'
  type?: MessageType; // defaults to 'text'
  amount?: number;    // naira; required when type is 'offer'
  // Optional, for offers; send both or neither
  deliveryDuration?: number; // hours: 24, 48 or 72; days: a whole number from 1 to 14
  deliveryDurationUnit?: 'hours' | 'days';
  conversationId?: string;
  productId?: string;
  serviceId?: string;
  housingId?: string;
  media?: ChatMedia[];
}

interface IndicatorPayload {
  // typing, stop-typing, recording, stop-recording
  conversationId: string;
  senderId: string;
  receiverId: string;
}

interface MarkAllAsReadPayload {
  conversationId: string;
  senderId: string;   // you, the reader (user or store id)
  receiverId: string; // the other participant, who is told
}

// Server → client payloads
interface MessageDeliveredEvent {
  conversationId: string;
  messageIds: string[];
}

interface MarkAllAsReadEvent {
  conversationId: string;
}

interface ChatException {
  status: 'error';
  message: string;
}
```

---

## Errors

### Socket errors

A failed socket event emits `exception` on the same socket:

```json
{ "status": "error", "message": "Receiver 48c03f11-8cf5-4249-b1fe-304e3197f9bd not found" }
```

| Cause                                                                     | `message` (example)                                       |
| ------------------------------------------------------------------------- | --------------------------------------------------------- |
| Unknown field                                                             | `property extra should not exist`                         |
| Missing or invalid field                                                  | `conversationId must be a UUID; conversationId should not be empty` |
| `new-message` without `content`                                           | `content should not be empty`                             |
| Acting as someone who isn't you or your store (`new-message`)             | `You can only send as yourself or one of your stores`     |
| Acting as someone who isn't you or your store (other events)              | `You can only act as yourself or one of your stores`      |
| `conversationId` isn't a conversation between the sender and receiver     | `The conversation is not between the sender and receiver` |
| `senderId` and `receiverId` are the same                                  | `You can't send a message to yourself`                    |
| Offer without a valid `amount`                                            | `amount must be a positive number`                        |
| Delivery duration in hours that isn't 24, 48 or 72                        | `deliveryDuration in hours must be one of: 24, 48, 72`    |
| Delivery duration in days that isn't a whole number from 1 to 14 | `deliveryDuration in days must be a whole number from 1 to 14` |
| Offer on a product that doesn't exist                                     | `Product not found`                                       |
| Offer from someone other than the product's seller                        | `Only the seller of this product can make an offer on it` |
| Offer on a product that isn't `active`                                    | `This product is no longer available`                     |
| `receiverId` doesn't match a user or store                                | `Receiver <id> not found`                                 |
| Anything unexpected on the server                                         | `Internal server error`                                   |

Validation messages list every problem with the payload, separated by `; `. Server errors never include database details.

The `exception` payload may also carry a `cause` with the event name and the payload you sent; you can ignore it.

When an event fails, its acknowledgement callback isn't called, so add a timeout to `emitWithAck`:

```ts
const message = await socket.timeout(10_000).emitWithAck('new-message', payload);
```

### REST errors

```json
{ "statusCode": 403, "message": "You are not in this conversation", "error": "Forbidden" }
```

| Status | When                                                                                 |
| ------ | ------------------------------------------------------------------------------------ |
| `400`  | A path id isn't a valid UUID.                                                        |
| `401`  | Missing or invalid `Authorization` header.                                           |
| `403`  | The participant or conversation doesn't belong to the logged-in user or their stores. |

---

## Typical flows

### Opening the chat screen

1. Connect the socket with the access token (`auth: { token }`).
2. `GET /chat/conversations/:userId` for the conversation list. A user with stores can call it again with each store id to show store inboxes.
3. Listen for `new-message` to move conversations to the top and increase unread badges.

### Opening a conversation

1. `GET /chat/conversations/:conversationId/messages?limit=30`, then reverse the list to show oldest at the top.
2. Emit `mark-all-as-read` with `senderId` set to the current participant (you) and `receiverId` set to `recipient.id`. Clear the conversation's unread badge yourself.
3. When the user scrolls to the top, load `page=2`, `page=3`, and so on, until `nextPage` is `null`.

### Sending a message

1. Add the message to the UI immediately as "sending".
2. `emitWithAck('new-message', payload)`.
3. Replace it with the acknowledged message, which has a real `id` and a `status` of `sent` or `delivered`.
4. Update it to `delivered` when a `message-delivered` event lists its id.
5. On an `exception` or timeout, show it as failed with a retry option.

### Receiving a message

1. On `new-message`: if that conversation is open, append the message and emit `mark-all-as-read` (`senderId`: you, `receiverId`: the message's `senderId`). Otherwise increase the conversation's unread badge.
2. A message from someone not yet in the conversation list (a new chat) can be shown straight away with `sender.name` and `sender.photo`, and the listing it's about with `product`, `service` or `housing`, without loading anything first.
3. While the app is closed or in the background the socket is disconnected, so the message comes as a `chat-message` push instead. The push shows the sender's name as its title and their photo (or the store's logo) as its picture, and tapping it opens `data.conversationId`. See `docs/NOTIFICATIONS.md`.

### Showing read receipts

1. On `mark-all-as-read` with `{ conversationId }`, set every message you sent in that conversation to `read`.
2. When you open a conversation, trust the `status` from the REST messages list over any events you missed while offline.

### Starting a chat from a listing

Send the first `new-message` **without** `conversationId` and with the listing's id (`productId`, `serviceId` or `housingId`). Use the `conversationId` from the acknowledgement for everything after that.

For a store listing, set `receiverId` to the **store's id**, not the owner's user id, so the message lands in the store's inbox.

---

## Contact support

Users reach eCampusMart staff through a normal chat with the official **eCampusMart Support** account. Everything in this document works the same for it: send with `new-message`, load with `GET …/messages`, and get replies as `new-message` events or `chat-message` pushes.

### Open the support chat

```
POST /support/conversation
```

Opens the logged-in user's chat with Support, or returns the one they already have: a user has one support chat. Call it when the user taps **Contact support**, then show the conversation.

**Body:** every field is optional. Send what the user opened support from, so staff can see it straight away.

| Field           | Type   | Notes                                                                 |
| --------------- | ------ | --------------------------------------------------------------------- |
| `orderId`       | UUID   | An order the user is the buyer or seller of.                          |
| `transactionId` | UUID   | A transaction in the user's own wallet.                               |
| `screen`        | string | Where in the app, such as `failed-transaction`, `order-details` or `profile`: lowercase letters, numbers and dashes, up to 50 characters. |

Opening it again from somewhere else replaces what was sent before. An empty body (`{}`) keeps it.

**Response `200`**

```json
{
  "status": "success",
  "message": "Support chat open",
  "data": {
    "conversationId": "0b2ff029-745f-4c0b-a0f4-040d0870e744",
    "support": {
      "id": "7c1e4b2a-9d3f-4e8a-b6c5-1f2e3d4c5b6a",
      "name": "eCampusMart Support",
      "photo": null
    },
    "status": "open"
  }
}
```

- **Sending:** emit `new-message` with `conversationId`, `senderId` set to the user's id and `receiverId` set to `support.id`.
- **Replies** come from `support.id` with `senderType: "user"`. The `sender` on the event and the push's title is "eCampusMart Support". Staff names are never shown.
- **`status`** is staff's: `open`, `waiting_on_user` (staff replied and are waiting for the user) or `resolved`. A new message from the user always sets it back to `open`.
- **In the conversation list** the support chat shows like any other, with `recipient.name` "eCampusMart Support".

**Errors**

| Status | When |
| ------ | ---- |
| `400`  | An id isn't a UUID, `screen` has other characters, or an unknown field is sent. |
| `403`  | The order or transaction isn't the user's. |
| `404`  | The order or transaction doesn't exist. |

