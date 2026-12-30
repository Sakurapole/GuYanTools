import { MeshPlane, Sprite, type Container, type Texture } from 'pixi.js';
import { random, screenShader, texture, type Brush, type Scene } from '../scene';

const ocean = `
  void main(){
    vec2 p=uv+vec2(.012,.015)*uPointer;
    float ray=(p.x-.82)*aspect/(p.y+.32);
    float drift=time*.097;
    float l=noise(vec2(ray*8.,drift))*.49+noise(vec2(ray*20.,drift*.86))*.31
          +noise(vec2(ray*52.,drift*.5))*.15+noise(vec2(ray*110.,drift))*.05;
    float light=exp(-length((p-vec2(.7,-.08))*vec2(aspect,1.1))*2.6);
    float fog=noise(p*4.+drift*.1)*.6+noise(p*9.-drift*.15)*.4;
    vec3 c=vec3(.001,.025,.074);
    c+=vec3(.015,.37,.45)*light*(.23+.48*fog+2.*l*l);
    c+=vec3(.004,.087,.145)*fog;
    c+=vec3(.006,.16,.31)*exp(-length((p-vec2(.72,.36))*vec2(aspect,1.))*4.);
    c+=vec3(.09,.034,.18)*exp(-length((p-vec2(.9,.9))*vec2(aspect,1.))*2.);
    c+=vec3(.04,.21,.34)*pow(max(0.,1.-abs(p.x-.67)),5.)*exp(-p.y*8.)*l;
    c+=.012*(hash(gl_FragCoord.xy)-.5);
    outColor=vec4(c,1.);
  }`;

// Bell, radial canals, frilled oral arms and separate trailing filaments.
function jelly(c: Brush) {
  const dice = random(272);
  c.translate(410, 327);
  c.globalCompositeOperation = 'lighter';
  const tau = 2 * Math.PI;
  const light = '#55ffff',
    violet = '#b077ff',
    blue = '#388dff';
  const point = (a: number, v: number) => {
    const r = 252 * Math.sin(v * 1.57) * (1 - 0.042 * Math.sin(12 * a) * v);
    const z = Math.sin(a);
    return [
      r * Math.cos(a),
      -225 * Math.cos(1.57 * v) + 0.19 * r * z + 9 * Math.sin(10 * a) * v ** 6,
    ];
  };
  function filament(
    color: string,
    opacity: number,
    w: number,
    n: number,
    fn: (u: number) => number[]
  ) {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.globalAlpha = opacity;
    c.beginPath();
    for (let j = 0; j <= n; j++) {
      const [x, y] = fn(j / n);
      c.lineTo(x, y);
    }
    c.stroke();
  }
  for (let i = 0; i < 84; i++) {
    const a = tau * dice();
    const [x, y] = point(a, 0.96);
    const phase = tau * dice();
    const length = 205 + 610 * dice();
    const wiggle = 6 + dice() * 20;
    const offset = (dice() - 0.45) * 210;
    const tint = i % 3 === 0 ? light : i % 3 === 1 ? blue : violet;
    const trailing = (u: number) => [
      x * (1 - u * 0.42) +
        wiggle * Math.sin(u * 11 + phase) +
        offset * u +
        16 * Math.cos(u * 17 + phase * 0.24),
      y + u * length,
    ];
    filament(tint, 0.018, 6, 82, trailing);
    filament(tint, 0.23 + dice() * 0.45, 0.5 + dice() * 0.95, 82, trailing);
  }

  for (let i = 0; i < 7; i++) {
    const phase = dice() * tau;
    const x0 = (i - 3) * 37;
    const length = 315 + dice() * 306;
    for (let j = 0; j < 38; j++) {
      const w = dice() - 0.48;
      filament(i % 2 === 0 ? blue : violet, 0.047, 0.7 + dice() * 1.4, 218, (u) => {
        const x = x0 + 23 * Math.cos(u * 11 + phase) + 25 * Math.sin(u * 5 + phase);
        const spiral = 41 * (1 - u) * Math.sin(42 * u + phase);
        return [
          x + w * spiral * 1.9 + 7 * Math.sin(u * 190 + w * 4 + phase),
          u * length - 64 + 12 * Math.sin(42 * u + w * 3),
        ];
      });
    }
  }

  const veil = c.createRadialGradient(0, 0, 28, -8, -33, 246);
  veil.addColorStop(0, '#8838ca40');
  veil.addColorStop(0.59, '#2866b157');
  veil.addColorStop(0.87, '#399de998');
  veil.addColorStop(0.965, '#6feffeaf');
  veil.addColorStop(1, '#7efffe40');
  c.globalAlpha = 0.75;
  c.fillStyle = veil;
  c.beginPath();
  for (let i = 0; i <= 110; i++) {
    const a = (i / 110) * Math.PI;
    c.lineTo(252 * Math.cos(a), -225 * Math.sin(a));
  }
  for (let i = 0; i <= 220; i++) {
    const [x, y] = point(Math.PI * (1 - i / 220), 1);
    c.lineTo(x, y);
  }
  c.fill();
  for (let i = 0; i < 102; i++) {
    const v = 0.82 + dice() * 0.18;
    filament(i % 4 ? blue : light, 0.055, 0.57 + dice() * 1.35, 195, (u) => point(tau * u, v));
  }
  for (let i = 0; i < 260; i++) {
    const a = (tau * i) / 260;
    const stream = i % 13 === 0;
    filament(stream ? light : blue, stream ? 0.54 : 0.05, stream ? 1.4 : 0.8, 92, (u) =>
      point(a + 0.14 * Math.sin(4 * u) + 0.013 * Math.sin(18 * u + a * 10), u)
    );
  }
  for (let i = 0; i < 4800; i++) {
    const a = dice() * tau;
    const v = Math.sqrt(dice());
    const [x, y] = point(a, v);
    c.globalAlpha = dice() * (Math.sin(a) > 0 ? 0.77 : 0.23);
    c.fillStyle = i % 5 ? light : '#fff4df';
    c.beginPath();
    c.arc(x, y, 0.2 + dice() ** 6 * 2.34, 0, tau);
    c.fill();
  }
  for (const w of [64, 48, 36, 28, 22, 18, 14, 10, 6, 2]) {
    filament(light, w === 2 ? 0.78 : 1 / (w * 3), w, 200, (u) => point(u * tau, 1));
    filament(light, w === 2 ? 0.84 : 1 / (w * 2.1), w, 160, (u) => [
      Math.cos(Math.PI * u) * 252,
      -225 * Math.sin(Math.PI * u),
    ]);
  }
}

