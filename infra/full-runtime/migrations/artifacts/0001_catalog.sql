-- Derived metadata index only. Apply to a dedicated artifact D1 database.
-- The project DO manifest remains authoritative. No object bytes in D1.
CREATE TABLE IF NOT EXISTS artifact_catalog (
 project_scope TEXT NOT NULL,
 artifact_id TEXT NOT NULL,
 seq INTEGER NOT NULL,
 kind TEXT NOT NULL,
 conversation_id TEXT NOT NULL,
 turn_id TEXT NOT NULL,
 run1 TEXT NOT NULL,
 revision1 INTEGER NOT NULL,
 run2 TEXT,
 revision2 INTEGER,
 generated_at TEXT NOT NULL,
 sha256 TEXT NOT NULL,
 bytes INTEGER NOT NULL,
 metadata TEXT NOT NULL,
 PRIMARY KEY (project_scope,artifact_id),
 UNIQUE (project_scope,seq)
);
CREATE INDEX IF NOT EXISTS artifact_catalog_kind ON artifact_catalog(project_scope,kind,seq);
CREATE INDEX IF NOT EXISTS artifact_catalog_run1 ON artifact_catalog(project_scope,run1,seq);
CREATE INDEX IF NOT EXISTS artifact_catalog_run2 ON artifact_catalog(project_scope,run2,seq);
CREATE INDEX IF NOT EXISTS artifact_catalog_revision1 ON artifact_catalog(project_scope,revision1,seq);
CREATE INDEX IF NOT EXISTS artifact_catalog_revision2 ON artifact_catalog(project_scope,revision2,seq);
