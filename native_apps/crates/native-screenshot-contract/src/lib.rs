use serde::{Deserialize, Serialize};

pub const PLUGIN_ID: &str = "guyantools.screenshot-native";

pub const CHANNEL_PREPARE: &str = "runtime.screenshot.window.prepare";
pub const CHANNEL_OPEN: &str = "runtime.screenshot.session.open";
pub const CHANNEL_DISMISS: &str = "runtime.screenshot.session.dismiss";
pub const CHANNEL_CAPTURE: &str = "runtime.screenshot.capture";
pub const CHANNEL_RECORD: &str = "runtime.screenshot.record";
pub const CHANNEL_RECORD_OPEN: &str = "runtime.screenshot.record.open";
pub const CHANNEL_RECORD_STOP: &str = "runtime.screenshot.record.stop";
pub const CHANNEL_RECORD_EVENT: &str = "runtime.screenshot.record.event";
pub const CHANNEL_OUTPUT: &str = "runtime.screenshot.output";
pub const CHANNEL_STATE: &str = "runtime.screenshot.session.state";
pub const CHANNEL_CANCEL: &str = "runtime.screenshot.session.cancel";
pub const CHANNEL_COMPLETE: &str = "runtime.screenshot.session.complete";
pub const CHANNEL_PIN: &str = "runtime.screenshot.pin";
pub const CHANNEL_PIN_EVENT: &str = "runtime.screenshot.pin.event";
pub const CHANNEL_MATERIALIZE: &str = "runtime.screenshot.materialize";
pub const CHANNEL_OCR: &str = "runtime.screenshot.ocr";
pub const CHANNEL_OCR_STATE: &str = "runtime.screenshot.ocr.state";

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    pub fn is_valid(self) -> bool {
        self.x.is_finite()
            && self.y.is_finite()
            && self.width.is_finite()
            && self.height.is_finite()
            && self.width > 0.0
            && self.height > 0.0
    }

    pub fn clamp_to(self, bounds: Self) -> Option<Self> {
        if !self.is_valid() || !bounds.is_valid() {
            return None;
        }
        let left = self.x.max(bounds.x);
        let top = self.y.max(bounds.y);
        let right = (self.x + self.width).min(bounds.x + bounds.width);
        let bottom = (self.y + self.height).min(bounds.y + bounds.height);
        (right > left && bottom > top).then_some(Self {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CaptureMode {
    Region,
    Window,
    Fullscreen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OutputKind {
    Clipboard,
    File,
    Pin,
    Knowledge,
    Ai,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OcrLanguage {
    Auto,
    ZhHans,
    ZhHant,
    En,
    Ja,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OcrQuality {
    Fast,
    Balanced,
    Accurate,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OcrProvider {
    Auto,
    WindowsMediaOcr,
    PaddleocrOnnx,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrWord {
    pub text: String,
    pub confidence: f32,
    pub rect: Rect,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrLine {
    pub text: String,
    pub confidence: f32,
    pub rect: Rect,
    pub words: Vec<OcrWord>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrResult {
    pub session_id: String,
    pub asset_id: String,
    pub crop_revision: u64,
    pub provider: String,
    pub backend: String,
    pub model: String,
    pub language: String,
    pub text: String,
    pub lines: Vec<OcrLine>,
    pub elapsed_ms: f64,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AnnotationTool {
    Rect,
    Ellipse,
    Arrow,
    Line,
    Text,
    Pen,
    Mosaic,
    Highlight,
    Number,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    pub id: i64,
    pub scale_factor: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<i32>,
    pub logical_bounds: Rect,
    pub physical_bounds: Rect,
    pub work_area: Rect,
}

/// Pixel coordinates are local to the frozen monitor. The host, never the UI,
/// assigns the output path and binds it to this recording ID.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingOpen {
    pub session_id: String,
    pub asset_id: String,
    pub recording_id: String,
    pub display: Display,
    pub region: Rect,
    pub output_path: String,
    pub has_recovery: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStop {
    pub recording_id: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RecordingEvent {
    Completed {
        recording_id: String,
        width: u32,
        height: u32,
        duration_ms: u64,
        notice: Option<String>,
    },
    Discarded {
        recording_id: String,
    },
    Retained {
        recording_id: String,
    },
    Recover {
        recording_id: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRequest {
    pub mode: CaptureMode,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRef {
    pub asset_id: String,
    pub width: u32,
    pub height: u32,
    pub display_id: i64,
    pub logical_region: Rect,
    pub captured_at: String,
    #[serde(default)]
    pub crop_revision: Option<u64>,
}

impl AssetRef {
    pub fn validate(&self) -> Result<(), ContractError> {
        if self.asset_id.is_empty()
            || self.width > 16_384
            || self.height > 16_384
            || self.width == 0
            || self.height == 0
            || !self.logical_region.is_valid()
        {
            return Err(ContractError::AssetInvalid);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Annotation {
    pub id: String,
    pub tool: AnnotationTool,
    pub points: Vec<Point>,
    pub color: String,
    pub stroke_width: f32,
    pub text: Option<String>,
    pub font_size: Option<f32>,
    pub opacity: Option<f32>,
}

#[derive(Debug, Clone, Default)]
pub struct AnnotationHistory {
    current: Vec<Annotation>,
    undo: Vec<Vec<Annotation>>,
    redo: Vec<Vec<Annotation>>,
}

impl AnnotationHistory {
    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }

    pub fn annotations(&self) -> &[Annotation] {
        &self.current
    }

    pub fn replace(&mut self, annotations: Vec<Annotation>) {
        self.undo.push(self.current.clone());
        self.current = annotations;
        self.redo.clear();
    }

    pub fn undo(&mut self) -> bool {
        let Some(previous) = self.undo.pop() else {
            return false;
        };
        self.redo.push(self.current.clone());
        self.current = previous;
        true
    }

    pub fn redo(&mut self) -> bool {
        let Some(next) = self.redo.pop() else {
            return false;
        };
        self.undo.push(self.current.clone());
        self.current = next;
        true
    }

    pub fn reset(&mut self) {
        if self.current.is_empty() {
            return;
        }
        self.undo.push(self.current.clone());
        self.current.clear();
        self.redo.clear();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

impl Annotation {
    pub fn validate(&self, image_bounds: Rect) -> Result<(), ContractError> {
        if self.id.is_empty()
            || self.points.is_empty()
            || !self.stroke_width.is_finite()
            || self.stroke_width <= 0.0
            || self.points.iter().any(|point| {
                !point.x.is_finite()
                    || !point.y.is_finite()
                    || point.x < 0.0
                    || point.y < 0.0
                    || point.x > image_bounds.width
                    || point.y > image_bounds.height
            })
            || self
                .opacity
                .is_some_and(|opacity| !opacity.is_finite() || !(0.0..=1.0).contains(&opacity))
            || self
                .font_size
                .is_some_and(|size| !size.is_finite() || size <= 0.0)
        {
            return Err(ContractError::AnnotationInvalid);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContractError {
    AssetInvalid,
    AnnotationInvalid,
    BoundsInvalid,
}

impl std::fmt::Display for ContractError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "{}",
            match self {
                Self::AssetInvalid => "SCREENSHOT_ASSET_INVALID",
                Self::AnnotationInvalid => "SCREENSHOT_ANNOTATION_INVALID",
                Self::BoundsInvalid => "SCREENSHOT_BOUNDS_INVALID",
            }
        )
    }
}

impl std::error::Error for ContractError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_negative_origin_region_to_display_bounds() {
        let selection = Rect {
            x: -2200.0,
            y: -300.0,
            width: 800.0,
            height: 700.0,
        };
        let display = Rect {
            x: -1920.0,
            y: 0.0,
            width: 1920.0,
            height: 1080.0,
        };
        assert_eq!(
            selection.clamp_to(display),
            Some(Rect {
                x: -1920.0,
                y: 0.0,
                width: 520.0,
                height: 400.0,
            })
        );
    }

    #[test]
    fn rejects_non_finite_and_empty_geometry() {
        assert_eq!(
            Rect {
                x: f64::NAN,
                y: 0.0,
                width: 1.0,
                height: 1.0
            }
            .clamp_to(Rect {
                x: 0.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
            }),
            None
        );
        assert_eq!(
            Rect {
                x: 200.0,
                y: 0.0,
                width: 1.0,
                height: 1.0
            }
            .clamp_to(Rect {
                x: 0.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
            }),
            None
        );
    }

    #[test]
    fn rejects_oversized_or_empty_crop_references() {
        let mut asset = AssetRef {
            asset_id: "asset-1".into(),
            width: 1,
            height: 1,
            display_id: 1,
            logical_region: Rect {
                x: 0.0,
                y: 0.0,
                width: 1.0,
                height: 1.0,
            },
            captured_at: "2026-12-04T00:00:00.000Z".into(),
            crop_revision: None,
        };
        assert!(asset.validate().is_ok());
        asset.width = 16_385;
        assert_eq!(asset.validate(), Err(ContractError::AssetInvalid));
        asset.width = 1;
        asset.height = 0;
        assert_eq!(asset.validate(), Err(ContractError::AssetInvalid));
    }

    #[test]
    fn validates_annotation_points_inside_image_bounds() {
        let annotation = Annotation {
            id: "ann-1".into(),
            tool: AnnotationTool::Arrow,
            points: vec![Point { x: 0.0, y: 0.0 }, Point { x: 100.0, y: 50.0 }],
            color: "#ff0000".into(),
            stroke_width: 2.0,
            text: None,
            font_size: None,
            opacity: Some(1.0),
        };
        let bounds = Rect {
            x: 0.0,
            y: 0.0,
            width: 100.0,
            height: 50.0,
        };
        assert!(annotation.validate(bounds).is_ok());
        let mut invalid = annotation;
        invalid.points[1].x = 101.0;
        assert_eq!(
            invalid.validate(bounds),
            Err(ContractError::AnnotationInvalid)
        );
    }

    #[test]
    fn serializes_types_using_typescript_camel_case_names() {
        let request = SessionRequest {
            mode: CaptureMode::Fullscreen,
        };
        let json = serde_json::to_value(request).unwrap();
        assert_eq!(json["mode"], "fullscreen");
        assert_eq!(PLUGIN_ID, "guyantools.screenshot-native");
    }

    #[test]
    fn recording_uses_an_opaque_identifier_for_completion_and_stop() {
        let event = RecordingEvent::Completed {
            recording_id: "opaque".into(),
            width: 1280,
            height: 720,
            duration_ms: 1001,
            notice: None,
        };
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            serde_json::json!({
                "action": "completed",
                "recordingId": "opaque",
                "width": 1280,
                "height": 720,
                "durationMs": 1001,
                "notice": null
            })
        );
        let stop: RecordingStop = serde_json::from_value(serde_json::json!({
            "recordingId": "opaque"
        }))
        .unwrap();
        assert!(stop.reason.is_none());
        assert_eq!(stop.recording_id, "opaque");
        assert!(serde_json::from_value::<RecordingOpen>(serde_json::json!({
            "sessionId": "no-grant"
        }))
        .is_err());
    }

    #[test]
    fn serializes_ocr_result_with_crop_identity_and_line_boxes() {
        let result = OcrResult {
            session_id: "session-1".into(),
            asset_id: "asset-1".into(),
            crop_revision: 4,
            provider: "windows-media-ocr".into(),
            backend: "windows".into(),
            model: "system-language-resource".into(),
            language: "Auto".into(),
            text: "GuYan".into(),
            lines: vec![OcrLine {
                text: "GuYan".into(),
                confidence: 1.0,
                rect: Rect {
                    x: 1.0,
                    y: 2.0,
                    width: 40.0,
                    height: 12.0,
                },
                words: vec![OcrWord {
                    text: "GuYan".into(),
                    confidence: 1.0,
                    rect: Rect {
                        x: 1.0,
                        y: 2.0,
                        width: 40.0,
                        height: 12.0,
                    },
                }],
            }],
            elapsed_ms: 12.0,
            warnings: vec![],
        };
        let json = serde_json::to_value(result).unwrap();
        assert_eq!(json["sessionId"], "session-1");
        assert_eq!(json["assetId"], "asset-1");
        assert_eq!(json["cropRevision"], 4);
        assert_eq!(json["lines"][0]["words"][0]["text"], "GuYan");
    }

    #[test]
    fn serializes_the_additional_paddleocr_provider_without_changing_windows_ocr() {
        assert_eq!(
            serde_json::to_value(OcrProvider::PaddleocrOnnx).unwrap(),
            "paddleocr-onnx"
        );
        assert_eq!(
            serde_json::to_value(OcrProvider::WindowsMediaOcr).unwrap(),
            "windows-media-ocr"
        );
    }

    #[test]
    fn annotation_history_supports_undo_redo_and_reset() {
        let first = Annotation {
            id: "ann-1".into(),
            tool: AnnotationTool::Rect,
            points: vec![Point { x: 1.0, y: 2.0 }, Point { x: 8.0, y: 9.0 }],
            color: "#ff0000".into(),
            stroke_width: 2.0,
            text: None,
            font_size: None,
            opacity: Some(1.0),
        };
        let second = Annotation {
            id: "ann-2".into(),
            tool: AnnotationTool::Number,
            ..first.clone()
        };
        let mut history = AnnotationHistory::default();
        assert!(!history.can_undo() && !history.can_redo());
        history.replace(vec![first.clone()]);
        history.replace(vec![first.clone(), second]);
        assert_eq!(history.annotations().len(), 2);
        assert!(history.undo());
        assert!(history.can_undo() && history.can_redo());
        assert_eq!(history.annotations(), &[first]);
        assert!(history.redo());
        assert!(!history.can_redo());
        assert_eq!(history.annotations().len(), 2);
        history.reset();
        assert!(history.annotations().is_empty());
        assert!(history.undo());
        assert_eq!(history.annotations().len(), 2);
    }
}
