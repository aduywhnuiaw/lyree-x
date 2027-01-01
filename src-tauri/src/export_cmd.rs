use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use lyree_media::export::{
    build_ass, build_mux_args, build_native_args, choose_video_codec, cpu_fallback_codec,
    decode_base64, encode_base64, parse_encoder_list, parse_ffprobe_output, parse_progress_line,
    validate_native_plan, ExportProbe, NativeExportPlan, ProbeExpectation,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct ExportState {
    jobs: Mutex<HashMap<String, Arc<JobControl>>>,
    writers: Mutex<HashMap<String, ExportWriter>>,
}

struct JobControl {
    child: Mutex<Option<Child>>,
    cancelled: AtomicBool,
}

impl Default for JobControl {
    fn default() -> Self {
        Self {
            child: Mutex::new(None),
            cancelled: AtomicBool::new(false),
        }
    }
}

struct ExportWriter {
    file: File,
    temp: PathBuf,
    target: PathBuf,
    bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportProgressPayload {
    task_id: String,
    stage: String,
    progress: f64,
    out_time: f64,
    speed: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportFinishedPayload {
    task_id: String,
    status: String,
    output_path: Option<String>,
    used_codec: Option<String>,
    fallback: bool,
    probe: Option<ExportProbe>,
    error: Option<String>,
    notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EncoderFlags {
    pub h264_nvenc: bool,
    pub hevc_nvenc: bool,
    pub h264_nvenc_working: bool,
    pub hevc_nvenc_working: bool,
    pub libx264: bool,
    pub libx265: bool,
    pub prores_ks: bool,
    pub aac: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCapabilitiesPayload {
    pub ffmpeg_version: Option<String>,
    pub ffprobe_available: bool,
    pub encoders: EncoderFlags,
}

fn valid_task_id(task_id: &str) -> bool {
    !task_id.is_empty()
        && task_id.len() <= 64
        && task_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn validate_task_id(task_id: &str) -> Result<(), String> {
    if valid_task_id(task_id) {
        Ok(())
    } else {
        Err("Некорректный идентификатор задачи экспорта.".to_string())
    }
}

fn validate_filename(filename: &str) -> Result<(), String> {
    let path = Path::new(filename);
    let mut components = path.components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(name)), None) => {
            let name = name.to_string_lossy();
            if name == ".." || name.contains(':') {
                return Err("Некорректное имя временного файла.".to_string());
            }
            Ok(())
        }
        _ => Err("Некорректное имя временного файла.".to_string()),
    }
}

fn export_cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("Не удалось получить app cache dir: {error}"))?
        .join("exports");
    std::fs::create_dir_all(&root)
        .map_err(|error| format!("Не удалось создать папку экспорта: {error}"))?;
    Ok(root)
}

fn task_temp_dir(app: &AppHandle, task_id: &str) -> Result<PathBuf, String> {
    validate_task_id(task_id)?;
    let dir = export_cache_root(app)?.join(task_id);
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("Не удалось создать временную папку экспорта: {error}"))?;
    Ok(dir)
}

fn remove_dir_if_exists(path: &Path) {
    if path.is_dir() {
        let _ = std::fs::remove_dir_all(path);
    }
}

fn remove_file_if_exists(path: &Path) {
    if path.is_file() {
        let _ = std::fs::remove_file(path);
    }
}

