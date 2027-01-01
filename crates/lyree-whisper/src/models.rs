use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::engine::{backend_info, engine_kind, EngineInfo, ENGINE_MOCK};
use crate::error::WhisperError;
use crate::types::{
    FileFingerprint, ModelStatus, RawTranscript, ResolvedModel, WhisperModel, WhisperStatus,
    RAW_TRANSCRIPT_VERSION,
};

/// Bump when the raw transcript schema or word grouping changes.
pub const CACHE_FORMAT_VERSION: u32 = 1;
/// Files smaller than this are treated as missing/corrupt placeholders.
pub const MIN_MODEL_BYTES: u64 = 1_000_000;
const PREFERRED_IDS: [&str; 2] = ["small", "large-v3-turbo-q5"];

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Model catalog bundled by the installer (Stage 11) or placed manually into
/// the app models directory.
pub fn bundled_models() -> Vec<WhisperModel> {
    vec![
        WhisperModel {
            id: "small".to_string(),
            file_name: "ggml-small.bin".to_string(),
            size_mb: 466,
            multilingual: true,
        },
        WhisperModel {
            id: "large-v3-turbo-q5".to_string(),
            file_name: "ggml-large-v3-turbo-q5_0.bin".to_string(),
            size_mb: 1090,
            multilingual: true,
        },
    ]
}

/// Normalises a UI language selection. `None`, empty and `"auto"` mean
/// auto-detection; other values must look like a Whisper language code.
pub fn normalize_language(language: Option<&str>) -> Result<Option<String>, WhisperError> {
    let Some(raw) = language else {
        return Ok(None);
    };
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() || trimmed == "auto" {
        return Ok(None);
    }
    if trimmed.len() > 8
        || !trimmed
            .chars()
            .all(|ch| ch.is_ascii_lowercase() || ch == '-')
    {
        return Err(WhisperError::InvalidOptions(format!(
            "Unsupported language code: {raw}"
        )));
    }
    Ok(Some(trimmed))
}

impl FileFingerprint {
    /// Canonical path + size + mtime in milliseconds. Used in cache keys.
    pub fn from_path(path: &Path) -> Result<Self, WhisperError> {
        let metadata = fs::metadata(path)
            .map_err(|error| WhisperError::Io(format!("{}: {error}", path.display())))?;
        let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let modified_ms = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as u64)
            .unwrap_or(0);
        Ok(Self {
            path: canonical.to_string_lossy().to_string(),
            size: metadata.len(),
            modified_ms,
        })
    }
}

fn path_key(path: &Path) -> String {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    canonical.to_string_lossy().to_ascii_lowercase()
}

fn custom_id(file_name: &str) -> String {
    let stem = file_name
        .strip_suffix(".bin")
        .or_else(|| file_name.strip_suffix(".BIN"))
        .unwrap_or(file_name);
    format!("custom:{stem}")
}

fn id_for_file_name(file_name: &str) -> String {
    bundled_models()
        .into_iter()
        .find(|model| model.file_name.eq_ignore_ascii_case(file_name))
        .map(|model| model.id)
        .unwrap_or_else(|| custom_id(file_name))
}

fn file_size(path: &Path) -> Option<u64> {
    fs::metadata(path)
        .ok()
        .filter(|metadata| metadata.is_file())
        .map(|metadata| metadata.len())
}

fn is_valid_model_file(path: &Path) -> Option<u64> {
    file_size(path).filter(|size| *size >= MIN_MODEL_BYTES)
}

fn size_mb_rounded(bytes: u64) -> u64 {
    bytes.div_ceil(1_000_000).max(1)
}

