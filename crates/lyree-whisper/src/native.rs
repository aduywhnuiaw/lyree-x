use std::ffi::c_void;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Once, OnceLock};

use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

use crate::engine::{CancelToken, EngineProgressFn, TranscribeOptions, TranscriptionEngine};
use crate::error::WhisperError;
use crate::model_cache::{ModelCache, ModelCacheKey, ModelCacheStats};
use crate::types::{
    ByteToken, RawSegment, RawTranscript, RAW_TRANSCRIPT_VERSION, WHISPER_SAMPLE_RATE,
};
use crate::words::{
    fallback_words_from_segment, group_byte_tokens, redistribute_words, FALLBACK_WORD_CONFIDENCE,
};

static LOGGING_HOOKS: Once = Once::new();

/// Bounded global cache of loaded Whisper contexts. Two entries keep a common
/// model warm without retaining several GB of large models indefinitely.
const CONTEXT_CACHE_CAPACITY: usize = 2;
static CONTEXT_CACHE: OnceLock<ModelCache<WhisperContext>> = OnceLock::new();

fn context_cache() -> &'static ModelCache<WhisperContext> {
    CONTEXT_CACHE.get_or_init(|| ModelCache::new(CONTEXT_CACHE_CAPACITY))
}

fn load_context(model_path: &Path) -> Result<WhisperContext, WhisperError> {
    LOGGING_HOOKS.call_once(whisper_rs::install_logging_hooks);
    WhisperContext::new_with_params(model_path, WhisperContextParameters::default())
        .map_err(|error| WhisperError::ModelLoad(format!("{}: {error}", model_path.display())))
}

/// Returns a cached whisper.cpp context for `model_path`, keyed by canonical
/// path + size + mtime. Safe to call from concurrent extraction jobs; the
/// context is read-only and each job creates its own `WhisperState`.
fn cached_context(model_path: &Path) -> Result<Arc<WhisperContext>, WhisperError> {
    if !model_path.is_file() {
        return Err(WhisperError::ModelNotFound(
            model_path.to_string_lossy().to_string(),
        ));
    }
    let key = ModelCacheKey::from_path(model_path)?;
    context_cache().get_or_load(&key, || load_context(model_path))
}

/// Clears the cached whisper.cpp contexts (frees model memory).
pub fn clear_model_context_cache() {
    context_cache().clear();
}

/// Diagnostics for the loaded model context cache.
pub fn model_context_cache_stats() -> ModelCacheStats {
    context_cache().stats()
}

/// C trampoline for whisper.cpp's abort callback.
///
/// whisper-rs 0.16's safe `set_abort_callback_safe` casts the user data to
/// the concrete closure type while storing a boxed trait object, which is UB
/// (it made whisper.cpp abort encoding immediately with error -6 on Windows).
/// We install the raw callback with a pointer to the shared `AtomicBool`
/// owned by the `CancelToken`, which outlives `WhisperState::full`.
unsafe extern "C" fn abort_trampoline(user_data: *mut c_void) -> bool {
    if user_data.is_null() {
        return false;
    }
    let flag = &*(user_data as *const AtomicBool);
    flag.load(Ordering::SeqCst)
}

/// Real local engine backed by whisper.cpp through whisper-rs. The heavy
/// `WhisperContext` is shared from the global loaded-model cache; each
/// transcription creates its own `WhisperState`.
pub struct NativeWhisperEngine {
    context: Arc<WhisperContext>,
}

impl NativeWhisperEngine {
    pub fn load(model_path: &Path) -> Result<Self, WhisperError> {
        let context = cached_context(model_path)?;
        Ok(Self { context })
    }
}

