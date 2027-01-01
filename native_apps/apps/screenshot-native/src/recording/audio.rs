//! Both WASAPI endpoints use the Windows shared-mode sample-rate converter.
//! Packets are placed on the same 48 kHz timeline by their first-sample QPC
//! timestamp. A silent loopback endpoint can legitimately produce no packets.
use super::{
    mf::Movie,
    model::{Options, AUDIO_HZ, HNS},
};
use std::{collections::VecDeque, time::Duration};
use windows::{
    core::{Result as WinResult, HSTRING},
    Win32::{
        Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
        Media::Audio::*,
        System::{
            Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL, STGM_READ},
            Performance::{QueryPerformanceCounter, QueryPerformanceFrequency},
        },
    },
};

pub struct Microphone {
    pub id: String,
    pub name: String,
}

fn enumerator() -> WinResult<IMMDeviceEnumerator> {
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
}

pub fn microphones() -> WinResult<Vec<Microphone>> {
    unsafe {
        let devices = enumerator()?.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)?;
        let mut result = Vec::new();
        for index in 0..devices.GetCount()? {
            let device = devices.Item(index)?;
            let raw = device.GetId()?;
            let id = raw.to_string();
            CoTaskMemFree(Some(raw.0.cast()));
            let Ok(id) = id else {
                continue;
            };
            let name = device
                .OpenPropertyStore(STGM_READ)
                .and_then(|properties| properties.GetValue(&PKEY_Device_FriendlyName))
                .map(|value| value.to_string())
                .unwrap_or_else(|_| format!("麦克风 {}", index + 1));
            result.push(Microphone { id, name });
        }
        Ok(result)
    }
}

type Stereo = [i16; 2];
const CAPACITY: usize = AUDIO_HZ as usize / 2;

#[derive(Default)]
struct Queue {
    head: u64,
    data: VecDeque<Stereo>,
}
impl Queue {
    fn append(&mut self, start: u64, frames: usize, bytes: Option<&[u8]>) {
        let mut first = start;
        if self.data.is_empty() {
            self.head = first;
        }
        let end = self.head + self.data.len() as u64;
        // Absorb packet timestamp jitter up to 1 ms. Larger glitches are
        // corrected with silence or overlap trimming, never a growing delay.
        if end.abs_diff(first) <= 48 {
            first = end;
        }
        if first > end + CAPACITY as u64 {
            self.data.clear();
            self.head = first;
        } else if first > end {
            self.data
                .resize(self.data.len() + (first - end) as usize, [0; 2]);
        }
        let skip = (self.head + self.data.len() as u64).saturating_sub(first) as usize;
        for i in skip..frames {
            let v = bytes.map_or([0; 2], |b| {
                let i = i * 4;
                [
                    i16::from_le_bytes([b[i], b[i + 1]]),
                    i16::from_le_bytes([b[i + 2], b[i + 3]]),
                ]
            });
            self.data.push_back(v);
        }
        let drop = self.data.len().saturating_sub(CAPACITY);
        self.data.drain(..drop);
        self.head += drop as u64;
    }
    fn read(&mut self, at: u64) -> Stereo {
        while self.head < at && !self.data.is_empty() {
            self.data.pop_front();
            self.head += 1;
        }
        if self.head == at {
            if let Some(v) = self.data.pop_front() {
                self.head += 1;
                return v;
            }
        }
        [0; 2]
    }
}

