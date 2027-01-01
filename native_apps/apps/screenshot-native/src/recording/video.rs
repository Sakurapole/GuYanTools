use super::{
    encoder::{Candidate, VideoEncoder},
    gpu::Converter,
    mf::{self, Movie},
    model::{Area, Encoder, Format, Options},
    source::{Source, Surface, Target},
};
use windows::{
    core::{Error, Result as WinResult},
    Win32::{Foundation::E_FAIL, Graphics::Direct3D11::*, Media::MediaFoundation::*},
};

/// Limited-range BT.709. Replicate only the edge inside the selection. This
/// path covers GDI and devices which cannot exchange D3D11 samples.
fn nv12(src: &[u8], pitch: usize, area: Area, f: Format, dst: &mut [u8]) {
    let w = f.width as usize;
    let h = f.height as usize;
    let (luma, chroma) = dst.split_at_mut(w * h);
    for y in (0..h).step_by(2) {
        for x in (0..w).step_by(2) {
            let mut rgb = [0i32; 3];
            for dy in 0..2 {
                let row = (y + dy).min(area.height as usize - 1) * pitch;
                for dx in 0..2 {
                    let pos = row + (x + dx).min(area.width as usize - 1) * 4;
                    let (b, g, r) = (
                        i32::from(src[pos]),
                        i32::from(src[pos + 1]),
                        i32::from(src[pos + 2]),
                    );
                    luma[(y + dy) * w + x + dx] =
                        (((47 * r + 157 * g + 16 * b + 128) >> 8) + 16).min(235) as u8;
                    rgb[0] += r;
                    rgb[1] += g;
                    rgb[2] += b;
                }
            }
            let [r, g, b] = rgb;
            let i = y / 2 * w + x;
            chroma[i] = (((-26 * r - 87 * g + 113 * b + 512) >> 10) + 128).clamp(16, 240) as u8;
            chroma[i + 1] = (((112 * r - 102 * g - 10 * b + 512) >> 10) + 128).clamp(16, 240) as u8;
        }
    }
}

struct Readback {
    staging: Option<ID3D11Texture2D>,
    bytes: Vec<u8>,
}

impl Readback {
    fn new(source: &Source) -> WinResult<Self> {
        let f = source.format;
        let staging = source
            .gpu
            .as_ref()
            .map(|s| {
                let mut desc = D3D11_TEXTURE2D_DESC::default();
                unsafe {
                    s.texture.GetDesc(&mut desc);
                }
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.MiscFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                s.device.texture(&desc)
            })
            .transpose()?;
        Ok(Self {
            staging,
            bytes: vec![128; f.width as usize * f.height as usize * 3 / 2],
        })
    }

    fn read(&mut self, source: &mut Source) -> Result<(), String> {
        let area = source.area;
        let f = source.format;
        if let (Some(gpu), Some(staging)) = (&source.gpu, &self.staging) {
            let context = &gpu.device.context;
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            unsafe {
                context.CopyResource(staging, &gpu.texture);
                context
                    .Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                    .map_err(|e| e.to_string())?;
                let pitch = mapped.RowPitch as usize;
                let src = std::slice::from_raw_parts(
                    mapped.pData.cast::<u8>(),
                    pitch * f.height as usize,
                );
                nv12(src, pitch, area, f, &mut self.bytes);
                context.Unmap(staging, 0);
            }
        } else {
            nv12(
                source.dib_pixels()?,
                area.width as usize * 4,
                area,
                f,
                &mut self.bytes,
            );
        }
        Ok(())
    }
}

#[cfg(test)]
pub(super) fn test_luma(source: &mut Source) -> Vec<u8> {
    let mut surface = Readback::new(source).unwrap();
    surface.read(source).unwrap();
    surface
        .bytes
        .truncate((source.format.width * source.format.height) as usize);
    surface.bytes
}

enum Input {
    Gpu(Converter),
    Memory(Readback),
}
impl Input {
    fn sample(&self, time: (i64, i64)) -> WinResult<IMFSample> {
        match self {
            Self::Gpu(converter) => converter.convert(time),
            Self::Memory(memory) => mf::sample(&memory.bytes, time),
        }
    }
    fn manager(&self) -> Option<&IMFDXGIDeviceManager> {
        match self {
            Self::Gpu(converter) => Some(&converter.manager),
            Self::Memory(_) => None,
        }
    }
}

