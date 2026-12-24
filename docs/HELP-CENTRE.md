# Help Centre

Help Centre articles are written by eCampusMart's support team in the admin back office (admin
issue #26). The app reads the published ones from the backend instead of bundling them (mobile
issue ECampusMart/eCampusMartMobile#28).

Both routes need the Bearer token.

## The list

`GET /help/articles`, optionally `?topic=` and `?search=` (title and text). Published articles
only, grouped by topic and in the order support chose. Not paged: there are only a few dozen.

```json
{
  "status": "success",
  "count": 1,
  "data": [
    {
      "id": "5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f",
      "slug": "withdrawal-pending",
      "topic": "wallet-withdrawals",
      "title": "My withdrawal is pending",
      "body": "Most withdrawals arrive within an hour.\n\nStill need help? Contact support.",
      "position": 1,
      "updatedAt": "2026-12-24T09:30:00.000Z"
    }
  ]
}
```

| `topic`              | Section                 |
| -------------------- | ----------------------- |
| `wallet-withdrawals` | Wallet & withdrawals    |
| `listing-fees`       | Listing fees            |
| `orders-handover`    | Orders & handover code  |
| `identity-nin`       | Identity (NIN)          |
| `stores-plans`       | Stores & plans          |
| `account`            | Account                 |

`body` is **Markdown**.

## One article

`GET /help/articles/:slug`, the same fields for one article. Open articles by `slug`, for example
from a link in a support reply.

- An article that was renamed still opens by its old address; the answer has the new `slug`.
- A draft, or an address no article has had, answers `404`.
- Opening an article counts a view for the Help Centre's numbers (once per person per day), so
  fetch it when the person opens it rather than preloading every article this way. The list
  doesn't count views.
