# Reporting

Users can report a listing, a user or store, a chat message or a review (admin issue #18; mobile
issue ECampusMart/eCampusMartMobile#52). Each report goes to the reports queue that moderators
work in the admin back office.

## Sending a report

`POST /reports` with the Bearer token.

| Field         | Required          | Meaning                                                                                |
| ------------- | ----------------- | -------------------------------------------------------------------------------------- |
| `targetType`  | yes               | `listing`, `user`, `message` or `review`                                                |
| `targetId`    | yes               | The listing, the user or store, the message or the review                              |
| `listingKind` | for a listing     | `product`, `service` or `housing`                                                      |
| `category`    | yes               | The reason, from the list below for that `targetType`                                   |
| `details`     | no                | The user's own note, up to 1,000 characters. Blank is treated as none                  |

```json
{
  "targetType": "listing",
  "listingKind": "product",
  "targetId": "9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a",
  "category": "scam",
  "details": "Asked me to pay before we meet"
}
```

**`user` covers profiles of both kinds.** Send a user's id for a person's profile, or a product or
service store's id for a store's profile.

## The reasons

Show only the reasons for the thing being reported. Any other reason is refused with `400`.

| Label                 | `category`              | Listing | User or store | Message | Review |
| --------------------- | ----------------------- | :-----: | :-----------: | :-----: | :----: |
| Scam                  | `scam`                  |    ✓    |       ✓       |    ✓    |        |
| Prohibited item       | `prohibited_item`       |    ✓    |               |         |        |
| Harassment            | `harassment`            |         |       ✓       |    ✓    |   ✓    |
| Spam                  | `spam`                  |    ✓    |       ✓       |    ✓    |   ✓    |
| Fake review           | `fake_review`           |         |               |         |   ✓    |
| Impersonation         | `impersonation`         |    ✓    |       ✓       |         |        |
| Inappropriate content | `inappropriate_content` |    ✓    |       ✓       |    ✓    |   ✓    |
| Something else        | `other`                 |    ✓    |       ✓       |    ✓    |   ✓    |

## The answer

`201` for a new report:

```json
{
  "status": "success",
  "message": "Thanks for telling us. We'll take a look.",
  "data": {
    "id": "5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f",
    "targetType": "listing",
    "targetId": "9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a",
    "listingKind": "product",
    "category": "scam",
    "details": "Asked me to pay before we meet",
    "createdAt": "2026-12-24T09:30:00.000Z"
  }
}
```

**Reporting the same thing again** while the user's earlier report on it is still waiting answers
`200` with that earlier report, and nothing new is saved. Show the same confirmation. Once a
moderator has decided it, the user can report it again.

The answer never says what will happen or when. Neither should the confirmation screen.

**Chat messages:** reporting a message is the only way a chat becomes visible to eCampusMart staff,
and they see only the reported message and the messages around it, never the rest of the chat. Say
that in the confirmation for a message report.

## What can't be reported

| Answer | When                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------- |
| `400`  | A missing or invalid field, `listingKind` missing for a listing, a reason that doesn't fit, or a note over 1,000 characters |
| `400`  | The user's own listing, profile, store, message or review ("You can't report your own listing")         |
| `404`  | Nothing with that id; a listing hidden from them (its page is a 404 too); a deleted account or message; a message in a chat they aren't in |
| `429`  | More than 20 reports in 24 hours. A repeat of a waiting report doesn't count                            |

Suspended and banned users get the usual `403` (see [ACCOUNT-SUSPENSION.md](ACCOUNT-SUSPENSION.md)).

## After a decision

Moderators decide each report in the admin back office's reports queue (admin issue #21). Other
waiting reports on the same thing are usually decided with it.

- **The reporter** gets a `report-reviewed` push and notification ("Thanks for your report"). It
  never says what was done. See [NOTIFICATIONS.md](NOTIFICATIONS.md#report-reviewed).
- **The person reported** may be:
  - **warned:** an `account-warned` push and notification, in standard words;
  - **suspended or banned:** see [ACCOUNT-SUSPENSION.md](ACCOUNT-SUSPENSION.md).
- **A listing** may be hidden or removed: see [LISTING-MODERATION.md](LISTING-MODERATION.md).
- **A review** may be removed: it disappears from `GET /review`, and the store's or user's
  `ratingsCount` and `ratingsAverage` are recounted without it. Moderators can also remove a
  review without a report, and restore one later, which puts it back and recounts the rating
  (admin issue #22).
- **A message** may be removed: it stays in the chat with `isDeleted: true`, and `content` and
  `media` come back `null`, in the message list and as a chat's `lastMessage`. Show "This message
  was removed".

## What moderators get

What was reported is copied into the report when it's made: the listing's title or the user's or
store's name, the message's text, or the review's text and stars. Editing or deleting it afterwards
doesn't change what moderators see.

Each report is due for a decision within **24 hours** for scam, harassment, prohibited item and
impersonation, and **72 hours** for the rest.
