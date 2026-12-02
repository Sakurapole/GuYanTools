CREATE TABLE IF NOT EXISTS knowledge_asset_versions (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    hash TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    metadata_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (asset_id) REFERENCES knowledge_assets(id) ON DELETE CASCADE,
    UNIQUE (asset_id, version),
    UNIQUE (asset_id, hash)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_asset_versions_asset
    ON knowledge_asset_versions(asset_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_asset_versions_hash
    ON knowledge_asset_versions(asset_id, hash);