impl TranscriptionEngine for NativeWhisperEngine {
    fn backend_name(&self) -> &'static str {
        "whisper-rs"
    }

    fn transcribe(
        &mut self,
        samples: &[f32],
        options: &TranscribeOptions,
        cancel: &CancelToken,
        progress: &EngineProgressFn,
    ) -> Result<RawTranscript, WhisperError> {
        let language = options.validated_language()?;
        if cancel.is_cancelled() {
            return Err(WhisperError::Cancelled);
        }

        let mut state = self
            .context
            .create_state()
            .map_err(|error| WhisperError::Backend(format!("create state: {error}")))?;

        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        let threads = options
            .threads
            .filter(|threads| *threads > 0)
            .map(|threads| threads.min(64) as i32)
            .unwrap_or_else(|| {
                std::thread::available_parallelism()
                    .map(|count| count.get().min(8) as i32)
                    .unwrap_or(4)
            });
        params.set_n_threads(threads);
        params.set_translate(options.translate);
        // `None` switches whisper.cpp to language auto-detection.
        params.set_language(language.as_deref());
        params.set_token_timestamps(true);
        params.set_no_context(true);
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        if let Some(prompt) = options
            .initial_prompt
            .as_deref()
            .map(str::trim)
            .filter(|prompt| !prompt.is_empty())
        {
            params.set_initial_prompt(prompt);
        }

        // SAFETY: `cancel` lives until after `state.full` returns below, so
        // the flag pointer stays valid for every abort callback invocation.
        unsafe {
            params.set_abort_callback(Some(abort_trampoline));
            params.set_abort_callback_user_data(cancel.flag_ptr() as *mut c_void);
        }

        let progress_for_callback = progress.clone();
        let last_percent = Arc::new(AtomicU32::new(0));
        params.set_progress_callback_safe(move |percent: i32| {
            let fraction = (percent.max(0) as f32 / 100.0).clamp(0.0, 1.0);
            let bits = fraction.to_bits();
            let previous = last_percent.fetch_max(bits, Ordering::SeqCst);
            progress_for_callback(f32::from_bits(previous.max(bits)));
        });

        progress(0.0);
        let result = state.full(params, samples);
        if cancel.is_cancelled() {
            return Err(WhisperError::Cancelled);
        }
        result.map_err(|error| WhisperError::Backend(error.to_string()))?;
        if cancel.is_cancelled() {
            return Err(WhisperError::Cancelled);
        }
        progress(1.0);

        let detected_language = match language {
            Some(language) => Some(language),
            None => {
                let language_id = state.full_lang_id_from_state();
                whisper_rs::get_lang_str(language_id).map(str::to_string)
            }
        };

        let eot = self.context.token_eot();
        let mut segments = Vec::new();
        for index in 0..state.full_n_segments() {
            if cancel.is_cancelled() {
                return Err(WhisperError::Cancelled);
            }
            let Some(segment) = state.get_segment(index) else {
                continue;
            };
            let segment_start = (segment.start_timestamp().max(0) as f64) / 100.0;
            let mut segment_end = (segment.end_timestamp().max(0) as f64) / 100.0;
            if segment_end < segment_start {
                segment_end = segment_start;
            }
            let text = segment
                .to_str_lossy()
                .map(|value| value.trim().to_string())
                .unwrap_or_default();

            let mut tokens = Vec::new();
            for token_index in 0..segment.n_tokens() {
                let Some(token) = segment.get_token(token_index) else {
                    continue;
                };
                let data = token.token_data();
                // Skip special tokens (SOT, language, timestamps...).
                if data.id >= eot {
                    continue;
                }
                let Ok(bytes) = token.to_bytes() else {
                    continue;
                };
                if bytes.is_empty() {
                    continue;
                }
                let start = (data.t0.max(0) as f64) / 100.0;
                let end = (data.t1.max(data.t0).max(0) as f64) / 100.0;
                tokens.push(ByteToken {
                    bytes: bytes.to_vec(),
                    start,
                    end,
                    confidence: data.p.clamp(0.0, 1.0),
                });
            }

            let mut words = group_byte_tokens(&tokens);
            if words.is_empty() && !text.trim().is_empty() {
                words = fallback_words_from_segment(
                    &text,
                    segment_start,
                    segment_end,
                    FALLBACK_WORD_CONFIDENCE,
                );
            }
            if !words.is_empty() && words.iter().all(|word| word.end <= word.start) {
                redistribute_words(&mut words, segment_start, segment_end);
            }
            if words.is_empty() {
                continue;
            }

            let start = words[0].start;
            let end = words
                .iter()
                .map(|word| word.end)
                .fold(start, f64::max)
                .max(start);
            let segment_text = if text.is_empty() {
                words
                    .iter()
                    .map(|word| word.text.as_str())
                    .collect::<Vec<_>>()
                    .join(" ")
            } else {
                text
            };
            segments.push(RawSegment {
                text: segment_text,
                start,
                end,
                words,
            });
        }

        let duration = samples.len() as f64 / f64::from(WHISPER_SAMPLE_RATE);
        Ok(RawTranscript {
            version: RAW_TRANSCRIPT_VERSION,
            language: detected_language,
            duration,
            segments,
        })
    }
}
