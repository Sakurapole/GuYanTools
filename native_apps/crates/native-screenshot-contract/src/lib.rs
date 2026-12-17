use serde::{Deserialize, Serialize};

pub const PLUGIN_ID: &str = "guyantools.screenshot-native";
pub const MAX_ASSET_BYTES: u64 = 64 * 1024 * 1024;

pub const CHANNEL_TAKE_SESSION: &str = "runtime.screenshot.session.take";
pub const CHANNEL_CAPTURE: &str = "runtime.screenshot.capture";
pub const CHANNEL_PREVIEW: &str = "runtime.screenshot.preview";
pub const CHANNEL_RECOGNIZE: &str = "runtime.screenshot.recognize";
pub const CHANNEL_OUTPUT: &str = "runtime.screenshot.output";
pub const CHANNEL_CANCEL: &str = "runtime.screenshot.session.cancel";
pub const CHANNEL_COMPLETE: &str = "runtime.screenshot.session.complete";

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
pub enum OcrMode {
    LocalHeuristic,
    AiVision,
    PaddleOcrOnnx,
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
    pub logical_bounds: Rect,
    pub physical_bounds: Rect,
    pub work_area: Rect,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRequest {
    pub mode: CaptureMode,
    #[serde(default)]
    pub recognize: bool,
    pub recognition_mode: Option<OcrMode>,
    #[serde(default)]
    pub save_to_knowledge: bool,
    #[serde(default)]
    pub send_to_ai: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRef {
    pub asset_id: String,
    pub file_path: String,
    pub mime_type: String,
    pub byte_size: u64,
    pub width: u32,
    pub height: u32,
    pub display_id: i64,
    pub logical_region: Rect,
    pub captured_at: String,
}

impl AssetRef {
    pub fn validate(&self) -> Result<(), ContractError> {
        if self.asset_id.is_empty()
            || self.file_path.is_empty()
            || self.mime_type != "image/png"
            || self.byte_size == 0
            || self.byte_size > MAX_ASSET_BYTES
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
    fn rejects_oversized_or_non_png_assets() {
        let mut asset = AssetRef {
            asset_id: "asset-1".into(),
            file_path: "C:/tmp/asset.png".into(),
            mime_type: "image/png".into(),
            byte_size: 1,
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
        };
        assert!(asset.validate().is_ok());
        asset.byte_size = MAX_ASSET_BYTES + 1;
        assert_eq!(asset.validate(), Err(ContractError::AssetInvalid));
        asset.byte_size = 1;
        asset.mime_type = "text/plain".into();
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
            recognize: true,
            recognition_mode: Some(OcrMode::LocalHeuristic),
            save_to_knowledge: false,
            send_to_ai: false,
        };
        let json = serde_json::to_value(request).unwrap();
        assert_eq!(json["mode"], "fullscreen");
        assert_eq!(json["recognitionMode"], "local-heuristic");
        assert_eq!(PLUGIN_ID, "guyantools.screenshot-native");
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
        history.replace(vec![first.clone()]);
        history.replace(vec![first.clone(), second]);
        assert_eq!(history.annotations().len(), 2);
        assert!(history.undo());
        assert_eq!(history.annotations(), &[first]);
        assert!(history.redo());
        assert_eq!(history.annotations().len(), 2);
        history.reset();
        assert!(history.annotations().is_empty());
        assert!(history.undo());
        assert_eq!(history.annotations().len(), 2);
    }
}
