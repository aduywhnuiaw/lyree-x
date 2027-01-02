pub mod export_cmd;

use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

use lyree_audio::{AnalysisParams, AudioAnalysis};
use lyree_core::Project;
use lyree_media::{MediaKind, MediaProbe};
use lyree_whisper::{
    ExtractRequest, ExtractionPhase, FileFingerprint, ProgressFn, TranscribeOptions, WhisperError,
};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};

mod updater_config;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ImportedMedia {
    id: String,
    path: String,
    name: String,
    kind: MediaKind,
    duration: Option<f64>,
    width: Option<u32>,
    height: Option<u32>,
    fps: Option<f64>,
    thumbnail: Option<String>,
    proxy: Option<String>,
    filmstrip: Vec<String>,
    waveform: Option<Vec<f32>>,
    vfr: bool,
}

#[tauri::command]
fn app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "Lyree X",
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "stage": "13 — release candidate",
    })
}

#[tauri::command]
fn demo_project() -> Project {
    Project::demo()
}

#[tauri::command]
fn ffmpeg_version() -> Result<String, String> {
    lyree_media::binary_version("ffmpeg")
}

#[tauri::command]
fn generate_test_clip(app: tauri::AppHandle) -> Result<String, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("Не удалось получить app cache dir: {error}"))?
        .join("spike");

    std::fs::create_dir_all(&cache_dir)
        .map_err(|error| format!("Не удалось создать cache dir: {error}"))?;

    let output_path = cache_dir.join("test_clip.mp4");
    let args = lyree_media::test_clip_args(&output_path);

    let output = Command::new("ffmpeg")
        .args(args)
        .output()
        .map_err(|error| format!("ffmpeg не найден в PATH: {error}"))?;

    if !output.status.success() {
        return Err(format!(
            "ffmpeg завершился с ошибкой:\n{}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }

    Ok(output_path.to_string_lossy().to_string())
}

fn collect_media_paths(
    input: &Path,
    output: &mut Vec<PathBuf>,
    seen: &mut HashSet<PathBuf>,
    visited_dirs: &mut HashSet<PathBuf>,
    depth: usize,
) {
    if output.len() >= 500 || depth > 32 {
        return;
    }

    if input.is_dir() {
        let canonical = input.canonicalize().unwrap_or_else(|_| input.to_path_buf());
        if !visited_dirs.insert(canonical) {
            return;
        }
        if let Ok(entries) = std::fs::read_dir(input) {
            for entry in entries.flatten() {
                collect_media_paths(&entry.path(), output, seen, visited_dirs, depth + 1);
                if output.len() >= 500 {
                    return;
                }
            }
        }
        return;
    }

    if input.is_file() && lyree_media::is_media_extension(input) {
        let canonical = input.canonicalize().unwrap_or_else(|_| input.to_path_buf());
        if seen.insert(canonical.clone()) {
            output.push(canonical);
        }
    }
}

fn media_id(path: &Path) -> String {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    path.to_string_lossy().hash(&mut hasher);
    format!("media-{:x}", hasher.finish())
}

#[derive(Debug, Clone, Serialize)]
struct ImportProgress {
    phase: String,
    current: usize,
    total: usize,
    name: String,
}

struct MediaDirs {
    thumbs: PathBuf,
    proxies: PathBuf,
}

fn media_dirs(app: &tauri::AppHandle) -> Result<MediaDirs, String> {
    let cache_root = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("Не удалось получить app cache dir: {error}"))?
        .join("media");
    let thumbs = cache_root.join("thumbs");
    let proxies = cache_root.join("proxies");
    std::fs::create_dir_all(&thumbs)
        .map_err(|error| format!("Не удалось создать кэш медиа: {error}"))?;
    std::fs::create_dir_all(&proxies)
        .map_err(|error| format!("Не удалось создать кэш прокси: {error}"))?;
    Ok(MediaDirs { thumbs, proxies })
}

fn import_one(
    app: &tauri::AppHandle,
    path: &Path,
    dirs: &MediaDirs,
) -> Result<ImportedMedia, String> {
    let probe: MediaProbe = lyree_media::probe_media(path)?;
    let _ = app.asset_protocol_scope().allow_file(path);
    let id = media_id(path);

    let thumbnail_path = dirs.thumbs.join(format!("{id}.jpg"));
    let thumbnail = if matches!(probe.kind, MediaKind::Video | MediaKind::Image) {
        let seek = if matches!(probe.kind, MediaKind::Image) {
            0.0
        } else {
            1.0
        };
        if thumbnail_path.exists()
            || lyree_media::generate_thumbnail(path, &thumbnail_path, seek).is_ok()
        {
            Some(thumbnail_path.to_string_lossy().to_string())
        } else {
            None
        }
    } else {
        None
    };

    let proxy = if matches!(probe.kind, MediaKind::Video) {
        let proxy_path = dirs.proxies.join(format!("{id}.mp4"));
        if proxy_path.exists() || lyree_media::generate_proxy(path, &proxy_path).is_ok() {
            Some(proxy_path.to_string_lossy().to_string())
        } else {
            None
        }
    } else {
        None
    };

    let mut filmstrip = Vec::new();
    if matches!(probe.kind, MediaKind::Video) {
        if let Some(duration) = probe.duration.filter(|duration| *duration > 0.2) {
            for (index, fraction) in [0.15, 0.5, 0.85].iter().enumerate() {
                let frame_path = dirs.thumbs.join(format!("{id}-{index}.jpg"));
                let seek = duration * fraction;
                if frame_path.exists()
                    || lyree_media::generate_thumbnail(path, &frame_path, seek).is_ok()
                {
                    filmstrip.push(frame_path.to_string_lossy().to_string());
                }
            }
        }
    }

    let waveform = if matches!(probe.kind, MediaKind::Audio) {
        lyree_media::waveform_peaks(path, 160).ok()
    } else {
        None
    };

    Ok(ImportedMedia {
        id,
        path: probe.path,
        name: probe.name,
        kind: probe.kind,
        duration: probe.duration,
        width: probe.width,
        height: probe.height,
        fps: probe.fps,
        thumbnail,
        proxy,
        filmstrip,
        waveform,
        vfr: probe.vfr,
    })
}

fn import_media_blocking(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<Vec<ImportedMedia>, String> {
    let dirs = media_dirs(&app)?;
    let _ = app.emit(
        "media-import-progress",
        ImportProgress {
            phase: "scanning".to_string(),
            current: 0,
            total: 0,
            name: String::new(),
        },
    );

    let mut collected = Vec::new();
    let mut seen = HashSet::new();
    let mut visited_dirs = HashSet::new();
    for path in paths {
        collect_media_paths(
            Path::new(&path),
            &mut collected,
            &mut seen,
            &mut visited_dirs,
            0,
        );
    }

    let total = collected.len();
    if total == 0 {
        let _ = app.emit(
            "media-import-progress",
            ImportProgress {
                phase: "done".to_string(),
                current: 0,
                total: 0,
                name: String::new(),
            },
        );
        return Ok(Vec::new());
    }

    let mut result = Vec::with_capacity(total);
    for (index, path) in collected.iter().enumerate() {
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("media")
            .to_string();
        let _ = app.emit(
            "media-import-progress",
            ImportProgress {
                phase: "processing".to_string(),
                current: index + 1,
                total,
                name: name.clone(),
            },
        );
        match import_one(&app, path, &dirs) {
            Ok(item) => result.push(item),
            Err(error) => {
                let _ = app.emit(
                    "media-import-skipped",
                    serde_json::json!({ "name": name, "error": error }),
                );
            }
        }
    }

    let _ = app.emit(
        "media-import-progress",
        ImportProgress {
            phase: "done".to_string(),
            current: total,
            total,
            name: String::new(),
        },
    );

    Ok(result)
}

#[tauri::command]
async fn import_media(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<Vec<ImportedMedia>, String> {
    tauri::async_runtime::spawn_blocking(move || import_media_blocking(app, paths))
        .await
        .map_err(|error| format!("Import task failed: {error}"))?
}

#[tauri::command]
fn missing_media(paths: Vec<String>) -> Vec<String> {
    paths
        .into_iter()
        .filter(|path| !Path::new(path).exists())
        .collect()
}

#[tauri::command]
async fn relink_media(app: tauri::AppHandle, path: String) -> Result<ImportedMedia, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dirs = media_dirs(&app)?;
        let raw = PathBuf::from(&path);
        if !lyree_media::is_media_extension(&raw) {
            return Err("Файл не является поддерживаемым медиа".to_string());
        }
        let canonical = raw.canonicalize().unwrap_or(raw);
        import_one(&app, &canonical, &dirs)
    })
    .await
    .map_err(|error| format!("Relink task failed: {error}"))?
}

