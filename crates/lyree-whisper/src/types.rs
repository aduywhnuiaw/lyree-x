use serde::{Deserialize, Serialize};

/// Version of the public `TimingResult` JSON contract consumed by Stage 5.
pub const TIMINGS_VERSION: u32 = 1;
/// Version of the cached raw transcript format.
pub const RAW_TRANSCRIPT_VERSION: u32 = 1;
/// Audio rate expected by Whisper.
pub const WHISPER_SAMPLE_RATE: u32 = 16_000;

/// Where a timed word came from. Serialized as snake_case so the UI and
/// Stage 5 can colour/flag words without re-deriving the alignment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum TimingSource {
    /// Word recognised directly by Whisper without provided lyrics.
    #[default]
    Whisper,
    /// Lyric word matched to a Whisper word (exact or fuzzy).
    Aligned,
    /// Lyric word aligned to a different-sounding Whisper word; timing is a
    /// positional guess with low confidence.
    Substituted,
    /// Lyric word was not recognised by Whisper and was filled by
    /// interpolating between neighbouring anchors.
    Interpolated,
}

impl TimingSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Whisper => "whisper",
            Self::Aligned => "aligned",
            Self::Substituted => "substituted",
            Self::Interpolated => "interpolated",
        }
    }
}

/// A single timed word. This is the exact shape stored in `TimingResult`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TimingWord {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub confidence: f32,
    #[serde(default)]
    pub source: TimingSource,
}

impl TimingWord {
    pub fn new(
        text: impl Into<String>,
        start: f64,
        end: f64,
        confidence: f32,
        source: TimingSource,
    ) -> Self {
        Self {
            text: text.into(),
            start,
            end,
            confidence: confidence.clamp(0.0, 1.0),
            source,
        }
    }

    pub fn duration(&self) -> f64 {
        (self.end - self.start).max(0.0)
    }
}

/// A lyric line with timed words and an aggregate confidence.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TimingLine {
    pub text: String,
    pub start: f64,
    pub end: f64,
    #[serde(default)]
    pub confidence: f32,
    pub words: Vec<TimingWord>,
}

/// Canonical output of an extraction. Generic structure consumed by Stage 5:
/// `{ version, language?, lines: [{ text, start, end, confidence, words }] }`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TimingResult {
    #[serde(default = "default_timings_version")]
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    pub lines: Vec<TimingLine>,
}

impl TimingResult {
    pub fn new(language: Option<String>, lines: Vec<TimingLine>) -> Self {
        Self {
            version: TIMINGS_VERSION,
            language,
            lines,
        }
    }
}

fn default_timings_version() -> u32 {
    TIMINGS_VERSION
}

/// Backwards-compatible aliases for the Stage 0 stub types.
pub type TranscriptWord = TimingWord;
pub type TranscriptLine = TimingLine;

/// Raw Whisper token used by the word grouping logic.
#[derive(Debug, Clone, PartialEq)]
pub struct RawToken {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub confidence: f32,
}

/// Byte-level token as produced by whisper.cpp. Kept as bytes because a BPE
/// token can end in the middle of a multi-byte UTF-8 character.
#[derive(Debug, Clone, PartialEq)]
pub struct ByteToken {
    pub bytes: Vec<u8>,
    pub start: f64,
    pub end: f64,
    pub confidence: f32,
}

/// One Whisper segment with word-level timings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RawSegment {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub words: Vec<TimingWord>,
}

/// Raw transcript saved in the cache keyed by media + model + language.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RawTranscript {
    #[serde(default = "default_raw_version")]
    pub version: u32,
    #[serde(default)]
    pub language: Option<String>,
    pub duration: f64,
    pub segments: Vec<RawSegment>,
}

impl RawTranscript {
    pub fn new(language: Option<String>, duration: f64, segments: Vec<RawSegment>) -> Self {
        Self {
            version: RAW_TRANSCRIPT_VERSION,
            language,
            duration,
            segments,
        }
    }
}

fn default_raw_version() -> u32 {
    RAW_TRANSCRIPT_VERSION
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WhisperModel {
    pub id: String,
    pub file_name: String,
    pub size_mb: u32,
    pub multilingual: bool,
}

/// A model file discovered on disk (catalog entry or custom ggml file).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelStatus {
    pub id: String,
    pub file_name: String,
    pub size_mb: u32,
    pub multilingual: bool,
    pub present: bool,
    pub custom: bool,
    pub from_env: bool,
    pub path: Option<String>,
    pub actual_size_mb: Option<u64>,
}

/// Result of the `whisper_status` command.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WhisperStatus {
    pub engine: String,
    pub backend: String,
    pub available: bool,
    pub vulkan: bool,
    pub device: String,
    pub model_required: bool,
    pub models_dir: String,
    pub model_dirs: Vec<String>,
    pub models: Vec<ModelStatus>,
    pub selected: Option<ModelStatus>,
    pub selected_model_path: Option<String>,
    pub env_model: Option<String>,
}

/// Identifies a file by canonical path, size and modification time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileFingerprint {
    pub path: String,
    pub size: u64,
    pub modified_ms: u64,
}

/// A model resolved to a concrete file on disk.
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedModel {
    pub id: String,
    pub path: std::path::PathBuf,
    pub fingerprint: FileFingerprint,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExtractionPhase {
    Model,
    Decode,
    Transcribe,
    Align,
    Done,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExtractionProgress {
    pub phase: ExtractionPhase,
    /// Overall progress in `0..=1`.
    pub progress: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}