/// Scans model directories for bundled catalog models and custom
/// `ggml-*.bin` files. Missing catalog entries are still listed with
/// `present: false` so the UI can show what the installer expects.
pub fn discover_models(
    dirs: &[PathBuf],
    env_model: Option<&Path>,
    custom_model: Option<&Path>,
) -> Vec<ModelStatus> {
    let env_key = env_model
        .filter(|path| is_valid_model_file(path).is_some())
        .map(path_key);
    let mut models: Vec<ModelStatus> = Vec::new();
    let mut seen: Vec<String> = Vec::new();

    for bundled in bundled_models() {
        let mut found: Option<(PathBuf, String, u64)> = None;
        for dir in dirs {
            let candidate = dir.join(&bundled.file_name);
            if let Some(size) = is_valid_model_file(&candidate) {
                let key = path_key(&candidate);
                found = Some((candidate, key, size));
                break;
            }
        }
        if found.is_none() {
            if let Some(env) = env_model {
                let matches_name = env
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.eq_ignore_ascii_case(&bundled.file_name));
                if matches_name {
                    if let Some(size) = is_valid_model_file(env) {
                        found = Some((env.to_path_buf(), path_key(env), size));
                    }
                }
            }
        }

        let entry = match found {
            Some((path, key, size)) => {
                seen.push(key.clone());
                ModelStatus {
                    id: bundled.id,
                    file_name: bundled.file_name,
                    size_mb: bundled.size_mb,
                    multilingual: bundled.multilingual,
                    present: true,
                    custom: false,
                    from_env: env_key.as_deref() == Some(key.as_str()),
                    path: Some(path.to_string_lossy().to_string()),
                    actual_size_mb: Some(size_mb_rounded(size)),
                }
            }
            None => ModelStatus {
                id: bundled.id,
                file_name: bundled.file_name,
                size_mb: bundled.size_mb,
                multilingual: bundled.multilingual,
                present: false,
                custom: false,
                from_env: false,
                path: None,
                actual_size_mb: None,
            },
        };
        models.push(entry);
    }

    // Custom `ggml-*.bin` files inside the model directories (e.g. quantised
    // tiny/base models for slower machines or QA).
    let mut extras: Vec<(String, PathBuf, u64)> = Vec::new();
    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(file_name) = path.file_name().and_then(|name| name.to_str()) else {
                continue;
            };
            if !file_name.to_ascii_lowercase().starts_with("ggml")
                || !file_name.to_ascii_lowercase().ends_with(".bin")
            {
                continue;
            }
            let Some(size) = is_valid_model_file(&path) else {
                continue;
            };
            let key = path_key(&path);
            if seen.contains(&key) {
                continue;
            }
            seen.push(key);
            extras.push((file_name.to_string(), path, size));
        }
    }
    extras.sort_by(|left, right| left.0.cmp(&right.0));
    for (file_name, path, size) in extras {
        let key = path_key(&path);
        models.push(ModelStatus {
            id: custom_id(&file_name),
            file_name,
            size_mb: size_mb_rounded(size) as u32,
            multilingual: true,
            present: true,
            custom: true,
            from_env: env_key.as_deref() == Some(key.as_str()),
            path: Some(path.to_string_lossy().to_string()),
            actual_size_mb: Some(size_mb_rounded(size)),
        });
    }

    // An explicit env model outside the scanned directories.
    if let Some(env) = env_model {
        if let Some(size) = is_valid_model_file(env) {
            let key = path_key(env);
            if !seen.contains(&key) {
                seen.push(key);
                let file_name = env
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or("ggml-model.bin")
                    .to_string();
                models.push(ModelStatus {
                    id: id_for_file_name(&file_name),
                    file_name,
                    size_mb: size_mb_rounded(size) as u32,
                    multilingual: true,
                    present: true,
                    custom: true,
                    from_env: true,
                    path: Some(env.to_string_lossy().to_string()),
                    actual_size_mb: Some(size_mb_rounded(size)),
                });
            }
        }
    }

    // A model picked manually in the UI (even outside model directories).
    if let Some(custom) = custom_model {
        if let Some(size) = is_valid_model_file(custom) {
            let key = path_key(custom);
            if !seen.contains(&key) {
                let file_name = custom
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or("ggml-model.bin")
                    .to_string();
                models.push(ModelStatus {
                    id: id_for_file_name(&file_name),
                    file_name,
                    size_mb: size_mb_rounded(size) as u32,
                    multilingual: true,
                    present: true,
                    custom: true,
                    from_env: env_key.as_deref() == Some(key.as_str()),
                    path: Some(custom.to_string_lossy().to_string()),
                    actual_size_mb: Some(size_mb_rounded(size)),
                });
            }
        }
    }

    models
}