#[tauri::command]
async fn detect_scenes(path: String, threshold: Option<f64>) -> Result<Vec<f64>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        lyree_media::detect_scenes(Path::new(&path), threshold.unwrap_or(0.3))
    })
    .await
    .map_err(|error| format!("Scene detection failed: {error}"))?
}

fn backup_path(path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("project");
    path.with_file_name(format!("{name}.bak"))
}

fn write_json_atomic(path: &Path, state: &serde_json::Value) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(state)
        .map_err(|error| format!("Не удалось сериализовать проект: {error}"))?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("Не удалось создать папку проекта: {error}"))?;
    }

    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("project");
    let temp = path.with_file_name(format!("{name}.tmp"));
    {
        let mut file = File::create(&temp)
            .map_err(|error| format!("Не удалось открыть временный проект: {error}"))?;
        file.write_all(&json)
            .map_err(|error| format!("Не удалось записать проект: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("Не удалось синхронизировать проект: {error}"))?;
    }

    if path.exists() {
        std::fs::copy(path, backup_path(path))
            .map_err(|error| format!("Не удалось создать резервную копию: {error}"))?;
    }

    std::fs::rename(&temp, path)
        .map_err(|error| format!("Не удалось заменить файл проекта: {error}"))?;
    Ok(())
}

fn read_json_with_backup(path: &Path) -> Result<serde_json::Value, String> {
    let read = |candidate: &Path| -> Result<serde_json::Value, String> {
        let bytes = std::fs::read(candidate)
            .map_err(|error| format!("Не удалось прочитать проект: {error}"))?;
        serde_json::from_slice(&bytes)
            .map_err(|error| format!("Повреждённый файл проекта: {error}"))
    };

    match read(path) {
        Ok(value) => Ok(value),
        Err(primary) => {
            let backup = backup_path(path);
            if backup.exists() {
                match read(&backup) {
                    Ok(value) => {
                        // Repair the primary file from the last good backup.
                        let _ = std::fs::copy(&backup, path);
                        Ok(value)
                    }
                    Err(backup_error) => Err(format!(
                        "{primary}; резервная копия тоже повреждена: {backup_error}"
                    )),
                }
            } else {
                Err(primary)
            }
        }
    }
}

#[tauri::command]
fn save_project_state(app: tauri::AppHandle, state: serde_json::Value) -> Result<String, String> {
    let projects_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Не удалось получить app data dir: {error}"))?
        .join("projects");
    std::fs::create_dir_all(&projects_dir)
        .map_err(|error| format!("Не удалось создать папку проектов: {error}"))?;

    let path = projects_dir.join("autosave.json");
    write_json_atomic(&path, &state)?;

    Ok(path.to_string_lossy().to_string())
}

fn allow_media_state(app: &tauri::AppHandle, state: &serde_json::Value) {
    if let Some(media) = state.get("media").and_then(|value| value.as_array()) {
        for item in media {
            if let Some(path) = item.get("path").and_then(|value| value.as_str()) {
                let _ = app.asset_protocol_scope().allow_file(path);
            }
        }
    }
}

#[tauri::command]
fn load_project_state(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    let path = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Не удалось получить app data dir: {error}"))?
        .join("projects")
        .join("autosave.json");

    if !path.exists() {
        return Ok(None);
    }

    let state = read_json_with_backup(&path)?;
    allow_media_state(&app, &state);
    Ok(Some(state))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ProjectSummary {
    name: String,
    path: String,
    modified: u64,
}

fn projects_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let path = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Не удалось получить app data dir: {error}"))?
        .join("projects");
    std::fs::create_dir_all(&path)
        .map_err(|error| format!("Не удалось создать папку проектов: {error}"))?;
    Ok(path)
}

#[tauri::command]
fn projects_directory(app: tauri::AppHandle) -> Result<String, String> {
    Ok(projects_dir(&app)?.to_string_lossy().to_string())
}

#[tauri::command]
fn list_projects(app: tauri::AppHandle) -> Result<Vec<ProjectSummary>, String> {
    let directory = projects_dir(&app)?;
    let mut projects = Vec::new();

    if let Ok(entries) = std::fs::read_dir(&directory) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|extension| extension.to_str()) != Some("lyrx") {
                continue;
            }
            let modified = entry
                .metadata()
                .and_then(|metadata| metadata.modified())
                .ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|duration| duration.as_secs())
                .unwrap_or(0);
            let name = path
                .file_stem()
                .and_then(|name| name.to_str())
                .unwrap_or("Untitled project")
                .to_string();
            projects.push(ProjectSummary {
                name,
                path: path.to_string_lossy().to_string(),
                modified,
            });
        }
    }

    projects.sort_by_key(|project| std::cmp::Reverse(project.modified));
    projects.truncate(20);
    Ok(projects)
}