function swimmer(
  stage: Container,
  skin: Texture,
  x: number,
  y: number,
  scale: number,
  angle: number,
  phase: number
) {
  const mesh = stage.addChild(new MeshPlane({ texture: skin, verticesX: 24, verticesY: 64 }));
  mesh.pivot.set(410, 327);
  mesh.blendMode = 'add';
  const { buffer } = mesh.geometry.getAttribute('aPosition');
  const coords = new Float32Array(buffer.data);
  return (time: number, aspect: number, px: number, py: number, exit: number) => {
    const small = aspect <= 1;
    const pulse = time * 1.9 + phase;
    const strength = Math.sin(pulse) * 0.5 + 0.5;
    const size = scale * (small ? Math.min(0.64, aspect * 1.03) : Math.min(1, 1.78 / aspect));
    mesh.scale.set(size * (1 + exit * 0.23));
    mesh.alpha = scale < 0.55 ? 0.39 : 0.96;
    mesh.rotation = angle + 0.058 * Math.cos(0.74 * time + phase);
    const anchor = small ? x - 432 : 800 + (x - 800) * Math.min(1, aspect / 1.778);
    mesh.position.set(
      anchor + scale * (px * 48 + Math.sin(time * 0.6 + phase) * 21),
      y +
        (small ? 158 : 0) +
        scale * (py * 38 + 27 * Math.sin(time * 0.68 + phase) + 13 * Math.sin(pulse) - exit * 130)
    );
    for (let i = 0; i < coords.length; i += 2) {
      const dx = coords[i] - 410;
      const dy = coords[i + 1] - 327;
      // Contraction starts at the bell. The traveling wave reaches the arms later.
      const depth = Math.max(0, dy) / 870;
      const wave = depth * 8 - pulse * 0.91 + dx * 0.007;
      const width = 1 - 0.138 * strength * Math.exp(-depth * 4);
      buffer.data[i] = 410 + dx * width + depth * (82 * Math.cos(wave) + 37 * Math.sin(wave * 2.4));
      buffer.data[i + 1] = 327 + dy * (1 + strength * 0.064) + 12 * depth * Math.sin(wave);
    }
    buffer.update();
  };
}

const abyss: Scene = (stage) => {
  const sea = screenShader(stage, ocean);
  const skin = texture(820, 1180, jelly);
  const school = [
    swimmer(stage, skin, 754, 270, 0.265, -0.54, 4),
    swimmer(stage, skin, 1513, 663, 0.31, -0.21, 2),
    swimmer(stage, skin, 365, 846, 0.46, 0.44, 3),
    swimmer(stage, skin, 1200, 351, 0.92, 0.43, 0),
  ];
  const dice = random(93);
  const point = texture(32, 32, (c) => {
    const g = c.createRadialGradient(16, 16, 0.2, 16, 16, 16);
    g.addColorStop(0, '#f4ffff');
    g.addColorStop(0.15, '#78fffed8');
    g.addColorStop(0.41, '#12bfff4a');
    g.addColorStop(1, '#2864ec00');
    c.fillStyle = g;
    c.fillRect(0, 0, 32, 32);
  });
  const motes = Array.from({ length: 285 }, () => {
    const sprite = stage.addChild(new Sprite(point));
    sprite.blendMode = 'add';
    sprite.anchor.set(0.5);
    const size = 0.05 + dice() ** 5 * 0.56;
    sprite.scale.set(size);
    return { sprite, size, x: dice() * 1630, y: dice() * 970, phase: dice() * 9 };
  });
  return (frame) => {
    sea(frame);
    const { time, aspect, pointerX, pointerY, exit } = frame;
    school.forEach((swim) => swim(time, aspect, pointerX, pointerY, exit));
    for (const { sprite, size, x, y, phase } of motes) {
      sprite.x = x + Math.cos(time * 0.46 + phase) * 11 + pointerX * size * 50;
      sprite.y = 935 - ((y + time * (3 + size * 22)) % 970);
      sprite.alpha = 0.4 + 0.31 * Math.sin(phase + time * 0.7);
    }
  };
};
export default abyss;
