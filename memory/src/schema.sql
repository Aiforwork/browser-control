CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE grants (
  grant_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  browser_instance_id TEXT NOT NULL,
  origin_scope TEXT NOT NULL,
  label TEXT NOT NULL,
  policy_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER
) STRICT;

CREATE TABLE grant_indexes (
  grant_id TEXT PRIMARY KEY REFERENCES grants(grant_id),
  fts_table TEXT NOT NULL UNIQUE,
  tokenizer_version TEXT NOT NULL,
  built_at INTEGER NOT NULL
) STRICT;

CREATE TABLE captures (
  grant_id TEXT NOT NULL REFERENCES grants(grant_id),
  capture_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  latest_revision_id TEXT,
  first_observed_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active', 'forgotten')),
  bytes INTEGER NOT NULL,
  PRIMARY KEY (grant_id, capture_id)
) STRICT;

CREATE TABLE raw_revisions (
  grant_id TEXT NOT NULL REFERENCES grants(grant_id),
  revision_id TEXT NOT NULL,
  capture_id TEXT NOT NULL,
  revision_label TEXT NOT NULL,
  text TEXT NOT NULL,
  text_sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  coverage TEXT NOT NULL CHECK (coverage IN ('partial', 'completeWithinScope')),
  extraction_scope TEXT NOT NULL,
  extractor_version TEXT NOT NULL,
  provenance_json TEXT NOT NULL,
  PRIMARY KEY (grant_id, revision_id),
  UNIQUE (grant_id, capture_id, revision_label),
  UNIQUE (grant_id, revision_id, capture_id),
  FOREIGN KEY (grant_id, capture_id) REFERENCES captures(grant_id, capture_id) ON DELETE CASCADE
) STRICT;

CREATE TABLE chunks (
  grant_id TEXT NOT NULL REFERENCES grants(grant_id),
  revision_id TEXT NOT NULL,
  capture_id TEXT NOT NULL,
  chunk_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  offset_unit TEXT NOT NULL CHECK (offset_unit = 'utf16-code-unit'),
  chunker_version TEXT NOT NULL,
  text TEXT NOT NULL,
  text_sha256 TEXT NOT NULL,
  search_text TEXT NOT NULL,
  heading_path TEXT NOT NULL,
  block_kind TEXT NOT NULL,
  PRIMARY KEY (grant_id, chunk_id),
  UNIQUE (grant_id, revision_id, ordinal),
  FOREIGN KEY (grant_id, revision_id) REFERENCES raw_revisions(grant_id, revision_id) ON DELETE CASCADE,
  FOREIGN KEY (grant_id, revision_id, capture_id) REFERENCES raw_revisions(grant_id, revision_id, capture_id) ON DELETE CASCADE
) STRICT;

CREATE TABLE links (
  grant_id TEXT NOT NULL REFERENCES grants(grant_id),
  link_id TEXT NOT NULL,
  source_revision_id TEXT NOT NULL,
  capture_id TEXT NOT NULL,
  target_url TEXT NOT NULL,
  target_origin TEXT NOT NULL,
  anchor_text TEXT NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  offset_unit TEXT NOT NULL CHECK (offset_unit = 'utf16-code-unit'),
  kind TEXT NOT NULL CHECK (kind IN ('markdown', 'autolink', 'bare-url')),
  extractor_version TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  PRIMARY KEY (grant_id, link_id),
  UNIQUE (grant_id, source_revision_id, target_url, start_offset, end_offset),
  FOREIGN KEY (grant_id, source_revision_id) REFERENCES raw_revisions(grant_id, revision_id) ON DELETE CASCADE,
  FOREIGN KEY (grant_id, source_revision_id, capture_id) REFERENCES raw_revisions(grant_id, revision_id, capture_id) ON DELETE CASCADE
) STRICT;

CREATE TABLE tombstones (
  tombstone_id TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('capture', 'grant', 'expiry')),
  target_hash TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  reason_text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  prior_counts_json TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  prev_hash TEXT NOT NULL,
  chain_hash TEXT NOT NULL,
  ledger_seq INTEGER NOT NULL
) STRICT;

CREATE TABLE ledger_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_seq INTEGER NOT NULL,
  last_hash TEXT NOT NULL
) STRICT;

CREATE INDEX captures_state_idx ON captures (grant_id, state);
CREATE INDEX raw_revisions_capture_idx ON raw_revisions (grant_id, capture_id);
CREATE INDEX chunks_revision_idx ON chunks (grant_id, revision_id);
CREATE INDEX links_revision_idx ON links (grant_id, source_revision_id);
CREATE INDEX tombstones_target_idx ON tombstones (grant_id, kind, target_hash);

CREATE TRIGGER raw_revisions_no_update
BEFORE UPDATE ON raw_revisions
BEGIN
  SELECT RAISE(ABORT, 'E_RAW_IMMUTABLE');
END;

INSERT INTO meta (key, value) VALUES ('schema_id', 'web-memory-v1-integrity1');
INSERT INTO ledger_state (id, last_seq, last_hash) VALUES (1, 0, '');
