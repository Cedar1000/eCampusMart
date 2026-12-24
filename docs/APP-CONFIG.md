# Force update and maintenance

eCampusMart's super-admins set these switches from the admin back office (admin issue #27). The
app reads them at launch (mobile issue ECampusMart/eCampusMartMobile#28).

## Read them at launch

`GET /app-config`. **No sign-in needed**, so read it before anything else, on every launch and
when the app comes back to the foreground. A change reaches the API within a few seconds.

```json
{
  "status": "success",
  "data": {
    "minAppVersion": { "ios": "1.4.0", "android": "1.4.0" },
    "maintenance": { "enabled": false, "message": null },
    "banner": {
      "message": "Exams week: meet in busy places for handovers.",
      "campusIds": ["3f6c2a8e-1b4d-4c1a-9a7e-2f1d6b8c9e01"]
    },
    "updatedAt": "2026-12-01T09:00:00.000Z"
  }
}
```

| Field | What the app does |
| ----- | ----------------- |
| `minAppVersion.ios` / `.android` | If the app's own version is lower (compare as numbers, part by part: `1.10.0` is newer than `1.9.0`), show a screen that only offers the store update. `0.0.0` means no minimum |
| `maintenance.enabled` | Show the maintenance screen with `message` (or a standard one when it's `null`), and check `/app-config` again every minute or so |
| `banner` | If not `null`, show `message` at the top of the app. `campusIds` empty means everyone; otherwise only users on one of those campuses |

## Maintenance on the API

While maintenance is on, **every app API call answers `503`**, whatever the app does:

```json
{
  "statusCode": 503,
  "message": "Back at 11pm",
  "error": "Service Unavailable",
  "code": "MAINTENANCE"
}
```

Treat `code: MAINTENANCE` on any call as "show the maintenance screen", in case maintenance starts
while the app is open. `/app-config` keeps answering, so the app knows when it's over. The chat
socket isn't closed by maintenance, but the HTTP calls behind it are.

The force-update minimum isn't enforced by the API, since the app doesn't send its version: the
app does that check itself.