fn resolved_from_path(path: &Path, models: &[ModelStatus]) -> Result<ResolvedModel, WhisperError> {
    let size = is_valid_model_file(path).ok_or_else(|| {
        WhisperError::ModelNotFound(format!(
            "{} (file is missing or smaller than {} MB)",
            path.display(),
            MIN_MODEL_BYTES / 1_000_000
        ))
    })?;
    let key = path_key(path);
    let id = models
        .iter()
        .find(|model| {
            model
                .path
                .as_deref()
                .is_some_and(|candidate| path_key(Path::new(candidate)) == key)
        })
        .map(|model| model.id.clone())
        .unwrap_or_else(|| {
            let file_name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("ggml-model.bin");
            id_for_file_name(file_name)
        });
    let fingerprint = FileFingerprint::from_path(path)?;
    debug_assert_eq!(fingerprint.size, size);
    Ok(ResolvedModel {
        id,
        path: path.to_path_buf(),
        fingerprint,
    })
}

/// Resolves which model to use with this priority:
/// 1. explicit file picked in the UI (`requested_path`),
/// 2. catalog/custom id picked in the UI (`requested_id`),
/// 3. `LYREE_WHISPER_MODEL` environment variable,
/// 4. first installed preferred model (`small`, then `large-v3-turbo-q5`),
/// 5. any other installed model.
///
/// An explicit `requested_path` or `requested_id` that cannot be used is an
/// error; an invalid env var falls through to the model directory.
pub fn resolve_model(
    models: &[ModelStatus],
    requested_path: Option<&Path>,
    requested_id: Option<&str>,
    env_model: Option<&Path>,
) -> Result<ResolvedModel, WhisperError> {
    if let Some(path) = requested_path {
        return resolved_from_path(path, models);
    }

    if let Some(id) = requested_id.map(str::trim).filter(|id| !id.is_empty()) {
        let Some(entry) = models
            .iter()
            .find(|model| model.id.eq_ignore_ascii_case(id))
        else {
            return Err(WhisperError::ModelNotFound(format!("model '{id}'")));
        };
        let Some(path) = entry.path.as_deref().filter(|_| entry.present) else {
            return Err(WhisperError::ModelNotFound(format!(
                "model '{}' ({}) is not installed",
                entry.id, entry.file_name
            )));
        };
        return resolved_from_path(Path::new(path), models);
    }

    if let Some(env) = env_model {
        if let Ok(resolved) = resolved_from_path(env, models) {
            return Ok(resolved);
        }
    }

    let preferred = PREFERRED_IDS
        .iter()
        .find_map(|id| models.iter().find(|model| model.id == *id && model.present));
    if let Some(entry) = preferred.or_else(|| models.iter().find(|model| model.present)) {
        if let Some(path) = entry.path.as_deref() {
            return resolved_from_path(Path::new(path), models);
        }
    }

    Err(WhisperError::ModelNotFound(
        "no ggml model found".to_string(),
    ))
}

/// Builds the payload of `whisper_status` without touching the engine.
pub fn build_status(
    model_dirs: &[PathBuf],
    env_model: Option<&Path>,
    custom_model: Option<&Path>,
    requested_id: Option<&str>,
) -> WhisperStatus {
    let models = discover_models(model_dirs, env_model, custom_model);
    let resolved: Option<ResolvedModel> =
        resolve_model(&models, custom_model, requested_id, env_model)
            .or_else(|_| resolve_model(&models, None, requested_id, env_model))
            .ok();
    let selected = resolved.as_ref().and_then(|resolved| {
        let key = path_key(&resolved.path);
        models
            .iter()
            .find(|model| {
                model
                    .path
                    .as_deref()
                    .is_some_and(|candidate| path_key(Path::new(candidate)) == key)
            })
            .cloned()
            .or_else(|| {
                let size = is_valid_model_file(&resolved.path)?;
                let file_name = resolved
                    .path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or("ggml-model.bin")
                    .to_string();
                Some(ModelStatus {
                    id: resolved.id.clone(),
                    file_name,
                    size_mb: size_mb_rounded(size) as u32,
                    multilingual: true,
                    present: true,
                    custom: true,
                    from_env: env_model.is_some_and(|env| path_key(env) == key),
                    path: Some(resolved.path.to_string_lossy().to_string()),
                    actual_size_mb: Some(size_mb_rounded(size)),
                })
            })
    });

    let info: EngineInfo = backend_info();
    WhisperStatus {
        engine: info.engine.to_string(),
        backend: info.label.to_string(),
        available: info.available,
        vulkan: info.vulkan,
        device: info.device.to_string(),
        model_required: engine_kind() != ENGINE_MOCK,
        models_dir: model_dirs
            .first()
            .map(|dir| dir.to_string_lossy().to_string())
            .unwrap_or_default(),
        model_dirs: model_dirs
            .iter()
            .map(|dir| dir.to_string_lossy().to_string())
            .collect(),
        models,
        selected_model_path: resolved
            .as_ref()
            .map(|model| model.path.to_string_lossy().to_string()),
        selected,
        env_model: env_model.map(|path| path.to_string_lossy().to_string()),
    }
}

