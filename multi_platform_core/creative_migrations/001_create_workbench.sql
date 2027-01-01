-- Independent database under the desktop profile, never applied to guyantools.db.
CREATE TABLE creative_records (
    bucket TEXT NOT NULL CHECK (bucket IN ('providers','credentials','topics','messages','assets','creations','preferences')),
    id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 96),
    body TEXT NOT NULL CHECK (json_valid(body) AND json_type(body)='object'),
    PRIMARY KEY (bucket, id)
) WITHOUT ROWID;
PRAGMA application_id = 0x47594352;
PRAGMA user_version = 1;
