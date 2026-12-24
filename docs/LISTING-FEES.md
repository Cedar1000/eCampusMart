# Listing fees

Listing fees are taken from the user's wallet when they list something. eCampusMart's
super-admins can now change them from the admin back office (admin issue #24); until they do,
they are the same as before.

| Listing | Default fee | Charged |
| ------- | ----------- | ------- |
| Product | ₦100 per unit | When it's listed, and again per unit on restock |
| Housing | ₦500 per listing | When it's listed |
| Service | ₦0 | When it's listed, if a super-admin sets a fee above ₦0. Services are otherwise covered by their store's plan |

**Always read the current fees from `GET /fees`** (in naira) rather than building them into the
app. A change applies to listings created after it.

```json
{
  "status": "success",
  "data": {
    "currency": "NGN",
    "product": { "perUnit": 100 },
    "housing": { "perListing": 500 },
    "service": { "perListing": 0 }
  }
}
```

## A service fee

If a service fee is set, creating a service (`POST /services`) takes it from the owner's wallet,
as housing does:

- Not enough in the wallet: `403` "Insufficient wallet balance to list a service". Nothing is
  saved.
- Otherwise the fee is taken with the service in one step. The wallet history shows a debit with
  `description: "service-upload"`, and the user gets the usual `wallet-debited` notification with
  `serviceId` (see [NOTIFICATIONS.md](NOTIFICATIONS.md)).

Show the fee before the user confirms, as for products and housing.

## Categories and handover locations are read only

The app can still read product and service categories and campus handover locations
(`GET /product-categories`, `GET /service-categories`, `GET /campus-locations`). Creating,
renaming and deleting them is now done only by super-admins in the admin back office, so the app's
`POST`, `PATCH` and `DELETE` routes for them are gone.
