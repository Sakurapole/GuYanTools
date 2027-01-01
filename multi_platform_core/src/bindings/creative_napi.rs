use crate::creative::{inspect_image, WorkbenchStore};
use napi::bindgen_prelude::{Buffer, Error, Result};
use napi_derive::napi;

fn failure(e: impl std::fmt::Display) -> Error {
    Error::from_reason(e.to_string())
}

#[napi]
pub struct JsCreativeStore {
    inner: WorkbenchStore,
}

#[napi]
impl JsCreativeStore {
    #[napi(constructor)]
    pub fn new(path: String) -> Result<Self> {
        Ok(Self {
            inner: WorkbenchStore::open(&path).map_err(failure)?,
        })
    }

    #[napi]
    pub fn snapshot(&self) -> Result<String> {
        serde_json::to_string(&self.inner.snapshot().map_err(failure)?).map_err(failure)
    }

    #[napi]
    pub fn apply(&self, changes_json: String) -> Result<()> {
        self.inner
            .apply(serde_json::from_str(&changes_json).map_err(failure)?)
            .map_err(failure)
    }
}

#[napi(object)]
pub struct CreativeImageInfo {
    pub mime: String,
    pub width: u32,
    pub height: u32,
    pub preview: Buffer,
}

#[napi]
pub async fn inspect_creative_image(bytes: Buffer) -> Result<CreativeImageInfo> {
    let img = tokio::task::spawn_blocking(move || inspect_image(&bytes))
        .await
        .map_err(failure)?
        .map_err(failure)?;
    Ok(CreativeImageInfo {
        mime: img.mime.into(),
        width: img.width,
        height: img.height,
        preview: img.preview.into(),
    })
}
