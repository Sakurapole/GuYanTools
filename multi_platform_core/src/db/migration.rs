use super::error::{DbError, DbResult};
use rusqlite::Connection;

/// 运行数据库迁移
pub fn run_migrations(conn: &Connection) -> DbResult<()> {
    // 创建迁移记录表
    conn.execute(
        r#"
        CREATE TABLE IF NOT EXISTS _migrations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        "#,
        [],
    )
    .map_err(|e| DbError::MigrationFailed(format!("创建迁移表失败: {}", e)))?;

    // 定义迁移列表（按顺序执行）
    let migrations = vec![
        ("001_init", include_str!("../../migrations/001_init.sql")),
        (
            "002_add_projects",
            include_str!("../../migrations/002_add_projects.sql"),
        ),
        (
            "003_add_settings",
            include_str!("../../migrations/003_add_settings.sql"),
        ),
        (
            "004_add_home_layout",
            include_str!("../../migrations/004_add_home_layout.sql"),
        ),
        (
            "005_add_background_fields",
            include_str!("../../migrations/005_add_background_fields.sql"),
        ),
        (
            "006_add_todo",
            include_str!("../../migrations/006_add_todo.sql"),
        ),
        (
            "007_extend_home_widgets_builtin",
            include_str!("../../migrations/007_extend_home_widgets_builtin.sql"),
        ),
        (
            "008_extend_home_workspace_bg",
            include_str!("../../migrations/008_extend_home_workspace_bg.sql"),
        ),
        (
            "009_add_plugins_table",
            include_str!("../../migrations/009_add_plugins_table.sql"),
        ),
        (
            "010_add_ssh_profiles",
            include_str!("../../migrations/010_add_ssh_profiles.sql"),
        ),
        (
            "011_add_ftp_client",
            include_str!("../../migrations/011_add_ftp_client.sql"),
        ),
        (
            "012_add_ssh_port_forwards",
            include_str!("../../migrations/012_add_ssh_port_forwards.sql"),
        ),
        (
            "013_add_ssh_certificate_paths",
            include_str!("../../migrations/013_add_ssh_certificate_paths.sql"),
        ),
        (
            "014_add_ssh_managed_keys",
            include_str!("../../migrations/014_add_ssh_managed_keys.sql"),
        ),
        (
            "015_add_host_ca_key_paths",
            include_str!("../../migrations/015_add_host_ca_key_paths.sql"),
        ),
        (
            "016_extend_ftp_transfer_tree_history",
            include_str!("../../migrations/016_extend_ftp_transfer_tree_history.sql"),
        ),
        (
            "017_add_multi_device_clipboard",
            include_str!("../../migrations/017_add_multi_device_clipboard.sql"),
        ),
        (
            "018_add_mobile_home_layouts",
            include_str!("../../migrations/018_add_mobile_home_layouts.sql"),
        ),
        (
            "019_add_ssh_profile_folders",
            include_str!("../../migrations/019_add_ssh_profile_folders.sql"),
        ),
        (
            "020_add_todo_step_image",
            include_str!("../../migrations/020_add_todo_step_image.sql"),
        ),
        (
            "021_add_knowledge",
            include_str!("../../migrations/021_add_knowledge.sql"),
        ),
        (
            "022_add_knowledge_quick_notes",
            include_str!("../../migrations/022_add_knowledge_quick_notes.sql"),
        ),
        (
            "023_add_knowledge_search_fts",
            include_str!("../../migrations/023_add_knowledge_search_fts.sql"),
        ),
        (
            "024_add_ai_chat",
            include_str!("../../migrations/024_add_ai_chat.sql"),
        ),
        (
            "025_add_ai_canvas_tables",
            include_str!("../../migrations/025_add_ai_canvas_tables.sql"),
        ),
        (
            "026_add_ai_research_tables",
            include_str!("../../migrations/026_add_ai_research_tables.sql"),
        ),
        (
            "027_add_ai_memory_projects",
            include_str!("../../migrations/027_add_ai_memory_projects.sql"),
        ),
        (
            "028_extend_ftp_persisted_config",
            include_str!("../../migrations/028_extend_ftp_persisted_config.sql"),
        ),
        (
            "029_add_sync_metadata",
            include_str!("../../migrations/029_add_sync_metadata.sql"),
        ),
        (
            "030_add_ai_conversation_assistant",
            include_str!("../../migrations/030_add_ai_conversation_assistant.sql"),
        ),
        (
            "031_add_plugin_platform",
            include_str!("../../migrations/031_add_plugin_platform.sql"),
        ),
        (
            "032_cleanup_oversized_inline_media",
            include_str!("../../migrations/032_cleanup_oversized_inline_media.sql"),
        ),
        (
            "033_cleanup_sync_payload_history",
            include_str!("../../migrations/033_cleanup_sync_payload_history.sql"),
        ),
        (
            "034_add_ssh_terminal_profile_fields",
            include_str!("../../migrations/034_add_ssh_terminal_profile_fields.sql"),
        ),
        (
            "035_add_knowledge_asset_versions",
            include_str!("../../migrations/035_add_knowledge_asset_versions.sql"),
        ),
        (
            "036_add_home_widget_responsive_sizes",
            include_str!("../../migrations/036_add_home_widget_responsive_sizes.sql"),
        ),
        (
            "037_preserve_plugin_runtime_entries",
            include_str!("../../migrations/037_preserve_plugin_runtime_entries.sql"),
        ),
        (
            "038_add_ai_workspace_core",
            include_str!("../../migrations/038_add_ai_workspace_core.sql"),
        ),
        (
            "039_add_ai_image_jobs",
            include_str!("../../migrations/039_add_ai_image_jobs.sql"),
        ),
    ];

    // 执行每个迁移
    for (name, sql) in migrations {
        // 检查迁移是否已应用
        let already_applied: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM _migrations WHERE name = ?1)",
                [name],
                |row| row.get(0),
            )
            .map_err(|e| DbError::MigrationFailed(format!("检查迁移状态失败: {}", e)))?;

        if !already_applied {
            // 执行迁移
            conn.execute_batch(sql)
                .map_err(|e| DbError::MigrationFailed(format!("执行迁移 {} 失败: {}", name, e)))?;

            // 记录迁移
            conn.execute("INSERT INTO _migrations (name) VALUES (?1)", [name])
                .map_err(|e| DbError::MigrationFailed(format!("记录迁移 {} 失败: {}", name, e)))?;

            println!("✓ 迁移 {} 已应用", name);
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn test_run_migrations() {
        let conn = Connection::open_in_memory().unwrap();
        let result = run_migrations(&conn);
        assert!(result.is_ok());

        // 验证迁移表已创建
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM _migrations", [], |row| row.get(0))
            .unwrap();
        assert!(count > 0);

        conn.execute(
            "INSERT INTO ai_chat_conversations (id, title, provider_id, model_id) VALUES (?1, ?2, ?3, ?4)",
            ["migration-conversation", "Migration conversation", "provider", "model"],
        )
        .unwrap();
        let assistant_id: String = conn
            .query_row(
                "SELECT assistant_id FROM ai_chat_conversations WHERE id = ?1",
                ["migration-conversation"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(assistant_id, "default-assistant");

        for table in [
            "sync_devices",
            "sync_profiles",
            "sync_object_state",
            "sync_outbox",
            "sync_conflicts",
            "sync_provider_state",
        ] {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "{} should be created by sync migration", table);
        }

        for table in [
            "plugin_marketplaces",
            "plugin_installations",
            "plugin_jobs",
            "plugin_file_grants",
            "plugin_secrets",
        ] {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(
                exists,
                "{} should be created by plugin platform migration",
                table
            );
        }

        for index in [
            "idx_plugin_jobs_owner",
            "idx_plugin_jobs_status",
            "idx_plugin_file_grants_owner",
        ] {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                    [index],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(
                exists,
                "{} should be created by plugin platform migration",
                index
            );
        }

        run_migrations(&conn).expect("running migrations twice should be idempotent");
    }

    #[test]
    fn test_knowledge_asset_versions_migration_creates_version_constraints() {
        let conn = Connection::open_in_memory().unwrap();
        run_migrations(&conn).unwrap();

        let columns: Vec<String> = conn
            .prepare("PRAGMA table_info(knowledge_asset_versions)")
            .unwrap()
            .query_map([], |row| row.get(1))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(columns.contains(&"asset_id".to_string()));
        assert!(columns.contains(&"version".to_string()));
        assert!(columns.contains(&"storage_path".to_string()));
        assert!(columns.contains(&"size_bytes".to_string()));

        conn.execute(
            "INSERT INTO knowledge_libraries (id, name) VALUES ('library', 'Library')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO knowledge_assets (id, library_id, hash, original_name, storage_path) VALUES ('asset', 'library', 'original-hash', 'file.excalidraw', 'original-path')",
            [],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO knowledge_asset_versions (id, asset_id, version, hash, storage_path, size_bytes) VALUES ('v1', 'asset', 1, 'hash', 'path', 1)",
            [],
        )
        .unwrap();
        assert!(conn.execute(
            "INSERT INTO knowledge_asset_versions (id, asset_id, version, hash, storage_path, size_bytes) VALUES ('v2', 'asset', 1, 'hash2', 'path2', 1)",
            [],
        ).is_err());
        assert!(conn.execute(
            "INSERT INTO knowledge_asset_versions (id, asset_id, version, hash, storage_path, size_bytes) VALUES ('v3', 'asset', 2, 'hash', 'path3', 1)",
            [],
        ).is_err());
        conn.execute(
            "INSERT INTO knowledge_asset_versions (id, asset_id, version, hash, storage_path, size_bytes) VALUES ('v3', 'asset', 2, 'hash3', 'path3', 1)",
            [],
        ).unwrap();
    }

    #[test]
    fn test_ai_workspace_core_migration_creates_tables_and_indexes() {
        let conn = Connection::open_in_memory().unwrap();
        run_migrations(&conn).unwrap();

        for table in [
            "ai_workspace_sessions",
            "ai_workspace_runs",
            "ai_workspace_run_events",
            "ai_workspace_artifacts",
            "ai_workspace_artifact_versions",
            "ai_workspace_assets",
        ] {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "{} should be created by AI Workspace migration", table);
        }

        for index in [
            "idx_ai_workspace_sessions_updated",
            "idx_ai_workspace_runs_session_updated",
            "idx_ai_workspace_runs_status_updated",
            "idx_ai_workspace_run_events_run_seq",
            "idx_ai_workspace_artifacts_session_updated",
            "idx_ai_workspace_artifact_versions_artifact_version",
            "idx_ai_workspace_assets_source_created",
        ] {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                    [index],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "{} should be created by AI Workspace migration", index);
        }

        conn.execute(
            "INSERT INTO ai_workspace_sessions (id, kind, title) VALUES ('session', 'chat', 'Session')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ai_workspace_runs (id, session_id, mode) VALUES ('run', 'session', 'chat')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ai_workspace_run_events (event_id, run_id, seq, type, payload_json) VALUES ('event', 'run', 0, 'run.started', '{}')",
            [],
        )
        .unwrap();
        assert!(conn.execute(
            "INSERT INTO ai_workspace_run_events (event_id, run_id, seq, type, payload_json) VALUES ('event-duplicate', 'run', 0, 'run.started', '{}')",
            [],
        ).is_err());
    }

    #[test]
    fn test_ai_image_jobs_migration_creates_tables_and_constraints() {
        let conn = Connection::open_in_memory().unwrap();
        run_migrations(&conn).unwrap();
        for table in ["ai_image_jobs", "ai_image_recipes"] {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "{} should be created by AI Image migration", table);
        }
        conn.execute(
            "INSERT INTO ai_image_jobs (id, operation, provider_id, model_id, recipe_json) VALUES ('job', 'generate', 'provider', 'model', '{}')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ai_image_recipes (id, job_id, operation, provider_id, model_id, recipe_json) VALUES ('recipe', 'job', 'generate', 'provider', 'model', '{}')",
            [],
        )
        .unwrap();
        assert!(conn.execute(
            "INSERT INTO ai_image_recipes (id, job_id, operation, provider_id, model_id, recipe_json) VALUES ('recipe-2', 'job', 'generate', 'provider', 'model', '{}')",
            [],
        ).is_err());
    }

    #[test]
    fn test_repair_ai_canvas_tables_when_024_was_already_applied() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../../migrations/009_add_plugins_table.sql"))
            .unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE _migrations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                applied_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE ai_chat_conversations (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                provider_id TEXT NOT NULL,
                model_id TEXT NOT NULL,
                system_prompt TEXT,
                pinned INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE ai_chat_messages (
                id TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'complete',
                parent_message_id TEXT,
                model_id TEXT,
                provider_id TEXT,
                token_usage_json TEXT,
                metadata_json TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (conversation_id) REFERENCES ai_chat_conversations(id) ON DELETE CASCADE
            );
            CREATE TABLE ai_message_citations (
                id TEXT PRIMARY KEY,
                message_id TEXT NOT NULL,
                source_type TEXT NOT NULL,
                title TEXT NOT NULL,
                url TEXT,
                source_id TEXT,
                snippet TEXT,
                metadata_json TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (message_id) REFERENCES ai_chat_messages(id) ON DELETE CASCADE
            );
            CREATE TABLE ssh_profiles (id TEXT PRIMARY KEY);
            CREATE TABLE home_categories (
                id TEXT PRIMARY KEY,
                background_image TEXT,
                background_video TEXT
            );
            CREATE TABLE home_widgets (
                id TEXT PRIMARY KEY,
                background_image TEXT,
                background_video TEXT
            );
            INSERT INTO ai_chat_conversations (
                id, title, provider_id, model_id
            ) VALUES (
                'legacy-conversation', 'Legacy conversation', 'provider', 'model'
            );
            INSERT INTO _migrations (name) VALUES ('001_init');
            INSERT INTO _migrations (name) VALUES ('002_add_projects');
            INSERT INTO _migrations (name) VALUES ('003_add_settings');
            INSERT INTO _migrations (name) VALUES ('004_add_home_layout');
            INSERT INTO _migrations (name) VALUES ('005_add_background_fields');
            INSERT INTO _migrations (name) VALUES ('006_add_todo');
            INSERT INTO _migrations (name) VALUES ('007_extend_home_widgets_builtin');
            INSERT INTO _migrations (name) VALUES ('008_extend_home_workspace_bg');
            INSERT INTO _migrations (name) VALUES ('009_add_plugins_table');
            INSERT INTO _migrations (name) VALUES ('010_add_ssh_profiles');
            INSERT INTO _migrations (name) VALUES ('011_add_ftp_client');
            INSERT INTO _migrations (name) VALUES ('012_add_ssh_port_forwards');
            INSERT INTO _migrations (name) VALUES ('013_add_ssh_certificate_paths');
            INSERT INTO _migrations (name) VALUES ('014_add_ssh_managed_keys');
            INSERT INTO _migrations (name) VALUES ('015_add_host_ca_key_paths');
            INSERT INTO _migrations (name) VALUES ('016_extend_ftp_transfer_tree_history');
            INSERT INTO _migrations (name) VALUES ('017_add_multi_device_clipboard');
            INSERT INTO _migrations (name) VALUES ('018_add_mobile_home_layouts');
            INSERT INTO _migrations (name) VALUES ('019_add_ssh_profile_folders');
            INSERT INTO _migrations (name) VALUES ('020_add_todo_step_image');
            INSERT INTO _migrations (name) VALUES ('021_add_knowledge');
            INSERT INTO _migrations (name) VALUES ('022_add_knowledge_quick_notes');
            INSERT INTO _migrations (name) VALUES ('023_add_knowledge_search_fts');
            INSERT INTO _migrations (name) VALUES ('024_add_ai_chat');
            "#,
        )
        .unwrap();

        let result = run_migrations(&conn);
        assert!(result.is_ok());

        let assistant_id: String = conn
            .query_row(
                "SELECT assistant_id FROM ai_chat_conversations WHERE id = ?1",
                ["legacy-conversation"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(assistant_id, "default-assistant");

        for table in [
            "ai_canvas_workspaces",
            "ai_canvas_files",
            "ai_canvas_versions",
            "ai_canvas_operations",
        ] {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "{} should be created by repair migration", table);
        }
    }
}
