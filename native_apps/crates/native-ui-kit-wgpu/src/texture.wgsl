struct Vertex {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
}

@vertex fn vs_main(@builtin(vertex_index) i: u32, @location(0) rect: vec4<f32>) -> Vertex {
    let uv = vec2<f32>(f32(i & 1u), f32(i >> 1u));
    return Vertex(vec4<f32>(rect.xy + rect.zw * uv, 0., 1.), uv);
}

@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var image_sampler: sampler;

@fragment fn fs_main(in: Vertex) -> @location(0) vec4<f32> {
    return textureSample(image, image_sampler, in.uv);
}
