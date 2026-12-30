-- Persistent Image Studio jobs and reproducible recipes.

CREATE TABLE IF NOT EXISTS ai_image_jobs (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    run_id TEXT,
    operation TEXT NOT NULL CHECK (operation IN ('generate', 'edit')),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    recipe_json TEXT NOT NULL,
    error_json TEXT,
    output_asset_ids_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES ai_workspace_sessions(id) ON DELETE SET NULL,
    FOREIGN KEY (run_id) REFERENCES ai_workspace_runs(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS ai_image_recipes (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('generate', 'edit')),
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    recipe_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (job_id) REFERENCES ai_image_jobs(id) ON DELETE CASCADE,
    UNIQUE (job_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_image_jobs_session_updated
    ON ai_image_jobs(session_id, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_image_jobs_run
    ON ai_image_jobs(run_id);
CREATE INDEX IF NOT EXISTS idx_ai_image_jobs_status_updated
    ON ai_image_jobs(status, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_image_recipes_job
    ON ai_image_recipes(job_id);
