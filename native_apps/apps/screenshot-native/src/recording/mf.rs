//! Media Foundation resources live on the recorder's MTA thread.
use super::model::{Format, AUDIO_HZ, HNS};
use std::{path::Path, time::Duration};
use windows::core::{Error, Result, HSTRING};
use windows::Win32::{
    Media::MediaFoundation::*,
    System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};

pub struct Platform;

impl Platform {
    pub fn start() -> Result<Self> {
        unsafe {
            RoInitialize(RO_INIT_MULTITHREADED)?;
            if let Err(e) = MFStartup(MF_VERSION, MFSTARTUP_FULL) {
                RoUninitialize();
                return Err(e);
            }
        }
        Ok(Self)
    }
}
impl Drop for Platform {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
            RoUninitialize();
        }
    }
}

pub fn attrs(n: u32) -> Result<IMFAttributes> {
    let mut attributes = None;
    unsafe {
        MFCreateAttributes(&mut attributes, n)?;
    }
    attributes.ok_or_else(Error::empty)
}

pub fn video_type(format: Format, compressed: bool) -> Result<IMFMediaType> {
    unsafe {
        let ty = MFCreateMediaType()?;
        ty.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        ty.SetGUID(
            &MF_MT_SUBTYPE,
            if compressed {
                &MFVideoFormat_H264
            } else {
                &MFVideoFormat_NV12
            },
        )?;
        ty.SetUINT64(
            &MF_MT_FRAME_SIZE,
            (u64::from(format.width) << 32) | u64::from(format.height),
        )?;
        ty.SetUINT64(&MF_MT_FRAME_RATE, (u64::from(format.fps) << 32) | 1)?;
        ty.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, (1 << 32) | 1)?;
        ty.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        ty.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
        ty.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
        if compressed {
            ty.SetUINT32(&MF_MT_AVG_BITRATE, format.bitrate)?;
            ty.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_Main.0 as u32)?;
        } else {
            ty.SetUINT32(&MF_MT_DEFAULT_STRIDE, format.width)?;
            ty.SetUINT32(&MF_MT_FIXED_SIZE_SAMPLES, 1)?;
            ty.SetUINT32(&MF_MT_ALL_SAMPLES_INDEPENDENT, 1)?;
            ty.SetUINT32(&MF_MT_SAMPLE_SIZE, format.width * format.height * 3 / 2)?;
        }
        Ok(ty)
    }
}

fn audio_type(kbps: Option<u32>) -> Result<IMFMediaType> {
    unsafe {
        let ty = MFCreateMediaType()?;
        ty.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        ty.SetGUID(
            &MF_MT_SUBTYPE,
            if kbps.is_some() {
                &MFAudioFormat_AAC
            } else {
                &MFAudioFormat_PCM
            },
        )?;
        ty.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
        ty.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, AUDIO_HZ)?;
        ty.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        if let Some(rate) = kbps {
            ty.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, rate * 125)?;
            ty.SetUINT32(&MF_MT_AAC_PAYLOAD_TYPE, 0)?;
            ty.SetUINT32(&MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION, 0x29)?;
        } else {
            ty.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4)?;
            ty.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, AUDIO_HZ * 4)?;
            ty.SetUINT32(&MF_MT_ALL_SAMPLES_INDEPENDENT, 1)?;
        }
        Ok(ty)
    }
}

pub fn sample(bytes: &[u8], time: (i64, i64)) -> Result<IMFSample> {
    let size = u32::try_from(bytes.len()).map_err(|_| Error::empty())?;
    unsafe {
        let buffer = MFCreateMemoryBuffer(size)?;
        let mut dst = std::ptr::null_mut();
        buffer.Lock(&mut dst, None, None)?;
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), dst, bytes.len());
        buffer.Unlock()?;
        buffer.SetCurrentLength(size)?;
        let s = MFCreateSample()?;
        s.AddBuffer(&buffer)?;
        s.SetSampleTime(time.0)?;
        s.SetSampleDuration(time.1)?;
        Ok(s)
    }
}

