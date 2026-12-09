use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Video,
    Audio,
    Image,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaAsset {
    pub id: String,
    pub name: String,
    pub kind: MediaKind,
    pub duration: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaProbe {
    pub path: String,
    pub name: String,
    pub kind: MediaKind,
    pub duration: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
}

pub fn binary_version(binary: &str) -> Result<String, String> {
    let output = Command::new(binary)
        .arg("-version")
        .output()
        .map_err(|error| format!("{binary} not found: {error}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()
        .unwrap_or("unknown version")
        .to_string())
}

pub fn probe_duration(path: &Path) -> Result<f64, String> {
    let output = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
        ])
        .arg(path)
        .output()
        .map_err(|error| format!("ffprobe not found: {error}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<f64>()
        .map_err(|error| format!("invalid duration: {error}"))
}

pub fn probe_media(path: &Path) -> Result<MediaProbe, String> {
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
        .map_err(|error| format!("ffprobe not found: {error}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let value: Value = serde_json::from_slice(&output.stdout)
        .map_err(|error| format!("invalid ffprobe json: {error}"))?;
    let streams = value["streams"].as_array().cloned().unwrap_or_default();
    let video = streams
        .iter()
        .find(|stream| stream["codec_type"].as_str() == Some("video"));
    let audio = streams
        .iter()
        .find(|stream| stream["codec_type"].as_str() == Some("audio"));

    let extension_kind = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase());
    let is_image = extension_kind
        .as_deref()
        .map(is_image_extension)
        .unwrap_or(false);

    let kind = if is_image {
        MediaKind::Image
    } else if video.is_some() {
        MediaKind::Video
    } else if audio.is_some() {
        MediaKind::Audio
    } else {
        MediaKind::Image
    };

    let duration = value["format"]["duration"]
        .as_str()
        .and_then(|duration| duration.parse::<f64>().ok())
        .or_else(|| {
            video
                .and_then(|stream| stream["duration"].as_str())
                .and_then(|duration| duration.parse::<f64>().ok())
        });

    let width = video
        .and_then(|stream| stream["width"].as_u64())
        .map(|width| width as u32);
    let height = video
        .and_then(|stream| stream["height"].as_u64())
        .map(|height| height as u32);
    let fps = video
        .and_then(|stream| stream["avg_frame_rate"].as_str())
        .and_then(parse_rate);

    Ok(MediaProbe {
        path: path.to_string_lossy().to_string(),
        name: path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("media")
            .to_string(),
        kind,
        duration,
        width,
        height,
        fps,
    })
}

pub fn generate_thumbnail(input: &Path, output: &Path, at: f64) -> Result<(), String> {
    if let Some(parent) = output.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("cannot create thumbnail dir: {error}"))?;
    }

    let output = output.to_string_lossy().to_string();
    let seek = format!("{at:.3}");
    let result = Command::new("ffmpeg")
        .args([
            "-y",
            "-ss",
            &seek,
            "-i",
            &input.to_string_lossy(),
            "-frames:v",
            "1",
            "-vf",
            "scale=320:-2:force_original_aspect_ratio=decrease",
            "-q:v",
            "4",
            &output,
        ])
        .output()
        .map_err(|error| format!("ffmpeg not found: {error}"))?;

    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).to_string());
    }

    Ok(())
}

pub fn is_media_extension(path: &Path) -> bool {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase());

    matches!(
        extension.as_deref(),
        Some("mp4")
            | Some("mov")
            | Some("mkv")
            | Some("webm")
            | Some("avi")
            | Some("m4v")
            | Some("mpg")
            | Some("mpeg")
            | Some("jpg")
            | Some("jpeg")
            | Some("png")
            | Some("webp")
            | Some("bmp")
            | Some("mp3")
            | Some("wav")
            | Some("flac")
            | Some("m4a")
            | Some("aac")
            | Some("ogg")
    )
}

pub fn is_image_extension(extension: &str) -> bool {
    matches!(
        extension,
        "jpg" | "jpeg" | "png" | "webp" | "bmp" | "gif" | "tif" | "tiff"
    )
}

pub fn test_clip_args(output: &Path) -> Vec<String> {
    vec![
        "-y".to_string(),
        "-f".to_string(),
        "lavfi".to_string(),
        "-i".to_string(),
        "testsrc2=size=1920x1080:rate=30".to_string(),
        "-f".to_string(),
        "lavfi".to_string(),
        "-i".to_string(),
        "sine=frequency=440:sample_rate=48000".to_string(),
        "-t".to_string(),
        "5".to_string(),
        "-c:v".to_string(),
        "libx264".to_string(),
        "-preset".to_string(),
        "veryfast".to_string(),
        "-pix_fmt".to_string(),
        "yuv420p".to_string(),
        "-c:a".to_string(),
        "aac".to_string(),
        "-b:a".to_string(),
        "192k".to_string(),
        "-shortest".to_string(),
        "-movflags".to_string(),
        "+faststart".to_string(),
        output.to_string_lossy().to_string(),
    ]
}

fn parse_rate(value: &str) -> Option<f64> {
    let (numerator, denominator) = value.split_once('/')?;
    let numerator = numerator.parse::<f64>().ok()?;
    let denominator = denominator.parse::<f64>().ok()?;
    if denominator == 0.0 {
        return None;
    }
    Some(numerator / denominator)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_clip_command_has_video_and_audio() {
        let args = test_clip_args(Path::new("out.mp4"));
        assert!(args.contains(&"testsrc2=size=1920x1080:rate=30".to_string()));
        assert!(args.contains(&"sine=frequency=440:sample_rate=48000".to_string()));
        assert_eq!(args.last().unwrap(), "out.mp4");
    }

    #[test]
    fn media_kind_serializes_as_snake_case() {
        let json = serde_json::to_string(&MediaKind::Video).unwrap();
        assert_eq!(json, "\"video\"");
    }

    #[test]
    fn parses_frame_rates() {
        assert_eq!(parse_rate("30000/1001"), Some(29.97002997002997));
        assert_eq!(parse_rate("30/1"), Some(30.0));
        assert_eq!(parse_rate("0/0"), None);
        assert_eq!(parse_rate("garbage"), None);
    }

    #[test]
    fn recognizes_media_and_image_extensions() {
        assert!(is_media_extension(Path::new("clip.MP4")));
        assert!(is_media_extension(Path::new("track.wav")));
        assert!(!is_media_extension(Path::new("notes.txt")));
        assert!(is_image_extension("png"));
        assert!(!is_image_extension("mp4"));
    }
}