struct Endpoint {
    input: IAudioCaptureClient,
    client: IAudioClient,
}
impl Endpoint {
    fn open(loopback: bool, id: Option<&str>) -> WinResult<Self> {
        unsafe {
            let devices = enumerator()?;
            let device = match (loopback, id) {
                (true, _) => devices.GetDefaultAudioEndpoint(eRender, eConsole)?,
                (false, Some(id)) => devices.GetDevice(&HSTRING::from(id))?,
                _ => devices.GetDefaultAudioEndpoint(eCapture, eConsole)?,
            };
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let format = WAVEFORMATEX {
                wFormatTag: WAVE_FORMAT_PCM as u16,
                nChannels: 2,
                nSamplesPerSec: AUDIO_HZ,
                nAvgBytesPerSec: AUDIO_HZ * 4,
                nBlockAlign: 4,
                wBitsPerSample: 16,
                cbSize: 0,
            };
            let flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY
                | if loopback {
                    AUDCLNT_STREAMFLAGS_LOOPBACK
                } else {
                    0
                };
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                flags,
                (HNS / 4) as i64,
                0,
                &format,
                None,
            )?;
            Ok(Self {
                input: client.GetService()?,
                client,
            })
        }
    }

    fn read(&self, queue: &mut Queue, now: u64, qpc: u64) -> WinResult<()> {
        unsafe {
            for _ in 0..64 {
                if self.input.GetNextPacketSize()? == 0 {
                    break;
                }
                let mut frames = 0;
                let mut data = std::ptr::null_mut();
                let mut flags = 0;
                let mut timestamp = 0;
                self.input.GetBuffer(
                    &mut data,
                    &mut frames,
                    &mut flags,
                    None,
                    Some(&mut timestamp),
                )?;
                let bytes = if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() {
                    None
                } else {
                    Some(std::slice::from_raw_parts(data, frames as usize * 4))
                };
                let age = if flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 != 0
                    || timestamp == 0
                {
                    u64::from(frames)
                } else {
                    qpc.saturating_sub(timestamp).min(HNS) * u64::from(AUDIO_HZ) / HNS
                };
                queue.append(now.saturating_sub(age), frames as usize, bytes);
                self.input.ReleaseBuffer(frames)?;
            }
        }
        Ok(())
    }
}

impl Drop for Endpoint {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

pub struct Audio {
    inputs: [Option<Endpoint>; 2],
    queues: [Queue; 2],
    frequency: i64,
    pub gain: [f32; 2],
    pub levels: [f32; 2],
    #[cfg(test)]
    tones: Option<([bool; 2], u64)>,
}

fn samples(t: Duration) -> u64 {
    (t.as_nanos() * u128::from(AUDIO_HZ) / 1_000_000_000) as u64
}

impl Audio {
    pub fn open(o: &Options) -> Result<Option<Self>, String> {
        if !o.system && !o.mic {
            return Ok(None);
        }
        let system = o
            .system
            .then(|| Endpoint::open(true, None))
            .transpose()
            .map_err(|e| format!("系统声音不可用，请检查播放设备 · {e}"))?;
        let mic = o
            .mic
            .then(|| Endpoint::open(false, o.mic_id.as_deref()))
            .transpose()
            .map_err(|e| format!("麦克风不可用，请检查录音权限和设备 · {e}"))?;
        let mut frequency = 0;
        unsafe { QueryPerformanceFrequency(&mut frequency) }.map_err(|e| e.to_string())?;
        Ok(Some(Self {
            inputs: [system, mic],
            queues: Default::default(),
            frequency,
            gain: o.volume,
            levels: [0.; 2],
            #[cfg(test)]
            tones: None,
        }))
    }

    #[cfg(test)]
    pub fn pattern(o: &Options) -> Option<Self> {
        (o.system || o.mic).then_some(Self {
            inputs: [None, None],
            queues: Default::default(),
            frequency: 1,
            gain: o.volume,
            levels: [0.; 2],
            tones: Some(([o.system, o.mic], 0)),
        })
    }

    pub fn start(&self) -> Result<(), String> {
        for endpoint in self.inputs.iter().flatten() {
            unsafe { endpoint.client.Start() }.map_err(|e| format!("音频设备启动失败 · {e}"))?;
        }
        Ok(())
    }

    pub fn pause(&mut self) -> Result<(), String> {
        for endpoint in self.inputs.iter().flatten() {
            unsafe { endpoint.client.Stop().and_then(|_| endpoint.client.Reset()) }
                .map_err(|e| format!("无法暂停音频设备 · {e}"))?;
        }
        self.queues = Default::default();
        self.levels = [0.; 2];
        Ok(())
    }

