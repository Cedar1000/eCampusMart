-- Top-ups that were never paid (pending or failed) were saved with
-- afterBalance = beforeBalance + amount, as if they had been credited.
-- Nothing was credited, so the balance didn't move.
UPDATE "transaction"
SET "afterBalance" = "beforeBalance"
WHERE description = 'fund'
  AND status IN ('pending', 'failed')
  AND "afterBalance" IS DISTINCT FROM "beforeBalance";

-- Failed withdrawals were refunded, so overall they moved nothing: show the
-- refunded balance on both sides instead of before < after.
UPDATE "transaction"
SET "beforeBalance" = "afterBalance"
WHERE description = 'withdraw'
  AND status = 'failed'
  AND "afterBalance" IS DISTINCT FROM "beforeBalance";
