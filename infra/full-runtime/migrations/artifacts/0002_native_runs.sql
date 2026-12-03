-- Typed native-run projection in the same dedicated catalog database.
-- Run sequences are independent of visualization sequences.
CREATE TABLE IF NOT EXISTS native_run_catalog (
 project_scope TEXT NOT NULL,
 run_id TEXT NOT NULL,
 seq INTEGER NOT NULL,
 revision INTEGER NOT NULL,
 model_sha256 TEXT NOT NULL,
 run_sha256 TEXT NOT NULL,
 run_bytes INTEGER NOT NULL,
 ltm_sha256 TEXT NOT NULL,
 ltm_bytes INTEGER NOT NULL,
 feedback_sha256 TEXT NOT NULL,
 feedback_bytes INTEGER NOT NULL,
 metadata TEXT NOT NULL,
 PRIMARY KEY (project_scope,run_id),
 UNIQUE (project_scope,seq)
);
CREATE INDEX IF NOT EXISTS native_run_catalog_revision ON native_run_catalog(project_scope,revision,seq);
CREATE INDEX IF NOT EXISTS native_run_catalog_model ON native_run_catalog(project_scope,model_sha256,seq);
