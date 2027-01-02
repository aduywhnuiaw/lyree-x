//! Local Whisper transcription, lyric alignment and timing model for Lyree X.
//!
//! The crate is UI-agnostic and compiles in three configurations:
//! - default (`native`): real whisper.cpp via `whisper-rs`;
//! - `--no-default-features --features mock`: deterministic offline mock
//!   engine (no model, no network) for tests and UI development;
//! - `--no-default-features`: no backend, status reports `available: false`.
//!
//! Optional `vulkan` feature forwards to `whisper-rs/vulkan` (requires the
//! Vulkan SDK and LLVM/libclang at build time).
//!
//! Stage 5 integration: call [`extract`] with a [`TranscriptionEngine`] from
//! [`create_engine`], then persist the [`TimingResult`] as
//! `{ "version": 1, "language": "...", "lines": [{ "text", "start", "end",
//! "confidence", "words": [{ "text", "start", "end", "confidence",
//! "source" }] }] }`. All times are seconds with millisecond precision.

pub mod align;
pub mod engine;
mod error;
#[cfg(feature = "mock")]
pub mod mock;
pub mod model_cache;
pub mod models;
#[cfg(feature = "native")]
mod native;
pub mod types;
pub mod words;

pub use align::{align_lyrics, build_result};
pub use engine::{
    backend_info, create_engine, engine_kind, extract, extract_and_cache, CancelToken, EngineInfo,
    EngineProgressFn, ExtractRequest, ExtractionOutput, ProgressFn, TranscribeOptions,
    TranscriptionEngine, ENGINE_MOCK, ENGINE_NATIVE, ENGINE_NONE,
};
pub use error::WhisperError;
pub use model_cache::{ModelCache, ModelCacheKey, ModelCacheStats};
pub use models::{
    build_status, bundled_models, cache_entry_path, cache_key, discover_models, normalize_language,
    read_cached_transcript, resolve_model, write_cached_transcript, CACHE_FORMAT_VERSION,
    MIN_MODEL_BYTES,
};
#[cfg(feature = "native")]
pub use native::{clear_model_context_cache, model_context_cache_stats};
pub use types::*;
pub use words::{
    collapse_whitespace, fallback_words_from_segment, group_byte_tokens, group_tokens,
    mean_confidence, normalize_word, redistribute_words, segment_words, segments_to_result,
    FALLBACK_WORD_CONFIDENCE,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transcript_serializes_to_public_contract() {
        let line = TimingLine {
            text: "Я так хочу".to_string(),
            start: 12.48,
            end: 14.02,
            confidence: 0.9,
            words: vec![TimingWord::new(
                "хочу",
                13.1,
                14.02,
                0.91,
                TimingSource::Whisper,
            )],
        };
        let result = TimingResult::new(Some("ru".to_string()), vec![line.clone()]);
        let json = serde_json::to_string(&result).unwrap();
        assert!(json.contains("\"version\":1"));
        assert!(json.contains("\"language\":\"ru\""));
        assert!(json.contains("\"lines\""));
        assert!(json.contains("Я так хочу"));
        assert!(json.contains("\"source\":\"whisper\""));
        let parsed: TimingResult = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, result);

        // Minimal generic JSON without version/source/line confidence still parses.
        let minimal = r#"{
            "lines": [{
                "text": "Я так хочу",
                "start": 12.48,
                "end": 14.02,
                "words": [{ "text": "хочу", "start": 13.1, "end": 14.02, "confidence": 0.91 }]
            }]
        }"#;
        let parsed: TimingResult = serde_json::from_str(minimal).unwrap();
        assert_eq!(parsed.version, TIMINGS_VERSION);
        assert_eq!(parsed.language, None);
        assert_eq!(parsed.lines[0].confidence, 0.0);
        assert_eq!(parsed.lines[0].words[0].source, TimingSource::Whisper);
    }
}
