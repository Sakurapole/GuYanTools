//! An explicitly selected HWND is captured as a window. Never replace that
//! source with the monitor if it disappears or if WGC is unavailable.
use super::{gpu::Device, model::Area, screen::WindowTarget};
use windows::{
    core::{factory, Error, Interface, Result},
    Graphics::{
        Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession},
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
    },
    Win32::{
        Foundation::{E_FAIL, E_POINTER, HWND},
        Graphics::{Direct3D11::ID3D11Texture2D, Dxgi::IDXGIDevice},
        System::WinRT::{
            Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
            Graphics::Capture::IGraphicsCaptureItemInterop,
        },
    },
};

pub struct WindowCapture {
    target: WindowTarget,
    item: GraphicsCaptureItem,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    pub area: Area,
}

impl WindowCapture {
    pub fn new(device: &Device, target: WindowTarget, cursor: bool) -> Result<Self> {
        if !GraphicsCaptureSession::IsSupported()? {
            return Err(Error::new(E_FAIL, "此设备不支持窗口录制"));
        }
        target.monitor().map_err(|e| Error::new(E_FAIL, e))?;
        let interop: IGraphicsCaptureItemInterop =
            factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
        let item: GraphicsCaptureItem =
            unsafe { interop.CreateForWindow(HWND(target.handle as _))? };
        let size = item.Size()?;
        if !(1..=16384).contains(&size.Width) || !(1..=16384).contains(&size.Height) {
            return Err(Error::new(E_FAIL, "所选窗口无法录制"));
        }
        let dxgi: IDXGIDevice = device.device.cast()?;
        let winrt: IDirect3DDevice =
            unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)? }.cast()?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &winrt,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            size,
        )?;
        let session = pool.CreateCaptureSession(&item)?;
        let area = Area {
            x: 0,
            y: 0,
            width: size.Width as u32,
            height: size.Height as u32,
        };
        let capture = Self {
            target,
            item,
            pool,
            session,
            area,
        };
        if let Err(e) = capture.session.SetIsCursorCaptureEnabled(cursor) {
            if !cursor {
                return Err(e);
            }
        }
        capture.session.StartCapture()?;
        Ok(capture)
    }

    pub fn pause(&self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }

    pub fn restart(&mut self, device: &Device, cursor: bool) -> Result<()> {
        let fresh = Self::new(device, self.target.clone(), cursor)?;
        if self.area != fresh.area {
            return Err(Error::new(E_FAIL, "窗口尺寸已更改，请重新选择"));
        }
        *self = fresh;
        Ok(())
    }

    pub fn refresh(&self, device: &Device, dst: &ID3D11Texture2D) -> Result<bool> {
        self.target.monitor().map_err(|e| Error::new(E_FAIL, e))?;
        let mut updated = false;
        // Pull at most the pool's two buffers. No polling loop can starve stop.
        for _ in 0..2 {
            let frame = match self.pool.TryGetNextFrame() {
                Ok(frame) => frame,
                Err(e) if e.code() == E_POINTER || e.code().is_ok() => break,
                Err(e) => return Err(e),
            };
            let copy = (|| {
                let size = frame.ContentSize()?;
                if size != self.item.Size()?
                    || size.Width as u32 != self.area.width
                    || size.Height as u32 != self.area.height
                {
                    return Err(Error::new(E_FAIL, "窗口尺寸已更改，请重新选择"));
                }
                let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
                let texture = unsafe { access.GetInterface::<ID3D11Texture2D>()? };
                device.crop(&texture, dst, self.area)
            })();
            let _ = frame.Close();
            copy?;
            updated = true;
        }
        Ok(updated)
    }
}

impl Drop for WindowCapture {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}