#[tauri::command]
fn save_project_to(path: String, state: serde_json::Value) -> Result<String, String> {
    let path = PathBuf::from(path);
    write_json_atomic(&path, &state)?;
    Ok(path.to_string_lossy().to_string())
}

/// Write an exported text file (lyrics LRC/SRT/JSON/CSV or a text preset)
/// chosen through the save dialog. Shared by Stage 5 and Stage 6.
#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<String, String> {
    let path = PathBuf::from(&path);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("Не удалось создать папку экспорта: {error}"))?;
        }
    }
    std::fs::write(&path, contents.as_bytes())
        .map_err(|error| format!("Не удалось записать файл: {error}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn load_project_from(app: tauri::AppHandle, path: String) -> Result<serde_json::Value, String> {
    let state = read_json_with_backup(Path::new(&path))?;
    allow_media_state(&app, &state);
    Ok(state)
}

const ANALYSIS_VERSION: u32 = 1;

/// Cache key covers the file identity (path, size, mtime), the time signature
/// and the analysis format version, so a re-encoded track or a schema change
/// never serves stale numbers.
fn analysis_cache_path(
    app: &tauri::AppHandle,
    path: &Path,
    beats_per_bar: u32,
) -> Result<PathBuf, String> {
    let metadata =
        std::fs::metadata(path).map_err(|error| format!("Не удалось прочитать файл: {error}"))?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or(0);

    let mut hasher = DefaultHasher::new();
    path.to_string_lossy().hash(&mut hasher);
    metadata.len().hash(&mut hasher);
    modified.hash(&mut hasher);
    beats_per_bar.hash(&mut hasher);
    ANALYSIS_VERSION.hash(&mut hasher);

    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("analysis");
    std::fs::create_dir_all(&cache_dir)
        .map_err(|error| format!("Не удалось создать кэш анализа: {error}"))?;
    Ok(cache_dir.join(format!("{:016x}.json", hasher.finish())))
}

/// Decode, analyze and cache a track. `force` ignores an existing cache entry;
/// `beats_per_bar` changes the cache key because downbeats depend on it.
#[tauri::command]
async fn analyze_audio(
    app: tauri::AppHandle,
    path: String,
    beats_per_bar: Option<u32>,
    force: Option<bool>,
) -> Result<AudioAnalysis, String> {
    let file = PathBuf::from(&path);
    if !file.is_file() {
        return Err(format!("Файл не найден: {path}"));
    }
    let bar = beats_per_bar.unwrap_or(4).clamp(1, 16);
    let cache = analysis_cache_path(&app, &file, bar)?;

    if force != Some(true) {
        if let Ok(text) = std::fs::read_to_string(&cache) {
            if let Ok(analysis) = serde_json::from_str::<AudioAnalysis>(&text) {
                return Ok(analysis);
            }
        }
    }

    let params = AnalysisParams {
        beats_per_bar: bar,
        ..Default::default()
    };
    let sample_rate = params.sample_rate as u32;
    let analysis = tauri::async_runtime::spawn_blocking(move || {
        let samples = lyree_media::decode_mono_f32(&file, sample_rate)?;
        Ok::<AudioAnalysis, String>(lyree_audio::analyze(&samples, &params))
    })
    .await
    .map_err(|error| format!("Анализ прерван: {error}"))??;

    if let Ok(json) = serde_json::to_string(&analysis) {
        let _ = std::fs::write(&cache, json);
    }
    Ok(analysis)
}

const MAX_TEXT_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_FONT_BYTES: u64 = 24 * 1024 * 1024;
const FONT_EXTENSIONS: [&str; 4] = ["ttf", "otf", "woff", "woff2"];

/// Reads a small UTF-8 text file (text presets) picked by the user through
/// the native dialog. Size-limited so a wrong pick cannot freeze the app.
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let file = PathBuf::from(&path);
    let metadata =
        std::fs::metadata(&file).map_err(|error| format!("Не удалось открыть файл: {error}"))?;
    if !metadata.is_file() {
        return Err("Файл не найден".to_string());
    }
    if metadata.len() > MAX_TEXT_FILE_BYTES {
        return Err("Файл слишком большой (лимит 2 МБ)".to_string());
    }
    std::fs::read_to_string(&file).map_err(|error| format!("Не удалось прочитать файл: {error}"))
}