fn probe_file(path: &Path, expected: Option<&ProbeExpectation>) -> Result<ExportProbe, String> {
    if !path.is_file() {
        return Err(format!("Файл не найден: {}", path.to_string_lossy()));
    }
    let output = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(path)
        .output()
        .map_err(|error| format!("ffprobe не найден: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "ffprobe завершился с ошибкой: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let json = String::from_utf8_lossy(&output.stdout);
    parse_ffprobe_output(&json, &path.to_string_lossy(), expected)
}

fn nvenc_encoder_works(codec: &str) -> bool {
    let mut command = Command::new("ffmpeg");
    command.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=320x240:r=30:d=0.1",
        "-c:v",
        codec,
        "-f",
        "null",
        "-",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    match command.output() {
        Ok(output) => output.status.success(),
        Err(_) => false,
    }
}

fn detect_capabilities() -> ExportCapabilitiesPayload {
    let ffmpeg_version = lyree_media::binary_version("ffmpeg").ok();
    let ffprobe_available = lyree_media::binary_version("ffprobe").is_ok();
    let mut flags = EncoderFlags {
        h264_nvenc: false,
        hevc_nvenc: false,
        h264_nvenc_working: false,
        hevc_nvenc_working: false,
        libx264: false,
        libx265: false,
        prores_ks: false,
        aac: false,
    };
    if ffmpeg_version.is_some() {
        if let Ok(output) = Command::new("ffmpeg")
            .args(["-hide_banner", "-encoders"])
            .output()
        {
            let encoders = parse_encoder_list(&String::from_utf8_lossy(&output.stdout));
            flags.h264_nvenc = encoders.contains("h264_nvenc");
            flags.hevc_nvenc = encoders.contains("hevc_nvenc");
            flags.libx264 = encoders.contains("libx264");
            flags.libx265 = encoders.contains("libx265");
            flags.prores_ks = encoders.contains("prores_ks");
            flags.aac = encoders.contains("aac");
            flags.h264_nvenc_working = flags.h264_nvenc && nvenc_encoder_works("h264_nvenc");
            flags.hevc_nvenc_working = flags.hevc_nvenc && nvenc_encoder_works("hevc_nvenc");
        }
    }
    ExportCapabilitiesPayload {
        ffmpeg_version,
        ffprobe_available,
        encoders: flags,
    }
}

static CAPABILITIES: OnceLock<ExportCapabilitiesPayload> = OnceLock::new();

#[tauri::command]
pub fn export_capabilities() -> ExportCapabilitiesPayload {
    CAPABILITIES.get_or_init(detect_capabilities).clone()
}

#[tauri::command]
pub fn export_default_dir(app: AppHandle) -> Result<String, String> {
    let base = app
        .path()
        .video_dir()
        .unwrap_or_else(|_| {
            app.path()
                .app_local_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir())
        })
        .join("Lyree X");
    std::fs::create_dir_all(&base)
        .map_err(|error| format!("Не удалось создать папку экспорта: {error}"))?;
    Ok(base.to_string_lossy().to_string())
}

#[tauri::command]
pub fn export_temp_path(
    app: AppHandle,
    task_id: String,
    filename: String,
) -> Result<String, String> {
    validate_task_id(&task_id)?;
    validate_filename(&filename)?;
    let dir = task_temp_dir(&app, &task_id)?;
    Ok(dir.join(filename).to_string_lossy().to_string())
}

#[tauri::command]
pub fn export_cleanup_task(app: AppHandle, task_id: String) -> Result<(), String> {
    validate_task_id(&task_id)?;
    let dir = task_temp_dir(&app, &task_id)?;
    remove_dir_if_exists(&dir);
    Ok(())
}

#[tauri::command]
pub fn export_check_paths(paths: Vec<String>) -> Vec<String> {
    paths
        .into_iter()
        .filter(|path| !Path::new(path).is_file())
        .collect()
}

#[tauri::command]
pub fn export_file_begin(
    state: State<'_, ExportState>,
    task_id: String,
    target_path: String,
) -> Result<(), String> {
    validate_task_id(&task_id)?;
    let target = PathBuf::from(&target_path);
    if target_path.trim().is_empty() || !target.is_absolute() {
        return Err("Путь экспорта должен быть абсолютным.".to_string());
    }
    let parent = target
        .parent()
        .ok_or_else(|| "Не удалось определить папку экспорта.".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|error| format!("Не удалось создать папку экспорта: {error}"))?;
    let file_name = target
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "Некорректное имя файла экспорта.".to_string())?;
    let temp = parent.join(format!("{file_name}.lyree-part"));
    let mut writers = state
        .writers
        .lock()
        .map_err(|_| "Состояние записи недоступно.".to_string())?;
    if writers.contains_key(&task_id) {
        return Err("Запись с таким идентификатором уже открыта.".to_string());
    }
    let file = File::create(&temp)
        .map_err(|error| format!("Не удалось создать временный файл: {error}"))?;
    writers.insert(
        task_id,
        ExportWriter {
            file,
            temp,
            target,
            bytes: 0,
        },
    );
    Ok(())
}

