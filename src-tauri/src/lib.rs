use std::path::PathBuf;
use std::process::Command;

use tauri::Manager;

#[tauri::command]
fn app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "Lyree X",
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "stage": "0 — foundation",
    })
}

#[tauri::command]
fn ffmpeg_version() -> Result<String, String> {
    let output = Command::new("ffmpeg")
        .args(["-version"])
        .output()
        .map_err(|error| format!("ffmpeg не найден в PATH: {error}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(stdout
        .lines()
        .next()
        .unwrap_or("ffmpeg: неизвестная версия")
        .to_string())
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
    let output_arg = output_path.to_string_lossy().to_string();

    let output = Command::new("ffmpeg")
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=1920x1080:rate=30",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=48000",
            "-t",
            "5",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-shortest",
            "-movflags",
            "+faststart",
            &output_arg,
        ])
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
        .invoke_handler(tauri::generate_handler![
            app_info,
            ffmpeg_version,
            generate_test_clip,
            spike_paths
        ])
        .run(tauri::generate_context!())
        .expect("error while running Lyree X");
}
