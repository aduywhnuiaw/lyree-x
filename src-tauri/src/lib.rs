use std::collections::HashSet;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Command;

use lyree_core::Project;
use lyree_media::{MediaKind, MediaProbe};
use serde::{Deserialize, Serialize};
use tauri::Manager;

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
}

#[tauri::command]
fn app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "Lyree X",
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "stage": "2 — media import",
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

fn collect_media_paths(input: &Path, output: &mut Vec<PathBuf>, seen: &mut HashSet<PathBuf>) {
    if output.len() >= 500 {
        return;
    }

    if input.is_dir() {
        if let Ok(entries) = std::fs::read_dir(input) {
            for entry in entries.flatten() {
                collect_media_paths(&entry.path(), output, seen);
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

#[tauri::command]
fn import_media(app: tauri::AppHandle, paths: Vec<String>) -> Result<Vec<ImportedMedia>, String> {
    let cache_root = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("Не удалось получить app cache dir: {error}"))?
        .join("media");
    let thumbs_dir = cache_root.join("thumbs");
    std::fs::create_dir_all(&thumbs_dir)
        .map_err(|error| format!("Не удалось создать кэш медиа: {error}"))?;

    let mut collected = Vec::new();
    let mut seen = HashSet::new();
    for path in paths {
        collect_media_paths(Path::new(&path), &mut collected, &mut seen);
    }

    let mut result = Vec::new();
    for path in collected {
        let probe: MediaProbe = match lyree_media::probe_media(&path) {
            Ok(probe) => probe,
            Err(_) => continue,
        };

        let id = media_id(&path);
        let thumbnail_path = thumbs_dir.join(format!("{id}.jpg"));
        let thumbnail = if matches!(probe.kind, MediaKind::Video | MediaKind::Image) {
            let seek = if matches!(probe.kind, MediaKind::Image) {
                0.0
            } else {
                1.0
            };
            if thumbnail_path.exists()
                || lyree_media::generate_thumbnail(&path, &thumbnail_path, seek).is_ok()
            {
                Some(thumbnail_path.to_string_lossy().to_string())
            } else {
                None
            }
        } else {
            None
        };

        result.push(ImportedMedia {
            id,
            path: probe.path,
            name: probe.name,
            kind: probe.kind,
            duration: probe.duration,
            width: probe.width,
            height: probe.height,
            fps: probe.fps,
            thumbnail,
        });
    }

    Ok(result)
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
    let json = serde_json::to_vec_pretty(&state)
        .map_err(|error| format!("Не удалось сериализовать проект: {error}"))?;
    std::fs::write(&path, json).map_err(|error| format!("Не удалось сохранить проект: {error}"))?;

    Ok(path.to_string_lossy().to_string())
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

    let bytes =
        std::fs::read(&path).map_err(|error| format!("Не удалось прочитать проект: {error}"))?;
    let state = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Повреждённый файл проекта: {error}"))?;
    Ok(Some(state))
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            app_info,
            demo_project,
            ffmpeg_version,
            generate_test_clip,
            import_media,
            save_project_state,
            load_project_state,
            spike_paths
        ])
        .run(tauri::generate_context!())
        .expect("error while running Lyree X");
}