#[derive(Debug, Clone, Serialize)]
struct CustomFontInfo {
    id: String,
    family: String,
    file_name: String,
    path: String,
    size: u64,
}

fn fonts_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Не удалось получить app data dir: {error}"))?
        .join("fonts");
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("Не удалось создать папку шрифтов: {error}"))?;
    Ok(dir)
}

/// Keeps letters/digits (including Cyrillic), spaces, dashes and underscores so
/// custom font files stay human-readable in the app data folder without ever
/// allowing path traversal.
fn sanitize_font_stem(name: &str) -> Option<String> {
    let stem = Path::new(name).file_stem()?.to_string_lossy();
    let cleaned: String = stem
        .chars()
        .filter(|ch| ch.is_alphanumeric() || *ch == '-' || *ch == '_' || *ch == ' ')
        .collect();
    let trimmed = cleaned.trim().trim_matches(['-', '_', ' ']).trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(64).collect())
}

fn font_info_from_path(path: &Path) -> Option<CustomFontInfo> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    if !FONT_EXTENSIONS.contains(&ext.as_str()) {
        return None;
    }
    let metadata = path.metadata().ok()?;
    if !metadata.is_file() || metadata.len() == 0 {
        return None;
    }
    let id = path.file_stem()?.to_string_lossy().to_string();
    let file_name = path.file_name()?.to_string_lossy().to_string();
    Some(CustomFontInfo {
        family: id.clone(),
        id,
        file_name,
        path: path.to_string_lossy().to_string(),
        size: metadata.len(),
    })
}

#[tauri::command]
fn list_custom_fonts(app: tauri::AppHandle) -> Result<Vec<CustomFontInfo>, String> {
    let dir = fonts_dir(&app)?;
    let mut fonts = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            if let Some(info) = font_info_from_path(&entry.path()) {
                fonts.push(info);
            }
        }
    }
    fonts.sort_by_key(|font| font.family.to_lowercase());
    Ok(fonts)
}

#[tauri::command]
fn import_custom_font(app: tauri::AppHandle, path: String) -> Result<CustomFontInfo, String> {
    let source = PathBuf::from(&path);
    let ext = source
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_lowercase())
        .unwrap_or_default();
    if !FONT_EXTENSIONS.contains(&ext.as_str()) {
        return Err("Поддерживаются только TTF, OTF, WOFF и WOFF2".to_string());
    }
    let metadata =
        std::fs::metadata(&source).map_err(|error| format!("Не удалось открыть шрифт: {error}"))?;
    if !metadata.is_file() {
        return Err("Файл шрифта не найден".to_string());
    }
    if metadata.len() == 0 {
        return Err("Файл шрифта пуст".to_string());
    }
    if metadata.len() > MAX_FONT_BYTES {
        return Err("Файл шрифта больше 24 МБ".to_string());
    }
    let family = sanitize_font_stem(
        source
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("Font"),
    )
    .ok_or_else(|| "Некорректное имя шрифта".to_string())?;
    let dir = fonts_dir(&app)?;
    let target = dir.join(format!("{family}.{ext}"));
    std::fs::copy(&source, &target)
        .map_err(|error| format!("Не удалось сохранить шрифт: {error}"))?;
    let _ = app.asset_protocol_scope().allow_file(&target);
    font_info_from_path(&target).ok_or_else(|| "Не удалось прочитать шрифт".to_string())
}

/// Loads a stored custom font as raw bytes (`ArrayBuffer` in JS). Used instead
/// of an asset-protocol URL because the production CSP only allows
/// `font-src 'self' data:`; raw binary avoids JSON array overhead as well.
#[tauri::command]
fn read_custom_font(app: tauri::AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    let family =
        sanitize_font_stem(&id).ok_or_else(|| "Некорректный идентификатор шрифта".to_string())?;
    let dir = fonts_dir(&app)?;
    for ext in FONT_EXTENSIONS {
        let candidate = dir.join(format!("{family}.{ext}"));
        if candidate.is_file() {
            let bytes = std::fs::read(&candidate)
                .map_err(|error| format!("Не удалось прочитать шрифт: {error}"))?;
            return Ok(tauri::ipc::Response::new(bytes));
        }
    }
    Err("Шрифт не найден".to_string())
}

#[tauri::command]
fn delete_custom_font(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let family =
        sanitize_font_stem(&id).ok_or_else(|| "Некорректный идентификатор шрифта".to_string())?;
    let dir = fonts_dir(&app)?;
    let mut removed = false;
    for ext in FONT_EXTENSIONS {
        let candidate = dir.join(format!("{family}.{ext}"));
        if candidate.is_file() {
            std::fs::remove_file(&candidate)
                .map_err(|error| format!("Не удалось удалить шрифт: {error}"))?;
            removed = true;
        }
    }
    if !removed {
        return Err("Шрифт не найден".to_string());
    }
    Ok(())
}

#[tauri::command]
fn spike_paths(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let cache: PathBuf = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?;
    let data: PathBuf = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?;

    Ok(serde_json::json!({
        "cache": cache.to_string_lossy(),
        "data": data.to_string_lossy(),
    }))
}

