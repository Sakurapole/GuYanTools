use super::{
    encoder::{Candidate, VideoEncoder},
    mf::{self, Movie, Platform},
    model::*,
};
use std::path::PathBuf;

fn test_path(name: &str) -> PathBuf {
    let root = std::env::var_os("GUYANTOOLS_RECORDING_TEST_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    root.join(format!("{name}-{}.mp4", crate::uuid_v4()))
}

fn encode(candidate: &Candidate, audio: bool) -> windows::core::Result<()> {
    let area = Area {
        x: 0,
        y: 0,
        width: 1280,
        height: 720,
    };
    let f = Format::new(
        area,
        &Options {
            system: audio,
            ..Default::default()
        },
    )
    .unwrap();
    let path = test_path(if audio { "audio" } else { "silent" });
    let mut encoder =
        VideoEncoder::open(candidate, f, None).inspect_err(|e| eprintln!("Open encoder {e:?}"))?;
    let mut movie =
        Movie::create(&path, &encoder.output, f).inspect_err(|e| eprintln!("Create MP4 {e:?}"))?;
    let mut data = vec![128u8; f.width as usize * f.height as usize * 3 / 2];
    for i in 0..120 {
        data[..f.width as usize * f.height as usize].fill(30 + (i % 200) as u8);
        let input = mf::sample(&data, f.frame_time(i))?;
        for output in encoder.submit(&input)? {
            movie.video(&output, f)?;
        }
        if audio {
            let samples: Vec<i16> = (i * 1600..(i + 1) * 1600)
                .flat_map(|k| {
                    let v =
                        (8000. * (std::f64::consts::TAU * 440. * k as f64 / 48000.).sin()) as i16;
                    [v, v]
                })
                .collect();
            movie.pcm(&samples)?;
        }
    }
    for output in encoder.drain().inspect_err(|e| eprintln!("drain {e:?}"))? {
        movie.video(&output, f)?;
    }
    let bytes = movie.bytes();
    movie.finish()?;
    eprintln!(
        "{} {} frames, {} bytes before finish {path:?}",
        candidate.name, movie.video_frames, bytes
    );
    assert_eq!(movie.video_frames, 120);
    Ok(())
}

#[test]
#[ignore = "Windows media integration, writes synthetic test clips to a fresh temporary path"]
fn system_encoders() {
    let _platform = Platform::start().unwrap();
    let mut hardware = false;
    let mut software = false;
    for c in Candidate::choices(&Encoder::Auto, None) {
        eprintln!("Trying {} {:?}", c.name, c.adapter);
        match encode(&c, false).and_then(|_| encode(&c, true)) {
            Ok(()) => {
                if c.hardware() {
                    hardware = true;
                } else {
                    software = true;
                }
            }
            Err(e) => eprintln!("{} failed {e:?}", c.name),
        }
    }
    assert!(hardware && software);
}

#[test]
#[ignore = "Requires a D3D11 video device and an H.264 hardware transform"]
fn gpu_crop_and_encode() {
    use super::gpu::{adapters, Converter, Device};
    let _platform = Platform::start().unwrap();
    let mut passed = false;
    for adapter in adapters().unwrap() {
        let desc = unsafe { adapter.GetDesc1().unwrap() };
        eprintln!(
            "Graphics: {} ",
            String::from_utf16_lossy(&desc.Description).trim_end_matches('\0')
        );
        let Ok(device) = Device::create(&adapter) else {
            continue;
        };
        let area = Area {
            x: 233,
            y: 101,
            width: 1279,
            height: 719,
        };
        let f = Format::new(area, &Options::default()).unwrap();
        let src = device.bgra(1920, 1080, false).unwrap();
        let dst = device.bgra(f.width, f.height, false).unwrap();
        let mut pixels = vec![0xff0000ffu32; 1920 * 1080];
        for row in pixels.chunks_mut(1920).skip(101).take(719) {
            row[233..233 + 1279].fill(0xff00ff00);
        }
        unsafe {
            device
                .context
                .UpdateSubresource(&src, 0, None, pixels.as_ptr().cast(), 1920 * 4, 0);
        }
        device.crop(&src, &dst, area).unwrap();
        let Ok(converter) =
            Converter::create(&device, &dst, f).inspect_err(|e| eprintln!("converter {e:?}"))
        else {
            continue;
        };
        for c in Candidate::choices(&Encoder::Hardware, Some(device.luid)) {
            let attempt = || -> windows::core::Result<()> {
                let mut encoder = VideoEncoder::open(&c, f, Some(&converter.manager))?;
                let path = test_path("gpu");
                let mut movie = Movie::create(&path, &encoder.output, f)?;
                for i in 0..90 {
                    let sample = converter.convert(f.frame_time(i))?;
                    for out in encoder.submit(&sample)? {
                        movie.video(&out, f)?;
                    }
                }
                for out in encoder.drain()? {
                    movie.video(&out, f)?;
                }
                movie.finish()?;
                assert_eq!(movie.video_frames, 90);
                eprintln!("{} GPU success {path:?}", c.name);
                Ok(())
            };
            match attempt() {
                Ok(()) => {
                    passed = true;
                    break;
                }
                Err(e) => eprintln!("{} GPU error {e:?}", c.name),
            }
        }
    }
    assert!(passed);
}

fn memory(adapter: &windows::Win32::Graphics::Dxgi::IDXGIAdapter3) -> String {
    use windows::Win32::Graphics::Dxgi::*;
    use windows_sys::Win32::System::{ProcessStatus::*, Threading::*};
    unsafe {
        let mut mem = PROCESS_MEMORY_COUNTERS_EX {
            cb: size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
            ..Default::default()
        };
        let mut handles = 0;
        let process = GetCurrentProcess();
        assert_ne!(
            GetProcessMemoryInfo(
                process,
                (&mut mem as *mut PROCESS_MEMORY_COUNTERS_EX).cast(),
                mem.cb
            ),
            0
        );
        assert_ne!(GetProcessHandleCount(process, &mut handles), 0);
        let gpu = |group| {
            let mut info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
            adapter
                .QueryVideoMemoryInfo(0, group, &mut info)
                .map(|()| info.CurrentUsage)
                .unwrap_or_default()
        };
        format!(
            "{:.1},{:.1},{:.1},{:.1},{handles}",
            mem.PrivateUsage as f64 / 1048576.,
            mem.WorkingSetSize as f64 / 1048576.,
            gpu(DXGI_MEMORY_SEGMENT_GROUP_LOCAL) as f64 / 1048576.,
            gpu(DXGI_MEMORY_SEGMENT_GROUP_NON_LOCAL) as f64 / 1048576.
        )
    }
}

/// Real-time GPU crop + conversion + H.264 + MP4. No display or audio capture.
/// GUYANTOOLS_RECORDING_SECONDS=1800 runs the long-session check.
/// GUYANTOOLS_RECORDING_MIX=1 adds two test tones and a two-second pause.
#[test]
#[ignore = "Real-time synthetic GPU and memory benchmark"]
fn realtime() {
    use super::{
        gpu,
        source::Target,
        worker::{self, Command},
    };
    use std::{sync::mpsc::channel, time::Duration};
    use windows::core::Interface;
    let get = |key: &str, v: u32| {
        std::env::var(key)
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(v)
    };
    let seconds = get("GUYANTOOLS_RECORDING_SECONDS", 4).clamp(1, 3600);
    let fps = get("GUYANTOOLS_RECORDING_FPS", 30);
    let mix = get("GUYANTOOLS_RECORDING_MIX", 0) == 1;
    let size = get("GUYANTOOLS_RECORDING_WIDTH", 1920);
    let area = Area {
        x: 200,
        y: 150,
        width: size,
        height: size * 9 / 16,
    };
    let path = test_path("realtime");
    let adapter = gpu::adapters().unwrap()[0].cast().unwrap();
    let target = Target::Pattern { area };
    let (send, receive) = channel();
    let options = Options {
        fps,
        encoder: Encoder::Hardware,
        system: mix,
        mic: mix,
        volume: [0.75, 0.5],
        ..Default::default()
    };
    eprintln!("clip={path:?}");
    eprintln!(
        "s,frames,dropped,fps,bytes,private_MiB,working_MiB,gpu_local_MiB,gpu_shared_MiB,handles"
    );
    eprintln!("baseline,0,0,0,0,{}", memory(&adapter));
    let mut next = 0;
    let mut paused = false;
    let mut resumed = false;
    let result = worker::run(&path, target, options, receive, |p| {
        let s = p.elapsed.as_secs();
        if s >= next {
            if next == 0 {
                eprintln!("capture={} gpu={} encoder={}", p.capture, p.gpu, p.encoder);
            }
            eprintln!(
                "{s},{},{},{},{},{}",
                p.frames,
                p.dropped,
                p.fps,
                p.bytes,
                memory(&adapter)
            );
            next = s + if s < 10 {
                1
            } else if s < 60 {
                10
            } else {
                60
            };
        }
        if mix && !paused && s >= u64::from(seconds / 2) {
            paused = true;
            send.send(Command::Pause).unwrap();
        } else if p.paused && !resumed {
            resumed = true;
            eprintln!("pause at {s}s");
            std::thread::sleep(Duration::from_secs(2));
            send.send(Command::Resume).unwrap();
        } else if s >= u64::from(seconds) {
            send.send(Command::Stop(None)).unwrap();
        }
    })
    .unwrap();
    let p = result.stats;
    eprintln!(
        "end,{},{},{},{},{}",
        p.frames,
        p.dropped,
        p.fps,
        p.bytes,
        memory(&adapter)
    );
    std::thread::sleep(Duration::from_secs(1));
    eprintln!("settled,0,0,0,0,{}", memory(&adapter));
    assert!(result.notice.is_none(), "{:?}", result.notice);
    if mix {
        assert!(paused && resumed);
    }
    assert!(p.elapsed >= Duration::from_secs(seconds.into()));
    assert!(p.gpu && p.frames > 0);
}

#[test]
#[ignore = "Synthetic active clock, mixed AAC and pause/resume test"]
fn audio_and_pause() {
    use super::{
        source::Target,
        worker::{self, Command},
    };
    use std::{sync::mpsc::channel, time::Duration};
    let area = Area {
        x: 120,
        y: 96,
        width: 640,
        height: 360,
    };
    for (system, mic, kind) in [
        (false, false, "no-audio"),
        (true, false, "system"),
        (false, true, "mic"),
        (true, true, "mixed"),
    ] {
        let options = Options {
            fps: 24,
            system,
            mic,
            volume: [0.75, 0.5],
            ..Default::default()
        };
        let path = test_path(kind);
        let (send, receive) = channel();
        let mut paused = false;
        let mut resumed = false;
        let mut stopped = false;
        let result = worker::run(&path, Target::Pattern { area }, options, receive, |p| {
            if !paused && p.elapsed >= Duration::from_millis(500) {
                paused = true;
                send.send(Command::Pause).unwrap();
            } else if p.paused && !resumed {
                resumed = true;
                std::thread::sleep(Duration::from_millis(500));
                send.send(Command::Resume).unwrap();
            } else if resumed && !p.paused && p.elapsed >= Duration::from_millis(1800) && !stopped {
                stopped = true;
                send.send(Command::Pause).unwrap();
                send.send(Command::Stop(None)).unwrap();
            }
        })
        .unwrap();
        eprintln!(
            "{kind} {:?} {} frames {:?} {path:?}",
            result.stats.elapsed, result.stats.frames, result.notice
        );
        assert!(paused && resumed && stopped);
        assert!(result.notice.is_none());
        assert!((1750..=2200).contains(&result.stats.elapsed.as_millis()));
    }
}

#[test]
#[ignore = "Tests repeated device creation, 15 FPS, audio bitrates and explicit software encoding"]
fn repeated_sessions() {
    use super::{
        gpu,
        source::Target,
        worker::{self, Command},
    };
    use std::{sync::mpsc::channel, time::Duration};
    use windows::core::Interface;
    let adapter = gpu::adapters().unwrap()[0].cast().unwrap();
    let area = Area {
        x: 120,
        y: 96,
        width: 640,
        height: 360,
    };
    let unavailable = Options {
        encoder: Encoder::Named("no such encoder".into()),
        ..Default::default()
    };
    let path = test_path("must-not-exist");
    let (_tx, rx) = channel();
    assert!(worker::run(&path, Target::Pattern { area }, unavailable, rx, |_| {}).is_err());
    assert!(!path.exists());
    for i in 0..10 {
        let software = i % 3 == 1;
        let options = Options {
            fps: 15,
            system: true,
            mic: true,
            audio_kbps: [128, 192, 256][i % 3],
            encoder: if software {
                Encoder::Software
            } else {
                Encoder::Auto
            },
            ..Default::default()
        };
        let path = test_path("repeat");
        let (tx, rx) = channel();
        let result = worker::run(&path, Target::Pattern { area }, options, rx, |p| {
            if p.elapsed >= Duration::from_millis(520) {
                tx.send(Command::Stop(None)).unwrap();
            }
        })
        .unwrap();
        assert!(result.notice.is_none());
        let stats = result.stats;
        assert_eq!(stats.encoder.starts_with("CPU"), software);
        assert!(stats.frames >= 6 && stats.bytes != 0);
        std::thread::sleep(Duration::from_millis(100));
        eprintln!(
            "round {} · {} · AAC {:?} · {}",
            i + 1,
            stats.encoder,
            stats.format.audio_kbps,
            memory(&adapter)
        );
    }
}
