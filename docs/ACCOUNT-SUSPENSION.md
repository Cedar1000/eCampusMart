# Suspended and banned accounts

Staff can suspend or ban a user from the admin back office (admin issue #13). This is what the
mobile app sees, so it can show the "account suspended" screen.

## What the app gets

While an account is suspended or banned, **every authenticated request**, **sign-in** (email,
phone or Google), **sign-up verification**, **password reset** and **token refresh** answer:

```
403 Forbidden
{
  "statusCode": 403,
  "message": "Your account is suspended until 2027-01-15T00:00:00.000Z",
  "error": "Forbidden",
  "code": "ACCOUNT_SUSPENDED",
  "suspension": {
    "kind": "suspension",
    "messageToUser": "Your account is suspended while we look into reports about a listing.",
    "until": "2027-01-15T00:00:00.000Z"
  }
}
```

- `code` is `ACCOUNT_SUSPENDED` or `ACCOUNT_BANNED`. React to the code, not the HTTP status or the
  message.
- `suspension.messageToUser` is what staff wrote for the user. When they wrote nothing it's a
  generic message, so it's never empty. Show it on the screen as it is.
- `suspension.until` is when a suspension ends, or `null`: until staff lift it. Always `null` for
  a ban.
- Suspending or banning also ends every session: tokens stop working, chat sockets close and push
  notifications stop. The app's next request gets this 403, not a 401, so it can go straight to
  the screen. Don't send the user to sign-in.

When a suspension ends (staff lift it, or `until` passes), the user signs in again as usual.

## What happens to their listings

The user's products, services and housing are hidden from everyone else while the account is
suspended or banned: public lists and searches skip them, their pages answer `404`, they drop out
of other people's favourites, and they can't be ordered. Their own status is unchanged, so they
come back as they were when the suspension ends.

## Bans and identity checks

A banned user's verified NIN stays attached to their account, so it can't be verified on another
account.
