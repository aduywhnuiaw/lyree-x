use std::collections::HashSet;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/* ------------------------------------------------------------------ */
/* Native (FFmpeg / NVENC) export plan                                 */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NativeWord {
    pub text: String,
    pub start: f64,
    pub end: f64,
}

fn default_fit() -> String {
    "cover".to_string()
}

fn default_opacity() -> f64 {
    1.0
}

fn default_gain() -> f64 {
    1.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NativeLayer {
    Video {
        path: String,
        start: f64,
        duration: f64,
        offset: f64,
        #[serde(default = "default_fit")]
        fit: String,
        #[serde(default = "default_opacity")]
        opacity: f64,
    },
    Image {
        path: String,
        start: f64,
        duration: f64,
        #[serde(default = "default_fit")]
        fit: String,
        #[serde(default = "default_opacity")]
        opacity: f64,
    },
    Text {
        text: String,
        start: f64,
        duration: f64,
        font_size: u32,
        #[serde(default = "default_text_color")]
        color: String,
        #[serde(default = "default_accent_color")]
        accent: String,
        #[serde(default)]
        fade_ms: u32,
        #[serde(default)]
        words: Vec<NativeWord>,
    },
}

fn default_text_color() -> String {
    "#ffffff".to_string()
}

fn default_accent_color() -> String {
    "#b48cff".to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NativeAudioClip {
    pub path: String,
    pub start: f64,
    pub duration: f64,
    pub offset: f64,
    #[serde(default = "default_gain")]
    pub gain: f64,
    #[serde(default = "default_speed")]
    pub speed: f64,
    #[serde(default)]
    pub reverse: bool,
}

fn default_speed() -> f64 {
    1.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NativeExportPlan {
    pub output_path: String,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration: f64,
    pub video_codec: String,
    pub video_bitrate: u64,
    pub audio_bitrate: u64,
    pub allow_cpu_fallback: bool,
    #[serde(default = "default_background")]
    pub background: String,
    #[serde(default)]
    pub transparent: bool,
    #[serde(default)]
    pub layers: Vec<NativeLayer>,
    #[serde(default)]
    pub audio: Vec<NativeAudioClip>,
    #[serde(default)]
    pub notes: Vec<String>,
}

fn default_background() -> String {
    "#0b0c0f".to_string()
}

impl NativeExportPlan {
    pub fn text_layers(&self) -> impl Iterator<Item = &NativeLayer> {
        self.layers
            .iter()
            .filter(|layer| matches!(layer, NativeLayer::Text { .. }))
    }

    pub fn visual_layers(&self) -> impl Iterator<Item = &NativeLayer> {
        self.layers
            .iter()
            .filter(|layer| matches!(layer, NativeLayer::Video { .. } | NativeLayer::Image { .. }))
    }
}

pub fn validate_native_plan(plan: &NativeExportPlan) -> Result<(), String> {
    if plan.output_path.trim().is_empty() {
        return Err("Не указан путь выходного файла.".to_string());
    }
    if plan.width == 0 || plan.height == 0 {
        return Err("Некорректное разрешение экспорта.".to_string());
    }
    if !plan.fps.is_finite() || plan.fps <= 0.0 || plan.fps > 240.0 {
        return Err("Некорректная частота кадров экспорта.".to_string());
    }
    if !plan.duration.is_finite() || plan.duration <= 0.0 {
        return Err("Некорректная длительность экспорта.".to_string());
    }
    if plan.transparent && plan.text_layers().next().is_none() {
        return Err("Для прозрачного оверлея нужен хотя бы один текстовый слой.".to_string());
    }
    for layer in &plan.layers {
        match layer {
            NativeLayer::Video {
                path,
                start,
                duration,
                offset,
                ..
            } => {
                if path.trim().is_empty() {
                    return Err("Видеослой без пути к файлу.".to_string());
                }
                if !start.is_finite() || !duration.is_finite() || !offset.is_finite() {
                    return Err("Некорректное время видеослоя.".to_string());
                }
                if *duration <= 0.0 || *start < 0.0 || *offset < 0.0 {
                    return Err("Отрицательное время видеослоя.".to_string());
                }
            }
            NativeLayer::Image {
                path,
                start,
                duration,
                ..
            } => {
                if path.trim().is_empty() {
                    return Err("Слой изображения без пути к файлу.".to_string());
                }
                if !start.is_finite() || !duration.is_finite() || *duration <= 0.0 || *start < 0.0 {
                    return Err("Некорректное время слоя изображения.".to_string());
                }
            }
            NativeLayer::Text {
                text,
                start,
                duration,
                ..
            } => {
                if text.trim().is_empty() {
                    return Err("Пустой текстовый слой.".to_string());
                }
                if !start.is_finite() || !duration.is_finite() || *duration <= 0.0 || *start < 0.0 {
                    return Err("Некорректное время текстового слоя.".to_string());
                }
            }
        }
    }
    for audio in &plan.audio {
        if audio.path.trim().is_empty() {
            return Err("Аудиоклип без пути к файлу.".to_string());
        }
        if !audio.start.is_finite()
            || !audio.duration.is_finite()
            || !audio.offset.is_finite()
            || audio.duration <= 0.0
            || audio.start < 0.0
            || audio.offset < 0.0
        {
            return Err("Некорректное время аудиоклипа.".to_string());
        }
        if !audio.speed.is_finite() || !(0.25..=4.0).contains(&audio.speed) {
            return Err("Некорректная скорость аудиоклипа.".to_string());
        }
    }
    Ok(())
}

/* ------------------------------------------------------------------ */
/* Encoder discovery and codec choice                                  */
/* ------------------------------------------------------------------ */

/// Parses `ffmpeg -hide_banner -encoders` output into a set of encoder names.
pub fn parse_encoder_list(output: &str) -> HashSet<String> {
    let mut encoders = HashSet::new();
    for line in output.lines() {
        let mut parts = line.split_whitespace();
        let Some(flags) = parts.next() else {
            continue;
        };
        if flags.len() != 6
            || !flags
                .chars()
                .all(|c| matches!(c, 'V' | 'F' | 'S' | 'X' | 'B' | 'D' | '.' | 'A' | 'I' | 'L'))
        {
            continue;
        }
        let Some(name) = parts.next() else {
            continue;
        };
        if name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            encoders.insert(name.to_string());
        }
    }
    encoders
}

pub fn cpu_fallback_codec(requested: &str) -> Option<&'static str> {
    match requested {
        "h264_nvenc" => Some("libx264"),
        "hevc_nvenc" => Some("libx265"),
        _ => None,
    }
}

/// Chooses the effective encoder. NVENC stays preferred; CPU codecs are only
/// chosen when NVENC is missing and the plan explicitly allows CPU fallback.
pub fn choose_video_codec(
    requested: &str,
    available: &HashSet<String>,
    allow_cpu_fallback: bool,
) -> Result<String, String> {
    match requested {
        "h264_nvenc" | "hevc_nvenc" => {
            if available.contains(requested) {
                return Ok(requested.to_string());
            }
            if allow_cpu_fallback {
                if let Some(fallback) = cpu_fallback_codec(requested) {
                    if available.contains(fallback) {
                        return Ok(fallback.to_string());
                    }
                }
            }
            Err(format!(
                "Кодировщик {requested} (NVENC) недоступен в этой сборке FFmpeg, а CPU-fallback запрещён или отсутствует."
            ))
        }
        "prores_ks" => {
            if available.contains("prores_ks") {
                Ok("prores_ks".to_string())
            } else {
                Err("Кодировщик prores_ks недоступен в этой сборке FFmpeg.".to_string())
            }
        }
        "libx264" | "libx265" => {
            if available.contains(requested) {
                Ok(requested.to_string())
            } else if let Some(fallback) = cpu_fallback_codec(requested) {
                // Explicit CPU request; fall back to the other CPU encoder only if allowed.
                if allow_cpu_fallback && available.contains(fallback) {
                    Ok(fallback.to_string())
                } else {
                    Err(format!(
                        "Кодировщик {requested} недоступен в этой сборке FFmpeg."
                    ))
                }
            } else {
                Err(format!(
                    "Кодировщик {requested} недоступен в этой сборке FFmpeg."
                ))
            }
        }
        other => Err(format!("Неизвестный кодировщик: {other}")),
    }
}

/* ------------------------------------------------------------------ */
/* ASS subtitle generation (libass text fallback)                      */
/* ------------------------------------------------------------------ */

fn parse_hex_color(input: &str) -> (u8, u8, u8) {
    let trimmed = input
        .trim()
        .trim_start_matches('#')
        .trim_start_matches("0x")
        .trim_start_matches("0X");
    if trimmed.len() >= 6 {
        let r = u8::from_str_radix(&trimmed[0..2], 16);
        let g = u8::from_str_radix(&trimmed[2..4], 16);
        let b = u8::from_str_radix(&trimmed[4..6], 16);
        if let (Ok(r), Ok(g), Ok(b)) = (r, g, b) {
            return (r, g, b);
        }
    }
    (255, 255, 255)
}

fn ass_style_color(input: &str) -> String {
    let (r, g, b) = parse_hex_color(input);
    format!("&H00{b:02X}{g:02X}{r:02X}")
}

fn ass_inline_color(input: &str) -> String {
    let (r, g, b) = parse_hex_color(input);
    format!("&H{b:02X}{g:02X}{r:02X}&")
}

pub fn format_ass_time(seconds: f64) -> String {
    let clamped = if seconds.is_finite() && seconds > 0.0 {
        seconds
    } else {
        0.0
    };
    let total_cs = (clamped * 100.0).round() as u64;
    let cs = total_cs % 100;
    let total_seconds = total_cs / 100;
    let secs = total_seconds % 60;
    let total_minutes = total_seconds / 60;
    let minutes = total_minutes % 60;
    let hours = total_minutes / 60;
    format!("{hours}:{minutes:02}:{secs:02}.{cs:02}")
}

fn escape_ass_text(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('{', "(")
        .replace('}', ")")
        .replace('\n', "\\N")
}

/// Generates an ASS script for all text layers, or `None` when there are none.
pub fn build_ass(plan: &NativeExportPlan) -> Option<String> {
    let text_layers: Vec<&NativeLayer> = plan.text_layers().collect();
    if text_layers.is_empty() {
        return None;
    }
    let default_size = text_layers
        .iter()
        .find_map(|layer| match layer {
            NativeLayer::Text { font_size, .. } => Some(*font_size),
            _ => None,
        })
        .unwrap_or_else(|| ((plan.height as f64 * 0.085).round() as u32).max(12));

    let mut script = String::new();
    script.push_str("[Script Info]\n");
    script.push_str("ScriptType: v4.00+\n");
    script.push_str(&format!("PlayResX: {}\n", plan.width));
    script.push_str(&format!("PlayResY: {}\n", plan.height));
    script.push_str("WrapStyle: 0\n");
    script.push_str("ScaledBorderAndShadow: yes\n\n");
    script.push_str("[V4+ Styles]\n");
    script.push_str("Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n");
    script.push_str(&format!(
        "Style: Default,Segoe UI,{default_size},{},&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,0,2,2,60,60,60,1\n\n",
        ass_style_color("#ffffff")
    ));
    script.push_str("[Events]\n");
    script.push_str(
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
    );

    let pos_x = plan.width as f64 / 2.0;
    let pos_y = (plan.height as f64 * 0.62).round();
    let total_duration = plan.duration;
    for layer in text_layers {
        let NativeLayer::Text {
            text,
            start,
            duration,
            font_size,
            color,
            fade_ms,
            ..
        } = layer
        else {
            continue;
        };
        let start_clamped = start.max(0.0).min(total_duration);
        let end = (start + duration)
            .max(start_clamped + 0.01)
            .min(total_duration.max(start_clamped + 0.01));
        let fade = (*fade_ms).min(((end - start_clamped) * 500.0).max(0.0) as u32);
        let mut tags = format!(
            "{{\\an5\\pos({:.0},{:.0})\\fs{}\\c{}",
            pos_x,
            pos_y,
            (*font_size).max(8),
            ass_inline_color(color)
        );
        if fade > 0 {
            tags.push_str(&format!("\\fad({fade},{fade})"));
        }
        tags.push('}');
        script.push_str(&format!(
            "Dialogue: 0,{},{},Default,,0,0,0,,{}{}\n",
            format_ass_time(start_clamped),
            format_ass_time(end),
            tags,
            escape_ass_text(text.trim())
        ));
    }
    Some(script)
}

/* ------------------------------------------------------------------ */
/* FFmpeg argument builder for native export                           */
/* ------------------------------------------------------------------ */

fn lavfi_color(background: &str, transparent: bool) -> String {
    if transparent {
        return "0x000000".to_string();
    }
    let trimmed = background.trim().trim_start_matches('#');
    if trimmed.len() == 6 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        format!("0x{trimmed}")
    } else {
        "0x0b0c0f".to_string()
    }
}

