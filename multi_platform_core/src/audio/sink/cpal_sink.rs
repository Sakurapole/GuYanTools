use super::{AudioSink, Render};
use crate::audio::{AudioDeviceInfo, AudioErrorCode, AudioResult};
use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    Device, FromSample, SampleFormat, SizedSample, Stream, StreamConfig,
};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

const LOST: AudioErrorCode = AudioErrorCode::PlaybackOutputLost;

#[derive(Default)]
pub struct CpalAudioSink {
    stream: Option<Stream>,
    default_id: Option<String>,
    check_at: Option<Instant>,
}

fn default_id(host: &cpal::Host) -> Option<String> {
    Some(host.default_output_device()?.id().ok()?.to_string())
}

fn select(id: Option<&str>) -> AudioResult<Device> {
    let host = cpal::default_host();
    if let Some(id) = id {
        host.output_devices()
            .map_err(|_| LOST)?
            .find(|d| d.id().is_ok_and(|key| key.to_string() == id))
            .ok_or(LOST)
    } else {
        host.default_output_device().ok_or(LOST)
    }
}

impl AudioSink for CpalAudioSink {
    fn devices(&self) -> AudioResult<Vec<AudioDeviceInfo>> {
        let host = cpal::default_host();
        let default = default_id(&host);
        Ok(host
            .output_devices()
            .map_err(|_| LOST)?
            .filter_map(|device| {
                let id = device.id().ok()?.to_string();
                let name = device.description().ok()?.name().to_owned();
                let sample_rate = device.default_output_config().ok().map(|c| c.sample_rate());
                Some(AudioDeviceInfo {
                    is_default: default.as_ref() == Some(&id),
                    id,
                    name,
                    sample_rate,
                })
            })
            .collect())
    }

    fn sample_rate(&mut self, id: Option<&str>) -> AudioResult<u32> {
        Ok(select(id)?
            .default_output_config()
            .map_err(|_| LOST)?
            .sample_rate())
    }

    fn start(&mut self, id: Option<&str>, render: Render) -> AudioResult<()> {
        let device = select(id)?;
        let supported = device.default_output_config().map_err(|_| LOST)?;
        let config = supported.config();
        if config.channels == 0 {
            return Err(LOST);
        }
        let stream = match supported.sample_format() {
            SampleFormat::F32 => build::<f32>(&device, config, render),
            SampleFormat::F64 => build::<f64>(&device, config, render),
            SampleFormat::I8 => build::<i8>(&device, config, render),
            SampleFormat::I16 => build::<i16>(&device, config, render),
            SampleFormat::I24 => build::<cpal::I24>(&device, config, render),
            SampleFormat::I32 => build::<i32>(&device, config, render),
            SampleFormat::I64 => build::<i64>(&device, config, render),
            SampleFormat::U8 => build::<u8>(&device, config, render),
            SampleFormat::U16 => build::<u16>(&device, config, render),
            SampleFormat::U24 => build::<cpal::U24>(&device, config, render),
            SampleFormat::U32 => build::<u32>(&device, config, render),
            SampleFormat::U64 => build::<u64>(&device, config, render),
            _ => Err(LOST),
        }?;
        stream.play().map_err(|_| LOST)?;
        self.stream = Some(stream);
        self.default_id = default_id(&cpal::default_host());
        self.check_at = Some(Instant::now());
        Ok(())
    }

    fn stop(&mut self) {
        self.stream = None;
        self.check_at = None;
    }

    fn device_changed(&mut self) -> bool {
        if self
            .check_at
            .is_some_and(|t| t.elapsed() >= Duration::from_millis(500))
        {
            self.check_at = Some(Instant::now());
            let current = default_id(&cpal::default_host());
            if current != self.default_id {
                self.default_id = current;
                return true;
            }
        }
        false
    }
}

fn build<T: SizedSample + FromSample<f32>>(
    device: &Device,
    config: StreamConfig,
    mut render: Render,
) -> AudioResult<Stream> {
    let channels = config.channels as usize;
    let signals = render.signals.clone();
    device
        .build_output_stream::<T, _, _>(
            config,
            move |output, _| {
                for samples in output.chunks_mut(channels) {
                    let [left, right] = render.next_frame();
                    if channels == 1 {
                        samples[0] = T::from_sample((left + right) * 0.5);
                    } else {
                        for (index, sample) in samples.iter_mut().enumerate() {
                            *sample = T::from_sample(match index {
                                0 => left,
                                1 => right,
                                _ => 0.,
                            });
                        }
                    }
                }
            },
            move |_| signals.device_error.store(true, Ordering::Release),
            None,
        )
        .map_err(|_| LOST)
}