/// Compressed H.264 is passed through unchanged. The writer adds the system AAC
/// encoder only when a source was requested. A fragmented sink commits complete
/// movie fragments progressively, including before Finalize.
pub struct Movie {
    writer: IMFSinkWriter,
    sink: IMFMediaSink,
    file: IMFByteStream,
    pub video_frames: u64,
    pub audio_frames: u64,
    pub duration: Duration,
}

impl Movie {
    pub fn create(path: &Path, video: &IMFMediaType, format: Format) -> Result<Self> {
        unsafe {
            let file = MFCreateFile(
                MF_ACCESSMODE_READWRITE,
                MF_OPENMODE_FAIL_IF_EXIST,
                MF_FILEFLAGS_NONE,
                &HSTRING::from(path.as_os_str()),
            )?;
            Self::initialize(file, video, format).inspect_err(|_| {
                // We own this newly-created file, never an existing recording.
                let _ = std::fs::remove_file(path);
            })
        }
    }

    fn initialize(file: IMFByteStream, video: &IMFMediaType, format: Format) -> Result<Self> {
        unsafe {
            let audio = format
                .audio_kbps
                .map(|rate| audio_type(Some(rate)))
                .transpose()?;
            let sink = MFCreateFMPEG4MediaSink(&file, video, audio.as_ref())?;
            let result = (|| {
                let writer = MFCreateSinkWriterFromMediaSink(&sink, None)?;
                writer.SetInputMediaType(0, video, None)?;
                if audio.is_some() {
                    writer.SetInputMediaType(1, &audio_type(None)?, None)?;
                }
                writer.BeginWriting()?;
                Ok(writer)
            })();
            match result {
                Ok(writer) => Ok(Self {
                    writer,
                    sink,
                    file,
                    video_frames: 0,
                    audio_frames: 0,
                    duration: Duration::ZERO,
                }),
                Err(e) => {
                    let _ = sink.Shutdown();
                    let _ = file.Close();
                    Err(e)
                }
            }
        }
    }

    pub fn video(&mut self, sample: &IMFSample, format: Format) -> Result<()> {
        unsafe {
            let pts = sample.GetSampleTime()?;
            let dur = sample.GetSampleDuration().unwrap_or_default();
            let duration = if dur <= 0 {
                format.frame_time(self.video_frames).1
            } else {
                dur
            };
            if dur <= 0 {
                sample.SetSampleDuration(duration)?;
            }
            self.writer.WriteSample(0, sample)?;
            self.video_frames += 1;
            self.duration = self
                .duration
                .max(Duration::from_nanos((pts + duration).max(0) as u64 * 100));
            Ok(())
        }
    }

    pub fn pcm(&mut self, stereo: &[i16]) -> Result<()> {
        if stereo.is_empty() {
            return Ok(());
        }
        let frames = (stereo.len() / 2) as u64;
        let tick = |n: u64| (n * HNS / u64::from(AUDIO_HZ)) as i64;
        let time = tick(self.audio_frames);
        unsafe {
            let bytes =
                std::slice::from_raw_parts(stereo.as_ptr().cast(), std::mem::size_of_val(stereo));
            let audio = sample(bytes, (time, tick(self.audio_frames + frames) - time))?;
            self.writer.WriteSample(1, &audio)?;
        }
        self.audio_frames += frames;
        Ok(())
    }

    pub fn bytes(&self) -> u64 {
        unsafe { self.file.GetLength().unwrap_or_default() }
    }
    pub fn finish(&self) -> Result<()> {
        unsafe {
            self.writer
                .Finalize()
                .map_err(|e| Error::new(e.code(), format!("MP4 Finalize: {e}")))
        }
    }
}

impl Drop for Movie {
    fn drop(&mut self) {
        unsafe {
            let _ = self.sink.Shutdown();
            let _ = self.file.Close();
        }
    }
}
