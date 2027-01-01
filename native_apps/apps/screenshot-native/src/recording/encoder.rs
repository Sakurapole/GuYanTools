//! Explicit H.264 transforms let the UI identify the device which really
//! produced samples. Hardware MFTs are asynchronous and require event credits.
use super::{
    mf,
    model::{Encoder, Format},
};
use std::{
    mem::ManuallyDrop,
    time::{Duration, Instant},
};
use windows::{
    core::{Error, Interface, Result},
    Win32::{
        Foundation::E_FAIL,
        Media::MediaFoundation::*,
        System::{
            Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_INPROC_SERVER},
            Variant::VARIANT,
        },
    },
};

pub struct Candidate {
    pub name: String,
    pub adapter: Option<u64>,
    activation: Option<IMFActivate>,
}

impl Candidate {
    pub fn hardware(&self) -> bool {
        self.activation.is_some()
    }

    pub fn choices(mode: &Encoder, adapter: Option<u64>) -> Vec<Self> {
        let mut result = Vec::new();
        if !matches!(mode, Encoder::Software) {
            result = enumerate(adapter).unwrap_or_default();
            if result.is_empty() && adapter.is_some() {
                result = enumerate(None).unwrap_or_default();
            }
            if let Encoder::Named(name) = mode {
                result.retain(|c| c.name == *name);
            }
        }
        if matches!(mode, Encoder::Auto | Encoder::Software) {
            result.push(Self {
                name: "CPU · H.264".into(),
                adapter: None,
                activation: None,
            });
        }
        result
    }
}

fn enumerate(adapter: Option<u64>) -> Result<Vec<Candidate>> {
    let ty = MFT_REGISTER_TYPE_INFO {
        guidMajorType: MFMediaType_Video,
        guidSubtype: MFVideoFormat_H264,
    };
    let mut activations = std::ptr::null_mut();
    let mut count = 0;
    unsafe {
        let flags = MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER;
        if let Some(id) = adapter {
            let attrs = mf::attrs(1)?;
            attrs.SetBlob(&MFT_ENUM_ADAPTER_LUID, &id.to_le_bytes())?;
            MFTEnum2(
                MFT_CATEGORY_VIDEO_ENCODER,
                flags,
                None,
                Some(&ty),
                &attrs,
                &mut activations,
                &mut count,
            )?;
        } else {
            MFTEnumEx(
                MFT_CATEGORY_VIDEO_ENCODER,
                flags,
                None,
                Some(&ty),
                &mut activations,
                &mut count,
            )?;
        }
        let mut result = Vec::new();
        if !activations.is_null() {
            for entry in std::slice::from_raw_parts_mut(activations, count as usize) {
                let Some(activation) = entry.take() else {
                    continue;
                };
                let mut text = [0u16; 256];
                let mut n = 0;
                let name = if activation
                    .GetString(&MFT_FRIENDLY_NAME_Attribute, &mut text, Some(&mut n))
                    .is_ok()
                {
                    String::from_utf16_lossy(&text[..n as usize])
                } else {
                    "H.264 Hardware MFT".into()
                };
                result.push(Candidate {
                    name,
                    adapter,
                    activation: Some(activation),
                });
            }
            CoTaskMemFree(Some(activations.cast()));
        }
        Ok(result)
    }
}

pub struct VideoEncoder {
    transform: IMFTransform,
    activation: Option<IMFActivate>,
    events: Option<IMFMediaEventGenerator>,
    available: u32,
    drained: bool,
    pub output: IMFMediaType,
}

impl VideoEncoder {
    pub fn open(
        candidate: &Candidate,
        format: Format,
        manager: Option<&IMFDXGIDeviceManager>,
    ) -> Result<Self> {
        unsafe {
            let transform: IMFTransform = match &candidate.activation {
                Some(a) => a.ActivateObject()?,
                None => CoCreateInstance(&CLSID_MSH264EncoderMFT, None, CLSCTX_INPROC_SERVER)?,
            };
            let result = Self::configure(&transform, format, manager);
            match result {
                Ok((events, output)) => Ok(Self {
                    transform,
                    activation: candidate.activation.clone(),
                    events,
                    available: 0,
                    drained: false,
                    output,
                }),
                Err(error) => {
                    if let Some(a) = &candidate.activation {
                        let _ = a.ShutdownObject();
                    }
                    Err(error)
                }
            }
        }
    }