#[derive(Clone, Default)]
struct WhisperJobs {
    jobs: Arc<Mutex<HashMap<String, lyree_whisper::CancelToken>>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WhisperExtractRequest {
    job_id: String,
    media_path: String,
    #[serde(default)]
    lyrics: Option<String>,
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    model_path: Option<String>,
    #[serde(default)]
    model_id: Option<String>,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    translate: bool,
    #[serde(default)]
    threads: Option<u32>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum WhisperOutcome {
    Completed {
        result: lyree_whisper::TimingResult,
        cached: bool,
        elapsed_ms: u64,
        backend: String,
        model_id: String,
        language: Option<String>,
        device: String,
    },
    Cancelled,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WhisperProgressEvent {
    job_id: String,
    phase: ExtractionPhase,
    progress: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<String>,
}

fn whisper_error_message(error: &WhisperError) -> String {
    match error {
        WhisperError::ModelNotFound(detail) => format!(
            "Модель Whisper не найдена ({detail}). Положите ggml-*.bin в папку моделей или выберите файл вручную."
        ),
        WhisperError::ModelLoad(detail) => {
            format!("Не удалось загрузить модель Whisper: {detail}")
        }
        WhisperError::BackendUnavailable(detail) => {
            format!("Движок распознавания недоступен: {detail}")
        }
        WhisperError::Backend(detail) => format!("Ошибка распознавания Whisper: {detail}"),
        WhisperError::InvalidAudio(detail) => format!("Некорректное аудио: {detail}"),
        WhisperError::InvalidOptions(detail) => format!("Некорректные параметры: {detail}"),
        WhisperError::Cancelled => "Распознавание отменено.".to_string(),
        WhisperError::Io(detail) => format!("Ошибка файловой системы: {detail}"),
    }
}

/// Normalized comparison key for model directories: resolves symlinks when
/// the path exists, strips the Windows verbatim `\\?\` prefix so a
/// canonicalized existing path still matches an equivalent non-existing path,
/// unifies separators and lowercases for case-insensitive Windows paths.
fn normalized_path_key(path: &Path) -> String {
    let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut text = resolved.to_string_lossy().to_string();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        text = format!(r"\\{rest}");
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        text = rest.to_string();
    }
    text.replace('/', "\\")
        .trim_end_matches(['\\', '/'])
        .to_ascii_lowercase()
}

fn same_path(left: &Path, right: &Path) -> bool {
    normalized_path_key(left) == normalized_path_key(right)
}

/// Builds the ordered, de-duplicated Whisper model directory list from
/// explicit inputs (pure so it can be unit-tested without a Tauri runtime).
///
/// Priority:
/// 1. `LYREE_MODELS_DIR` (optional path list; dev/QA or self-managed override),
/// 2. Tauri app local data `models` — `%LOCALAPPDATA%\com.lyreex.app\models`
///    on this build (user-placed models, Stage 7 dev/QA location),
/// 3. Tauri resource dir `models` — where the full installer puts the bundled
///    `models/ggml-small.bin` (see `tauri.full.conf.json`). On Windows
///    `resource_dir()` is the executable folder, i.e. the NSIS per-user
///    install dir `%LOCALAPPDATA%\Lyree X`, so this resolves to
///    `%LOCALAPPDATA%\Lyree X\models`,
/// 4. legacy/installer paths `%LOCALAPPDATA%\Lyree X\models` and
///    `%LOCALAPPDATA%\LyreeX\models` (fallback when `resource_dir()` differs
///    or is unavailable, e.g. a moved install or older layout).
///
/// Duplicate directories are removed keeping the first occurrence.
pub fn resolve_whisper_model_dirs(
    models_dir_env: Option<&std::ffi::OsStr>,
    app_local_data_dir: Option<&Path>,
    resource_dir: Option<&Path>,
    local_app_data: Option<&Path>,
) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut push = |candidate: PathBuf| {
        if candidate.as_os_str().is_empty() {
            return;
        }
        if !dirs.iter().any(|dir| same_path(dir, &candidate)) {
            dirs.push(candidate);
        }
    };
    if let Some(extra) = models_dir_env {
        for path in std::env::split_paths(extra) {
            push(path);
        }
    }
    if let Some(app_data) = app_local_data_dir {
        push(app_data.join("models"));
    }
    if let Some(resource) = resource_dir {
        push(resource.join("models"));
    }
    if let Some(local) = local_app_data {
        for legacy in ["Lyree X", "LyreeX"] {
            push(PathBuf::from(local).join(legacy).join("models"));
        }
    }
    dirs
}

/// Resolves Whisper model directories for the running app.
/// See [`resolve_whisper_model_dirs`] for the priority order.
fn whisper_model_dirs(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let app_local_data = app.path().app_local_data_dir().ok();
    let resource_dir = app.path().resource_dir().ok();
    let local_app_data = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let env_dirs = std::env::var_os("LYREE_MODELS_DIR");
    resolve_whisper_model_dirs(
        env_dirs.as_deref(),
        app_local_data.as_deref(),
        resource_dir.as_deref(),
        local_app_data.as_deref(),
    )
}

fn whisper_env_model() -> Option<PathBuf> {
    std::env::var_os("LYREE_WHISPER_MODEL")
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
}

fn whisper_cache_path(app: &tauri::AppHandle, key: &str) -> Result<PathBuf, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("Не удалось определить кэш приложения: {error}"))?
        .join("whisper");
    Ok(lyree_whisper::cache_entry_path(&cache_dir, key))
}

#[tauri::command]
fn whisper_status(
    app: tauri::AppHandle,
    model_path: Option<String>,
    model_id: Option<String>,
) -> Result<lyree_whisper::WhisperStatus, String> {
    let dirs = whisper_model_dirs(&app);
    let env_model = whisper_env_model();
    let custom = model_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(PathBuf::from);
    let requested_id = model_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty());
    Ok(lyree_whisper::build_status(
        &dirs,
        env_model.as_deref(),
        custom.as_deref(),
        requested_id,
    ))
}

#[tauri::command]
fn whisper_cancel(state: tauri::State<'_, WhisperJobs>, job_id: String) -> bool {
    let Ok(jobs) = state.jobs.lock() else {
        return false;
    };
    if job_id.trim().is_empty() {
        let mut cancelled = false;
        for token in jobs.values() {
            token.cancel();
            cancelled = true;
        }
        return cancelled;
    }
    if let Some(token) = jobs.get(&job_id) {
        token.cancel();
        true
    } else {
        false
    }
}

