-- On 17 Dec the expiry sweep moved the end of an unpaid trial forward by a
-- whole plan period (to Paystack's next payment date), making it look like a
-- year-long free trial. A trial row's end is the first charge date, never more
-- than a month or so away, so a trial still active more than 60 days ahead can
-- only be one of these. Put its end back by one period: the sweep then expires
-- it within the hour, takes the store off Explore and stops the Paystack
-- subscription.
--
-- Check first what it will change:
--   SELECT s.id, s."storeId", s."expiresAt", p.type
--   FROM subscription s JOIN subscription_plan p ON p.id::text = s."planId"::text
--   WHERE s."isTrial" AND s.status = 'active'
--     AND s."expiresAt" > now() + interval '60 days';
UPDATE subscription s
SET "expiresAt" = s."expiresAt" - CASE
    WHEN p.type = 'yearly' THEN interval '1 year'
    ELSE interval '1 month'
  END
FROM subscription_plan p
WHERE p.id::text = s."planId"::text
  AND s."isTrial"
  AND s.status = 'active'
  AND s."expiresAt" > now() + interval '60 days';