#[tauri::command]
pub fn export_file_chunk(
    state: State<'_, ExportState>,
    task_id: String,
    chunk_base64: String,
) -> Result<u64, String> {
    validate_task_id(&task_id)?;
    let bytes = decode_base64(&chunk_base64)?;
    let mut writers = state
        .writers
        .lock()
        .map_err(|_| "Состояние записи недоступно.".to_string())?;
    let writer = writers
        .get_mut(&task_id)
        .ok_or_else(|| "Запись не открыта.".to_string())?;
    writer
        .file
        .write_all(&bytes)
        .map_err(|error| format!("Ошибка записи файла: {error}"))?;
    writer.bytes += bytes.len() as u64;
    Ok(writer.bytes)
}

#[tauri::command]
pub fn export_file_finish(state: State<'_, ExportState>, task_id: String) -> Result<u64, String> {
    validate_task_id(&task_id)?;
    let writer = {
        let mut writers = state
            .writers
            .lock()
            .map_err(|_| "Состояние записи недоступно.".to_string())?;
        writers
            .remove(&task_id)
            .ok_or_else(|| "Запись не открыта.".to_string())?
    };
    writer
        .file
        .sync_all()
        .map_err(|error| format!("Не удалось синхронизировать файл: {error}"))?;
    drop(writer.file);
    if writer.target.exists() {
        std::fs::remove_file(&writer.target)
            .map_err(|error| format!("Не удалось заменить файл: {error}"))?;
    }
    std::fs::rename(&writer.temp, &writer.target)
        .map_err(|error| format!("Не удалось переименовать временный файл: {error}"))?;
    Ok(writer.bytes)
}

#[tauri::command]
pub fn export_file_abort(state: State<'_, ExportState>, task_id: String) -> Result<(), String> {
    validate_task_id(&task_id)?;
    let mut writers = state
        .writers
        .lock()
        .map_err(|_| "Состояние записи недоступно.".to_string())?;
    if let Some(writer) = writers.remove(&task_id) {
        drop(writer.file);
        remove_file_if_exists(&writer.temp);
    }
    Ok(())
}

