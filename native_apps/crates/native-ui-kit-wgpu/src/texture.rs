use crate::{Color, Rect};
use wgpu::util::DeviceExt;

/// An uploaded RGBA image. The bind group keeps its view and backing texture alive.
pub struct GpuTexture(wgpu::BindGroup);

/// Composites cached textures into a surface or an off-screen attachment in painter's order.
pub struct TexturePainter {
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline: wgpu::RenderPipeline,
    sampler: wgpu::Sampler,
    srgb: bool,
}

impl TexturePainter {
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue, format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("kit textured quad"),
            source: wgpu::ShaderSource::Wgsl(include_str!("texture.wgsl").into()),
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("kit texture layers"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: 16,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &wgpu::vertex_attr_array![0 => Float32x4],
                })],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleStrip,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        Self {
            device: device.clone(),
            queue: queue.clone(),
            pipeline,
            sampler,
            srgb: format.is_srgb(),
        }
    }

    pub fn upload(&self, width: u32, height: u32, rgba: &[u8]) -> Result<GpuTexture, &'static str> {
        let max = self.device.limits().max_texture_dimension_2d;
        if width == 0
            || height == 0
            || width > max
            || height > max
            || u64::from(width) * u64::from(height) * 4 != rgba.len() as u64
        {
            return Err("invalid RGBA texture size");
        }
        let size = wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        };
        let texture = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("kit RGBA layer"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: if self.srgb {
                wgpu::TextureFormat::Rgba8UnormSrgb
            } else {
                wgpu::TextureFormat::Rgba8Unorm
            },
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        self.queue.write_texture(
            texture.as_image_copy(),
            rgba,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 4),
                rows_per_image: None,
            },
            size,
        );
        let view = texture.create_view(&Default::default());
        Ok(GpuTexture(self.device.create_bind_group(
            &wgpu::BindGroupDescriptor {
                label: Some("kit layer"),
                layout: &self.pipeline.get_bind_group_layout(0),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                ],
            },
        )))
    }

    pub fn draw(&self, target: &wgpu::Texture, clear: Color, layers: &[(&GpuTexture, Rect)]) {
        let sx = 2. / target.width() as f32;
        let sy = -2. / target.height() as f32;
        let bounds: Vec<_> = layers
            .iter()
            .map(|(_, r)| [sx * r.x - 1., sy * r.y + 1., sx * r.width, sy * r.height])
            .collect();
        let view = target.create_view(&Default::default());
        let mut encoder = self.device.create_command_encoder(&Default::default());
        let channel = |v: f32| {
            let v = f64::from(v);
            if !self.srgb {
                v
            } else if v <= 0.04045 {
                v / 12.92
            } else {
                ((v + 0.055) / 1.055).powf(2.4)
            }
        };
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("kit compose"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: channel(clear.0),
                            g: channel(clear.1),
                            b: channel(clear.2),
                            a: clear.3.into(),
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            if !layers.is_empty() {
                let instances = self
                    .device
                    .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("kit quad bounds"),
                        contents: bytemuck::cast_slice(&bounds),
                        usage: wgpu::BufferUsages::VERTEX,
                    });
                pass.set_pipeline(&self.pipeline);
                pass.set_vertex_buffer(0, instances.slice(..));
                for (index, (texture, _)) in layers.iter().enumerate() {
                    let i = index as u32;
                    pass.set_bind_group(0, &texture.0, &[]);
                    pass.draw(0..4, i..i + 1);
                }
            }
        }
        self.queue.submit([encoder.finish()]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn uploaded_texels_survive_translation_and_alpha_blending() {
        let Ok(renderer) = crate::WgpuRenderer::new() else {
            eprintln!("no GPU adapter available");
            return;
        };
        let device = &renderer.compositor.device;
        let format = wgpu::TextureFormat::Rgba8Unorm;
        let painter = TexturePainter::new(device, &renderer.compositor.queue, format);
        assert!(painter.upload(1, 1, &[0; 3]).is_err());
        let source = painter
            .upload(2, 1, &[255, 0, 0, 255, 0, 255, 0, 0])
            .unwrap();
        let target = device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d {
                width: 3,
                height: 1,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        painter.draw(
            &target,
            Color(0., 0., 1., 1.),
            &[(&source, Rect::new(1., 0., 2., 1.))],
        );
        let output = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: 12,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            target.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &output,
                layout: Default::default(),
            },
            target.size(),
        );
        renderer.compositor.queue.submit([encoder.finish()]);
        let (tx, rx) = std::sync::mpsc::channel();
        output.map_async(wgpu::MapMode::Read, .., move |result| {
            tx.send(result).unwrap()
        });
        device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
        rx.recv().unwrap().unwrap();
        assert_eq!(
            &*output.get_mapped_range(..).unwrap(),
            &[0, 0, 255, 255, 255, 0, 0, 255, 0, 0, 255, 255]
        );
    }
}
