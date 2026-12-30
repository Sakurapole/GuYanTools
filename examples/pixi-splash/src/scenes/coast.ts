import { Container, Sprite } from 'pixi.js';
import { gradient, layer, random, texture, type Brush, type Scene } from '../scene';

const midnight = '#161432';
const sun = '#fff8c4';
const rail = '#31204b';
const panel = '#4b305e';
const sea = 130;
const horizon = 280;

// Nine scan lines per glyph. Use the same integer grid as the scenery.
const glyphs: Record<string, number[]> = {
  G: [62, 99, 96, 96, 111, 99, 99, 99, 62],
  u: [0, 0, 51, 51, 51, 51, 51, 55, 27],
  Y: [99, 99, 99, 54, 28, 24, 24, 24, 24],
  a: [0, 0, 30, 3, 31, 51, 51, 55, 27],
  n: [0, 0, 46, 59, 51, 51, 51, 51, 51],
  T: [126, 126, 24, 24, 24, 24, 24, 24, 24],
  o: [0, 0, 30, 51, 51, 51, 51, 51, 30],
  l: [28, 12, 12, 12, 12, 12, 12, 12, 6],
  s: [0, 0, 31, 48, 48, 30, 3, 3, 62],
};

function wordmark(c: Brush) {
  const pixels: [number, number][] = [];
  let offset = 1;
  for (const letter of 'GuYanTools') {
    const rows = glyphs[letter];
    const left = Math.max(...rows) >= 64 ? 0 : letter === 'l' ? 2 : 1;
    rows.forEach((row, y) => {
      for (let x = 0; x < 7; x++) if (row & (64 >> x)) pixels.push([x + offset - left, y + 1]);
    });
    offset += 8 - left - (letter === 'l' ? 1 : 0);
  }
  for (const [x, y] of pixels) rect(c, x - 1, y - 1, 3, 4, '#562654');
  for (const [x, y] of pixels) rect(c, x, y + 1, 1, 1, '#cb5b67');
  for (const [x, y] of pixels) rect(c, x, y, 1, 1, y < 7 ? '#fffad6' : '#ffe697');
}

function rect(c: Brush, x: number, y: number, w: number, h: number, color: string) {
  c.fillStyle = color;
  c.fillRect(Math.round(x), Math.round(y), w, h);
}
function line(c: Brush, x: number, y: number, dx: number, dy: number, color: string, thick = 1) {
  const count = Math.ceil(Math.hypot(dx, dy));
  for (let i = 0; i <= count; i++)
    rect(c, x + (dx * i) / count, y + (dy * i) / count, thick, thick, color);
}
function disc(c: Brush, x: number, y: number, r: number, color: string) {
  for (let row = -r; row <= r; row++) {
    const w = Math.round(Math.sqrt(r * r - row * row));
    rect(c, x - w, y + row, w * 2 + 1, 1, color);
  }
}

function cloudBank(c: Brush) {
  const dice = random(536);
  const colors = ['#ffca81', '#ff976b', '#ee7076', '#c65b85', '#8b4a83', '#704681'];
  // A humped silhouette built out of pixel circles, with a warm rim facing the sun.
  for (const [x, y, r] of [
    [-6, 79, 40],
    [21, 83, 27],
    [50, 93, 22],
    [72, 95, 13],
    [98, 102, 10],
    [121, 111, 5],
    [162, 104, 12],
    [191, 107, 8],
    [309, 102, 10],
    [356, 89, 27],
    [386, 68, 43],
    [421, 69, 51],
  ]) {
    const puffs = Array.from({ length: 22 }, () => [
      x + (dice() - 0.5) * r * 2.25,
      y + dice() * r * 0.34,
      Math.round(r * (0.26 + 0.75 * dice())),
    ]);
    for (let k = 0; k < colors.length; k++) {
      for (const [px, py, size] of puffs) {
        disc(c, px + (x > horizon ? 1 : -1) * k, py + k + k * k * 0.48, size, colors[k]);
      }
    }
  }
  for (let i = 0; i < 135; i++) {
    const y = 8 + dice() * 102;
    const x = dice() * 418;
    if (Math.abs(x - 207) < 110 && y < 85) continue;
    const color = y < 60 ? '#fc9b92' : colors[Math.floor(dice() * 4)];
    rect(c, x, y, Math.floor(2 + dice() ** 3 * 36), 1, color + 'aa');
  }
}

