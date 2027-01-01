//! Desktop-only, independent creation workspace. No application database or sync triggers.
use crate::db::{DbError, DbResult};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Cursor;
use std::sync::Mutex;

const APP_ID: i64 = 0x47594352;
const MIGRATIONS: &[&str] = &[include_str!(
    "../../creative_migrations/001_create_workbench.sql"
)];

#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Record {
    pub bucket: String,
    pub id: String,
    // Removing the value removes this record in the same transaction as the other changes.
    pub value: Option<Value>,
}

pub struct WorkbenchStore(Mutex<Connection>);

impl WorkbenchStore {
    pub fn open(path: &str) -> DbResult<Self> {
        let mut db = Connection::open(path)?;
        db.busy_timeout(std::time::Duration::from_secs(3))?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let app: i64 = tx.query_row("PRAGMA application_id", [], |r| r.get(0))?;
        let version: usize = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        let empty: bool =
            tx.query_row("SELECT NOT EXISTS (SELECT 1 FROM sqlite_master)", [], |r| {
                r.get(0)
            })?;
        if version > MIGRATIONS.len()
            || (version == 0 && (!empty || app != 0))
            || (version > 0 && app != APP_ID)
        {
            return Err(DbError::MigrationFailed(
                "不是可用的 AI 工作台数据库或版本过新".into(),
            ));
        }
        for sql in MIGRATIONS.iter().skip(version) {
            tx.execute_batch(sql)?;
        }
        tx.commit()?;
        db.pragma_update(None, "secure_delete", "ON")?;
        Ok(Self(Mutex::new(db)))
    }

    fn connection(&self) -> DbResult<std::sync::MutexGuard<'_, Connection>> {
        self.0
            .lock()
            .map_err(|_| DbError::InternalError("工作台数据锁不可用".into()))
    }

    pub fn snapshot(&self) -> DbResult<Vec<Record>> {
        let connection = self.connection()?;
        let mut stmt = connection.prepare("SELECT bucket, id, body FROM creative_records")?;
        let mut rows = stmt.query([])?;
        let mut entries = Vec::new();
        while let Some(row) = rows.next()? {
            let json: String = row.get(2)?;
            entries.push(Record {
                bucket: row.get(0)?,
                id: row.get(1)?,
                value: Some(serde_json::from_str(&json)?),
            });
        }
        Ok(entries)
    }

    pub fn apply(&self, changes: Vec<Record>) -> DbResult<()> {
        let mut db = self.connection()?;
        let tx = db.transaction()?;
        for record in changes {
            if let Some(value) = record.value {
                if record.bucket == "credentials"
                    && (value.as_object().map(|o| o.len()) != Some(1)
                        || value
                            .get("ciphertext")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .is_empty())
                {
                    return Err(DbError::InvalidParameter("凭证必须已加密".into()));
                }
                tx.execute(
                    "INSERT INTO creative_records (bucket, id, body) VALUES (?1, ?2, ?3)
                    ON CONFLICT(bucket,id) DO UPDATE SET body=excluded.body",
                    params![record.bucket, record.id, serde_json::to_string(&value)?],
                )?;
            } else {
                tx.execute(
                    "DELETE FROM creative_records WHERE bucket=?1 AND id=?2",
                    params![record.bucket, record.id],
                )?;
            }
        }
        tx.commit()?;
        Ok(())
    }
}

pub struct ImageInfo {
    pub mime: &'static str,
    pub width: u32,
    pub height: u32,
    pub preview: Vec<u8>,
}

/// Inspect actual bytes before decoding. Always keep the original file unchanged.
pub fn inspect_image(bytes: &[u8]) -> DbResult<ImageInfo> {
    use image::{ImageFormat, ImageReader};
    let invalid =
        || DbError::InvalidParameter("图片已损坏或格式不支持，请使用 PNG、JPEG 或 WebP".into());
    let format = image::guess_format(bytes).map_err(|_| invalid())?;
    let mime = match format {
        ImageFormat::Png => "image/png",
        ImageFormat::Jpeg => "image/jpeg",
        ImageFormat::WebP => "image/webp",
        _ => return Err(invalid()),
    };
    let (width, height) = ImageReader::with_format(Cursor::new(bytes), format)
        .into_dimensions()
        .map_err(|_| invalid())?;
    if width == 0
        || height == 0
        || width > 16384
        || height > 16384
        || u64::from(width) * u64::from(height) > 8192 * 8192
    {
        return Err(DbError::InvalidParameter(
            "图片超过 8192 × 8192 像素预算".into(),
        ));
    }
    let decoded = image::load_from_memory_with_format(bytes, format).map_err(|_| invalid())?;
    let mut out = Cursor::new(Vec::new());
    decoded
        .thumbnail(416, 416)
        .write_to(&mut out, ImageFormat::Png)
        .map_err(|_| invalid())?;
    Ok(ImageInfo {
        mime,
        width,
        height,
        preview: out.into_inner(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn record(bucket: &str, value: Option<Value>) -> Record {
        Record {
            bucket: bucket.into(),
            id: "one".into(),
            value,
        }
    }
    #[test]
    fn creative_isolated_reopen_and_rollback() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("creation.sqlite3");
        let path = file.to_str().unwrap();
        let db = WorkbenchStore::open(path).unwrap();
        db.apply(vec![record("topics", Some(json!({"title":"湖"})))])
            .unwrap();
        assert!(db
            .apply(vec![
                record("topics", None),
                record("credentials", Some(json!({"secret":"bad"})))
            ])
            .is_err());
        assert!(db.apply(vec![record("invalid", Some(json!({})))]).is_err());
        drop(db);
        let db = WorkbenchStore::open(path).unwrap();
        assert_eq!(
            db.snapshot().unwrap()[0].value.as_ref().unwrap()["title"],
            "湖"
        );
        db.apply(vec![record("topics", None)]).unwrap();
        assert!(db.snapshot().unwrap().is_empty());
    }
    #[test]
    fn creative_refuses_other_databases() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("unrelated.sqlite3");
        let db = Connection::open(&file).unwrap();
        db.execute_batch(
            "CREATE TABLE unrelated (id INTEGER PRIMARY KEY); INSERT INTO unrelated VALUES (5);",
        )
        .unwrap();
        assert!(WorkbenchStore::open(file.to_str().unwrap()).is_err());
        assert_eq!(
            db.query_row("SELECT id FROM unrelated", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            5
        );
        assert_eq!(
            db.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn creative_thumbnail_sniffs_and_rejects_invalid_data() {
        assert!(inspect_image(b"<svg/>").is_err());
        let mut out = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(500, 250)
            .write_to(&mut out, image::ImageFormat::Png)
            .unwrap();
        let info = inspect_image(out.get_ref()).unwrap();
        assert_eq!(
            (info.mime, info.width, info.height),
            ("image/png", 500, 250)
        );
        assert_eq!(image::load_from_memory(&info.preview).unwrap().width(), 416);
        assert!(inspect_image(&out.get_ref()[..28]).is_err());
    }
}
