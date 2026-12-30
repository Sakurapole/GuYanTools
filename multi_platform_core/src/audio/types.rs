use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sample_rate: Option<u32>,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AudioEffectPresetId {
    #[default]
    Flat,
    Lofi,
    Radio,
    Hall,
    Vocal,
    BassBoost,
    #[serde(rename = "custom-1")]
    Custom1,
    #[serde(rename = "custom-2")]
    Custom2,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AudioEffectsChain {
    pub high_pass_hz: f32,
    pub low_pass_hz: f32,
    pub saturation: f32,
    pub bitcrush: f32,
    pub wow_flutter: f32,
    pub vinyl_noise: f32,
    pub stereo_width: f32,
    pub reverb: f32,
    pub compressor: f32,
}

impl Default for AudioEffectsChain {
    fn default() -> Self {
        Self {
            high_pass_hz: 20.,
            low_pass_hz: 20000.,
            stereo_width: 100.,
            saturation: 0.,
            bitcrush: 0.,
            wow_flutter: 0.,
            vinyl_noise: 0.,
            reverb: 0.,
            compressor: 0.,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AudioEffectSnapshot {
    pub eq_bands: [f32; 10],
    pub effects: AudioEffectsChain,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomPresets {
    #[serde(rename = "custom-1")]
    pub custom_1: AudioEffectSnapshot,
    #[serde(rename = "custom-2")]
    pub custom_2: AudioEffectSnapshot,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AudioEffectsConfig {
    pub enabled: bool,
    pub active_preset: AudioEffectPresetId,
    pub custom_presets: CustomPresets,
    pub eq_bands: [f32; 10],
    pub effects: AudioEffectsChain,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReplayGainMode {
    #[default]
    Off,
    Track,
    Album,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DspConfig {
    pub output_device_id: Option<String>,
    pub replay_gain_mode: ReplayGainMode,
    pub preamp_db: f32,
    pub gapless: bool,
    pub crossfade_sec: f32,
    pub effects_config: AudioEffectsConfig,
}

impl Default for DspConfig {
    fn default() -> Self {
        Self {
            output_device_id: None,
            replay_gain_mode: ReplayGainMode::Off,
            preamp_db: 0.,
            gapless: true,
            crossfade_sec: 0.,
            effects_config: AudioEffectsConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplayGainInfo {
    pub track_gain: Option<f32>,
    pub album_gain: Option<f32>,
    pub track_peak: Option<f32>,
    pub album_peak: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AudioTrackMeta {
    pub track_id: String,
    pub mime: String,
    pub size: u64,
    pub seekable: bool,
    pub initial_position: f64,
    #[serde(default)]
    pub replay_gain: ReplayGainInfo,
}

impl AudioTrackMeta {
    pub fn validate(&self) -> AudioResult<()> {
        if self.size == 0
            || self.size > 256 * 1024 * 1024
            || self.track_id.is_empty()
            || self.track_id.len() > 256
            || self.track_id.contains(['/', '\\', ':', '\0'])
            || !self.mime.starts_with("audio/")
            || self.mime.len() > 128
            || self.mime[6..].contains(['/', '\\', ':', '\0'])
            || !self.initial_position.is_finite()
            || self.initial_position < 0.
            || (!self.seekable && self.initial_position > 0.)
        {
            return Err(AudioErrorCode::InvalidArgument);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AudioErrorCode {
    #[error("PLAYBACK_OUTPUT_LOST")]
    PlaybackOutputLost,
    #[error("PLAYBACK_DECODE_ERROR")]
    PlaybackDecodeError,
    #[error("PERMISSION_DENIED")]
    PermissionDenied,
    #[error("INVALID_ARGUMENT")]
    InvalidArgument,
    #[error("CANCELLED")]
    Cancelled,
}

pub type AudioResult<T> = Result<T, AudioErrorCode>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackPosition {
    pub track_id: String,
    pub epoch: u32,
    pub position: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    pub seekable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum AudioEngineEvent {
    Playing(PlaybackPosition),
    Waiting(PlaybackPosition),
    Time(PlaybackPosition),
    Ended(PlaybackPosition),
    Error {
        track_id: String,
        epoch: u32,
        code: AudioErrorCode,
    },
    DeviceChange,
    Smtc {
        action: MediaAction,
        #[serde(skip_serializing_if = "Option::is_none")]
        position_sec: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        offset_sec: Option<f64>,
    },
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaAction {
    Play,
    Pause,
    Next,
    Previous,
    Seek,
    Stop,
}
