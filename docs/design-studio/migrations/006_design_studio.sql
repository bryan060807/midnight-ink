-- Additive Design Studio 2.0 migration. Back up the selected database before applying.
BEGIN;
CREATE TABLE "DesignArtwork" (
 id TEXT PRIMARY KEY, "profileId" TEXT NOT NULL REFERENCES "Profile"(id) ON DELETE CASCADE,
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120), style TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '',
 tags JSONB NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(tags)='array'), favorite BOOLEAN NOT NULL DEFAULT false,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0), "currentRevisionId" TEXT NOT NULL,
 "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(id,"profileId")
);
CREATE INDEX "DesignArtwork_owner" ON "DesignArtwork"("profileId","updatedAt");
CREATE TABLE "DesignArtworkRevision" (
 id TEXT PRIMARY KEY,"designId" TEXT NOT NULL,"profileId" TEXT NOT NULL,kind TEXT NOT NULL,
 width INTEGER NOT NULL CHECK(width>0),height INTEGER NOT NULL CHECK(height>0 AND width::bigint*height<=20000000),
 bytes BYTEA NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 25165824),
 provenance JSONB NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(provenance)='object'),
 "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(id,"profileId"),UNIQUE(id,"designId","profileId"),FOREIGN KEY("designId","profileId") REFERENCES "DesignArtwork"(id,"profileId") ON DELETE CASCADE
);
CREATE INDEX "DesignArtworkRevision_owner" ON "DesignArtworkRevision"("designId","profileId");
ALTER TABLE "DesignArtwork" ADD CONSTRAINT "DesignArtwork_current_revision" FOREIGN KEY("currentRevisionId",id,"profileId") REFERENCES "DesignArtworkRevision"(id,"designId","profileId") DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE "DesignFlashSheet" (
 id TEXT PRIMARY KEY,"profileId" TEXT NOT NULL REFERENCES "Profile"(id) ON DELETE CASCADE,
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 document JSONB NOT NULL CHECK(jsonb_typeof(document)='object'),
 "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "DesignFlashSheet_owner" ON "DesignFlashSheet"("profileId","updatedAt");
CREATE TABLE "DesignBodyLink" (
 "profileId" TEXT NOT NULL REFERENCES "Profile"(id) ON DELETE CASCADE,"projectId" TEXT NOT NULL,"layerId" TEXT NOT NULL,
 "designId" TEXT NOT NULL,"revisionId" TEXT NOT NULL,"assetId" TEXT NOT NULL,
 PRIMARY KEY("projectId","layerId"),
 FOREIGN KEY("projectId","profileId") REFERENCES "BodyStudioProject"(id,"profileId") ON DELETE CASCADE,
 FOREIGN KEY("designId","profileId") REFERENCES "DesignArtwork"(id,"profileId") ON DELETE CASCADE
);
-- Existing runtime role receives data access only; no schema CREATE privilege.
CREATE TABLE "DesignAiRequest" (
 id TEXT NOT NULL,"profileId" TEXT NOT NULL REFERENCES "Profile"(id) ON DELETE CASCADE,
 status TEXT NOT NULL CHECK(status IN ('submitted','completed','uncertain')),
 "designId" TEXT,"revisionId" TEXT,"createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(id,"profileId")
);
GRANT SELECT,INSERT,UPDATE,DELETE ON "DesignArtwork","DesignArtworkRevision","DesignFlashSheet","DesignBodyLink","DesignAiRequest" TO midnight_ink_app;
COMMIT;