#[tauri::command]
async fn whisper_extract(
    app: tauri::AppHandle,
    state: tauri::State<'_, WhisperJobs>,
    request: WhisperExtractRequest,
) -> Result<WhisperOutcome, String> {
    let job_id = request.job_id.trim().to_string();
    if job_id.is_empty() {
        return Err("Не указан идентификатор задачи распознавания.".to_string());
    }
    let media_path = PathBuf::from(request.media_path.trim());
    if !media_path.is_file() {
        return Err(format!("Аудиофайл не найден: {}", media_path.display()));
    }
    let language = lyree_whisper::normalize_language(request.language.as_deref())
        .map_err(|error| whisper_error_message(&error))?;
    let info = lyree_whisper::backend_info();
    if !info.available {
        return Err("Движок Whisper не собран в этой сборке приложения.".to_string());
    }

    let dirs = whisper_model_dirs(&app);
    let env_model = whisper_env_model();
    let custom_model = request
        .model_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(PathBuf::from);
    let requested_id = request
        .model_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty());

    let resolved_model = if info.engine == lyree_whisper::ENGINE_MOCK {
        None
    } else {
        let models =
            lyree_whisper::discover_models(&dirs, env_model.as_deref(), custom_model.as_deref());
        Some(
            lyree_whisper::resolve_model(
                &models,
                custom_model.as_deref(),
                requested_id,
                env_model.as_deref(),
            )
            .map_err(|error| whisper_error_message(&error))?,
        )
    };

    let started = std::time::Instant::now();
    let media_fingerprint =
        FileFingerprint::from_path(&media_path).map_err(|error| whisper_error_message(&error))?;
    let model_fingerprint = resolved_model
        .as_ref()
        .map(|model| model.fingerprint.clone())
        .unwrap_or(FileFingerprint {
            path: "mock".to_string(),
            size: 0,
            modified_ms: 0,
        });
    let cache_key = lyree_whisper::cache_key(
        &media_fingerprint,
        &model_fingerprint,
        language.as_deref(),
        lyree_whisper::CACHE_FORMAT_VERSION,
    );
    let cache_path = whisper_cache_path(&app, &cache_key)?;
    let model_id = resolved_model
        .as_ref()
        .map(|model| model.id.clone())
        .unwrap_or_else(|| "mock".to_string());

    if !request.force && info.engine != lyree_whisper::ENGINE_MOCK {
        if let Some(raw) = lyree_whisper::read_cached_transcript(&cache_path) {
            let result = lyree_whisper::build_result(&raw, request.lyrics.as_deref(), raw.duration);
            return Ok(WhisperOutcome::Completed {
                result,
                cached: true,
                elapsed_ms: started.elapsed().as_millis() as u64,
                backend: info.label.to_string(),
                model_id,
                language: raw.language.clone(),
                device: info.device.to_string(),
            });
        }
    }

    let jobs = state.inner().clone();
    let cancel = lyree_whisper::CancelToken::new();
    {
        let mut map = jobs
            .jobs
            .lock()
            .map_err(|_| "Состояние задач Whisper недоступно.".to_string())?;
        if map.contains_key(&job_id) {
            return Err(
                "Задача распознавания с таким идентификатором уже выполняется.".to_string(),
            );
        }
        map.insert(job_id.clone(), cancel.clone());
    }

    let translate = request.translate;
    let threads = request.threads;
    let lyrics = request.lyrics.clone();
    let engine_label = info.label.to_string();
    let device = info.device.to_string();
    let use_mock = info.engine == lyree_whisper::ENGINE_MOCK;
    let cache_path_for_task = cache_path.clone();
    let job_id_for_task = job_id.clone();
    let app_for_task = app.clone();
    let cancel_for_task = cancel.clone();
    let media_for_task = media_path.clone();
    let language_for_task = language.clone();

    let task = tauri::async_runtime::spawn_blocking(move || -> Result<WhisperOutcome, String> {
        let emit = |phase: ExtractionPhase, progress: f32, detail: Option<String>| {
            let _ = app_for_task.emit(
                "whisper-progress",
                WhisperProgressEvent {
                    job_id: job_id_for_task.clone(),
                    phase,
                    progress: progress.clamp(0.0, 1.0),
                    detail,
                },
            );
        };

        if cancel_for_task.is_cancelled() {
            return Ok(WhisperOutcome::Cancelled);
        }
        emit(ExtractionPhase::Decode, 0.02, None);
        let samples =
            lyree_media::decode_mono_f32(&media_for_task, lyree_whisper::WHISPER_SAMPLE_RATE)
                .map_err(|error| format!("Не удалось декодировать аудио: {error}"))?;
        if samples.is_empty() {
            return Err("В выбранном файле нет аудиодорожки.".to_string());
        }
        let duration = samples.len() as f64 / f64::from(lyree_whisper::WHISPER_SAMPLE_RATE);
        if cancel_for_task.is_cancelled() {
            return Ok(WhisperOutcome::Cancelled);
        }

        emit(
            ExtractionPhase::Model,
            if use_mock { 0.06 } else { 0.05 },
            if use_mock {
                None
            } else {
                Some("Загрузка модели…".to_string())
            },
        );
        let mut engine =
            lyree_whisper::create_engine(resolved_model.as_ref().map(|model| model.path.as_path()))
                .map_err(|error| whisper_error_message(&error))?;
        if cancel_for_task.is_cancelled() {
            return Ok(WhisperOutcome::Cancelled);
        }

        let progress: ProgressFn = {
            let app = app_for_task.clone();
            let job_id = job_id_for_task.clone();
            Arc::new(move |event| {
                let mapped = 0.10 + 0.90 * event.progress.clamp(0.0, 1.0);
                let _ = app.emit(
                    "whisper-progress",
                    WhisperProgressEvent {
                        job_id: job_id.clone(),
                        phase: event.phase,
                        progress: mapped.clamp(0.0, 1.0),
                        detail: event.detail,
                    },
                );
            })
        };
        let options = TranscribeOptions {
            language: language_for_task,
            translate,
            threads,
            initial_prompt: None,
        };
        let extract_request = ExtractRequest {
            samples: &samples,
            options,
            lyrics: lyrics.as_deref(),
            duration,
        };
        let cache_path_for_extract = if use_mock {
            None
        } else {
            Some(cache_path_for_task.as_path())
        };
        let output = match lyree_whisper::extract_and_cache(
            &mut *engine,
            &extract_request,
            &cancel_for_task,
            &progress,
            cache_path_for_extract,
        ) {
            Ok(output) => output,
            Err(error) if error.is_cancelled() => return Ok(WhisperOutcome::Cancelled),
            Err(error) => return Err(whisper_error_message(&error)),
        };
        Ok(WhisperOutcome::Completed {
            result: output.result,
            cached: false,
            elapsed_ms: started.elapsed().as_millis() as u64,
            backend: engine_label,
            model_id,
            language: output.raw.language,
            device,
        })
    })
    .await;

    if let Ok(mut map) = jobs.jobs.lock() {
        map.remove(&job_id);
    }

    match task {
        Ok(result) => result,
        Err(error) => Err(format!("Задача распознавания прервана: {error}")),
    }
}

