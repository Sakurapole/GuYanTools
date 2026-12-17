-- Keep the legacy UI path for older clients sharing the database.
ALTER TABLE plugins ADD COLUMN resolved_entry_paths_json TEXT;
ALTER TABLE plugins ADD COLUMN approved_permissions_json TEXT;
