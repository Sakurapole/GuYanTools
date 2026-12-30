//! The optional plugin owns player discovery and only sends a fixed
//! control command on explicit input. No startup registration or polling.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Playback {
    Next,
    Pause,
    Play,
}

impl Playback {
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "wallpaper-next" => Some(Self::Next),
            "wallpaper-pause" => Some(Self::Pause),
            "wallpaper-play" => Some(Self::Play),
            _ => None,
        }
    }

    fn argument(self) -> &'static str {
        match self {
            Self::Next => "nextWallpaper",
            Self::Pause => "pause",
            Self::Play => "play",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Next => "已请求切换到播放列表的下一张",
            Self::Pause => "已请求暂停动态壁纸",
            Self::Play => "已请求继续播放壁纸",
        }
    }
}

#[cfg(windows)]
fn running_player() -> Option<std::path::PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE},
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            RemoteDesktop::ProcessIdToSessionId,
            Threading::{
                GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
    };
    struct Handle(HANDLE);
    impl Drop for Handle {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
    unsafe {
        let mut current = 0;
        if ProcessIdToSessionId(GetCurrentProcessId(), &mut current) == 0 {
            return None;
        }
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return None;
        }
        let snapshot = Handle(snapshot);
        let mut process = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut found = Process32FirstW(snapshot.0, &mut process);
        while found != 0 {
            let id = process.th32ProcessID;
            let name = &process.szExeFile;
            let mut session = 0;
            if name[15] == 0 && (name[0] == b'w' as u16 || name[0] == b'W' as u16) {
                let name = String::from_utf16_lossy(&name[..15]).to_ascii_lowercase();
                if matches!(name.as_str(), "wallpaper32.exe" | "wallpaper64.exe")
                    && ProcessIdToSessionId(id, &mut session) != 0
                    && session == current
                {
                    let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, id);
                    if !p.is_null() {
                        let handle = Handle(p);
                        let mut buffer = vec![0u16; 32768];
                        let mut len = buffer.len() as u32;
                        if QueryFullProcessImageNameW(handle.0, 0, buffer.as_mut_ptr(), &mut len)
                            != 0
                        {
                            let path = PathBuf::from(OsString::from_wide(&buffer[..len as usize]));
                            if let Some(dir) = path.parent() {
                                if path.is_absolute()
                                    && path
                                        .file_name()
                                        .is_some_and(|s| s.eq_ignore_ascii_case(name.as_str()))
                                    && dir.join("version.json").is_file()
                                    && dir.join("assets").is_dir()
                                    && dir.join("bin").is_dir()
                                {
                                    return Some(path);
                                }
                            }
                        }
                    }
                }
            }
            found = Process32NextW(snapshot.0, &mut process);
        }
        None
    }
}

#[cfg(windows)]
pub fn control(action: Playback) -> Result<(), &'static str> {
    let path = running_player().ok_or("请先启动 Wallpaper Engine")?;
    send_command(&path, action)
}

#[cfg(windows)]
fn send_command(path: &std::path::Path, action: Playback) -> Result<(), &'static str> {
    use std::{
        os::windows::process::CommandExt,
        process::{Command, Stdio},
    };
    // No renderer-supplied path, command line or shell. Wait off the UI thread.
    let mut child = Command::new(path)
        .current_dir(path.parent().ok_or("无法联系 Wallpaper Engine")?)
        .args(["-control", action.argument()])
        .creation_flags(0x0800_0000)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法联系 Wallpaper Engine")?;
    let until = std::time::Instant::now() + std::time::Duration::from_millis(1200);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) | Err(_) => return Err("壁纸控制命令未成功"),
            Ok(None) if std::time::Instant::now() >= until => {
                return Err("已发送命令，播放器未及时响应")
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(20)),
        }
    }
}

#[cfg(not(windows))]
pub fn control(_: Playback) -> Result<(), &'static str> {
    Err("仅支持 Windows")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_fixed_player_commands_are_accepted() {
        assert_eq!(
            Playback::parse("wallpaper-next").unwrap().argument(),
            "nextWallpaper"
        );
        assert_eq!(
            Playback::parse("wallpaper-pause").unwrap().argument(),
            "pause"
        );
        assert_eq!(
            Playback::parse("wallpaper-play").unwrap().argument(),
            "play"
        );
        for bad in [
            "openWallpaper",
            "wallpaper-play -file foo",
            "wallpaper-close",
            "stop",
        ] {
            assert!(Playback::parse(bad).is_none());
        }
    }
    #[cfg(windows)]
    #[test]
    #[ignore = "builds a temporary local command receiver with rustc, never controls the live player"]
    fn playback_sends_only_the_requested_action_to_an_isolated_receiver() {
        use std::{fs, process::Command};
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("播放器 目录");
        fs::create_dir(&dir).unwrap();
        let path = dir.join("receiver.exe");
        let src = dir.join("receiver.rs");
        fs::write(
            &src,
            r#"
            fn main() {
                let args = std::env::args().skip(1).collect::<Vec<_>>();
                std::fs::write("arguments.txt", args.join("\n")).unwrap();
                if std::path::Path::new("reject").exists() {
                    std::process::exit(2);
                }
            }
        "#,
        )
        .unwrap();
        let built = Command::new("rustc")
            .arg("--edition=2021")
            .arg(&src)
            .arg("-o")
            .arg(&path)
            .current_dir(&dir)
            .status()
            .unwrap();
        assert!(built.success());
        for (action, expected) in [
            (Playback::Next, "nextWallpaper"),
            (Playback::Pause, "pause"),
            (Playback::Play, "play"),
        ] {
            send_command(&path, action).unwrap();
            assert_eq!(
                fs::read_to_string(dir.join("arguments.txt")).unwrap(),
                format!("-control\n{expected}")
            );
        }
        fs::write(dir.join("reject"), "").unwrap();
        assert_eq!(
            send_command(&path, Playback::Play),
            Err("壁纸控制命令未成功")
        );
        assert_eq!(
            send_command(&dir.join("missing.exe"), Playback::Next),
            Err("无法联系 Wallpaper Engine")
        );
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "read-only discovery on machines running Wallpaper Engine"]
    fn local_player_discovery_never_sends_a_command() {
        let start = std::time::Instant::now();
        let player = running_player().expect("start Wallpaper Engine for this opt-in test");
        println!(
            "player={:?} elapsed_us={}",
            player.file_name(),
            start.elapsed().as_micros()
        );
    }
}