function village(c: Brush) {
  const dice = random(89);
  for (let k = 0; k < 3; k++) {
    const color = ['#d36177', '#984e79', '#674677'][k];
    let hill = 0;
    for (let i = 0; i < 420; i++) {
      hill = hill * 0.93 + 1.95 * (dice() - 0.5);
      const d = Math.abs(i - horizon) / 279;
      const h =
        d * (43 + 17 * Math.cos(i * 0.07 + k * 4) - 12 * k) + 5 * Math.sin(i * 0.1 + 5 * k) + hill;
      rect(c, i, sea - h, 1, Math.round(h) + 1, color);
    }
  }
  for (let i = 0; i < 107; i++) {
    const x = Math.floor(dice() * 417);
    if (x > 218 && x < 339) continue;
    const w = Math.floor(3 + dice() * 12);
    const h = Math.round((7 + dice() * 20) * Math.min(1, Math.abs(x - horizon) / 173));
    const color = dice() > 0.5 ? panel : '#683969';
    rect(c, x, sea - h, w, h, color);
    rect(c, x + 1, sea - h - 2, w - 2, 2, color);
    if (dice() > 0.75) rect(c, x + 3, sea - h - 8, 1, 7, color);
    for (let y = 0; y < h - 2; y += 3) {
      for (let z = 1; z < w - 1; z += 3)
        if (dice() > 0.65) rect(c, x + z, sea - h + y, 2, 1, dice() > 0.5 ? '#ffbd76' : '#e77873');
    }
  }
}

function bridge(c: Brush) {
  for (let i = 0; i < 445; i += 34) {
    rect(c, i, 6, 4, 31, rail);
    rect(c, i, 7, 8, 3, rail);
    rect(c, i + 4, 11, 1, 18, '#9d5270');
    line(c, i + 3, 19, 12, -13, rail, 2);
    line(c, i + 34, 19, -13, -13, rail, 2);
  }
  rect(c, 0, 4, 432, 4, rail);
  rect(c, 0, 4, 432, 1, '#d56270');
  for (let i = 0; i < 432; i += 4) rect(c, i, 0, 1, 4, rail);
  rect(c, 0, 0, 432, 1, panel);
}

function train(c: Brush) {
  for (let i = 0; i < 4; i++) {
    const x = 1 + 49 * i;
    rect(c, x, 3, 48, 11, rail);
    rect(c, x + 1, 2, 46, 9, '#ec8670');
    rect(c, x + 2, 1, 44, 1, '#ffe2a3');
    rect(c, x + 1, 10, 46, 2, '#914560');
    rect(c, x + 2, 4, 44, 5, panel);
    rect(c, x + 2, 13, 6, 2, midnight);
    rect(c, x + 39, 13, 6, 2, midnight);
    for (let w = 3; w < 43; w += 5) {
      rect(c, x + w, 5, 4, 3, w % 3 === 0 ? '#ffca77' : '#ffed9a');
      if (w % 2) rect(c, x + w + 1, 7, 1, 1, '#a16069');
    }
  }
  rect(c, 194, 9, 2, 2, '#fffad0');
}

function pole(c: Brush, x: number, y: number) {
  rect(c, x, y, 4, 230, midnight);
  rect(c, x + 3, y, 1, 230, panel);
  for (const k of [5, 15, 29]) {
    rect(c, x - 9, y + k, 23, 2, midnight);
    for (const p of [-7, -4, 7, 11]) rect(c, x + p, y + k - 3, 1, 4, midnight);
  }
  rect(c, x - 5, y + 18, 6, 9, rail);
  rect(c, x + 4, y + 42, 2, 12, rail);
  line(c, x - 7, y + 6, 7, 9, midnight);
  line(c, x + 13, y + 6, -10, 10, midnight);
  line(c, x, y + 29, 44, 18, midnight);
  line(c, x + 44, y + 47, 3, 1, midnight, 2);
  rect(c, x + 44, y + 49, 4, 1, sun);
  line(c, x, y + 43, 99, -69, midnight);
  line(c, x, y + 48, 116, -74, midnight);
}

function overlook(c: Brush) {
  const dice = random(885);
  rect(c, 0, 191, 440, 47, midnight);
  rect(c, 0, 187, 440, 4, rail);
  rect(c, 0, 187, 440, 1, '#b25374');
  for (let i = 2; i < 434; i += 29) rect(c, i, 174, 2, 18, midnight);
  rect(c, 0, 173, 440, 2, midnight);
  rect(c, 0, 172, 440, 1, '#ff8868');
  for (let i = 0; i < 550; i++) {
    const x = dice() * 420;
    const d = Math.abs(x - 202) / 202;
    const y = 189 - d ** 5 * (dice() * 33 + 5) + dice() * 6;
    line(c, x, y, 4 * dice() - 1.4, dice() * 12, midnight);
    if (dice() > 0.48) disc(c, x, y, Math.round(dice() * 3), midnight);
    else if (d > 0.47) rect(c, x, y, 1, 1, '#b64078');
  }
  pole(c, 41, 11);
  for (const k of [0, 8, 23]) {
    for (let i = 0; i < 410; i++) {
      const f = (i - 40) / 375;
      rect(c, i, 14 + k + Math.sin(f * 3.14) * (31 + k * 0.42) - 96 * f, 1, 1, midnight);
    }
  }
  // A small silhouette watches the train from the railing.
  const cat = [
    '  #     #  ',
    '  ##   ##  ',
    '  #######  ',
    ' ######### ',
    ' ######### ',
    '  #######  ',
    '   #####   ',
    '  #######  ',
    '  #######  ',
    '  ######## ',
    ' ######### ',
    ' ##########',
    ' ##########',
    ' ##########',
    ' ######### ',
  ];
  cat.forEach((row, i) =>
    Array.from(row).forEach((p, j) => {
      if (p === '#') rect(c, 329 + j, 158 + i, 1, 1, midnight);
    })
  );
  rect(c, 330, 162, 1, 3, '#fa865f');
  rect(c, 331, 165, 1, 3, '#fa865f');
  rect(c, 331, 158, 1, 2, '#ffb277');
  rect(c, 332, 166, 5, 1, '#eb5768');
  rect(c, 332, 166, 1, 1, '#ffcf6f');
}