fn fnv_write(hasher: &mut u64, bytes: &[u8]) {
    for byte in bytes {
        *hasher ^= u64::from(*byte);
        *hasher = hasher.wrapping_mul(0x100_0000_01b3);
    }
}

fn fnv_write_str(hasher: &mut u64, value: &str) {
    fnv_write(hasher, &(value.len() as u64).to_le_bytes());
    fnv_write(hasher, value.as_bytes());
}

/// Stable 16-hex cache key over media identity, model identity, language and
/// the raw transcript format version. Lyrics are not part of the key because
/// only the raw transcript is cached; alignment is recomputed per request.
pub fn cache_key(
    media: &FileFingerprint,
    model: &FileFingerprint,
    language: Option<&str>,
    format_version: u32,
) -> String {
    let language = normalize_language(language)
        .ok()
        .flatten()
        .unwrap_or_else(|| "auto".to_string());
    let mut hasher: u64 = 0xcbf2_9ce4_8422_2325;
    fnv_write_str(&mut hasher, "lyree-whisper-cache");
    fnv_write_str(&mut hasher, &media.path);
    fnv_write(&mut hasher, &media.size.to_le_bytes());
    fnv_write(&mut hasher, &media.modified_ms.to_le_bytes());
    fnv_write_str(&mut hasher, &model.path);
    fnv_write(&mut hasher, &model.size.to_le_bytes());
    fnv_write(&mut hasher, &model.modified_ms.to_le_bytes());
    fnv_write_str(&mut hasher, &language);
    fnv_write(&mut hasher, &format_version.to_le_bytes());
    format!("{hasher:016x}")
}

pub fn cache_entry_path(cache_dir: &Path, key: &str) -> PathBuf {
    cache_dir.join(format!("{key}.json"))
}

pub fn read_cached_transcript(path: &Path) -> Option<RawTranscript> {
    let bytes = fs::read(path).ok()?;
    let transcript: RawTranscript = serde_json::from_slice(&bytes).ok()?;
    if transcript.version == RAW_TRANSCRIPT_VERSION {
        Some(transcript)
    } else {
        None
    }
}

