-- STAGED ONLY. Explicit operator review/application required. Never auto-discovered at startup.
-- No prompts, images, tokens or provider response bodies enter the accounting ledger.
BEGIN;
CREATE TABLE "BodyStudioAIBudget" (
  "profileId" TEXT PRIMARY KEY REFERENCES "Profile"(id) ON DELETE CASCADE,
  "limitMicros" BIGINT NOT NULL DEFAULT 5000000 CHECK ("limitMicros" BETWEEN 10000 AND 1000000000),
  "warningMicros" BIGINT NOT NULL DEFAULT 1000000 CHECK ("warningMicros" BETWEEN 0 AND "limitMicros"),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "BodyStudioAICost" (
  id TEXT PRIMARY KEY,
  "profileId" TEXT NOT NULL REFERENCES "Profile"(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  provider TEXT NOT NULL CHECK (length(provider) BETWEEN 1 AND 100),
  model TEXT NOT NULL CHECK (length(model) BETWEEN 1 AND 100),
  operation TEXT NOT NULL CHECK (operation IN ('generate','edit','regenerate','isolate')),
  tier TEXT NOT NULL CHECK (tier IN ('draft','standard','premium')),
  "quoteId" TEXT NOT NULL CHECK (length("quoteId") BETWEEN 1 AND 200),
  "reservedMicros" BIGINT NOT NULL CHECK ("reservedMicros" BETWEEN 1 AND 1000000000),
  "actualMicros" BIGINT CHECK ("actualMicros" BETWEEN 0 AND 1000000000),
  "actualEvidence" TEXT CHECK (length("actualEvidence") BETWEEN 1 AND 200),
  status TEXT NOT NULL CHECK (status IN ('reserved','submitted','completed_estimate','unknown','released','reconciled')),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((status='reconciled' AND "actualMicros" IS NOT NULL AND "actualEvidence" IS NOT NULL) OR
         (status<>'reconciled' AND "actualMicros" IS NULL AND "actualEvidence" IS NULL))
);
CREATE INDEX "BodyStudioAICost_owner_month" ON "BodyStudioAICost"("profileId",month,status);
COMMIT;