    pub fn poll(&mut self, elapsed: Duration) -> Result<(), String> {
        #[cfg(test)]
        if let Some((channels, cursor)) = &mut self.tones {
            let end = samples(elapsed);
            for ch in 0..2 {
                if !channels[ch] {
                    continue;
                }
                let hz = [440., 880.][ch];
                let mut pcm = Vec::new();
                for i in *cursor..end {
                    let value = (9000.
                        * (std::f64::consts::TAU * hz * i as f64 / f64::from(AUDIO_HZ)).sin())
                        as i16;
                    pcm.extend_from_slice(&value.to_le_bytes());
                    pcm.extend_from_slice(&value.to_le_bytes());
                }
                self.queues[ch].append(*cursor, (end - *cursor) as usize, Some(&pcm));
            }
            *cursor = end;
            return Ok(());
        }
        let mut counter = 0;
        unsafe { QueryPerformanceCounter(&mut counter) }.map_err(|e| e.to_string())?;
        let qpc = (i128::from(counter) * i128::from(HNS) / i128::from(self.frequency)) as u64;
        for (input, queue) in self.inputs.iter().zip(&mut self.queues) {
            if let Some(input) = input {
                input
                    .read(queue, samples(elapsed), qpc)
                    .map_err(|e| format!("音频采集中断 · {e}"))?;
            }
        }
        Ok(())
    }

    fn mix(&mut self, start: u64, buffer: &mut [i16]) {
        for (offset, frame) in buffer.as_chunks_mut::<2>().0.iter_mut().enumerate() {
            let mut mixed = [0f32; 2];
            for (i, queue) in self.queues.iter_mut().enumerate() {
                let sample = queue.read(start + offset as u64);
                for c in 0..2 {
                    let value = f32::from(sample[c]) * self.gain[i];
                    self.levels[i] = self.levels[i].max(value.abs() / 32768.);
                    mixed[c] += value;
                }
            }
            frame[0] = mixed[0].round() as i16;
            frame[1] = mixed[1].round() as i16;
        }
    }

    pub fn write_until(&mut self, movie: &mut Movie, elapsed: Duration) -> Result<(), String> {
        let target = samples(elapsed);
        let mut buffer = [0i16; 1920];
        while movie.audio_frames < target {
            let n = (target - movie.audio_frames).min(960) as usize;
            self.mix(movie.audio_frames, &mut buffer[..2 * n]);
            movie
                .pcm(&buffer[..2 * n])
                .map_err(|e| format!("音频编码失败 · {e}"))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_mixer_clips_sums_aligns_both_inputs_and_forgets_paused_data() {
        let o = Options {
            system: true,
            mic: true,
            ..Default::default()
        };
        let mut a = Audio::pattern(&o).unwrap();
        let bytes = [0xff, 0x7f, 0, 0x80];
        for q in &mut a.queues {
            q.append(3, 1, Some(&bytes));
        }
        let mut out = [1; 8];
        a.mix(0, &mut out);
        assert_eq!(out, [0, 0, 0, 0, 0, 0, 32767, -32768]);
        a.queues[0].append(4, 1, Some(&bytes));
        a.gain = [0.25, 0.5];
        a.mix(4, &mut out[..2]);
        assert_eq!(out[..2], [8192, -8192]);
        a.queues[0].append(5, CAPACITY + 100, None);
        assert_eq!(a.queues[0].data.len(), CAPACITY);
        a.pause().unwrap();
        assert!(a.queues.iter().all(|q| q.data.is_empty()));
    }
    #[test]
    #[ignore = "Queries WASAPI devices without starting audio capture"]
    fn endpoint_formats() {
        let _platform = crate::recording::mf::Platform::start().unwrap();
        let microphones = microphones().unwrap_or_default();
        eprintln!("Available microphone endpoints {}", microphones.len());
        Endpoint::open(true, None).expect("shared-mode loopback PCM");
        if let Some(mic) = microphones.first() {
            Endpoint::open(false, Some(&mic.id)).expect("selected microphone PCM");
        }
        assert!(Endpoint::open(false, Some("invalid-device-id")).is_err());
    }
}
