-- STAGED ONLY. Operator must review/apply to the selected database explicitly.
-- Deliberately outside migrations/postgresql: existing application readiness is unchanged.
BEGIN;
CREATE TABLE "BodyStudioProject" (
  id TEXT PRIMARY KEY,
  "profileId" TEXT NOT NULL REFERENCES "Profile"(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  document JSONB NOT NULL CHECK (jsonb_typeof(document)='object'),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (id,"profileId")
);
CREATE INDEX "BodyStudioProject_owner" ON "BodyStudioProject"("profileId","updatedAt");
CREATE TABLE "BodyStudioAsset" (
  id TEXT PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "profileId" TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('body','artwork','reference')),
  "mimeType" TEXT NOT NULL CHECK ("mimeType"='image/png'),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0 AND width::bigint * height <= 20000000),
  size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 25165824),
  bytes BYTEA NOT NULL CHECK (octet_length(bytes)=size),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("projectId","profileId") REFERENCES "BodyStudioProject"(id,"profileId") ON DELETE CASCADE
);
CREATE INDEX "BodyStudioAsset_project" ON "BodyStudioAsset"("projectId","profileId");
CREATE INDEX "BodyStudioAsset_owner" ON "BodyStudioAsset"("profileId");
CREATE TABLE "BodyStudioRevision" (
  id TEXT PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "profileId" TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  title TEXT NOT NULL,
  document JSONB NOT NULL CHECK (jsonb_typeof(document)='object'),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("projectId",version),
  FOREIGN KEY ("projectId","profileId") REFERENCES "BodyStudioProject"(id,"profileId") ON DELETE CASCADE
);
CREATE INDEX "BodyStudioRevision_owner" ON "BodyStudioRevision"("projectId","profileId",version);
CREATE TABLE "BodyStudioPrompt" (
  id TEXT PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "profileId" TEXT NOT NULL,
  original TEXT NOT NULL CHECK (length(original) BETWEEN 1 AND 8000),
  optimized TEXT NOT NULL CHECK (length(optimized) BETWEEN 1 AND 16000),
  spec JSONB NOT NULL CHECK (jsonb_typeof(spec)='object'),
  approved BOOLEAN NOT NULL CHECK (approved=true),
  "optimizationEnabled" BOOLEAN NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("projectId","profileId") REFERENCES "BodyStudioProject"(id,"profileId") ON DELETE CASCADE
);
CREATE INDEX "BodyStudioPrompt_owner" ON "BodyStudioPrompt"("projectId","profileId","createdAt");
COMMIT;