#[tauri::command]
pub fn export_save_text(path: String, content: String) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if path.trim().is_empty() || !target.is_absolute() {
        return Err("Путь файла должен быть абсолютным.".to_string());
    }
    let parent = target
        .parent()
        .ok_or_else(|| "Не удалось определить папку файла.".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|error| format!("Не удалось создать папку: {error}"))?;
    let file_name = target
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("export.txt");
    let temp = parent.join(format!("{file_name}.tmp"));
    {
        let mut file =
            File::create(&temp).map_err(|error| format!("Не удалось создать файл: {error}"))?;
        file.write_all(content.as_bytes())
            .map_err(|error| format!("Не удалось записать файл: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("Не удалось синхронизировать файл: {error}"))?;
    }
    if target.exists() {
        std::fs::remove_file(&target)
            .map_err(|error| format!("Не удалось заменить файл: {error}"))?;
    }
    std::fs::rename(&temp, &target)
        .map_err(|error| format!("Не удалось сохранить файл: {error}"))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub fn export_read_file_base64(path: String) -> Result<String, String> {
    let path = PathBuf::from(path);
    let metadata =
        std::fs::metadata(&path).map_err(|error| format!("Не удалось прочитать файл: {error}"))?;
    if metadata.len() > 256 * 1024 * 1024 {
        return Err("Файл слишком большой для чтения через IPC.".to_string());
    }
    let mut file =
        File::open(&path).map_err(|error| format!("Не удалось открыть файл: {error}"))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.read_to_end(&mut bytes)
        .map_err(|error| format!("Не удалось прочитать файл: {error}"))?;
    Ok(encode_base64(&bytes))
}

#[tauri::command]
pub fn export_open_folder(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err("Файл или папка ещё не существуют.".to_string());
    }
    #[cfg(windows)]
    {
        let mut command = Command::new("explorer");
        if target.is_file() {
            command.arg(format!("/select,{}", target.to_string_lossy()));
        } else {
            command.arg(target.to_string_lossy().to_string());
        }
        command
            .spawn()
            .map_err(|error| format!("Не удалось открыть проводник: {error}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let open_target = if target.is_file() {
            target.parent().map(|p| p.to_path_buf()).unwrap_or(target)
        } else {
            target
        };
        Command::new("xdg-open")
            .arg(open_target)
            .spawn()
            .map_err(|error| format!("Не удалось открыть папку: {error}"))?;
        Ok(())
    }
}

#[tauri::command]
pub fn export_probe(
    path: String,
    expected: Option<ProbeExpectation>,
) -> Result<ExportProbe, String> {
    probe_file(Path::new(&path), expected.as_ref())
}

#[tauri::command]
pub fn export_cancel(state: State<'_, ExportState>, task_id: String) -> Result<bool, String> {
    validate_task_id(&task_id)?;
    let control = {
        let jobs = state
            .jobs
            .lock()
            .map_err(|_| "Состояние задач недоступно.".to_string())?;
        jobs.get(&task_id).cloned()
    };
    let Some(control) = control else {
        return Ok(false);
    };
    control.cancelled.store(true, Ordering::SeqCst);
    if let Ok(mut child) = control.child.lock() {
        if let Some(child) = child.as_mut() {
            let _ = child.kill();
        }
    }
    Ok(true)
}

#[derive(Debug)]
enum JobOutcome {
    Success,
    Cancelled,
    Failed(String),
}

fn apply_hidden_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
}

fn tail_string(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let skip = trimmed.chars().count() - max_chars;
    trimmed.chars().skip(skip).collect()
}

fn run_ffmpeg_job(
    app: &AppHandle,
    task_id: &str,
    args: &[String],
    cwd: &Path,
    duration: f64,
    stage: &str,
    on_spawn_error: &mut dyn FnMut(String),
) -> JobOutcome {
    let state = app.state::<ExportState>();
    let control = {
        let jobs = match state.jobs.lock() {
            Ok(jobs) => jobs,
            Err(_) => return JobOutcome::Failed("Состояние задач недоступно.".to_string()),
        };
        jobs.get(task_id).cloned()
    };
    let Some(control) = control else {
        return JobOutcome::Failed("Задача экспорта не найдена.".to_string());
    };
    if control.cancelled.load(Ordering::SeqCst) {
        return JobOutcome::Cancelled;
    }

    let mut command = Command::new("ffmpeg");
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_hidden_console(&mut command);
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            let message = format!("ffmpeg не найден или не запустился: {error}");
            on_spawn_error(message.clone());
            return JobOutcome::Failed(message);
        }
    };
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    {
        let mut slot = match control.child.lock() {
            Ok(slot) => slot,
            Err(_) => return JobOutcome::Failed("Состояние процесса недоступно.".to_string()),
        };
        *slot = Some(child);
    }

    let stderr_handle = std::thread::spawn(move || {
        let mut buffer = String::new();
        if let Some(stderr) = stderr {
            let mut reader = BufReader::new(stderr);
            let mut line = String::new();
            while reader.read_line(&mut line).unwrap_or(0) > 0 {
                buffer.push_str(&line);
                if buffer.len() > 32_768 {
                    let drain_to = buffer.len() - 16_384;
                    buffer.drain(..drain_to);
                }
                line.clear();
            }
        }
        buffer
    });

    if let Some(stdout) = stdout {
        let reader = BufReader::new(stdout);
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        let mut last_progress = -1.0_f64;
        let mut out_time = 0.0_f64;
        let mut speed: Option<String> = None;
        for line in reader.lines().map_while(Result::ok) {
            let Some(update) = parse_progress_line(&line) else {
                continue;
            };
            if let Some(time) = update.out_time_seconds {
                out_time = time;
            }
            if let Some(value) = update.speed {
                speed = Some(value);
            }
            let progress = if duration > 0.0 {
                (out_time / duration).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let now = Instant::now();
            if update.done
                || (now.duration_since(last_emit) >= Duration::from_millis(120)
                    && (progress - last_progress).abs() >= 0.001)
            {
                last_emit = now;
                last_progress = progress;
                let _ = app.emit(
                    "export-progress",
                    ExportProgressPayload {
                        task_id: task_id.to_string(),
                        stage: stage.to_string(),
                        progress,
                        out_time,
                        speed: speed.clone(),
                    },
                );
            }
        }
    }

    let status = {
        let mut slot = match control.child.lock() {
            Ok(slot) => slot,
            Err(_) => return JobOutcome::Failed("Состояние процесса недоступно.".to_string()),
        };
        match slot.take() {
            Some(mut child) => child.wait(),
            None => return JobOutcome::Failed("Процесс ffmpeg потерян.".to_string()),
        }
    };
    let stderr_text = stderr_handle.join().unwrap_or_default();

    if control.cancelled.load(Ordering::SeqCst) {
        return JobOutcome::Cancelled;
    }
    match status {
        Ok(status) if status.success() => JobOutcome::Success,
        Ok(status) => JobOutcome::Failed(format!(
            "ffmpeg завершился с кодом {}: {}",
            status.code().unwrap_or(-1),
            tail_string(&stderr_text, 2000)
        )),
        Err(error) => JobOutcome::Failed(format!("Ошибка ожидания ffmpeg: {error}")),
    }
}

