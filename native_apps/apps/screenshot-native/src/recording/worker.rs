use super::{
    audio::Audio,
    mf::{Movie, Platform},
    model::{Clock, Format, Options},
    source::Target,
    video::Video,
};
use std::{
    path::Path,
    sync::mpsc::{Receiver, RecvTimeoutError},
    time::{Duration, Instant},
};
use windows::{core::HSTRING, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};

pub enum Command {
    Pause,
    Resume,
    Gain([f32; 2]),
    Stop(Option<String>),
}

#[derive(Clone, Debug)]
pub struct Progress {
    pub capture: &'static str,
    pub encoder: String,
    pub gpu: bool,
    pub format: Format,
    pub paused: bool,
    pub frames: u64,
    pub dropped: u64,
    pub elapsed: Duration,
    pub fps: u32,
    pub bytes: u64,
    pub low_space: bool,
    pub levels: [f32; 2],
}

pub struct Completed {
    pub stats: Progress,
    pub notice: Option<String>,
}

const RESERVE: u64 = 96 * 1024 * 1024;
const WARN_AT: u64 = 512 * 1024 * 1024;

fn check_space(path: &Path) -> Result<bool, String> {
    let parent = path.parent().ok_or("缺少录屏目录")?;
    let mut left = 0;
    unsafe {
        GetDiskFreeSpaceExW(
            &HSTRING::from(parent.as_os_str()),
            Some(&mut left),
            None,
            None,
        )
    }
    .map_err(|e| format!("无法获取录屏目录可用空间 · {e}"))?;
    space_status(left)
}

fn space_status(left: u64) -> Result<bool, String> {
    if left < RESERVE {
        return Err("磁盘剩余空间不足 96 MiB，录制已停止".into());
    }
    Ok(left < WARN_AT)
}

#[test]
fn warns_before_the_disk_reserve_is_reached() {
    assert_eq!(space_status(WARN_AT), Ok(false));
    assert_eq!(space_status(WARN_AT - 1), Ok(true));
    assert_eq!(space_status(RESERVE), Ok(true));
    assert!(space_status(RESERVE - 1).is_err());
}

fn fresh_frame(video: &mut Video, commands: &Receiver<Command>) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match commands.recv_timeout(Duration::from_millis(2)) {
            Ok(Command::Stop(reason)) => return Err(reason.unwrap_or_else(|| "录制已停止".into())),
            Err(RecvTimeoutError::Disconnected) => return Err("录制已取消".into()),
            _ => {}
        }
        if video.refresh()? {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err("未收到新的画面，请检查录制目标".into());
        }
    }
}

