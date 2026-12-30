import { Container, Mesh, MeshGeometry, Shader, Sprite, Texture } from 'pixi.js';

export interface Frame {
  time: number;
  aspect: number;
  progress: number;
  exit: number;
  pointerX: number;
  pointerY: number;
}

export type Scene = (stage: Container) => (frame: Frame) => void;

// Reproducible visual layers. Reopening the same plugin never reshuffles a landscape.
export function random(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export type Brush = CanvasRenderingContext2D;
export function texture(width: number, height: number, paint: (ctx: Brush) => void) {
  const source = document.createElement('canvas');
  source.width = width;
  source.height = height;
  paint(source.getContext('2d')!);
  return Texture.from(source, true);
}

export function layer(
  parent: Container,
  width: number,
  height: number,
  paint: (ctx: Brush) => void
) {
  return parent.addChild(new Sprite(texture(width, height, paint)));
}

export function gradient(ctx: Brush, height: number, colors: string[]) {
  const fill = ctx.createLinearGradient(0, 0, 0, height);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

// One quad, one pass. The scene is authored in screen space, independent of the render scale.
export function screenShader(stage: Container, source: string) {
  const shader = Shader.from({
    gl: {
      vertex: `#version 300 es
        in vec2 aPosition;
        out vec2 uv;
        void main(){
          uv = aPosition;
          gl_Position = vec4(aPosition * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
        }`,
      fragment: `#version 300 es
        precision highp float;
        in vec2 uv;
        out vec4 outColor;
        uniform vec4 uFrame;
        uniform vec2 uPointer;
        #define time uFrame.x
        #define aspect uFrame.y
        #define progress uFrame.z
        #define leaving uFrame.w
        float hash(vec2 p) {
          vec3 q = fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
          q += dot(q,q.yzx + 19.19);
          return fract((q.x+q.y)*q.z);
        }
        float noise(vec2 p) {
          vec2 i=floor(p), f=fract(p);
          f=f*f*(3.-2.*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                     mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
        }
        ${source}`,
    },
    resources: {
      scene: {
        uFrame: { value: new Float32Array(4), type: 'vec4<f32>' },
        uPointer: { value: new Float32Array(2), type: 'vec2<f32>' },
      },
    },
  });
  const geometry = new MeshGeometry({});
  const mesh = stage.addChild(new Mesh({ geometry, shader }));
  mesh.on('destroyed', () => {
    shader.destroy(true);
    geometry.destroy();
  });
  const uniforms = shader.resources.scene.uniforms;
  return (f: Frame) => {
    uniforms.uFrame.set([f.time, f.aspect, f.progress, f.exit]);
    uniforms.uPointer.set([f.pointerX, f.pointerY]);
  };
}
