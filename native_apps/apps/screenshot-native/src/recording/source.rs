use super::{
    gpu::{self, Device},
    model::{Area, Format, Options},
    screen::{Dib, Pointer, Screen, WindowTarget},
    window::WindowCapture,
};
use windows::{
    core::{Error, Interface, Result as WinResult},
    Win32::Graphics::{
        Direct3D11::*,
        Dxgi::{Common::DXGI_MODE_ROTATION_IDENTITY, *},
    },
};

#[derive(Clone)]
pub enum Target {
    Region {
        screen: Screen,
        area: Area,
    },
    Window(WindowTarget),
    #[cfg(test)]
    Pattern {
        area: Area,
    },
}

pub struct Source {
    pub area: Area,
    pub format: Format,
    pub name: &'static str,
    pub gpu: Option<Surface>,
    dib: Option<Dib>,
    cursor: bool,
}

pub struct Surface {
    pub device: Device,
    pub texture: ID3D11Texture2D,
    input: Input,
    fresh: bool,
}

enum Input {
    Desktop(Desktop),
    Window {
        window: WindowCapture,
    },
    #[cfg(test)]
    Pattern {
        full: ID3D11Texture2D,
        rect: Area,
        index: u32,
    },
}

struct Desktop {
    screen: Screen,
    output: IDXGIOutput1,
    duplication: Option<IDXGIOutputDuplication>,
    region: Area,
    local: Area,
    // The pointer is composed using a tiny GDI-compatible patch. The
    // full desktop and the selection stay on the GPU, even with a cursor.
    cache: ID3D11Texture2D,
    pointer: Option<ID3D11Texture2D>,
    visible: bool,
}

fn display_device(monitor: isize) -> Result<(Device, IDXGIOutput1), String> {
    for adapter in gpu::adapters().map_err(|e| e.to_string())? {
        let mut index = 0;
        while let Ok(output) = unsafe { adapter.EnumOutputs(index) } {
            index += 1;
            let Ok(desc) = (unsafe { output.GetDesc() }) else {
                continue;
            };
            if desc.Monitor.0 as isize == monitor && desc.AttachedToDesktop.as_bool() {
                return Ok((
                    Device::create(&adapter).map_err(|e| e.to_string())?,
                    output.cast().map_err(|e| e.to_string())?,
                ));
            }
        }
    }
    Err("未找到当前显示器的图形设备".into())
}

impl Source {
    #[cfg(test)]
    fn pattern(area: Area, options: &Options) -> Result<Self, String> {
        // A moving system-memory-free input once uploaded. Real monitor source
        // pixels are never read in synthetic benchmarks.
        let format = Format::new(area, options)?;
        let device = gpu::adapters()
            .map_err(|e| e.to_string())?
            .iter()
            .find_map(|adapter| Device::create(adapter).ok())
            .ok_or("no test adapter")?;
        let (width, height) = if area.width < 1280 {
            (3840, 2160)
        } else {
            (2560, 1440)
        };
        let full = device
            .bgra(width, height, false)
            .map_err(|e| e.to_string())?;
        let mut pixels = vec![0xff153049u32; (width * height) as usize];
        let colors = [0xff719cff, 0xff3a7783, 0xffedc266, 0xffaabeea, 0xff677fa1];
        for (i, row) in pixels.chunks_mut(width as usize).enumerate() {
            for (j, p) in row.iter_mut().enumerate() {
                if (4..21).contains(&(i % 80))
                    && (6..86 + ((i / 80 * 11 + j / 204 * 71) % 111)).contains(&(j % 204))
                {
                    *p = colors[(i / 80 * 11 + j / 204) % 5];
                }
            }
        }
        unsafe {
            device
                .context
                .UpdateSubresource(&full, 0, None, pixels.as_ptr().cast(), width * 4, 0);
        }
        let texture = device
            .bgra(format.width, format.height, false)
            .map_err(|e| e.to_string())?;
        let gpu = Some(Surface {
            device,
            texture,
            input: Input::Pattern {
                full,
                rect: area,
                index: 0,
            },
            fresh: false,
        });
        Ok(Self {
            area,
            format,
            name: "synthetic",
            gpu,
            dib: None,
            cursor: false,
        })
    }