pub fn write_cached_transcript(
    path: &Path,
    transcript: &RawTranscript,
) -> Result<(), WhisperError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            WhisperError::Io(format!("create cache dir {}: {error}", parent.display()))
        })?;
    }
    let bytes = serde_json::to_vec(transcript)
        .map_err(|error| WhisperError::Io(format!("serialize transcript: {error}")))?;
    let sequence = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp = path.with_extension(format!("tmp-{}-{sequence}", std::process::id()));
    let write_result = (|| -> std::io::Result<()> {
        let mut file = File::create(&temp)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        fs::rename(&temp, path)?;
        Ok(())
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_file(&temp);
        return Err(WhisperError::Io(format!(
            "write cache {}: {error}",
            path.display()
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{TimingSource, TimingWord};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let sequence = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "lyree-whisper-test-{name}-{}-{sequence}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn write_sparse(path: &Path, size: u64) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        let file = File::create(path).unwrap();
        file.set_len(size).unwrap();
    }

    fn fingerprint(path: &str, size: u64, modified_ms: u64) -> FileFingerprint {
        FileFingerprint {
            path: path.to_string(),
            size,
            modified_ms,
        }
    }

    #[test]
    fn bundled_models_are_multilingual_and_sized() {
        let models = bundled_models();
        assert_eq!(models.len(), 2);
        assert!(models.iter().all(|model| model.multilingual));
        assert!(models.iter().all(|model| model.size_mb > 0));
    }

    #[test]
    fn normalizes_and_validates_language_codes() {
        assert_eq!(normalize_language(None).unwrap(), None);
        assert_eq!(normalize_language(Some("")).unwrap(), None);
        assert_eq!(normalize_language(Some(" AUTO ")).unwrap(), None);
        assert_eq!(normalize_language(Some("RU")).unwrap(), Some("ru".into()));
        assert!(normalize_language(Some("ru ru")).is_err());
        assert!(normalize_language(Some("r1")).is_err());
    }

    #[test]
    fn discovers_catalog_extras_env_and_custom_models() {
        let temp = TempDir::new("discover");
        let models_dir = temp.0.join("models");
        let env_dir = temp.0.join("env");
        let custom_dir = temp.0.join("picked");
        fs::create_dir_all(&models_dir).unwrap();
        fs::create_dir_all(&env_dir).unwrap();
        fs::create_dir_all(&custom_dir).unwrap();

        write_sparse(&models_dir.join("ggml-small.bin"), 2_000_000);
        write_sparse(&models_dir.join("ggml-tiny.bin"), 1_500_000);
        write_sparse(&models_dir.join("ggml-too-small.bin"), 10_000);
        write_sparse(&models_dir.join("readme.txt"), 2_000_000);
        let env = env_dir.join("ggml-base.bin");
        write_sparse(&env, 2_500_000);
        let custom = custom_dir.join("ggml-custom.bin");
        write_sparse(&custom, 3_000_000);

        let models = discover_models(std::slice::from_ref(&models_dir), Some(&env), Some(&custom));

        let small = models.iter().find(|m| m.id == "small").unwrap();
        assert!(small.present);
        assert!(!small.custom);
        assert_eq!(
            path_key(Path::new(small.path.as_deref().unwrap())),
            path_key(&models_dir.join("ggml-small.bin"))
        );

        let turbo = models.iter().find(|m| m.id == "large-v3-turbo-q5").unwrap();
        assert!(!turbo.present);
        assert!(turbo.path.is_none());

        let tiny = models
            .iter()
            .find(|m| m.file_name == "ggml-tiny.bin")
            .unwrap();
        assert!(tiny.custom);
        assert!(tiny.present);

        assert!(!models
            .iter()
            .any(|m| m.file_name == "ggml-too-small.bin" || m.file_name == "readme.txt"));

        let base = models
            .iter()
            .find(|m| m.file_name == "ggml-base.bin")
            .unwrap();
        assert!(base.from_env);
        assert!(base.present);

        let picked = models
            .iter()
            .find(|m| m.file_name == "ggml-custom.bin")
            .unwrap();
        assert!(picked.custom);
        assert!(picked.present);
    }

    #[test]
    fn resolves_models_by_priority() {
        let temp = TempDir::new("resolve");
        let models_dir = temp.0.join("models");
        let env_dir = temp.0.join("env");
        let custom_dir = temp.0.join("picked");
        fs::create_dir_all(&models_dir).unwrap();
        fs::create_dir_all(&env_dir).unwrap();
        fs::create_dir_all(&custom_dir).unwrap();

        // Empty directory: no model.
        let empty = discover_models(std::slice::from_ref(&models_dir), None, None);
        assert!(matches!(
            resolve_model(&empty, None, None, None),
            Err(WhisperError::ModelNotFound(_))
        ));

        write_sparse(&models_dir.join("ggml-small.bin"), 2_000_000);
        write_sparse(&models_dir.join("ggml-large-v3-turbo-q5_0.bin"), 2_000_000);
        let env = env_dir.join("ggml-base.bin");
        write_sparse(&env, 2_000_000);
        let custom = custom_dir.join("ggml-custom.bin");
        write_sparse(&custom, 2_000_000);

        let models = discover_models(std::slice::from_ref(&models_dir), Some(&env), Some(&custom));

        // Priority: explicit path > explicit id > env > preferred catalog.
        let by_path = resolve_model(
            &models,
            Some(&custom),
            Some("large-v3-turbo-q5"),
            Some(&env),
        )
        .unwrap();
        assert_eq!(by_path.id, "custom:ggml-custom");
        assert_eq!(by_path.path, custom);

        let by_id = resolve_model(&models, None, Some("large-v3-turbo-q5"), Some(&env)).unwrap();
        assert_eq!(by_id.id, "large-v3-turbo-q5");
        assert!(by_id.path.ends_with("ggml-large-v3-turbo-q5_0.bin"));

        let by_env = resolve_model(&models, None, None, Some(&env)).unwrap();
        assert_eq!(by_env.id, "custom:ggml-base");

        let auto = resolve_model(&models, None, None, None).unwrap();
        assert_eq!(auto.id, "small");

        // Missing explicit selections are errors.
        assert!(resolve_model(&models, Some(&custom_dir.join("missing.bin")), None, None).is_err());
        assert!(resolve_model(&models, None, Some("unknown"), None).is_err());
    }

    #[test]
    fn status_reports_selected_model_and_engine() {
        let temp = TempDir::new("status");
        let models_dir = temp.0.join("models");
        fs::create_dir_all(&models_dir).unwrap();
        write_sparse(&models_dir.join("ggml-small.bin"), 2_000_000);

        let status = build_status(std::slice::from_ref(&models_dir), None, None, None);
        if status.engine != crate::ENGINE_NONE {
            assert!(status.available);
        } else {
            assert!(!status.available);
        }
        assert_eq!(status.models_dir, models_dir.to_string_lossy());
        assert_eq!(
            status.selected.as_ref().map(|model| model.id.as_str()),
            Some("small")
        );
        assert!(status.selected_model_path.is_some());
        assert!(!status.engine.is_empty());
        assert!(!status.backend.is_empty());

        let empty_dir = temp.0.join("empty");
        fs::create_dir_all(&empty_dir).unwrap();
        let status = build_status(&[empty_dir], None, None, None);
        // The native engine still reports available=true; model_required tells the UI a model is missing.
        if status.engine == "whisper-rs" || status.engine == "none" {
            assert!(status.model_required);
        }
        assert!(status.selected.is_none());
    }

    #[test]
    fn cache_key_is_stable_and_sensitive_to_every_input() {
        let media = fingerprint("C:/media/song.wav", 1000, 111);
        let model = fingerprint("C:/models/ggml-small.bin", 2000, 222);

        let key = cache_key(&media, &model, Some("ru"), CACHE_FORMAT_VERSION);
        assert_eq!(key.len(), 16);
        assert_eq!(
            key,
            cache_key(&media, &model, Some(" RU "), CACHE_FORMAT_VERSION)
        );
        assert_eq!(
            cache_key(&media, &model, None, CACHE_FORMAT_VERSION),
            cache_key(&media, &model, Some("auto"), CACHE_FORMAT_VERSION)
        );

        let other_media = fingerprint("C:/media/song2.wav", 1000, 111);
        let other_size = fingerprint("C:/media/song.wav", 1001, 111);
        let other_mtime = fingerprint("C:/media/song.wav", 1000, 112);
        let other_model = fingerprint("C:/models/ggml-small.bin", 2000, 223);
        let all = [
            cache_key(&other_media, &model, Some("ru"), CACHE_FORMAT_VERSION),
            cache_key(&other_size, &model, Some("ru"), CACHE_FORMAT_VERSION),
            cache_key(&other_mtime, &model, Some("ru"), CACHE_FORMAT_VERSION),
            cache_key(&media, &other_model, Some("ru"), CACHE_FORMAT_VERSION),
            cache_key(&media, &model, Some("en"), CACHE_FORMAT_VERSION),
            cache_key(&media, &model, Some("ru"), CACHE_FORMAT_VERSION + 1),
        ];
        assert!(all.iter().all(|candidate| *candidate != key));
    }

    #[test]
    fn cache_round_trip_ignores_old_or_corrupt_entries() {
        let temp = TempDir::new("cache");
        let path = cache_entry_path(&temp.0.join("whisper"), "abc123");
        let transcript = RawTranscript::new(
            Some("ru".to_string()),
            12.5,
            vec![crate::types::RawSegment {
                text: "привет".to_string(),
                start: 1.0,
                end: 1.5,
                words: vec![TimingWord::new(
                    "привет",
                    1.0,
                    1.5,
                    0.9,
                    TimingSource::Whisper,
                )],
            }],
        );

        write_cached_transcript(&path, &transcript).unwrap();
        assert_eq!(read_cached_transcript(&path), Some(transcript.clone()));

        // Older schema versions are ignored.
        let mut old = transcript.clone();
        old.version = RAW_TRANSCRIPT_VERSION + 1;
        write_cached_transcript(&path, &old).unwrap();
        assert!(read_cached_transcript(&path).is_none());

        // Corrupt JSON is ignored.
        fs::write(&path, b"{not json").unwrap();
        assert!(read_cached_transcript(&path).is_none());
    }
}