fn fit_filter(fit: &str, width: u32, height: u32) -> String {
    if fit == "contain" {
        format!(
            "scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black@0"
        )
    } else {
        format!("scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}")
    }
}

fn format_number(value: f64) -> String {
    if (value.fract()).abs() < 1e-9 {
        format!("{}", value as i64)
    } else {
        let mut formatted = format!("{value:.6}");
        while formatted.ends_with('0') {
            formatted.pop();
        }
        if formatted.ends_with('.') {
            formatted.pop();
        }
        formatted
    }
}

/// Builds a chained `atempo` filter for 0.25..4× speed (each stage stays in
/// the universally supported 0.5..2 range).
fn atempo_chain(speed: f64) -> Vec<String> {
    if !speed.is_finite() || (speed - 1.0).abs() < 1e-6 {
        return Vec::new();
    }
    let mut remaining = speed.clamp(0.25, 4.0);
    let mut stages = Vec::new();
    while remaining > 2.0 + 1e-9 {
        stages.push("atempo=2".to_string());
        remaining /= 2.0;
    }
    while remaining < 0.5 - 1e-9 {
        stages.push("atempo=0.5".to_string());
        remaining /= 0.5;
    }
    if (remaining - 1.0).abs() > 1e-6 {
        stages.push(format!("atempo={}", format_number(remaining)));
    }
    stages
}