fn looks_like_nvenc_failure(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    [
        "nvenc",
        "cuda",
        "nvidia",
        "openencodesession",
        "no capable devices",
        "device not found",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn emit_finished(app: &AppHandle, payload: ExportFinishedPayload) {
    let _ = app.emit("export-finished", payload);
}

fn remove_job(app: &AppHandle, task_id: &str) {
    let state = app.state::<ExportState>();
    if let Ok(mut jobs) = state.jobs.lock() {
        jobs.remove(task_id);
    };
}

fn run_native_job(
    app: AppHandle,
    task_id: String,
    plan: NativeExportPlan,
    fallback_note: Option<String>,
) {
    let temp_dir = match task_temp_dir(&app, &task_id) {
        Ok(dir) => dir,
        Err(error) => {
            emit_finished(
                &app,
                ExportFinishedPayload {
                    task_id: task_id.clone(),
                    status: "error".to_string(),
                    output_path: None,
                    used_codec: None,
                    fallback: false,
                    probe: None,
                    error: Some(error),
                    notes: vec![],
                },
            );
            remove_job(&app, &task_id);
            return;
        }
    };

    if let Some(ass) = build_ass(&plan) {
        if let Err(error) = std::fs::write(temp_dir.join("subs.ass"), ass) {
            remove_dir_if_exists(&temp_dir);
            emit_finished(
                &app,
                ExportFinishedPayload {
                    task_id: task_id.clone(),
                    status: "error".to_string(),
                    output_path: None,
                    used_codec: None,
                    fallback: false,
                    probe: None,
                    error: Some(format!("Не удалось записать субтитры ASS: {error}")),
                    notes: vec![],
                },
            );
            remove_job(&app, &task_id);
            return;
        }
    }

    let output_path = PathBuf::from(&plan.output_path);
    if let Some(parent) = output_path.parent() {
        if let Err(error) = std::fs::create_dir_all(parent) {
            remove_dir_if_exists(&temp_dir);
            emit_finished(
                &app,
                ExportFinishedPayload {
                    task_id: task_id.clone(),
                    status: "error".to_string(),
                    output_path: None,
                    used_codec: None,
                    fallback: false,
                    probe: None,
                    error: Some(format!("Не удалось создать папку экспорта: {error}")),
                    notes: vec![],
                },
            );
            remove_job(&app, &task_id);
            return;
        }
    }

    let encoders = Command::new("ffmpeg")
        .args(["-hide_banner", "-encoders"])
        .output()
        .ok()
        .map(|output| parse_encoder_list(&String::from_utf8_lossy(&output.stdout)))
        .unwrap_or_default();

    let initial_codec =
        match choose_video_codec(&plan.video_codec, &encoders, plan.allow_cpu_fallback) {
            Ok(codec) => codec,
            Err(error) => {
                remove_dir_if_exists(&temp_dir);
                emit_finished(
                    &app,
                    ExportFinishedPayload {
                        task_id: task_id.clone(),
                        status: "error".to_string(),
                        output_path: None,
                        used_codec: None,
                        fallback: false,
                        probe: None,
                        error: Some(error),
                        notes: vec![],
                    },
                );
                remove_job(&app, &task_id);
                return;
            }
        };

    let mut candidates = vec![initial_codec.clone()];
    if plan.allow_cpu_fallback {
        if let Some(fallback) = cpu_fallback_codec(&plan.video_codec) {
            if fallback != initial_codec && encoders.contains(fallback) {
                candidates.push(fallback.to_string());
            }
        }
    }

    let mut notes: Vec<String> = Vec::new();
    if initial_codec != plan.video_codec {
        notes.push(format!(
            "Кодировщик {} недоступен; выбран CPU-fallback {}.",
            plan.video_codec, initial_codec
        ));
    }
    if let Some(note) = fallback_note {
        notes.push(note);
    }

    let mut used_codec: Option<String> = None;
    let mut last_error: Option<String> = None;
    for (index, codec) in candidates.iter().enumerate() {
        let args = match build_native_args(&plan, codec) {
            Ok(args) => args,
            Err(error) => {
                last_error = Some(error);
                break;
            }
        };
        remove_file_if_exists(&output_path);
        let mut spawn_error: Option<String> = None;
        let outcome = run_ffmpeg_job(
            &app,
            &task_id,
            &args,
            &temp_dir,
            plan.duration,
            "rendering",
            &mut |message| spawn_error = Some(message),
        );
        match outcome {
            JobOutcome::Success => {
                used_codec = Some(codec.clone());
                break;
            }
            JobOutcome::Cancelled => {
                remove_file_if_exists(&output_path);
                remove_dir_if_exists(&temp_dir);
                emit_finished(
                    &app,
                    ExportFinishedPayload {
                        task_id: task_id.clone(),
                        status: "cancelled".to_string(),
                        output_path: None,
                        used_codec: None,
                        fallback: false,
                        probe: None,
                        error: None,
                        notes,
                    },
                );
                remove_job(&app, &task_id);
                return;
            }
            JobOutcome::Failed(message) => {
                remove_file_if_exists(&output_path);
                if spawn_error.is_some() {
                    // ffmpeg binary missing: no point retrying another codec.
                    last_error = Some(message);
                    break;
                }
                let can_retry = index == 0
                    && candidates.len() > 1
                    && plan.allow_cpu_fallback
                    && looks_like_nvenc_failure(&message);
                if can_retry {
                    notes.push(format!(
                        "NVENC ({codec}) не сработал на этой машине; выполнен CPU-fallback {}.",
                        candidates[1]
                    ));
                    continue;
                }
                last_error = Some(message);
                break;
            }
        }
    }

    let Some(codec) = used_codec else {
        remove_dir_if_exists(&temp_dir);
        emit_finished(
            &app,
            ExportFinishedPayload {
                task_id: task_id.clone(),
                status: "error".to_string(),
                output_path: None,
                used_codec: None,
                fallback: false,
                probe: None,
                error: Some(last_error.unwrap_or_else(|| "Неизвестная ошибка FFmpeg.".to_string())),
                notes,
            },
        );
        remove_job(&app, &task_id);
        return;
    };

    let frames = (plan.duration * plan.fps).round().max(1.0) as u64;
    let expected = ProbeExpectation {
        duration: Some(plan.duration),
        fps: Some(plan.fps),
        frames: Some(frames),
        width: Some(plan.width),
        height: Some(plan.height),
        has_audio: Some(!plan.audio.is_empty()),
    };
    let probe = probe_file(&output_path, Some(&expected)).ok();
    remove_dir_if_exists(&temp_dir);
    let fallback = codec != plan.video_codec;
    emit_finished(
        &app,
        ExportFinishedPayload {
            task_id: task_id.clone(),
            status: "done".to_string(),
            output_path: Some(plan.output_path.clone()),
            used_codec: Some(codec),
            fallback,
            probe,
            error: None,
            notes,
        },
    );
    remove_job(&app, &task_id);
}

#[tauri::command]
pub fn export_native_start(
    app: AppHandle,
    state: State<'_, ExportState>,
    task_id: String,
    plan: NativeExportPlan,
) -> Result<(), String> {
    validate_task_id(&task_id)?;
    validate_native_plan(&plan)?;
    {
        let mut jobs = state
            .jobs
            .lock()
            .map_err(|_| "Состояние задач недоступно.".to_string())?;
        if jobs.contains_key(&task_id) {
            return Err("Задача с таким идентификатором уже выполняется.".to_string());
        }
        jobs.insert(task_id.clone(), Arc::new(JobControl::default()));
    }
    let app_clone = app.clone();
    let task_clone = task_id.clone();
    std::thread::spawn(move || {
        run_native_job(app_clone, task_clone, plan, None);
    });
    Ok(())
}

#[tauri::command]
pub async fn export_mux_av(
    app: AppHandle,
    task_id: String,
    video_path: String,
    audio_path: String,
    output_path: String,
    audio_bitrate: u64,
) -> Result<ExportProbe, String> {
    validate_task_id(&task_id)?;
    if !Path::new(&video_path).is_file() {
        return Err(format!("Видеофайл не найден: {video_path}"));
    }
    if !Path::new(&audio_path).is_file() {
        return Err(format!("Аудиофайл не найден: {audio_path}"));
    }
    let output = PathBuf::from(&output_path);
    if !output.is_absolute() {
        return Err("Путь экспорта должен быть абсолютным.".to_string());
    }
    if let Some(parent) = output.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("Не удалось создать папку экспорта: {error}"))?;
    }
    {
        let state = app.state::<ExportState>();
        let mut jobs = state
            .jobs
            .lock()
            .map_err(|_| "Состояние задач недоступно.".to_string())?;
        if jobs.contains_key(&task_id) {
            return Err("Задача с таким идентификатором уже выполняется.".to_string());
        }
        jobs.insert(task_id.clone(), Arc::new(JobControl::default()));
    }

    let app_clone = app.clone();
    let task_for_job = task_id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let args = build_mux_args(&video_path, &audio_path, &output_path, audio_bitrate);
        let workdir = std::env::temp_dir();
        let mut spawn_error = None;
        let outcome = run_ffmpeg_job(
            &app_clone,
            &task_for_job,
            &args,
            &workdir,
            0.0,
            "muxing",
            &mut |message| spawn_error = Some(message),
        );
        let state = app_clone.state::<ExportState>();
        if let Ok(mut jobs) = state.jobs.lock() {
            jobs.remove(&task_for_job);
        }
        match outcome {
            JobOutcome::Success => probe_file(&output, None),
            JobOutcome::Cancelled => {
                remove_file_if_exists(&output);
                Err("Отменено".to_string())
            }
            JobOutcome::Failed(message) => {
                remove_file_if_exists(&output);
                Err(spawn_error.unwrap_or(message))
            }
        }
    })
    .await
    .map_err(|error| format!("Задача сборки прервана: {error}"))?;

    result
}
