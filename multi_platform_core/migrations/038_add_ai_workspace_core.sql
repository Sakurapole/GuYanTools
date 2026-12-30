-- Phase 0 AI Workspace core entities.
-- Keep the legacy AI tables intact and provide a normalized compatibility layer.

CREATE TABLE IF NOT EXISTS ai_workspace_sessions (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('chat', 'research', 'canvas', 'image')),
    project_id TEXT,
    title TEXT NOT NULL,
    model_profile_id TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    metadata_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ai_workspace_runs (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    mode TEXT NOT NULL CHECK (mode IN ('chat', 'research', 'canvas', 'image')),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'paused', 'succeeded', 'failed', 'cancelled')),
    parent_run_id TEXT,
    input_message_id TEXT,
    model_route_json TEXT,
    usage_json TEXT,
    error_json TEXT,
    started_at TEXT,
    finished_at TEXT,
    cancel_requested_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES ai_workspace_sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_run_id) REFERENCES ai_workspace_runs(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS ai_workspace_run_events (
    event_id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    seq INTEGER NOT NULL CHECK (seq >= 0),
    type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (run_id) REFERENCES ai_workspace_runs(id) ON DELETE CASCADE,
    UNIQUE (run_id, seq)
);

CREATE TABLE IF NOT EXISTS ai_workspace_artifacts (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    kind TEXT NOT NULL,
    title TEXT,
    active_version_id TEXT,
    created_by_run_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES ai_workspace_sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by_run_id) REFERENCES ai_workspace_runs(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS ai_workspace_artifact_versions (
    id TEXT PRIMARY KEY,
    artifact_id TEXT NOT NULL,
    version_no INTEGER NOT NULL CHECK (version_no > 0),
    parent_version_id TEXT,
    content_ref TEXT NOT NULL,
    preview_ref TEXT,
    patch_json TEXT,
    created_by_run_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (artifact_id) REFERENCES ai_workspace_artifacts(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_version_id) REFERENCES ai_workspace_artifact_versions(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by_run_id) REFERENCES ai_workspace_runs(id) ON DELETE SET NULL,
    UNIQUE (artifact_id, version_no)
);

CREATE TABLE IF NOT EXISTS ai_workspace_assets (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    storage_ref TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    source_run_id TEXT,
    parent_asset_id TEXT,
    metadata_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (source_run_id) REFERENCES ai_workspace_runs(id) ON DELETE SET NULL,
    FOREIGN KEY (parent_asset_id) REFERENCES ai_workspace_assets(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_workspace_sessions_updated
    ON ai_workspace_sessions(updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_workspace_runs_session_updated
    ON ai_workspace_runs(session_id, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_workspace_runs_status_updated
    ON ai_workspace_runs(status, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_workspace_run_events_run_seq
    ON ai_workspace_run_events(run_id, seq);
CREATE INDEX IF NOT EXISTS idx_ai_workspace_artifacts_session_updated
    ON ai_workspace_artifacts(session_id, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_workspace_artifact_versions_artifact_version
    ON ai_workspace_artifact_versions(artifact_id, version_no DESC);
CREATE INDEX IF NOT EXISTS idx_ai_workspace_assets_source_created
    ON ai_workspace_assets(source_run_id, created_at DESC, id DESC);