/// The full installer bundles LGPL `ffmpeg.exe` and `ffprobe.exe` next to the
/// app in `<install dir>\ffmpeg` (see `tauri.full.conf.json`). Prepend that
/// folder to `PATH` before Tauri starts any threads so existing
/// `Command::new("ffmpeg")` / `Command::new("ffprobe")` calls find the bundled
/// binaries without a system-wide install. Dev builds have no `ffmpeg` folder
/// next to the executable, so they keep using `PATH`.
fn prepend_bundled_ffmpeg_to_path() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(dir) = exe.parent() else {
        return;
    };
    let bundled = dir.join("ffmpeg");
    if !bundled.join("ffmpeg.exe").is_file() {
        return;
    }
    let current = std::env::var_os("PATH").unwrap_or_default();
    let mut paths = vec![bundled];
    paths.extend(std::env::split_paths(&current));
    if let Ok(joined) = std::env::join_paths(paths) {
        std::env::set_var("PATH", joined);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    prepend_bundled_ffmpeg_to_path();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(WhisperJobs::default())
        .manage(export_cmd::ExportState::default())
        .invoke_handler(tauri::generate_handler![
            app_info,
            updater_config::updater_info,
            demo_project,
            ffmpeg_version,
            generate_test_clip,
            import_media,
            missing_media,
            relink_media,
            detect_scenes,
            analyze_audio,
            whisper_status,
            whisper_extract,
            whisper_cancel,
            save_project_state,
            load_project_state,
            save_project_to,
            write_text_file,
            load_project_from,
            projects_directory,
            list_projects,
            read_text_file,
            list_custom_fonts,
            import_custom_font,
            read_custom_font,
            delete_custom_font,
            spike_paths,
            export_cmd::export_capabilities,
            export_cmd::export_default_dir,
            export_cmd::export_temp_path,
            export_cmd::export_cleanup_task,
            export_cmd::export_check_paths,
            export_cmd::export_file_begin,
            export_cmd::export_file_chunk,
            export_cmd::export_file_finish,
            export_cmd::export_file_abort,
            export_cmd::export_save_text,
            export_cmd::export_read_file_base64,
            export_cmd::export_open_folder,
            export_cmd::export_probe,
            export_cmd::export_cancel,
            export_cmd::export_native_start,
            export_cmd::export_mux_av
        ])
        .run(tauri::generate_context!())
        .expect("error while running Lyree X");
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
            let sequence = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let path = std::env::temp_dir()
                .join(format!("lyree-x-{name}-{}-{sequence}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn write_sparse_model(path: &Path, size: u64) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        let file = File::create(path).unwrap();
        file.set_len(size).unwrap();
    }

    fn path_key(path: &Path) -> String {
        normalized_path_key(path)
    }

    #[test]
    fn app_info_reports_current_stage() {
        let info = app_info();
        assert_eq!(info["stage"], "13 — release candidate");
        assert_eq!(info["name"], "Lyree X");
    }

    #[test]
    fn font_stem_sanitizes_paths_and_keeps_cyrillic() {
        assert_eq!(
            sanitize_font_stem("../../evil.ttf").as_deref(),
            Some("evil")
        );
        assert_eq!(
            sanitize_font_stem("Caveat Bold.woff2").as_deref(),
            Some("Caveat Bold")
        );
        assert_eq!(
            sanitize_font_stem("Кириллица.ttf").as_deref(),
            Some("Кириллица")
        );
        assert_eq!(sanitize_font_stem(""), None);
        assert_eq!(sanitize_font_stem("___"), None);
        assert_eq!(sanitize_font_stem(".."), None);
    }

    #[test]
    fn whisper_model_dirs_follow_priority_dedupe_and_env_lists() {
        let temp = TempDir::new("model-dirs");
        let env_a = temp.0.join("env-a");
        let env_b = temp.0.join("env-b");
        let app_data = temp.0.join("appdata");
        let install = temp.0.join("install");
        let local = temp.0.join("local");
        for dir in [&env_a, &env_b, &app_data, &install, &local] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let env_list = std::env::join_paths([&env_a, &env_b]).unwrap();

        let dirs = resolve_whisper_model_dirs(
            Some(env_list.as_os_str()),
            Some(&app_data),
            Some(&install),
            Some(&local),
        );
        let keys: Vec<String> = dirs.iter().map(|dir| path_key(dir)).collect();
        let expected = [
            // LYREE_MODELS_DIR entries are model directories themselves.
            env_a.clone(),
            env_b.clone(),
            app_data.join("models"),
            install.join("models"),
            local.join("Lyree X").join("models"),
            local.join("LyreeX").join("models"),
        ];
        assert_eq!(
            keys,
            expected.iter().map(|dir| path_key(dir)).collect::<Vec<_>>()
        );

        // On an installed Windows build resource_dir() is the executable folder
        // (%LOCALAPPDATA%\Lyree X), so resource/models and the explicit
        // %LOCALAPPDATA%\Lyree X\models fallback are the same directory and must
        // appear only once.
        let installed_resource = local.join("Lyree X");
        let installed = resolve_whisper_model_dirs(
            None,
            Some(&app_data),
            Some(&installed_resource),
            Some(&local),
        );
        let legacy_hits = installed
            .iter()
            .filter(|dir| path_key(dir) == path_key(&installed_resource.join("models")))
            .count();
        assert_eq!(legacy_hits, 1, "{installed:?}");
        assert_eq!(
            path_key(&installed[1]),
            path_key(&installed_resource.join("models"))
        );
        assert_eq!(
            path_key(&installed[2]),
            path_key(&local.join("LyreeX").join("models"))
        );

        // Missing inputs and empty path-list entries are ignored.
        assert!(resolve_whisper_model_dirs(None, None, None, None).is_empty());
        let empty = std::ffi::OsString::from("");
        assert!(resolve_whisper_model_dirs(Some(empty.as_os_str()), None, None, None).is_empty());
    }

    #[test]
    fn whisper_discovery_finds_bundled_resource_model_with_fallbacks() {
        let temp = TempDir::new("model-discovery");
        let app_data = temp.0.join("com.lyreex.app");
        let install = temp.0.join("Lyree X");
        let local = temp.0.join("LocalAppData");
        let env_dir = temp.0.join("env-models");
        for dir in [&app_data, &install, &local, &env_dir] {
            std::fs::create_dir_all(dir).unwrap();
        }
        // Model lives where the full installer puts it:
        // <resource_dir>/models/ggml-small.bin
        // (%LOCALAPPDATA%\Lyree X\models\ggml-small.bin in an NSIS install).
        let bundled_small = install.join("models").join("ggml-small.bin");
        write_sparse_model(&bundled_small, 2_000_000);

        let dirs = resolve_whisper_model_dirs(None, Some(&app_data), Some(&install), Some(&local));
        let models = lyree_whisper::discover_models(&dirs, None, None);
        let small = models.iter().find(|model| model.id == "small").unwrap();
        assert!(small.present);
        assert_eq!(
            path_key(Path::new(small.path.as_deref().unwrap())),
            path_key(&bundled_small)
        );
        let resolved = lyree_whisper::resolve_model(&models, None, None, None).unwrap();
        assert_eq!(resolved.id, "small");
        assert_eq!(path_key(&resolved.path), path_key(&bundled_small));

        // A user-placed model in app local data wins over the installer copy.
        let user_small = app_data.join("models").join("ggml-small.bin");
        write_sparse_model(&user_small, 2_000_000);
        let models = lyree_whisper::discover_models(&dirs, None, None);
        let small = models.iter().find(|model| model.id == "small").unwrap();
        assert_eq!(
            path_key(Path::new(small.path.as_deref().unwrap())),
            path_key(&user_small)
        );

        // Without a bundled small model, another catalog/custom model is used.
        std::fs::remove_file(&bundled_small).unwrap();
        std::fs::remove_file(&user_small).unwrap();
        write_sparse_model(
            &install.join("models").join("ggml-large-v3-turbo-q5_0.bin"),
            2_000_000,
        );
        let dirs = resolve_whisper_model_dirs(None, Some(&app_data), Some(&install), Some(&local));
        let models = lyree_whisper::discover_models(&dirs, None, None);
        let resolved = lyree_whisper::resolve_model(&models, None, None, None).unwrap();
        assert_eq!(resolved.id, "large-v3-turbo-q5");

        // LYREE_MODELS_DIR and LYREE_WHISPER_MODEL take priority over catalog.
        let env_model = env_dir.join("ggml-tiny.bin");
        write_sparse_model(&env_model, 2_000_000);
        let env_dirs = std::env::join_paths([&env_dir]).unwrap();
        let dirs = resolve_whisper_model_dirs(
            Some(env_dirs.as_os_str()),
            Some(&app_data),
            Some(&install),
            Some(&local),
        );
        let models = lyree_whisper::discover_models(&dirs, Some(&env_model), None);
        let by_env = lyree_whisper::resolve_model(&models, None, None, Some(&env_model)).unwrap();
        assert_eq!(path_key(&by_env.path), path_key(&env_model));
        // Without env override the catalog model in the resource dir still wins.
        let auto = lyree_whisper::resolve_model(&models, None, None, None).unwrap();
        assert_eq!(auto.id, "large-v3-turbo-q5");

        // A legacy %LOCALAPPDATA%\Lyree X\models copy is still found when the
        // resource dir is not the install dir (e.g. moved/dev layout).
        let legacy_local = temp.0.join("LegacyLocal");
        let legacy_model = legacy_local
            .join("Lyree X")
            .join("models")
            .join("ggml-small.bin");
        write_sparse_model(&legacy_model, 2_000_000);
        let fallback_dirs = resolve_whisper_model_dirs(
            None,
            Some(&app_data),
            Some(&temp.0.join("other-resource-dir")),
            Some(&legacy_local),
        );
        let models = lyree_whisper::discover_models(&fallback_dirs, None, None);
        let resolved = lyree_whisper::resolve_model(&models, None, None, None).unwrap();
        assert_eq!(resolved.id, "small");
        assert_eq!(path_key(&resolved.path), path_key(&legacy_model));
    }
}