pub fn run(
    path: &Path,
    target: Target,
    options: Options,
    commands: Receiver<Command>,
    mut progress: impl FnMut(&Progress),
) -> Result<Completed, String> {
    let low_space = check_space(path)?;
    let _platform = Platform::start().map_err(|e| format!("无法初始化 Windows 媒体组件 · {e}"))?;
    let mut audio = match target {
        #[cfg(test)]
        Target::Pattern { .. } => Audio::pattern(&options),
        _ => Audio::open(&options)?,
    };
    let mut video = Video::open(target.clone(), &options)?;
    let format = video.format;
    fresh_frame(&mut video, &commands)?;
    if let Some(audio) = &audio {
        audio.start()?;
    }
    let mut movie = Movie::create(path, &video.encoder.output, format)
        .map_err(|e| format!("无法创建 MP4 文件 · {e}"))?;
    let mut stats = Progress {
        low_space,
        format,
        capture: video.capture,
        encoder: video.name.clone(),
        gpu: video.gpu(),
        paused: false,
        frames: 0,
        dropped: 0,
        elapsed: Duration::ZERO,
        fps: 0,
        bytes: 0,
        levels: [0.; 2],
    };
    let start = Instant::now();
    let mut clock = Clock::new(start, format.fps);
    let mut checked = start;
    let mut reported = start;
    let mut sample_time = Duration::ZERO;
    let mut sample_count = 0;
    let mut submitted = 0;
    let mut video_end = Duration::ZERO;
    let mut notice = (|| -> Result<Option<String>, String> {
        loop {
            let now = Instant::now();
            if now.duration_since(checked) >= Duration::from_secs(1) {
                stats.low_space = check_space(path)?;
                if let Target::Region { screen, .. } = &target {
                    screen.check()?;
                }
                checked = now;
            }
            stats.elapsed = clock.elapsed(now);
            if !stats.paused {
                if let Some(audio) = &mut audio {
                    audio.poll(stats.elapsed)?;
                    // Leave room for delayed hardware packets. Never queue PCM
                    // further ahead than the frames submitted to the encoder.
                    audio.write_until(
                        &mut movie,
                        stats
                            .elapsed
                            .saturating_sub(Duration::from_millis(50))
                            .min(video_end),
                    )?;
                }
                if let Some(frame) = clock.due(now) {
                    if submitted != 0 {
                        video.refresh()?;
                    }
                    video.write(&mut movie, frame)?;
                    video_end = Duration::from_nanos(format.video_time(frame + 1) as u64 * 100);
                    submitted += 1;
                }
            }
            stats.frames = movie.video_frames;
            if submitted > u64::from(format.fps) * 3 + stats.frames {
                return Err("编码器长时间没有输出，已停止录制".into());
            }
            if stats.frames != 0
                && (sample_count == 0 || now.duration_since(reported) >= Duration::from_millis(200))
            {
                let span = stats.elapsed.saturating_sub(sample_time);
                if span >= Duration::from_secs(1) || sample_count == 0 {
                    stats.fps = if sample_count == 0 {
                        format.fps
                    } else {
                        (((stats.frames - sample_count) as f64 / span.as_secs_f64()).round() as u32)
                            .min(format.fps)
                    };
                    sample_time = stats.elapsed;
                    sample_count = stats.frames;
                }
                if let Some(audio) = &mut audio {
                    stats.levels = std::mem::take(&mut audio.levels);
                }
                stats.bytes = movie.bytes();
                stats.dropped = clock.skipped;
                progress(&stats);
                reported = now;
            }

            let timeout = if stats.paused {
                Duration::from_millis(100)
            } else {
                let wait = clock.wait(Instant::now());
                if audio.is_some() {
                    wait.min(Duration::from_millis(10))
                } else {
                    wait
                }
            };
            match commands.recv_timeout(timeout) {
                Ok(Command::Pause) if !stats.paused => {
                    let now = Instant::now();
                    clock.pause(now);
                    stats.elapsed = clock.elapsed(now);
                    if let Some(audio) = &mut audio {
                        audio.poll(stats.elapsed)?;
                        audio.write_until(&mut movie, stats.elapsed.min(video_end))?;
                        audio.pause()?;
                    }
                    video.pause()?;
                    stats.paused = true;
                    stats.levels = [0.; 2];
                    stats.fps = 0;
                    progress(&stats);
                }
                Ok(Command::Resume) if stats.paused => {
                    video.resume()?;
                    fresh_frame(&mut video, &commands)?;
                    if let Some(audio) = &audio {
                        audio.start()?;
                    }
                    clock.resume(Instant::now());
                    stats.paused = false;
                    stats.fps = format.fps;
                    progress(&stats);
                }
                Ok(Command::Gain(gain)) => {
                    if let Some(audio) = &mut audio {
                        audio.gain = gain;
                    }
                }
                Ok(Command::Stop(reason)) => return Ok(reason),
                Err(RecvTimeoutError::Disconnected) => return Ok(Some("录屏窗口已关闭".into())),
                _ => {}
            }
        }
    })()
    .unwrap_or_else(Some);
    if let Some(audio) = &mut audio {
        if !stats.paused {
            let _ = audio.poll(clock.elapsed(Instant::now()));
        }
        if let Err(reason) = audio.write_until(&mut movie, video_end) {
            notice.get_or_insert(reason);
        }
    }
    drop(audio);
    if let Err(e) = video.end(&mut movie) {
        notice.get_or_insert_with(|| format!("编码结束时中断 · {e}"));
    }
    drop(video);
    stats.frames = movie.video_frames;
    stats.elapsed = movie.duration;
    stats.dropped = clock.skipped;
    let finalized = movie.finish();
    drop(movie);
    stats.bytes = path.metadata().map(|m| m.len()).unwrap_or_default();
    if stats.frames == 0 || stats.bytes == 0 {
        // Movie::create exclusively created this slot. No playable video was
        // produced, so allow a retry with the same recording grant.
        let _ = std::fs::remove_file(path);
        return Err(notice.unwrap_or_else(|| "没有可用的视频帧".into()));
    }
    if let Err(e) = finalized {
        notice = Some(format!("封装中断，尝试保留完整片段 · {e}"));
    }
    Ok(Completed { stats, notice })
}