/// Builds the complete FFmpeg argument vector for a native timeline render.
/// `codec` is the effective encoder chosen by `choose_video_codec`.
/// The optional ASS file is expected as `subs.ass` inside the process cwd.
pub fn build_native_args(plan: &NativeExportPlan, codec: &str) -> Result<Vec<String>, String> {
    validate_native_plan(plan)?;
    let width = plan.width;
    let height = plan.height;
    let fps = format_number(plan.fps);
    let duration = format_number(plan.duration);
    let has_text = plan.text_layers().next().is_some();

    // `-loglevel error` keeps stdout clean for `-progress pipe:1`.
    let mut args: Vec<String> = vec![
        "-y".into(),
        "-hide_banner".into(),
        "-nostats".into(),
        "-loglevel".into(),
        "error".into(),
        "-progress".into(),
        "pipe:1".into(),
    ];

    // Input 0: background canvas at target resolution/fps/duration.
    args.push("-f".into());
    args.push("lavfi".into());
    args.push("-i".into());
    args.push(format!(
        "color=c={}:s={}x{}:r={}:d={}",
        lavfi_color(&plan.background, plan.transparent),
        width,
        height,
        fps,
        duration
    ));

    let mut visual_inputs: Vec<usize> = Vec::new();
    let mut next_input = 1usize;
    if !plan.transparent {
        for layer in &plan.layers {
            match layer {
                NativeLayer::Video {
                    path,
                    offset,
                    duration: layer_duration,
                    ..
                } => {
                    visual_inputs.push(next_input);
                    next_input += 1;
                    args.push("-ss".into());
                    args.push(format_number(*offset));
                    args.push("-t".into());
                    args.push(format_number(*layer_duration));
                    args.push("-i".into());
                    args.push(path.clone());
                }
                NativeLayer::Image {
                    path,
                    duration: layer_duration,
                    ..
                } => {
                    visual_inputs.push(next_input);
                    next_input += 1;
                    args.push("-loop".into());
                    args.push("1".into());
                    args.push("-framerate".into());
                    args.push(fps.clone());
                    args.push("-t".into());
                    args.push(format_number(*layer_duration));
                    args.push("-i".into());
                    args.push(path.clone());
                }
                NativeLayer::Text { .. } => {}
            }
        }
    }

    let mut audio_inputs: Vec<usize> = Vec::new();
    for audio in &plan.audio {
        audio_inputs.push(next_input);
        next_input += 1;
        let speed = audio.speed.clamp(0.25, 4.0);
        let source_span = audio.duration * speed;
        if audio.reverse {
            // `offset` is the high source position at slice start; play the
            // source segment [offset - span, offset] backwards.
            let source_start = (audio.offset - source_span).max(0.0);
            let available = audio.offset - source_start;
            let input_duration = if available > 0.0 {
                available
            } else {
                source_span
            };
            let input_start = if available > 0.0 { source_start } else { 0.0 };
            args.push("-ss".into());
            args.push(format_number(input_start));
            args.push("-t".into());
            args.push(format_number(input_duration));
            args.push("-i".into());
            args.push(audio.path.clone());
        } else {
            args.push("-ss".into());
            args.push(format_number(audio.offset));
            args.push("-t".into());
            args.push(format_number(source_span));
            args.push("-i".into());
            args.push(audio.path.clone());
        }
    }

    // Build filter_complex.
    let mut graph: Vec<String> = Vec::new();
    graph.push("[0:v]format=yuv420p[base0]".to_string());
    let mut visual_index = 0usize;
    if !plan.transparent {
        for layer in plan.visual_layers() {
            let (start, layer_duration, fit, opacity) = match layer {
                NativeLayer::Video {
                    start,
                    duration,
                    fit,
                    opacity,
                    ..
                } => (*start, *duration, fit.as_str(), *opacity),
                NativeLayer::Image {
                    start,
                    duration,
                    fit,
                    opacity,
                    ..
                } => (*start, *duration, fit.as_str(), *opacity),
                NativeLayer::Text { .. } => continue,
            };
            let input_index = visual_inputs[visual_index];
            let start_s = format_number(start);
            let dur_s = format_number(layer_duration);
            let end_s = format_number(start + layer_duration);
            let mut chain = format!(
                "[{input_index}:v]trim=start=0:duration={dur_s},setpts=PTS-STARTPTS+{start_s}/TB,{}",
                fit_filter(fit, width, height)
            );
            chain.push_str(",format=rgba");
            if opacity < 0.999 {
                chain.push_str(&format!(
                    ",colorchannelmixer=aa={}",
                    format_number(opacity.clamp(0.0, 1.0))
                ));
            }
            chain.push_str(&format!("[ov{visual_index}]"));
            graph.push(chain);
            graph.push(format!(
                "[base{visual_index}][ov{visual_index}]overlay=0:0:enable='between(t,{start_s},{end_s})':eof_action=pass[base{}]",
                visual_index + 1
            ));
            visual_index += 1;
        }
    }

    let composed_label = format!("base{visual_index}");
    if plan.transparent {
        if has_text {
            graph.push(format!(
                "[{composed_label}]ass=subs.ass,colorkey=0x000000:0.08:0.02,format=yuva444p10le[vout]"
            ));
        } else {
            graph.push(format!("[{composed_label}]format=yuva444p10le[vout]"));
        }
    } else if has_text {
        graph.push(format!("[{composed_label}]ass=subs.ass[vout]"));
    } else {
        graph.push(format!("[{composed_label}]null[vout]"));
    }

    let mut has_audio_out = false;
    if !plan.audio.is_empty() {
        has_audio_out = true;
        for (index, audio) in plan.audio.iter().enumerate() {
            let input_index = audio_inputs[index];
            let delay_ms = (audio.start * 1000.0).round().max(0.0) as u64;
            let gain = audio.gain.clamp(0.0, 8.0);
            let speed = audio.speed.clamp(0.25, 4.0);
            let source_span = audio.duration * speed;
            let tempo = atempo_chain(speed);
            let mut chain = format!(
                "[{input_index}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo"
            );
            if audio.reverse {
                chain.push_str(",asetpts=PTS-STARTPTS,areverse");
                for stage in &tempo {
                    chain.push_str(&format!(",{stage}"));
                }
                chain.push_str(&format!(
                    ",atrim=start=0:duration={},asetpts=PTS-STARTPTS",
                    format_number(audio.duration)
                ));
            } else {
                chain.push_str(&format!(
                    ",atrim=start=0:duration={},asetpts=PTS-STARTPTS",
                    format_number(source_span)
                ));
                for stage in &tempo {
                    chain.push_str(&format!(",{stage}"));
                }
                if !tempo.is_empty() {
                    chain.push_str(&format!(
                        ",atrim=start=0:duration={},asetpts=PTS-STARTPTS",
                        format_number(audio.duration)
                    ));
                }
            }
            chain.push_str(&format!(
                ",volume={},adelay={delay_ms}|{delay_ms}[a{index}]",
                format_number(gain)
            ));
            graph.push(chain);
        }
        let labels: String = (0..plan.audio.len()).map(|i| format!("[a{i}]")).collect();
        if plan.audio.len() == 1 {
            graph.push(format!(
                "{labels}apad=whole_dur={duration},atrim=0:{duration}[aout]"
            ));
        } else {
            graph.push(format!(
                "{labels}amix=inputs={}:duration=longest:normalize=0,apad=whole_dur={duration},atrim=0:{duration}[aout]",
                plan.audio.len()
            ));
        }
    }

    args.push("-filter_complex".into());
    args.push(graph.join(";"));
    args.push("-map".into());
    args.push("[vout]".into());
    if has_audio_out {
        args.push("-map".into());
        args.push("[aout]".into());
    }

    // Video encoder settings.
    match codec {
        "h264_nvenc" => {
            let bitrate = plan.video_bitrate.max(1_000_000);
            args.extend([
                "-c:v".into(),
                "h264_nvenc".into(),
                "-preset".into(),
                "p6".into(),
                "-tune".into(),
                "hq".into(),
                "-rc".into(),
                "vbr".into(),
                "-b:v".into(),
                bitrate.to_string(),
                "-maxrate".into(),
                (bitrate * 2).to_string(),
                "-bufsize".into(),
                (bitrate * 4).to_string(),
                "-multipass".into(),
                "fullres".into(),
                "-rc-lookahead".into(),
                "32".into(),
                "-spatial-aq".into(),
                "1".into(),
                "-temporal-aq".into(),
                "1".into(),
                "-aq-strength".into(),
                "8".into(),
                "-b_ref_mode".into(),
                "middle".into(),
                "-profile:v".into(),
                "high".into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
        }
        "hevc_nvenc" => {
            let bitrate = plan.video_bitrate.max(1_000_000);
            args.extend([
                "-c:v".into(),
                "hevc_nvenc".into(),
                "-preset".into(),
                "p6".into(),
                "-tune".into(),
                "hq".into(),
                "-rc".into(),
                "vbr".into(),
                "-b:v".into(),
                bitrate.to_string(),
                "-maxrate".into(),
                (bitrate * 2).to_string(),
                "-bufsize".into(),
                (bitrate * 4).to_string(),
                "-multipass".into(),
                "fullres".into(),
                "-rc-lookahead".into(),
                "32".into(),
                "-spatial-aq".into(),
                "1".into(),
                "-temporal-aq".into(),
                "1".into(),
                "-aq-strength".into(),
                "8".into(),
                "-b_ref_mode".into(),
                "middle".into(),
                "-tag:v".into(),
                "hvc1".into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
        }
        "libx264" => {
            args.extend([
                "-c:v".into(),
                "libx264".into(),
                "-preset".into(),
                "medium".into(),
                "-crf".into(),
                "18".into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
        }
        "libx265" => {
            args.extend([
                "-c:v".into(),
                "libx265".into(),
                "-preset".into(),
                "medium".into(),
                "-crf".into(),
                "22".into(),
                "-tag:v".into(),
                "hvc1".into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
        }
        "prores_ks" => {
            if plan.transparent {
                args.extend([
                    "-c:v".into(),
                    "prores_ks".into(),
                    "-profile:v".into(),
                    "4444".into(),
                    "-pix_fmt".into(),
                    "yuva444p10le".into(),
                    "-vendor".into(),
                    "apl0".into(),
                ]);
            } else {
                args.extend([
                    "-c:v".into(),
                    "prores_ks".into(),
                    "-profile:v".into(),
                    "3".into(),
                    "-pix_fmt".into(),
                    "yuv422p10le".into(),
                    "-vendor".into(),
                    "apl0".into(),
                ]);
            }
        }
        other => return Err(format!("Неподдерживаемый кодировщик: {other}")),
    }

    args.push("-r".into());
    args.push(fps.clone());

    if has_audio_out {
        args.extend([
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            plan.audio_bitrate.max(64_000).to_string(),
            "-ar".into(),
            "48000".into(),
            "-ac".into(),
            "2".into(),
        ]);
    }

    args.push("-t".into());
    args.push(duration);

    let extension = Path::new(&plan.output_path)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase());
    if matches!(
        extension.as_deref(),
        Some("mp4") | Some("mov") | Some("m4v")
    ) {
        args.push("-movflags".into());
        args.push("+faststart".into());
    }

    args.push(plan.output_path.clone());
    Ok(args)
}

/* ------------------------------------------------------------------ */
/* FFmpeg mux (WebCodecs video + WAV audio)                            */
/* ------------------------------------------------------------------ */

pub fn build_mux_args(
    video_path: &str,
    audio_path: &str,
    output_path: &str,
    audio_bitrate: u64,
) -> Vec<String> {
    vec![
        "-y".into(),
        "-hide_banner".into(),
        "-nostats".into(),
        "-loglevel".into(),
        "error".into(),
        "-progress".into(),
        "pipe:1".into(),
        "-i".into(),
        video_path.to_string(),
        "-i".into(),
        audio_path.to_string(),
        "-map".into(),
        "0:v:0".into(),
        "-map".into(),
        "1:a:0".into(),
        "-c:v".into(),
        "copy".into(),
        "-c:a".into(),
        "aac".into(),
        "-b:a".into(),
        audio_bitrate.max(64_000).to_string(),
        "-ar".into(),
        "48000".into(),
        "-ac".into(),
        "2".into(),
        "-movflags".into(),
        "+faststart".into(),
        "-shortest".into(),
        output_path.to_string(),
    ]
}

/* ------------------------------------------------------------------ */
/* Progress parsing                                                    */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, PartialEq)]
pub struct ProgressUpdate {
    pub out_time_seconds: Option<f64>,
    pub speed: Option<String>,
    pub frame: Option<u64>,
    pub done: bool,
}

pub fn parse_progress_line(line: &str) -> Option<ProgressUpdate> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (key, value) = trimmed.split_once('=')?;
    match key {
        "out_time_us" | "out_time_ms" => {
            let micros: f64 = value.trim().parse().ok()?;
            Some(ProgressUpdate {
                out_time_seconds: Some((micros / 1_000_000.0).max(0.0)),
                speed: None,
                frame: None,
                done: false,
            })
        }
        "out_time" => {
            let seconds = parse_hms_time(value.trim())?;
            Some(ProgressUpdate {
                out_time_seconds: Some(seconds),
                speed: None,
                frame: None,
                done: false,
            })
        }
        "speed" => {
            let trimmed_value = value.trim();
            if trimmed_value.is_empty() || trimmed_value == "N/A" {
                return None;
            }
            Some(ProgressUpdate {
                out_time_seconds: None,
                speed: Some(trimmed_value.to_string()),
                frame: None,
                done: false,
            })
        }
        "frame" => Some(ProgressUpdate {
            out_time_seconds: None,
            speed: None,
            frame: value.trim().parse().ok(),
            done: false,
        }),
        "progress" => Some(ProgressUpdate {
            out_time_seconds: None,
            speed: None,
            frame: None,
            done: value.trim() == "end",
        }),
        _ => None,
    }
}

fn parse_hms_time(value: &str) -> Option<f64> {
    let negative = value.starts_with('-');
    let cleaned = value.trim_start_matches('-');
    let parts: Vec<&str> = cleaned.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let hours: f64 = parts[0].parse().ok()?;
    let minutes: f64 = parts[1].parse().ok()?;
    let seconds: f64 = parts[2].parse().ok()?;
    let total = hours * 3600.0 + minutes * 60.0 + seconds;
    Some(if negative { 0.0 } else { total })
}

/* ------------------------------------------------------------------ */
/* ffprobe parsing and validation                                      */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeExpectation {
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    pub fps: Option<f64>,
    #[serde(default)]
    pub frames: Option<u64>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub has_audio: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeVideo {
    pub codec: String,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub frames: Option<u64>,
    pub duration: f64,
    pub pix_fmt: String,
    pub bit_rate: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeAudio {
    pub codec: String,
    pub sample_rate: u32,
    pub channels: u32,
    pub duration: f64,
    pub bit_rate: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeValidation {
    pub expected_duration: Option<f64>,
    pub expected_fps: Option<f64>,
    pub expected_frames: Option<u64>,
    pub duration_delta: f64,
    pub av_sync_delta: f64,
    pub frame_delta: Option<f64>,
    pub sync_within_one_frame: bool,
    pub valid: bool,
    pub issues: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExportProbe {
    pub path: String,
    pub format_name: String,
    pub duration: f64,
    pub size_bytes: u64,
    pub bit_rate: u64,
    pub video: Option<ProbeVideo>,
    pub audio: Option<ProbeAudio>,
    pub validation: ProbeValidation,
}

fn value_as_f64(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(number) => number.as_f64(),
        Value::String(text) => text.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn value_as_u64(value: Option<&Value>) -> Option<u64> {
    match value? {
        Value::Number(number) => number.as_u64(),
        Value::String(text) => text.trim().parse::<u64>().ok(),
        _ => None,
    }
}

fn value_as_str(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(other) => other.to_string(),
        None => String::new(),
    }
}

fn parse_rate(value: &str) -> Option<f64> {
    let (numerator, denominator) = value.split_once('/')?;
    let numerator = numerator.trim().parse::<f64>().ok()?;
    let denominator = denominator.trim().parse::<f64>().ok()?;
    if denominator == 0.0 || !numerator.is_finite() {
        return None;
    }
    Some(numerator / denominator)
}

/// Parses ffprobe JSON (`-show_format -show_streams`) and validates the result.
pub fn parse_ffprobe_output(
    json: &str,
    path: &str,
    expected: Option<&ProbeExpectation>,
) -> Result<ExportProbe, String> {
    let value: Value = serde_json::from_str(json)
        .map_err(|error| format!("Некорректный JSON от ffprobe: {error}"))?;
    let streams = value["streams"].as_array().cloned().unwrap_or_default();
    let video_stream = streams
        .iter()
        .find(|stream| stream["codec_type"].as_str() == Some("video"));
    let audio_stream = streams
        .iter()
        .find(|stream| stream["codec_type"].as_str() == Some("audio"));

    let format_duration = value_as_f64(value["format"].get("duration")).unwrap_or(0.0);
    let size_bytes = value_as_u64(value["format"].get("size")).unwrap_or(0);
    let bit_rate = value_as_u64(value["format"].get("bit_rate")).unwrap_or(0);
    let format_name = value_as_str(value["format"].get("format_name"));

    let video = video_stream.map(|stream| {
        let fps = stream["avg_frame_rate"]
            .as_str()
            .and_then(parse_rate)
            .filter(|fps| *fps > 0.0)
            .or_else(|| {
                stream["r_frame_rate"]
                    .as_str()
                    .and_then(parse_rate)
                    .filter(|fps| *fps > 0.0)
            })
            .unwrap_or(0.0);
        let duration = value_as_f64(stream.get("duration")).unwrap_or(format_duration);
        let frames = value_as_u64(stream.get("nb_frames")).filter(|frames| *frames > 0);
        ProbeVideo {
            codec: value_as_str(stream.get("codec_name")),
            width: value_as_u64(stream.get("width")).unwrap_or(0) as u32,
            height: value_as_u64(stream.get("height")).unwrap_or(0) as u32,
            fps,
            frames,
            duration,
            pix_fmt: value_as_str(stream.get("pix_fmt")),
            bit_rate: value_as_u64(stream.get("bit_rate")).unwrap_or(0),
        }
    });

    let audio = audio_stream.map(|stream| ProbeAudio {
        codec: value_as_str(stream.get("codec_name")),
        sample_rate: value_as_u64(stream.get("sample_rate")).unwrap_or(0) as u32,
        channels: value_as_u64(stream.get("channels")).unwrap_or(0) as u32,
        duration: value_as_f64(stream.get("duration")).unwrap_or(format_duration),
        bit_rate: value_as_u64(stream.get("bit_rate")).unwrap_or(0),
    });

    let mut issues: Vec<String> = Vec::new();
    let expected_duration = expected.and_then(|value| value.duration);
    let expected_fps = expected.and_then(|value| value.fps);
    let expected_frames = expected.and_then(|value| value.frames);
    let effective_fps = expected_fps
        .or_else(|| video.as_ref().map(|stream| stream.fps))
        .filter(|fps| *fps > 0.0)
        .unwrap_or(30.0);

    if video.is_none() {
        issues.push("Видеопоток отсутствует".to_string());
    }

    let duration_delta = match expected_duration {
        Some(expected) => (format_duration - expected).abs(),
        None => 0.0,
    };
    if let (Some(expected), Some(video)) = (expected_duration, video.as_ref()) {
        if duration_delta > 1.0 / effective_fps + 0.02 {
            issues.push(format!(
                "Длительность {:.3} с отличается от ожидаемой {:.3} с",
                format_duration, expected
            ));
        }
        let _ = video;
    }

    let frame_delta = match (
        video.as_ref().and_then(|stream| stream.frames),
        expected_frames,
    ) {
        (Some(actual), Some(expected)) => Some((actual as f64 - expected as f64).abs()),
        _ => None,
    };

    let av_sync_delta = match (video.as_ref(), audio.as_ref()) {
        (Some(video), Some(audio)) => (video.duration - audio.duration).abs(),
        _ => 0.0,
    };
    let sync_within_one_frame = av_sync_delta <= 1.0 / effective_fps + 0.001;
    if audio.is_some() && !sync_within_one_frame {
        issues.push(format!(
            "A/V рассинхрон {:.3} с (кадр {:.3} с)",
            av_sync_delta,
            1.0 / effective_fps
        ));
    }

    if let (Some(expected), Some(video)) = (expected, video.as_ref()) {
        if let Some(fps) = expected.fps {
            if (video.fps - fps).abs() > 0.05 {
                issues.push(format!("Частота кадров {:.3} вместо {:.3}", video.fps, fps));
            }
        }
        if let Some(width) = expected.width {
            if video.width != width {
                issues.push(format!("Ширина {} вместо {}", video.width, width));
            }
        }
        if let Some(height) = expected.height {
            if video.height != height {
                issues.push(format!("Высота {} вместо {}", video.height, height));
            }
        }
        if let Some(has_audio) = expected.has_audio {
            if has_audio && audio.is_none() {
                issues.push("Аудиопоток отсутствует".to_string());
            }
        }
    }

    if let Some(expected) = expected_frames {
        match video.as_ref().and_then(|stream| stream.frames) {
            Some(actual) => {
                if actual != expected {
                    issues.push(format!("Число кадров {actual} вместо {expected}"));
                }
            }
            None => issues.push("Не удалось определить число кадров".to_string()),
        }
    }

    let valid = video.is_some() && issues.is_empty();
    Ok(ExportProbe {
        path: path.to_string(),
        format_name,
        duration: format_duration,
        size_bytes,
        bit_rate,
        video,
        audio,
        validation: ProbeValidation {
            expected_duration,
            expected_fps,
            expected_frames,
            duration_delta,
            av_sync_delta,
            frame_delta,
            sync_within_one_frame,
            valid,
            issues,
        },
    })
}

/* ------------------------------------------------------------------ */
/* Base64 helpers for chunked IPC file writes                          */
/* ------------------------------------------------------------------ */

pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|byte| !byte.is_ascii_whitespace())
        .collect();
    if cleaned.len() % 4 != 0 {
        return Err("Некорректная длина base64".to_string());
    }
    let mut output = Vec::with_capacity(cleaned.len() / 4 * 3);
    let mut index = 0;
    while index < cleaned.len() {
        let a = cleaned[index];
        let b = cleaned[index + 1];
        let c = cleaned[index + 2];
        let d = cleaned[index + 3];
        let a_val = base64_value(a)?;
        let b_val = base64_value(b)?;
        let c_pad = c == b'=';
        let d_pad = d == b'=';
        let c_val = if c_pad { 0 } else { base64_value(c)? };
        let d_val = if d_pad { 0 } else { base64_value(d)? };
        output.push((a_val << 2) | (b_val >> 4));
        if !c_pad {
            output.push(((b_val & 0x0f) << 4) | (c_val >> 2));
        }
        if !d_pad {
            output.push(((c_val & 0x03) << 6) | d_val);
        }
        index += 4;
    }
    Ok(output)
}

fn base64_value(byte: u8) -> Result<u8, String> {
    match byte {
        b'A'..=b'Z' => Ok(byte - b'A'),
        b'a'..=b'z' => Ok(byte - b'a' + 26),
        b'0'..=b'9' => Ok(byte - b'0' + 52),
        b'+' => Ok(62),
        b'/' => Ok(63),
        _ => Err("Некорректный символ base64".to_string()),
    }
}

pub fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut output = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0];
        let b1 = if chunk.len() > 1 { chunk[1] } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] } else { 0 };
        output.push(TABLE[(b0 >> 2) as usize] as char);
        output.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            output.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            output.push('=');
        }
        if chunk.len() > 2 {
            output.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            output.push('=');
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_plan() -> NativeExportPlan {
        NativeExportPlan {
            output_path: "C:\\out\\video.mp4".to_string(),
            width: 1920,
            height: 1080,
            fps: 30.0,
            duration: 3.0,
            video_codec: "h264_nvenc".to_string(),
            video_bitrate: 12_000_000,
            audio_bitrate: 192_000,
            allow_cpu_fallback: true,
            background: "#0b0c0f".to_string(),
            transparent: false,
            layers: vec![
                NativeLayer::Video {
                    path: "C:\\media\\clip.mp4".to_string(),
                    start: 0.25,
                    duration: 2.0,
                    offset: 0.5,
                    fit: "cover".to_string(),
                    opacity: 1.0,
                },
                NativeLayer::Text {
                    text: "Я ТАК ХОЧУ".to_string(),
                    start: 0.5,
                    duration: 2.0,
                    font_size: 92,
                    color: "#ffffff".to_string(),
                    accent: "#b48cff".to_string(),
                    fade_ms: 180,
                    words: vec![],
                },
            ],
            audio: vec![NativeAudioClip {
                path: "C:\\media\\track.wav".to_string(),
                start: 0.2,
                duration: 2.5,
                offset: 0.0,
                gain: 1.0,
                speed: 1.0,
                reverse: false,
            }],
            notes: vec![],
        }
    }

    #[test]
    fn parses_encoder_list() {
        let output = " V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)\n V..... libx265              libx265 H.265\n A....D aac                  AAC\n ------ ------\n";
        let encoders = parse_encoder_list(output);
        assert!(encoders.contains("h264_nvenc"));
        assert!(encoders.contains("libx265"));
        assert!(encoders.contains("aac"));
        assert!(!encoders.contains("------"));
    }

    #[test]
    fn chooses_nvenc_first_and_cpu_only_as_fallback() {
        let mut available = HashSet::new();
        available.insert("libx264".to_string());
        available.insert("h264_nvenc".to_string());
        assert_eq!(
            choose_video_codec("h264_nvenc", &available, true).unwrap(),
            "h264_nvenc"
        );
        let mut no_nvenc = HashSet::new();
        no_nvenc.insert("libx264".to_string());
        assert_eq!(
            choose_video_codec("h264_nvenc", &no_nvenc, true).unwrap(),
            "libx264"
        );
        assert!(choose_video_codec("h264_nvenc", &no_nvenc, false).is_err());
        let empty = HashSet::new();
        assert!(choose_video_codec("h264_nvenc", &empty, true).is_err());
    }

    #[test]
    fn formats_ass_times_and_escapes_text() {
        assert_eq!(format_ass_time(0.0), "0:00:00.00");
        assert_eq!(format_ass_time(12.345), "0:00:12.35");
        assert_eq!(format_ass_time(3661.5), "1:01:01.50");
        let script = build_ass(&sample_plan()).unwrap();
        assert!(script.contains("PlayResX: 1920"));
        assert!(script.contains("PlayResY: 1080"));
        assert!(script.contains("Dialogue: 0,0:00:00.50,0:00:02.50,Default"));
        assert!(script.contains("\\an5\\pos(960,670)\\fs92"));
        assert!(script.contains("\\fad(180,180)"));
        assert!(script.contains("Я ТАК ХОЧУ"));
    }

    #[test]
    fn escapes_ass_override_braces_and_newlines() {
        let mut plan = sample_plan();
        plan.layers = vec![NativeLayer::Text {
            text: "line{one}\nline two".to_string(),
            start: 0.0,
            duration: 1.0,
            font_size: 60,
            color: "#ff0000".to_string(),
            accent: "#ffffff".to_string(),
            fade_ms: 0,
            words: vec![],
        }];
        plan.audio.clear();
        let script = build_ass(&plan).unwrap();
        assert!(script.contains("line(one)\\Nline two"));
        assert!(script.contains("\\c&H0000FF&"));
    }

    #[test]
    fn builds_native_args_with_overlay_text_and_audio() {
        let plan = sample_plan();
        let args = build_native_args(&plan, "h264_nvenc").unwrap();
        let joined = args.join(" ");
        assert_eq!(args.first().map(String::as_str), Some("-y"));
        assert_eq!(args.last().map(String::as_str), Some("C:\\out\\video.mp4"));
        assert!(joined.contains("-f lavfi -i color=c=0x0b0c0f:s=1920x1080:r=30:d=3"));
        assert!(joined.contains("-ss 0.5 -t 2 -i C:\\media\\clip.mp4"));
        assert!(joined.contains("[1:v]trim=start=0:duration=2"));
        assert!(joined.contains("ass=subs.ass"));
        assert!(joined.contains("overlay=0:0:enable='between(t,0.25,2.25)'"));
        // Audio input follows the background (0) and the single visual input (1).
        assert!(joined.contains("[2:a]aresample=48000"));
        assert!(joined.contains("adelay=200|200"));
        assert!(joined.contains("-c:v h264_nvenc"));
        assert!(joined.contains("-b:v 12000000"));
        assert!(joined.contains("-c:a aac"));
        assert!(joined.contains("-movflags +faststart"));
        assert!(joined.contains("-progress pipe:1"));
    }

    #[test]
    fn applies_audio_speed_and_reverse_filters() {
        let mut plan = sample_plan();
        plan.audio[0].start = 0.0;
        plan.audio[0].offset = 1.5;
        plan.audio[0].duration = 2.0;
        plan.audio[0].speed = 2.0;
        let args = build_native_args(&plan, "h264_nvenc").unwrap().join(" ");
        assert!(args.contains("-ss 1.5 -t 4 -i C:\\media\\track.wav"));
        assert!(args.contains("atrim=start=0:duration=4"));
        assert!(args.contains("atempo=2"));
        assert!(args.contains("atrim=start=0:duration=2"));

        let mut reversed = plan.clone();
        reversed.audio[0].offset = 5.0;
        reversed.audio[0].duration = 1.5;
        reversed.audio[0].speed = 2.0;
        reversed.audio[0].reverse = true;
        let args = build_native_args(&reversed, "h264_nvenc")
            .unwrap()
            .join(" ");
        assert!(args.contains("-ss 2 -t 3 -i C:\\media\\track.wav"));
        assert!(args.contains("areverse,atempo=2"));
        assert!(args.contains("atrim=start=0:duration=1.5"));

        // 0.25x and 4x speeds stay in atempo's 0.5..2 range per stage.
        assert_eq!(atempo_chain(0.25), vec!["atempo=0.5", "atempo=0.5"]);
        assert_eq!(atempo_chain(4.0), vec!["atempo=2", "atempo=2"]);
        assert_eq!(atempo_chain(1.5), vec!["atempo=1.5"]);
        assert!(atempo_chain(1.0).is_empty());
    }

    #[test]
    fn rejects_invalid_audio_speed() {
        let mut plan = sample_plan();
        plan.audio[0].speed = 0.1;
        assert!(validate_native_plan(&plan).is_err());
        plan.audio[0].speed = 4.1;
        assert!(validate_native_plan(&plan).is_err());
        plan.audio[0].speed = 2.0;
        assert!(validate_native_plan(&plan).is_ok());
    }

    #[test]
    fn builds_cpu_fallback_and_transparent_overlay_args() {
        let mut plan = sample_plan();
        plan.audio.clear();
        let cpu = build_native_args(&plan, "libx264").unwrap().join(" ");
        assert!(cpu.contains("-c:v libx264"));
        assert!(!cpu.contains("-c:a aac"));

        let mut overlay = sample_plan();
        overlay.transparent = true;
        overlay
            .layers
            .retain(|layer| matches!(layer, NativeLayer::Text { .. }));
        overlay.audio.clear();
        overlay.output_path = "C:\\out\\text.mov".to_string();
        let args = build_native_args(&overlay, "prores_ks").unwrap().join(" ");
        assert!(args.contains("-c:v prores_ks"));
        assert!(args.contains("-profile:v 4444"));
        assert!(args.contains("colorkey=0x000000:0.08:0.02"));
        assert!(args.contains("yuva444p10le"));
        assert!(args.contains("-pix_fmt yuva444p10le"));
    }

    #[test]
    fn validates_plans() {
        let mut plan = sample_plan();
        assert!(validate_native_plan(&plan).is_ok());
        plan.duration = 0.0;
        assert!(validate_native_plan(&plan).is_err());
        let mut overlay = sample_plan();
        overlay.transparent = true;
        overlay
            .layers
            .retain(|layer| matches!(layer, NativeLayer::Image { .. } | NativeLayer::Video { .. }));
        assert!(validate_native_plan(&overlay).is_err());
    }

    #[test]
    fn parses_progress_lines() {
        let update = parse_progress_line("out_time_us=1500000").unwrap();
        assert_eq!(update.out_time_seconds, Some(1.5));
        let speed = parse_progress_line("speed=2.5x").unwrap();
        assert_eq!(speed.speed.as_deref(), Some("2.5x"));
        let end = parse_progress_line("progress=end").unwrap();
        assert!(end.done);
        assert!(parse_progress_line("out_time_us=N/A").is_none());
        assert!(parse_progress_line("bitrate=N/A").is_none());
        let hms = parse_progress_line("out_time=00:00:02.500000").unwrap();
        assert_eq!(hms.out_time_seconds, Some(2.5));
    }

    #[test]
    fn mux_args_copy_video_and_encode_aac() {
        let args = build_mux_args("v.mp4", "a.wav", "out.mp4", 192_000).join(" ");
        assert!(args.contains("-i v.mp4 -i a.wav"));
        assert!(args.contains("-c:v copy"));
        assert!(args.contains("-c:a aac -b:a 192000"));
        assert!(args.contains("-movflags +faststart"));
        assert!(args.ends_with("out.mp4"));
    }

    #[test]
    fn parses_ffprobe_and_validates_ok() {
        let json = r#"{
            "streams": [
                {"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"pix_fmt":"yuv420p","avg_frame_rate":"30/1","r_frame_rate":"30/1","nb_frames":"90","duration":"3.000000","bit_rate":"12000000"},
                {"codec_type":"audio","codec_name":"aac","sample_rate":"48000","channels":2,"duration":"3.000000","bit_rate":"192000"}
            ],
            "format": {"format_name":"mov,mp4,m4a,3gp,3g2,mj2","duration":"3.000000","size":"123456","bit_rate":"320000"}
        }"#;
        let expected = ProbeExpectation {
            duration: Some(3.0),
            fps: Some(30.0),
            frames: Some(90),
            width: Some(1920),
            height: Some(1080),
            has_audio: Some(true),
        };
        let probe = parse_ffprobe_output(json, "out.mp4", Some(&expected)).unwrap();
        let video = probe.video.unwrap();
        assert_eq!(video.codec, "h264");
        assert_eq!(video.frames, Some(90));
        assert_eq!(video.fps, 30.0);
        let audio = probe.audio.unwrap();
        assert_eq!(audio.channels, 2);
        assert!(probe.validation.valid, "{:?}", probe.validation.issues);
        assert!(probe.validation.sync_within_one_frame);
        assert_eq!(probe.validation.frame_delta, Some(0.0));
    }

    #[test]
    fn ffprobe_detects_missing_frames_and_sync_drift() {
        let json = r#"{
            "streams": [
                {"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"pix_fmt":"yuv420p","avg_frame_rate":"30/1","nb_frames":"88","duration":"2.933333"},
                {"codec_type":"audio","codec_name":"aac","sample_rate":"48000","channels":2,"duration":"3.500000"}
            ],
            "format": {"format_name":"mp4","duration":"3.500000","size":"1","bit_rate":"1"}
        }"#;
        let expected = ProbeExpectation {
            duration: Some(3.0),
            fps: Some(30.0),
            frames: Some(90),
            width: Some(1920),
            height: Some(1080),
            has_audio: Some(true),
        };
        let probe = parse_ffprobe_output(json, "out.mp4", Some(&expected)).unwrap();
        assert!(!probe.validation.valid);
        assert!(!probe.validation.sync_within_one_frame);
        assert!(probe
            .validation
            .issues
            .iter()
            .any(|issue| issue.contains("Число кадров 88 вместо 90")));
    }

    #[test]
    fn base64_roundtrip() {
        let data = b"lyree x export";
        let encoded = encode_base64(data);
        assert_eq!(encoded, "bHlyZWUgeCBleHBvcnQ=");
        assert_eq!(decode_base64(&encoded).unwrap(), data);
        assert!(decode_base64("abc").is_err());
        assert!(decode_base64("ab!d").is_err());
        let binary: Vec<u8> = (0..=255u8).collect();
        assert_eq!(decode_base64(&encode_base64(&binary)).unwrap(), binary);
    }
}