    pub fn open(target: Target, options: &Options) -> Result<Self, String> {
        match target {
            Target::Region { screen, area } => {
                screen.check()?;
                let (x, y) = area.within(screen.area)?;
                let format = Format::new(area, options)?;
                let dxgi = (|| -> Result<Surface, String> {
                    let (device, output) = display_device(screen.handle)?;
                    let duplication = unsafe { output.DuplicateOutput(&device.device) }
                        .map_err(|e| e.to_string())?;
                    let desc = unsafe { duplication.GetDesc() };
                    if desc.Rotation != DXGI_MODE_ROTATION_IDENTITY
                        || desc.ModeDesc.Width != screen.area.width
                        || desc.ModeDesc.Height != screen.area.height
                    {
                        return Err("显示器旋转或尺寸需要矩形兼容采集".into());
                    }
                    let cache = device
                        .bgra(format.width, format.height, false)
                        .map_err(|e| e.to_string())?;
                    let texture = if options.cursor {
                        device
                            .bgra(format.width, format.height, false)
                            .map_err(|e| e.to_string())?
                    } else {
                        cache.clone()
                    };
                    let pointer = if options.cursor {
                        Some(device.bgra(256, 256, true).map_err(|e| e.to_string())?)
                    } else {
                        None
                    };
                    let local = Area {
                        x: x as i32,
                        y: y as i32,
                        ..area
                    };
                    let desktop = Desktop {
                        screen,
                        output,
                        duplication: Some(duplication),
                        region: area,
                        local,
                        cache,
                        pointer,
                        visible: true,
                    };
                    Ok(Surface {
                        device,
                        texture,
                        input: Input::Desktop(desktop),
                        fresh: false,
                    })
                })();
                match dxgi {
                    Ok(surface) => Ok(Self {
                        area,
                        format,
                        name: "DXGI",
                        gpu: Some(surface),
                        dib: None,
                        cursor: options.cursor,
                    }),
                    Err(e) => {
                        eprintln!("[recording] DXGI unavailable, using bounded GDI: {e}");
                        Ok(Self {
                            area,
                            format,
                            name: "GDI",
                            gpu: None,
                            dib: Some(Dib::new(area)?),
                            cursor: options.cursor,
                        })
                    }
                }
            }
            Target::Window(target) => {
                let (device, _) = display_device(target.monitor()?)?;
                let window = WindowCapture::new(&device, target, options.cursor)
                    .map_err(|e| format!("窗口录制不可用 · {e}"))?;
                let area = window.area;
                let format = Format::new(area, options)?;
                let texture = device
                    .bgra(format.width, format.height, false)
                    .map_err(|e| e.to_string())?;
                let gpu = Some(Surface {
                    device,
                    texture,
                    input: Input::Window { window },
                    fresh: false,
                });
                Ok(Self {
                    area,
                    format,
                    name: "WGC",
                    gpu,
                    dib: None,
                    cursor: options.cursor,
                })
            }
            #[cfg(test)]
            Target::Pattern { area } => Self::pattern(area, options),
        }
    }

    pub fn refresh(&mut self) -> Result<bool, String> {
        if let Some(s) = &mut self.gpu {
            let updated = match &mut s.input {
                Input::Desktop(desktop) => desktop.refresh(&s.device, &s.texture),
                Input::Window { window } => window.refresh(&s.device, &s.texture),
                #[cfg(test)]
                Input::Pattern { full, rect, index } => {
                    let tick = *index;
                    *index += 1;
                    let moving = Area {
                        y: rect.y + (tick * 4 % 80) as i32,
                        ..*rect
                    };
                    s.device.crop(full, &s.texture, moving).map(|_| true)
                }
            }
            .map_err(|e| format!("采集已中断 · {e}"))?;
            s.fresh |= updated;
            Ok(s.fresh)
        } else {
            Ok(true)
        }
    }

