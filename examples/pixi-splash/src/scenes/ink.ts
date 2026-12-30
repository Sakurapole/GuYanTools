import { Container, Sprite } from 'pixi.js';
import { gradient, layer, random, texture, type Brush, type Scene } from '../scene';

const paper = '#f8f5e8';
const black = '#102d2d';
const waterline = 535;
const width = 1720;
type Dice = () => number;

// Each octave adds smaller irregularities to a hand-composed ridge line.
function contours(peaks: number[], rough: number, dice: Dice) {
  const points = Float32Array.from({ length: width }, (_, i) => {
    const t = (i / width) * (peaks.length - 1);
    const k = Math.floor(t);
    return peaks[k] + (peaks[k + 1] - peaks[k]) * (t - k);
  });
  for (let step = 84; step > 0; step >>= 1) {
    let a = 0;
    for (let i = 0; i < width; i += step) {
      const b = (dice() - 0.5) * rough * Math.pow(step, 0.72);
      for (let j = 0; j < step && i + j < width; j++) points[i + j] += a + ((b - a) * j) / step;
      a = b;
    }
  }
  return points;
}

function pine(c: Brush, dice: Dice, x: number, y: number, h: number) {
  const lean = (dice() - 0.43) * h * 0.5;
  c.save();
  c.translate(x, y);
  c.fillStyle = c.strokeStyle = black;
  c.beginPath();
  c.moveTo(-h * 0.018, 2);
  c.quadraticCurveTo(0, -h * 0.4, lean, -h);
  c.quadraticCurveTo(h * 0.04, -h * 0.35, h * 0.02, 2);
  c.fill();
  c.lineWidth = Math.max(1, h * 0.011);
  for (let i = 0; i < 10; i++) {
    const k = i / 13;
    const px = lean * (1 - k);
    const py = (k - 1) * h;
    const branch = (i % 2 ? -1 : 1) * (0.07 + k * 0.31) * h * (0.4 + dice());
    c.beginPath();
    c.moveTo(px, py);
    c.quadraticCurveTo(px + branch * 0.5, py + h * 0.02, px + branch, py - h * 0.044);
    c.stroke();
    for (let j = 0; j < 32; j++) {
      const bx = px + branch + (dice() - 0.5) * h * 0.235;
      const by = py - h * (0.028 + dice() * 0.067);
      c.beginPath();
      c.ellipse(bx, by, dice() * h * 0.055 + 1, dice() * h * 0.025 + 0.6, -0.2, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.restore();
}

function wash(
  c: Brush,
  dice: Dice,
  points: Float32Array,
  color: string,
  floor: number,
  near: boolean
) {
  c.save();
  c.beginPath();
  c.moveTo(0, floor);
  for (let x = 0; x < width; x++) c.lineTo(x, points[x]);
  c.lineTo(width, floor);
  c.closePath();
  const mountain = c.createLinearGradient(0, Math.min(...points), 0, floor);
  mountain.addColorStop(0, color);
  mountain.addColorStop(0.36, color + 'd9');
  mountain.addColorStop(0.86, color + (near ? 'de' : '20'));
  mountain.addColorStop(1, color + (near ? 'ff' : '00'));
  c.fillStyle = mountain;
  c.fill();
  c.clip();
  // Broken dry-brush strokes follow the flank of each peak.
  for (let n = 0; n < 2700; n++) {
    const x = Math.floor(dice() * width);
    const y = points[x] + dice() ** 3 * 85;
    const long = 4 + dice() * 125;
    const slant = (x < width / 2 ? 1 : -1) * (0.12 + dice() * 0.67);
    c.strokeStyle = dice() > 0.38 ? color : paper;
    c.globalAlpha = 0.025 + dice() * 0.085;
    c.lineWidth = 0.45 + dice() ** 3 * 8;
    c.beginPath();
    c.moveTo(x, y);
    for (let t = 1; t <= 7; t++)
      c.lineTo(x + (slant * long * t) / 7 + dice() * 6, y + (long * t) / 7);
    c.stroke();
  }
  c.restore();
  c.fillStyle = color;
  for (let n = 0; n < 2800; n++) {
    const x = Math.floor(dice() * width);
    const y = points[x] + (dice() - 0.18) * 18;
    if (y > floor - 20) continue;
    c.globalAlpha = dice() * 0.38;
    c.beginPath();
    c.arc(x, y, 0.2 + dice() * 1.9, 0, Math.PI * 2);
    c.fill();
  }
  c.globalAlpha = 1;
}

function skiff(c: Brush) {
  c.fillStyle = c.strokeStyle = '#1c3330';
  const path = new Path2D(
    'M8 45 Q61 54 147 42 L133 51 Q76 55 24 52 Z M47 48 Q52 26 59 29 L91 29 Q99 30 102 47Z'
  );
  c.fill(path);
  c.fillStyle = '#87603d';
  c.fill(new Path2D('M51 44 Q54 29 59 30 L90 30 Q96 31 98 43 Z'));
  c.fillStyle = '#192b28';
  c.fill(new Path2D('M81 44 Q83 29 89 30 Q96 31 98 43 Z M110 46 L114 28 L118 26 L124 43 Z'));
  c.fillRect(115, 22, 4, 7);
  c.fillStyle = '#b7371f';
  c.fill(new Path2D('M107 24 L116 17 L125 23 Z'));
  c.beginPath();
  c.moveTo(106, 10);
  c.lineTo(145, 60);
  c.moveTo(116, 37);
  c.lineTo(123, 33);
  c.stroke();
  c.fillStyle = '#de4825';
  c.fillRect(44, 35, 4, 5);
}

const ink: Scene = (stage) => {
  const dice = random(82);
  const world = stage.addChild(new Container());
  const sky = layer(world, width, 940, (c) => {
    c.fillStyle = gradient(c, 940, ['#e6e6d7', paper, '#fbf7ea', '#e4e9dc', '#afc6bd']);
    c.fillRect(0, 0, width, 940);
    const sun = c.createLinearGradient(0, 157, 0, 317);
    sun.addColorStop(0, '#c63f29');
    sun.addColorStop(1, '#f39668');
    c.fillStyle = sun;
    c.beginPath();
    c.arc(1230, 245, 78, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = paper;
    for (let i = 0; i < 84; i++) {
      c.globalAlpha = dice() * 0.25;
      c.beginPath();
      c.ellipse(
        1120 + dice() * 430,
        257 + dice() * 100,
        175 * dice(),
        dice() * 5,
        0,
        0,
        Math.PI * 2
      );
      c.fill();
    }
    c.globalAlpha = 0.22;
    c.fillStyle = '#56827e';
    for (let i = 0; i < 1800; i++) {
      const depth = dice();
      c.globalAlpha = dice() * 0.18;
      c.fillStyle = i % 3 === 0 ? '#426464' : paper;
      c.fillRect(dice() * width, waterline + depth * 385, dice() * 96 * depth + 6, 1 + depth);
    }
  });
  sky.x = -60;
  const ridges: [number[], string, number][] = [
    [
      [
        170, 248, 217, 315, 365, 321, 400, 364, 403, 426, 391, 337, 406, 352, 373, 278, 229, 298,
        120,
      ],
      '#9eada0',
      0.61,
    ],
    [
      [
        104, 123, 287, 245, 413, 371, 440, 460, 415, 440, 484, 412, 411, 368, 417, 325, 305, 217,
        260,
      ],
      '#668e88',
      0.74,
    ],
    [
      [
        203, 282, 268, 325, 390, 448, 425, 490, 520, 521, 522, 462, 465, 455, 387, 413, 332, 196,
        236,
      ],
      '#396e6c',
      0.8,
    ],
    [
      [
        332, 277, 328, 434, 428, 498, 491, 536, 547, 539, 544, 519, 505, 509, 471, 405, 417, 363,
        309,
      ],
      '#174b4d',
      0.89,
    ],
  ];
  const mountains = ridges.map(([peaks, color, alpha], i) => {
    const top = contours(peaks, 2.6 + i * 0.35, dice);
    const hill = layer(world, width, waterline, (c) => wash(c, dice, top, color, waterline, false));
    hill.alpha = alpha;
    return hill;
  });
  const fog = layer(world, 1880, 158, (c) => {
    const haze = c.createLinearGradient(0, 0, 0, 158);
    haze.addColorStop(0, paper + '00');
    haze.addColorStop(0.57, paper + 'd8');
    haze.addColorStop(0.69, paper + 'ef');
    haze.addColorStop(1, paper + '00');
    c.fillStyle = haze;
    c.fillRect(0, 0, 1880, 158);
    const air = random(48);
    c.fillStyle = paper;
    for (let i = 0; i < 110; i++) {
      c.globalAlpha = 0.06 + air() * 0.09;
      c.beginPath();
      c.ellipse(air() * 1880, air() * 70 + 17, air() * 245, air() * 10, 0, 0, Math.PI * 2);
      c.fill();
    }
  });
  const reflections = layer(world, width, 380, (c) => {
    c.translate(0, -waterline);
    for (let i = 0; i < 1350; i++) {
      const x = dice() * width;
      const d = Math.abs(x - 860) / 860;
      const y = waterline + dice() * d * d * 425;
      c.fillStyle = i % 4 ? '#2b5d59' : '#fffcf0';
      c.globalAlpha = 0.19 * dice() * d;
      c.fillRect(x, y, 2 + dice() * 56, 1 + dice() * 6);
    }
    for (let i = 0; i < 170; i++) {
      c.fillStyle = i % 2 ? '#da7551' : paper;
      c.globalAlpha = dice() * 0.33;
      c.fillRect(1170 + dice() * 103, waterline + 10 + dice() ** 2 * 184, dice() * 62, 1.3);
    }
  });
  reflections.position.set(-60, waterline);
  const boat = layer(world, 160, 68, skiff);
  const reflection = world.addChild(new Sprite(boat.texture));
  reflection.scale.y = -0.52;
  reflection.alpha = 0.22;
  const foreground = layer(world, width, 940, (c) => {
    const shore = contours(
      [
        382, 402, 502, 514, 631, 622, 782, 797, 953, 968, 960, 952, 985, 943, 904, 890, 811, 798,
        631, 581, 488,
      ],
      2.08,
      dice
    );
    wash(c, dice, shore, '#113b3b', 940, true);
    for (let i = 0; i < 120; i++) {
      const x = Math.floor(dice() * width);
      if (shore[x] < 880 && Math.cos(x * 0.037) > 0.08)
        pine(c, dice, x, shore[x] + 8, dice() ** 3 * 58 + 9);
    }
    for (const x of [144, 204, 291, 340, 1478, 1560, 1601])
      pine(c, dice, x, shore[x] + 12, 48 + dice() * 111);
  });

  const birds = Array.from({ length: 9 }, () => {
    const shape = layer(world, 46, 18, (c) => {
      c.fillStyle = black;
      c.fill(new Path2D('M1 1 Q17 2 23 12 Q32 0 45 4 Q30 6 23 17 Q14 5 1 1Z'));
    });
    shape.anchor.set(0.5);
    shape.texture.source.autoGenerateMipmaps = true;
    return {
      shape,
      size: 0.32 + dice() * 0.4,
      x: 930 + dice() * 247,
      y: 300 + dice() * 62,
      phase: dice() * 8,
    };
  });

  const grain = layer(world, 900, 520, (c) => {
    const img = c.createImageData(900, 520);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = img.data[i + 1] = img.data[i + 2] = dice() > 0.5 ? 255 : 0;
      img.data[i + 3] = dice() * 14;
    }
    c.putImageData(img, 0, 0);
  });
  grain.scale.set(2);
  grain.x = -100;
  world.pivot.set(800, 450);
  world.position.set(800, 450);

  return ({ time: t, pointerX, pointerY, exit, aspect }) => {
    const approach = Math.exp(-1.35 * t);
    world.scale.set(1 + 0.031 * approach + 0.11 * exit * exit);
    sky.x = -60 - Math.max(0, 370 - 275 * aspect);
    mountains.forEach((hill, i) => {
      hill.x = -60 + (i + 1) * (pointerX * 9 + 2 * Math.sin(t * 0.29 + i) + 4 * approach);
      hill.y = (i + 1) * (7 * approach + pointerY * 5);
    });
    foreground.position.set(-60 + pointerX * 56, 14 * pointerY + 22 * approach);
    fog.position.set(-140 + Math.sin(t * 0.27) * 91, waterline - 97 + 6 * approach);
    const sail = Math.min(Math.max(0, aspect * 380 - 128), 265);
    boat.position.set(810 + sail * Math.sin(0.042 * t + 0.55), 542 + Math.sin(t * 2) * 1.4);
    reflection.position.set(boat.x + Math.sin(t * 2) * 1.7, boat.y + 81);
    birds.forEach(({ shape, size, x, y, phase }) => {
      shape.position.set(
        1750 - ((1750 - x + t * 23 + phase * 6) % 1900),
        y + 7 * Math.sin(t + phase)
      );
      shape.scale.set(size, size * (0.72 + 0.42 * Math.sin(t * 5 + phase)));
      shape.rotation = -0.18 + 0.17 * Math.sin(0.8 * t + phase);
    });
  };
};

export default ink;
