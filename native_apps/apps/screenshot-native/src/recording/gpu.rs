//! Only the selection is copied out of an acquired desktop texture. The MF
//! allocator hands back an NV12 texture *after* the MFT releases its sample.
use super::{
    mf,
    model::{Area, Format},
};
use std::{mem::ManuallyDrop, ptr::null_mut};
use windows::{
    core::{Error, Interface, Result},
    Win32::{
        Foundation::{E_FAIL, HMODULE},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_UNKNOWN,
            Direct3D11::*,
            Dxgi::{Common::*, *},
        },
        Media::MediaFoundation::*,
    },
};

pub struct Device {
    pub device: ID3D11Device,
    pub context: ID3D11DeviceContext,
    pub luid: u64,
}

impl Device {
    pub fn create(adapter: &IDXGIAdapter1) -> Result<Self> {
        unsafe {
            let mut device = None;
            let mut context = None;
            D3D11CreateDevice(
                adapter,
                D3D_DRIVER_TYPE_UNKNOWN,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
            let luid = adapter.GetDesc1()?.AdapterLuid;
            let context = context.ok_or_else(Error::empty)?;
            let _ = context
                .cast::<ID3D11Multithread>()?
                .SetMultithreadProtected(true);
            Ok(Self {
                device: device.ok_or_else(Error::empty)?,
                context,
                luid: (luid.HighPart as u64) << 32 | u64::from(luid.LowPart),
            })
        }
    }

    pub fn texture(&self, desc: &D3D11_TEXTURE2D_DESC) -> Result<ID3D11Texture2D> {
        let mut texture = None;
        unsafe {
            self.device
                .CreateTexture2D(desc, None, Some(&mut texture))?;
        }
        texture.ok_or_else(Error::empty)
    }

    pub fn bgra(&self, width: u32, height: u32, gdi: bool) -> Result<ID3D11Texture2D> {
        let desc = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE).0 as u32,
            MiscFlags: if gdi {
                D3D11_RESOURCE_MISC_GDI_COMPATIBLE.0 as u32
            } else {
                0
            },
            ..Default::default()
        };
        let texture = self.texture(&desc)?;
        // Always initialise the whole aligned texture. A one-pixel padding strip
        // must never reveal the neighbouring source pixels or old GPU memory.
        unsafe {
            let mut view = None;
            self.device
                .CreateRenderTargetView(&texture, None, Some(&mut view))?;
            self.context
                .ClearRenderTargetView(&view.ok_or_else(Error::empty)?, &[0., 0., 0., 1.]);
        }
        Ok(texture)
    }

    pub fn crop(&self, src: &ID3D11Texture2D, dst: &ID3D11Texture2D, rect: Area) -> Result<()> {
        let mut from = D3D11_TEXTURE2D_DESC::default();
        let mut to = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            src.GetDesc(&mut from);
            dst.GetDesc(&mut to);
        }
        let bounds = Area {
            x: 0,
            y: 0,
            width: from.Width,
            height: from.Height,
        };
        if rect.within(bounds).is_err()
            || rect.width > to.Width
            || rect.height > to.Height
            || from.Format != to.Format
        {
            return Err(Error::new(E_FAIL, "画面尺寸或格式有变化，请重新框选"));
        }
        let (x, y) = (rect.x as u32, rect.y as u32);
        let source = D3D11_BOX {
            left: x,
            top: y,
            front: 0,
            right: x + rect.width,
            bottom: y + rect.height,
            back: 1,
        };
        unsafe {
            self.context
                .CopySubresourceRegion(dst, 0, 0, 0, 0, src, 0, Some(&source));
        }
        Ok(())
    }
}

pub fn adapters() -> Result<Vec<IDXGIAdapter1>> {
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
        let mut adapters = Vec::new();
        while let Ok(adapter) = factory.EnumAdapters1(adapters.len() as u32) {
            adapters.push(adapter);
        }
        Ok(adapters)
    }
}

pub struct Converter {
    pub manager: IMFDXGIDeviceManager,
    pool: IMFVideoSampleAllocatorEx,
    video: ID3D11VideoDevice,
    context: ID3D11VideoContext,
    processor: ID3D11VideoProcessor,
    formats: ID3D11VideoProcessorEnumerator,
    input: ID3D11VideoProcessorInputView,
}

