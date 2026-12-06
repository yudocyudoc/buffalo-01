-- Typed experiment metadata in the dedicated artifact index database.
CREATE TABLE IF NOT EXISTS experiment_catalog (
 project_scope TEXT NOT NULL,
 family TEXT NOT NULL,
 record_id TEXT NOT NULL,
 seq INTEGER NOT NULL,
 revision INTEGER NOT NULL,
 model_sha256 TEXT NOT NULL,
 sha256 TEXT NOT NULL,
 bytes INTEGER NOT NULL,
 metadata TEXT NOT NULL,
 PRIMARY KEY (project_scope,family,record_id),
 UNIQUE (project_scope,seq)
);
CREATE INDEX IF NOT EXISTS experiment_catalog_family ON experiment_catalog(project_scope,family,seq);
CREATE INDEX IF NOT EXISTS experiment_catalog_revision ON experiment_catalog(project_scope,revision,seq);
CREATE INDEX IF NOT EXISTS experiment_catalog_model ON experiment_catalog(project_scope,model_sha256,seq);
CREATE INDEX IF NOT EXISTS experiment_catalog_record ON experiment_catalog(project_scope,record_id,seq);