const coast: Scene = (stage) => {
  const world = stage.addChild(new Container());
  world.scale.set(4);
  const dice = random(37);
  const sky = layer(world, 420, 235, (c) => {
    c.fillStyle = gradient(c, sea, ['#392970', '#774686', '#e56588', '#ff966b', '#ffc363']);
    c.fillRect(0, 0, 420, sea);
    const glow = c.createRadialGradient(horizon, 108, 13, horizon, 108, 110);
    glow.addColorStop(0, '#ffdf7c');
    glow.addColorStop(1, '#ffaf6700');
    c.fillStyle = glow;
    c.fillRect(0, 0, 420, sea);
    disc(c, horizon, 111, 23, sun);
    for (let i = 0; i < 100; i++) rect(c, dice() * 420, dice() * 67, 1, 1, sun + '75');
    for (const [x, y] of [
      [125, 26],
      [192, 83],
      [301, 21],
      [369, 48],
      [76, 55],
    ]) {
      rect(c, x, y - 1, 1, 3, sun);
      rect(c, x - 1, y, 3, 1, sun);
    }
  });
  sky.x = -10;
  const clouds = layer(world, 440, sea, cloudBank);
  const background = layer(world, 420, sea, village);
  background.x = -10;
  const seaLayer = layer(world, 420, 102, (c) => {
    c.fillStyle = gradient(c, 74, ['#ff9171', '#c66683', '#724481', '#432961']);
    c.fillRect(0, 0, 420, 102);
    for (let i = 0; i < 1440; i++) {
      const x = dice() * 420,
        y = dice() * 70;
      const w = Math.round(2 + dice() ** 2 * 18);
      const lit = Math.abs(x - horizon) < 21 + dice() * 26;
      rect(
        c,
        x,
        y,
        w,
        1,
        lit ? (dice() < 0.5 ? '#ffbf60' : '#ffe697') : dice() < 0.5 ? '#984073' : '#ff9e81'
      );
    }
  });
  seaLayer.position.set(-10, sea);
  const spark = texture(4, 1, (c) => rect(c, 0, 0, 4, 1, sun));
  const glints = Array.from({ length: 77 }, (_, i) => {
    const dot = world.addChild(new Sprite(spark));
    dot.position.set(Math.round(horizon - 10 + (dice() - 0.5) * 57), Math.floor(sea + 60 * dice()));
    return { dot, phase: i * 2.77 };
  });
  const cars = layer(world, 199, 16, train);
  const track = layer(world, 432, 37, bridge);
  track.position.set(-16, 141);
  const tail = layer(world, 10, 12, (c) => {
    line(c, 1, 0, 4, 3, midnight, 2);
    line(c, 5, 3, -1, 5, midnight, 2);
    line(c, 4, 8, 4, 2, midnight, 2);
  });
  const foreground = layer(world, 420, 238, overlook);
  const title = layer(world, 75, 12, wordmark);
  title.anchor.set(0.5);
  title.position.set(203, 66);
  for (const child of world.children)
    if (child instanceof Sprite) child.texture.source.scaleMode = 'nearest';

  world.pivot.set(200, 112.5);
  world.position.set(800, 450);
  return ({ time: t, exit, pointerX, aspect }) => {
    const x = Math.round(-10 + pointerX * 7);
    clouds.x = Math.round(-13 + Math.sin(t * 0.135) * 10);
    const trainX = Math.round(((t * 34 + 214) % 655) - 215);
    cars.position.set(trainX, 130);
    foreground.x = x;
    tail.position.set(336 + x, 171);
    tail.rotation = 0.25 * Math.sin(2 * t);
    // On ultrawide screens crop more sky than foreground to keep the controls below the rail.
    const height = Math.min(225, 400 / aspect);
    const crop = 225 - height;
    const lift = Math.min(14, crop * 0.28);
    world.pivot.y = 112.5 + lift;
    foreground.y = Math.round(-crop * 0.36 + lift);
    tail.y = 171 + foreground.y;
    title.scale.set(Math.min(1.92, aspect * 1.92, height * 0.0105));
    title.y = 112.5 + lift - 0.22 * height - Math.min(10, crop * 0.28);
    title.alpha = 1 - Math.min(1, exit * 3);
    glints.forEach(({ dot, phase }) => {
      dot.visible = Math.sin(phase + t * 3.1) > 0.14;
    });
    world.scale.set(4 + exit * exit * 0.29);
  };
};
export default coast;