impl Converter {
    pub fn create(device: &Device, source: &ID3D11Texture2D, format: Format) -> Result<Self> {
        unsafe {
            let mut token = 0;
            let mut manager = None;
            MFCreateDXGIDeviceManager(&mut token, &mut manager)?;
            let manager = manager.ok_or_else(Error::empty)?;
            manager.ResetDevice(&device.device, token)?;
            let mut raw = null_mut();
            MFCreateVideoSampleAllocatorEx(&IMFVideoSampleAllocatorEx::IID, &mut raw)?;
            let pool = IMFVideoSampleAllocatorEx::from_raw(raw);
            pool.SetDirectXManager(&manager)?;
            let attrs = mf::attrs(2)?;
            attrs.SetUINT32(&MF_SA_D3D11_BINDFLAGS, D3D11_BIND_RENDER_TARGET.0 as u32)?;
            attrs.SetUINT32(&MF_SA_BUFFERS_PER_SAMPLE, 1)?;
            pool.InitializeSampleAllocatorEx(3, 10, &attrs, &mf::video_type(format, false)?)?;
            let video: ID3D11VideoDevice = device.device.cast()?;
            let context: ID3D11VideoContext = device.context.cast()?;
            let rate = DXGI_RATIONAL {
                Numerator: format.fps,
                Denominator: 1,
            };
            let desc = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
                InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
                InputFrameRate: rate,
                InputWidth: format.width,
                InputHeight: format.height,
                OutputFrameRate: rate,
                OutputWidth: format.width,
                OutputHeight: format.height,
                Usage: D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
            };
            let formats = video.CreateVideoProcessorEnumerator(&desc)?;
            let processor = video.CreateVideoProcessor(&formats, 0)?;
            context.VideoProcessorSetStreamFrameFormat(
                &processor,
                0,
                D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
            );
            context.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            // Full-range RGB source to studio-range BT.709 NV12.
            context.VideoProcessorSetStreamColorSpace(
                &processor,
                0,
                &D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: 0 },
            );
            context.VideoProcessorSetOutputColorSpace(
                &processor,
                &D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: 1 << 2 },
            );
            let mut input = None;
            let desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
                ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
                ..Default::default()
            };
            video.CreateVideoProcessorInputView(source, &formats, &desc, Some(&mut input))?;
            Ok(Self {
                manager,
                pool,
                video,
                context,
                processor,
                formats,
                input: input.ok_or_else(Error::empty)?,
            })
        }
    }

    pub fn convert(&self, time: (i64, i64)) -> Result<IMFSample> {
        unsafe {
            let sample = self.pool.AllocateSample()?;
            let buffer: IMFDXGIBuffer = sample.GetBufferByIndex(0)?.cast()?;
            let mut raw = null_mut();
            buffer.GetResource(&ID3D11Texture2D::IID, &mut raw)?;
            let texture = ID3D11Texture2D::from_raw(raw);
            let mut view = None;
            let mut desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
                ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
                ..Default::default()
            };
            let mut surface = D3D11_TEXTURE2D_DESC::default();
            texture.GetDesc(&mut surface);
            if surface.ArraySize > 1 {
                desc.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2DARRAY;
                desc.Anonymous.Texture2DArray = D3D11_TEX2D_ARRAY_VPOV {
                    MipSlice: 0,
                    FirstArraySlice: buffer.GetSubresourceIndex()?,
                    ArraySize: 1,
                };
            }
            self.video.CreateVideoProcessorOutputView(
                &texture,
                &self.formats,
                &desc,
                Some(&mut view),
            )?;
            let mut stream = D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: true.into(),
                pInputSurface: ManuallyDrop::new(Some(self.input.clone())),
                ..Default::default()
            };
            let result = self.context.VideoProcessorBlt(
                &self.processor,
                view.as_ref(),
                0,
                std::slice::from_ref(&stream),
            );
            ManuallyDrop::drop(&mut stream.pInputSurface);
            result?;
            sample.SetSampleTime(time.0)?;
            sample.SetSampleDuration(time.1)?;
            Ok(sample)
        }
    }
}

impl Drop for Converter {
    fn drop(&mut self) {
        unsafe {
            let _ = self.pool.UninitializeSampleAllocator();
        }
    }
}