    unsafe fn configure(
        transform: &IMFTransform,
        format: Format,
        manager: Option<&IMFDXGIDeviceManager>,
    ) -> Result<(Option<IMFMediaEventGenerator>, IMFMediaType)> {
        let attrs = transform.GetAttributes()?;
        let events = if attrs.GetUINT32(&MF_TRANSFORM_ASYNC).unwrap_or_default() != 0 {
            attrs.SetUINT32(&MF_TRANSFORM_ASYNC_UNLOCK, 1)?;
            Some(transform.cast()?)
        } else {
            None
        };
        if let Some(manager) = manager {
            if attrs.GetUINT32(&MF_SA_D3D11_AWARE).unwrap_or_default() == 0 {
                return Err(Error::new(E_FAIL, "编码设备不接受 D3D11 纹理"));
            }
            transform.ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, manager.as_raw() as usize)?;
        }
        let _ = attrs.SetUINT32(&MF_LOW_LATENCY, 1);
        if let Ok(codec) = transform.cast::<ICodecAPI>() {
            let _ = codec.SetValue(&CODECAPI_AVLowLatencyMode, &VARIANT::from(true));
            let _ = codec.SetValue(&CODECAPI_AVEncMPVDefaultBPictureCount, &VARIANT::from(0u32));
            let _ = codec.SetValue(&CODECAPI_AVEncMPVGOPSize, &VARIANT::from(format.fps * 2));
        }
        transform.SetOutputType(0, &mf::video_type(format, true)?, 0)?;
        transform.SetInputType(0, &mf::video_type(format, false)?, 0)?;
        transform.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
        transform.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
        let output = transform.GetOutputCurrentType(0)?;
        Ok((events, output))
    }

    unsafe fn take_output(&mut self, out: &mut Vec<IMFSample>) -> Result<bool> {
        let info = self.transform.GetOutputStreamInfo(0)?;
        let sample = if info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 == 0 {
            let s = MFCreateSample()?;
            s.AddBuffer(&MFCreateMemoryBuffer(info.cbSize.max(1))?)?;
            Some(s)
        } else {
            None
        };
        let mut data = MFT_OUTPUT_DATA_BUFFER {
            pSample: ManuallyDrop::new(sample),
            ..Default::default()
        };
        let result = self
            .transform
            .ProcessOutput(0, std::slice::from_mut(&mut data), &mut 0);
        // Both pointers are owned by the caller on return, including error paths.
        let sample = ManuallyDrop::take(&mut data.pSample);
        drop(ManuallyDrop::take(&mut data.pEvents));
        match result {
            Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(false),
            Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                let ty = self.transform.GetOutputAvailableType(0, 0)?;
                self.transform.SetOutputType(0, &ty, 0)?;
                self.output = self.transform.GetOutputCurrentType(0)?;
                return Ok(true);
            }
            Err(e) => return Err(e),
            Ok(()) => {}
        }
        if let Some(sample) = sample {
            if sample.GetTotalLength()? > 0 {
                out.push(sample);
                return Ok(true);
            }
        }
        Ok(false)
    }

    #[allow(non_upper_case_globals)]
    unsafe fn pump(&mut self, out: &mut Vec<IMFSample>) -> Result<()> {
        if let Some(events) = self.events.clone() {
            loop {
                let event = match events.GetEvent(MF_EVENT_FLAG_NO_WAIT) {
                    Ok(event) => event,
                    Err(e) if e.code() == MF_E_NO_EVENTS_AVAILABLE => break,
                    Err(e) => return Err(e),
                };
                event.GetStatus()?.ok()?;
                match MF_EVENT_TYPE(event.GetType()? as i32) {
                    METransformNeedInput => self.available += 1,
                    METransformHaveOutput => {
                        self.take_output(out)?;
                    }
                    METransformDrainComplete => self.drained = true,
                    MEError => return Err(Error::new(E_FAIL, "硬件编码设备异常")),
                    _ => {}
                }
            }
        } else {
            while self.take_output(out)? {}
        }
        Ok(())
    }

    pub fn submit(&mut self, sample: &IMFSample) -> Result<Vec<IMFSample>> {
        let mut out = Vec::new();
        unsafe {
            if self.events.is_some() {
                self.wait(&mut out, |s| s.available > 0)?;
                self.available -= 1;
            }
            self.transform.ProcessInput(0, sample, 0)?;
            self.pump(&mut out)?;
        }
        Ok(out)
    }

    unsafe fn wait(
        &mut self,
        out: &mut Vec<IMFSample>,
        ready: impl Fn(&Self) -> bool,
    ) -> Result<()> {
        let began = Instant::now();
        loop {
            self.pump(out)?;
            if ready(self) {
                return Ok(());
            }
            if began.elapsed() > Duration::from_secs(3) {
                return Err(Error::new(E_FAIL, "等待硬件编码器超时"));
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    pub fn drain(&mut self) -> Result<Vec<IMFSample>> {
        let mut out = Vec::new();
        unsafe {
            self.transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)?;
            self.transform
                .ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0)?;
            self.wait(&mut out, |s| s.events.is_none() || s.drained)?;
            self.transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING, 0)?;
        }
        Ok(out)
    }
}
impl Drop for VideoEncoder {
    fn drop(&mut self) {
        unsafe {
            let _ = self.transform.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0);
            if let Some(a) = &self.activation {
                let _ = a.ShutdownObject();
            }
        }
    }
}
