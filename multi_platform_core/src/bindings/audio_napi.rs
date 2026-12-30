use crate::audio::{AudioEngine, AudioErrorCode, AudioResult, AudioTrackMeta, DspConfig};
use napi::{
    bindgen_prelude::*,
    threadsafe_function::{
        ErrorStrategy, ThreadSafeCallContext, ThreadsafeFunction, ThreadsafeFunctionCallMode,
    },
};
use napi_derive::napi;
use serde::{de::DeserializeOwned, Serialize};
use std::sync::{Arc, Mutex};

type Callback = ThreadsafeFunction<String, ErrorStrategy::Fatal>;
type Slot = Arc<Mutex<Option<Callback>>>;

fn invalid() -> Error {
    Error::from_reason(AudioErrorCode::InvalidArgument.to_string())
}

fn native<T>(result: AudioResult<T>) -> Result<T> {
    result.map_err(|code| Error::from_reason(code.to_string()))
}

fn parse<T: DeserializeOwned>(json: &str) -> Result<T> {
    serde_json::from_str(json).map_err(|_| invalid())
}

fn register(slot: &Slot, callback: JsFunction) -> Result<()> {
    let tsfn = callback
        .create_threadsafe_function(0, |ctx: ThreadSafeCallContext<String>| Ok(vec![ctx.value]))?;
    *slot.lock().unwrap() = Some(tsfn);
    Ok(())
}

fn notify(slot: &Slot, payload: impl Serialize) -> AudioResult<()> {
    let lost = AudioErrorCode::PlaybackOutputLost;
    let json = serde_json::to_string(&payload).map_err(|_| lost)?;
    let guard = slot.lock().unwrap();
    let callback = guard.as_ref().ok_or(lost)?;
    if callback.call(json, ThreadsafeFunctionCallMode::NonBlocking) == Status::Ok {
        Ok(())
    } else {
        Err(lost)
    }
}

#[napi(js_name = "JsAudioEngineHost")]
pub struct JsAudioEngineHost {
    engine: Option<AudioEngine>,
    events: Slot,
    reader: Slot,
}

impl JsAudioEngineHost {
    fn engine(&self) -> Result<&AudioEngine> {
        self.engine
            .as_ref()
            .ok_or_else(|| Error::from_reason("PLAYBACK_OUTPUT_LOST"))
    }

    fn configure(&mut self, config: DspConfig) -> Result<()> {
        let engine = self
            .engine
            .as_mut()
            .ok_or_else(|| Error::from_reason("PLAYBACK_OUTPUT_LOST"))?;
        native(engine.configure(config))
    }

    fn shutdown(&mut self) {
        drop(self.engine.take());
        self.reader.lock().unwrap().take();
        self.events.lock().unwrap().take();
    }
}

impl Drop for JsAudioEngineHost {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[napi]
impl JsAudioEngineHost {
    #[napi(constructor)]
    pub fn new() -> Result<Self> {
        let events: Slot = Default::default();
        let reader: Slot = Default::default();
        let event_slot = events.clone();
        let reader_slot = reader.clone();
        let engine = AudioEngine::new(
            Arc::new(move |request| notify(&reader_slot, request)),
            Arc::new(move |event| {
                let _ = notify(&event_slot, event);
            }),
        );
        Ok(Self {
            engine: Some(native(engine)?),
            events,
            reader,
        })
    }

    #[napi(js_name = "registerEventSink")]
    pub fn register_event_sink(&self, callback: JsFunction) -> Result<()> {
        self.engine()?;
        register(&self.events, callback)
    }

    #[napi(js_name = "unregisterEventSink")]
    pub fn unregister_event_sink(&self) {
        self.events.lock().unwrap().take();
    }

    #[napi(js_name = "registerChunkReader")]
    pub fn register_chunk_reader(&self, callback: JsFunction) -> Result<()> {
        self.engine()?;
        register(&self.reader, callback)
    }

    #[napi(js_name = "unregisterChunkReader")]
    pub fn unregister_chunk_reader(&self) {
        self.reader.lock().unwrap().take();
        if let Some(engine) = &self.engine {
            engine.cancel_reads();
        }
    }

    #[napi(js_name = "startTrack")]
    pub fn start_track(&self, meta_json: String) -> Result<()> {
        let meta: AudioTrackMeta = parse(&meta_json)?;
        native(self.engine()?.start_track(meta))
    }

    #[napi(js_name = "preloadNext")]
    pub fn preload_next(&self, meta_json: String) -> Result<()> {
        native(self.engine()?.preload_next(parse(&meta_json)?))
    }

    #[napi(js_name = "clearPreload")]
    pub fn clear_preload(&self) -> Result<()> {
        native(self.engine()?.clear_preload())
    }

    #[napi(js_name = "resolveChunk")]
    pub fn resolve_chunk(&self, request_id: String, bytes: Buffer) {
        if let Some(engine) = &self.engine {
            engine.resolve_chunk(&request_id, &bytes);
        }
    }

    #[napi(js_name = "rejectChunk")]
    pub fn reject_chunk(&self, request_id: String, code: String) {
        let code = match code.as_str() {
            "PERMISSION_DENIED" => AudioErrorCode::PermissionDenied,
            "PLAYBACK_DECODE_ERROR" => AudioErrorCode::PlaybackDecodeError,
            _ => AudioErrorCode::PlaybackOutputLost,
        };
        if let Some(engine) = &self.engine {
            engine.reject_chunk(&request_id, code);
        }
    }

    #[napi(js_name = "activateTrack")]
    pub fn activate_track(&self, track_id: String, volume: f64, muted: bool) -> Result<()> {
        native(
            self.engine()?
                .activate_track(track_id, volume as f32, muted),
        )
    }

    #[napi(js_name = "seekTrack")]
    pub fn seek_track(&self, track_id: String, position_sec: f64, epoch: u32) -> Result<()> {
        native(self.engine()?.seek_track(track_id, position_sec, epoch))
    }

    #[napi(js_name = "closeTrack")]
    pub fn close_track(&self, track_id: String) -> Result<()> {
        native(self.engine()?.close_track(track_id))
    }

    #[napi(js_name = "listOutputDevices")]
    pub fn list_output_devices(&self) -> Result<serde_json::Value> {
        serde_json::to_value(native(self.engine()?.devices())?).map_err(|_| invalid())
    }

    #[napi(js_name = "setOutputDevice")]
    pub fn set_output_device(&mut self, device_id: Option<String>) -> Result<()> {
        let mut cfg = self.engine()?.config().clone();
        cfg.output_device_id = device_id;
        self.configure(cfg)
    }

    #[napi(js_name = "getDspConfig")]
    pub fn get_dsp_config(&self) -> Result<serde_json::Value> {
        serde_json::to_value(self.engine()?.config()).map_err(|_| invalid())
    }

    #[napi(js_name = "setDspConfig")]
    pub fn set_dsp_config(&mut self, config_json: String) -> Result<()> {
        self.configure(parse(&config_json)?)
    }

    #[napi(js_name = "updateMediaMetadata")]
    pub fn update_media_metadata(&self, meta_json: String) -> Result<()> {
        native(self.engine()?.update_metadata(parse(&meta_json)?))
    }

    #[napi]
    pub fn dispose(&mut self) {
        self.shutdown();
    }
}
