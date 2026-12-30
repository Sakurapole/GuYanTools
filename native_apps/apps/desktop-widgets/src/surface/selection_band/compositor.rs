//! Only three premultiplied texels are uploaded. Subsequent frames change
//! visual offsets and scales in a single DirectComposition transaction.
use super::{PaintWindow, Rect};
use windows::{
    core::{Error, Interface, Result},
    Win32::{
        Foundation::{HMODULE, HWND, POINT},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE,
            Direct3D11::*,
            DirectComposition::*,
            Dxgi::{
                Common::{DXGI_ALPHA_MODE_PREMULTIPLIED, DXGI_FORMAT_B8G8R8A8_UNORM},
                IDXGIDevice,
            },
        },
    },
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    SetWindowPos, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_SHOWWINDOW,
};

struct Quad {
    visual: IDCompositionVisual,
    scale: IDCompositionScaleTransform,
    area: Option<Rect>,
}

impl Quad {
    unsafe fn new(
        device: &IDCompositionDevice,
        parent: &IDCompositionVisual,
        color: &IDCompositionSurface,
    ) -> Result<Self> {
        let visual = device.CreateVisual()?;
        visual
            .SetBitmapInterpolationMode(DCOMPOSITION_BITMAP_INTERPOLATION_MODE_NEAREST_NEIGHBOR)?;
        visual.SetBorderMode(DCOMPOSITION_BORDER_MODE_HARD)?;
        visual.SetContent(color)?;
        let scale = device.CreateScaleTransform()?;
        visual.SetTransform(&scale)?;
        parent.AddVisual(&visual, true, None)?;
        Ok(Self {
            visual,
            scale,
            area: None,
        })
    }

    unsafe fn place(&mut self, rect: Rect, canvas: Rect) -> Result<()> {
        if self.area == Some(rect) {
            return Ok(());
        }
        self.visual.SetOffsetX2((rect.x - canvas.x) as f32)?;
        self.visual.SetOffsetY2((rect.y - canvas.y) as f32)?;
        self.scale.SetScaleX2(rect.w as f32)?;
        self.scale.SetScaleY2(rect.h as f32)?;
        self.area = Some(rect);
        Ok(())
    }
}

unsafe fn color(
    device: &IDCompositionDevice,
    ctx: &ID3D11DeviceContext,
    pixel: [u8; 4],
) -> Result<IDCompositionSurface> {
    let surface = device.CreateSurface(
        1,
        1,
        DXGI_FORMAT_B8G8R8A8_UNORM,
        DXGI_ALPHA_MODE_PREMULTIPLIED,
    )?;
    let mut offset = POINT::default();
    let texture: ID3D11Texture2D = surface.BeginDraw(None, &mut offset)?;
    // DirectComposition may return a subregion of a larger texture atlas.
    let x = offset.x as u32;
    let y = offset.y as u32;
    let area = D3D11_BOX {
        left: x,
        top: y,
        right: x + 1,
        bottom: y + 1,
        front: 0,
        back: 1,
    };
    ctx.UpdateSubresource(&texture, 0, Some(&area), pixel.as_ptr().cast(), 4, 4);
    drop(texture);
    surface.EndDraw()?;
    Ok(surface)
}

pub(super) type Graphics = (ID3D11Device, ID3D11DeviceContext);

pub(super) fn graphics() -> Option<Graphics> {
    let mut graphics = None;
    let mut context = None;
    unsafe {
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut graphics),
            None,
            Some(&mut context),
        )
        .ok()?;
    }
    Some((graphics?, context?))
}

pub(super) struct Scene {
    canvas: Rect,
    device: IDCompositionDevice,
    _target: IDCompositionTarget,
    root: IDCompositionVisual,
    selection: IDCompositionSurface,
    band: Vec<Quad>,
    cells: Vec<Quad>,
    _popup: PaintWindow,
}

impl Scene {
    pub(super) fn new(
        anchor: windows_sys::Win32::Foundation::HWND,
        canvas: Rect,
        graphics: Graphics,
    ) -> Option<Self> {
        unsafe { Self::create(anchor, canvas, graphics).ok() }
    }

    unsafe fn create(
        anchor: windows_sys::Win32::Foundation::HWND,
        canvas: Rect,
        (graphics, ctx): Graphics,
    ) -> Result<Self> {
        let dxgi: IDXGIDevice = graphics.cast()?;
        let device: IDCompositionDevice = DCompositionCreateDevice(&dxgi)?;
        let popup = PaintWindow::composition(anchor).ok_or_else(Error::from_thread)?;
        let target = device.CreateTargetForHwnd(HWND(popup.0), true)?;
        let root = device.CreateVisual()?;
        target.SetRoot(&root)?;
        let fill = color(&device, &ctx, [38, 23, 8, 38])?;
        let edge = color(&device, &ctx, [184, 125, 71, 184])?;
        let selection = color(&device, &ctx, super::selection_pixel())?;
        let mut band = Vec::with_capacity(5);
        for surface in [&fill, &edge, &edge, &edge, &edge] {
            let mut quad = Quad::new(&device, &root, surface)?;
            quad.place(Rect::default(), canvas)?;
            band.push(quad);
        }
        device.Commit()?;
        if SetWindowPos(
            popup.0,
            anchor,
            canvas.x,
            canvas.y,
            canvas.w,
            canvas.h,
            SWP_SHOWWINDOW | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        ) == 0
        {
            return Err(Error::from_thread());
        }
        Ok(Self {
            canvas,
            device,
            _target: target,
            root,
            selection,
            band,
            cells: Vec::new(),
            _popup: popup,
        })
    }

    pub(super) fn update(&mut self, rect: Option<Rect>, cells: &[Rect]) -> Result<()> {
        unsafe {
            // A hidden quad has zero extent. Retain allocated visuals for the
            // user's next selection and update only changed transforms.
            let mut edges = [Rect::default(); 5];
            if let Some(r) = rect {
                edges = [
                    r,
                    Rect { h: 1, ..r },
                    Rect {
                        h: 1,
                        y: r.y + r.h - 1,
                        ..r
                    },
                    Rect { w: 1, ..r },
                    Rect {
                        w: 1,
                        x: r.x + r.w - 1,
                        ..r
                    },
                ];
            }
            for (quad, area) in self.band.iter_mut().zip(edges) {
                quad.place(area, self.canvas)?;
            }
            while self.cells.len() < cells.len() {
                self.cells
                    .push(Quad::new(&self.device, &self.root, &self.selection)?);
            }
            for (i, quad) in self.cells.iter_mut().enumerate() {
                quad.place(cells.get(i).copied().unwrap_or_default(), self.canvas)?;
            }
            self.device.Commit()?;
            if !self.device.CheckDeviceState()?.as_bool() {
                return Err(Error::empty());
            }
            Ok(())
        }
    }
}