/// Some drivers enumerate MFTs that fail only on the first media sample.
/// Probe the exact format and transport with a blank surface before opening
/// the user's file, then start a fresh transform so the probe is never saved.
fn tested_encoder(c: &Candidate, f: Format, input: &Input) -> WinResult<VideoEncoder> {
    {
        let mut test = VideoEncoder::open(c, f, input.manager())?;
        let mut produced = false;
        for i in 0..4 {
            let sample = input.sample(f.frame_time(i))?;
            if !test.submit(&sample)?.is_empty() {
                produced = true;
                break;
            }
        }
        if test.drain()?.is_empty() && !produced {
            return Err(Error::new(E_FAIL, "编码器未输出测试帧"));
        }
    }
    VideoEncoder::open(c, f, input.manager())
}

fn select(input: &Input, candidates: Vec<Candidate>, f: Format) -> Option<(String, VideoEncoder)> {
    for candidate in candidates {
        match tested_encoder(&candidate, f, input) {
            Ok(encoder) => return Some((candidate.name, encoder)),
            Err(e) => eprintln!(
                "[recording] H.264 {} unavailable ({:?}): {e}",
                candidate.name, candidate.adapter
            ),
        }
    }
    None
}

pub struct Video {
    pub name: String,
    pub capture: &'static str,
    pub format: Format,
    pub encoder: VideoEncoder,
    input: Input,
    source: Source,
}

impl Video {
    pub fn open(target: Target, options: &Options) -> Result<Self, String> {
        let source = Source::open(target, options)?;
        let format = source.format;
        let capture = source.name;
        if options.encoder != Encoder::Software {
            if let Some(Surface {
                device, texture, ..
            }) = &source.gpu
            {
                let converter = Converter::create(device, texture, format)
                    .inspect_err(|e| eprintln!("[recording] D3D11 conversion unavailable: {e}"));
                if let Ok(converter) = converter {
                    let input = Input::Gpu(converter);
                    let hardware = Candidate::choices(&options.encoder, Some(device.luid))
                        .into_iter()
                        .filter(Candidate::hardware)
                        .collect();
                    if let Some((name, encoder)) = select(&input, hardware, format) {
                        return Ok(Self {
                            name,
                            capture,
                            format,
                            encoder,
                            input,
                            source,
                        });
                    }
                }
            }
        }
        let input = Input::Memory(Readback::new(&source).map_err(|e| e.to_string())?);
        let (name, encoder) = select(&input, Candidate::choices(&options.encoder, None), format)
            .ok_or_else(|| {
                match options.encoder {
                    Encoder::Hardware | Encoder::Named(_) => "硬件编码不可用，请选择自动或软件编码",
                    _ => "此尺寸无法编码，请缩小选区或降低帧率",
                }
                .to_string()
            })?;
        Ok(Self {
            name,
            capture,
            format,
            encoder,
            input,
            source,
        })
    }

    pub fn gpu(&self) -> bool {
        matches!(self.input, Input::Gpu(_))
    }
    pub fn pause(&mut self) -> Result<(), String> {
        self.source.pause()
    }
    pub fn resume(&mut self) -> Result<(), String> {
        self.source.resume()
    }
    pub fn refresh(&mut self) -> Result<bool, String> {
        self.source.refresh()
    }

    pub fn write(&mut self, movie: &mut Movie, frame: u64) -> Result<(), String> {
        if let Input::Memory(memory) = &mut self.input {
            memory.read(&mut self.source)?;
        }
        let sample = self
            .input
            .sample(self.format.frame_time(frame))
            .map_err(|e| format!("视频帧转换失败 · {e}"))?;
        for out in self
            .encoder
            .submit(&sample)
            .map_err(|e| format!("视频编码中断 · {e}"))?
        {
            movie
                .video(&out, self.format)
                .map_err(|e| format!("视频写入失败 · {e}"))?;
        }
        Ok(())
    }

    pub fn end(&mut self, movie: &mut Movie) -> WinResult<()> {
        for out in self.encoder.drain()? {
            movie.video(&out, self.format)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn conversion_never_reads_unselected_padding() {
        let area = Area {
            x: 0,
            y: 0,
            width: 3,
            height: 3,
        };
        let f = Format::new(area, &Options::default()).unwrap();
        let mut data = vec![0; 3 * 16];
        for row in data.as_chunks_mut::<16>().0 {
            row[..12].fill(255);
            row[12..].fill(0);
        }
        let mut out = vec![0; 16 * 16 * 3 / 2];
        nv12(&data, 16, area, f, &mut out);
        assert!(out[..256].iter().all(|v| *v == 235));
        assert!(out[256..].iter().all(|v| *v == 128));
    }
}