    pub fn pause(&mut self) -> Result<(), String> {
        if let Some(s) = &mut self.gpu {
            s.fresh = false;
            match &mut s.input {
                Input::Desktop(d) => d.duplication = None,
                Input::Window { window } => window.pause(),
                #[cfg(test)]
                Input::Pattern { .. } => {}
            }
        }
        Ok(())
    }

    pub fn resume(&mut self) -> Result<(), String> {
        if let Some(s) = &mut self.gpu {
            match &mut s.input {
                Input::Desktop(d) => {
                    d.screen.check()?;
                    d.duplication = Some(
                        unsafe { d.output.DuplicateOutput(&s.device.device) }
                            .map_err(|e| e.to_string())?,
                    );
                }
                Input::Window { window } => window
                    .restart(&s.device, self.cursor)
                    .map_err(|e| e.to_string())?,
                #[cfg(test)]
                Input::Pattern { .. } => {}
            }
        }
        Ok(())
    }

    pub fn dib_pixels(&mut self) -> Result<&[u8], String> {
        self.dib
            .as_mut()
            .ok_or("录制源不可用")?
            .capture(self.cursor)
    }
}

impl Desktop {
    fn refresh(&mut self, device: &Device, texture: &ID3D11Texture2D) -> WinResult<bool> {
        let duplication = self.duplication.as_ref().ok_or_else(Error::empty)?;
        let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut resource = None;
        let updated = match unsafe { duplication.AcquireNextFrame(0, &mut info, &mut resource) } {
            Ok(()) => {
                // ReleaseFrame also on cast, bounds and device errors.
                let copy = (|| {
                    let source = resource
                        .as_ref()
                        .ok_or_else(Error::empty)?
                        .cast::<ID3D11Texture2D>()?;
                    device.crop(&source, &self.cache, self.local)
                })();
                let release = unsafe { duplication.ReleaseFrame() };
                copy?;
                release?;
                if info.LastMouseUpdateTime != 0 {
                    self.visible = info.PointerPosition.Visible.as_bool();
                }
                true
            }
            Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => false,
            Err(e) => return Err(e),
        };
        if let Some(patch) = &self.pointer {
            unsafe {
                device.context.CopyResource(texture, &self.cache);
            }
            if self.visible {
                if let Some(p) = Pointer::current(self.region) {
                    let x = p.x.max(0) as u32;
                    let y = p.y.max(0) as u32;
                    let right = ((p.x + p.size) as u32).min(self.region.width);
                    let bottom = ((p.y + p.size) as u32).min(self.region.height);
                    if x >= right || y >= bottom {
                        return Ok(updated);
                    }
                    let from = D3D11_BOX {
                        left: x,
                        top: y,
                        right,
                        bottom,
                        front: 0,
                        back: 1,
                    };
                    let to = D3D11_BOX {
                        left: 0,
                        top: 0,
                        right: right - x,
                        bottom: bottom - y,
                        front: 0,
                        back: 1,
                    };
                    unsafe {
                        device.context.CopySubresourceRegion(
                            patch,
                            0,
                            0,
                            0,
                            0,
                            &self.cache,
                            0,
                            Some(&from),
                        );
                        let surface: IDXGISurface1 = patch.cast()?;
                        let dc = surface.GetDC(false)?;
                        p.draw(dc.0, x as i32, y as i32);
                        surface.ReleaseDC(None)?;
                        device.context.CopySubresourceRegion(
                            texture,
                            0,
                            x,
                            y,
                            0,
                            patch,
                            0,
                            Some(&to),
                        );
                    }
                }
            }
        }
        Ok(updated)
    }
}
