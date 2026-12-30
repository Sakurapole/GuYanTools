"""Draw the two redistributable Linea examples. Never read the local media library."""
from math import cos, pi, sin
from pathlib import Path
from random import Random
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H, HORIZON = 1600, 900, 570
OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=False)


def scene(night):
    rng = Random(979 if night else 163)
    sky = [(12, 34, 61), (51, 109, 135), (178, 205, 197)] if night else [
        (70, 119, 158), (233, 175, 147), (255, 222, 162)
    ]
    y, x = np.ogrid[:HORIZON, :W]
    colors = np.array([np.interp(y, [0, 365, HORIZON], channel) for channel in zip(*sky)])
    cx, cy = (1125, 203) if night else (490, 259)
    glow = np.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 53000)
    light = np.array([68, 80, 64] if night else [95, 70, 29])
    canvas = Image.fromarray(np.clip(colors.transpose(1, 2, 0) + glow[:, :, None] * light, 0, 255).astype('uint8'))
    pen = ImageDraw.Draw(canvas, 'RGBA')
    r = 62 if night else 81
    pen.ellipse((cx - r, cy - r, cx + r, cy + r), fill='#e1eee1' if night else '#fff1c0')
    for _ in range(42):
        xx, yy = rng.randrange(-150, W), rng.randrange(88, 388)
        for j in range(9):
            w = rng.randrange(38, 206)
            pen.ellipse((xx - w, yy + j, xx + w, yy + j + 2), (255, 248, 205, rng.randrange(2, 19)))
    ridges = [(79, 129, 146), (52, 101, 123), (30, 76, 95), (16, 54, 73), (10, 36, 52)] if night else [
        (196, 149, 141), (157, 129, 139), (102, 110, 132), (61, 88, 114), (37, 62, 85)
    ]
    for i, color in enumerate(ridges):
        slope = np.zeros(W)
        for scale in (280, 143, 71, 29, 11, 3):
            knots = np.arange(0, W + scale, scale)
            slope += np.interp(np.arange(W), knots, [rng.uniform(-1, 1) for _ in knots]) * scale ** .86
        heights = 335 + i * 55 + slope * .72 + 116 * np.sin(np.arange(W) / W * pi)
        for xx, yy in enumerate(heights):
            if yy >= HORIZON:
                continue
            pen.line((xx, int(yy), xx, HORIZON), color)
            if i >= 2 and rng.random() < .14:
                h = rng.uniform(5, 7 + i * i * 2)
                for k in range(3):
                    top = yy - h * (1 - k * .25)
                    w = h * (.10 + k * .055)
                    pen.polygon([(xx, top), (xx - w, top + h * .55), (xx + w, top + h * .55)], color)
        for row in range(430, HORIZON):
            pen.line((0, row, W, row), (195, 222, 213, int((row - 430) * .25)))

    # The roof curves and lanterns remain readable during the host's outline reveal.
    base = 380 if night else 1220
    dark = (12, 37, 49) if night else (39, 55, 77)
    pen.ellipse((base - 261, 546, base + 240, 605), dark)
    for col in range(-3, 4):
        xx = base + col * 52
        pen.rectangle((xx - 25, 499, xx + 25, 558), dark)
        for offset in (-13, 0, 13):
            pen.rectangle((xx + offset - 4, 515, xx + offset + 4, 540), '#ffc36a')
            pen.line((xx + offset - 4, 527, xx + offset + 4, 527), dark)
    for level, width in enumerate((213, 99, 79, 53)):
        yy = 500 - 52 * level
        if level:
            pen.rectangle((base - width * .62, yy, base + width * .62, yy + 50), dark)
            for n in (-1, 0, 1):
                xx = base + n * width * .36
                pen.rectangle((xx - 6, yy + 9, xx + 6, yy + 26), '#ffca77')
        roof = [(base + width * u / 50, yy - 45 * (1 - abs(u / 50)) ** 2 - 13 * (u / 50) ** 8)
                for u in range(-50, 51)]
        pen.polygon(roof + [(base + width * .85, yy + 9), (base - width * .85, yy + 9)], dark)
        pen.line(roof, (148, 183, 175, 155), width=2)
    pen.line((base, 308, base, 257), dark, width=3)
    for yy in (276, 284, 292):
        pen.ellipse((base - 4, yy, base + 4, yy + 5), dark)
    for j in range(9):
        xx = 815 + j * 26
        yy = 262 - 22 * sin(j * .6) + rng.uniform(-9, 9)
        pen.line([(xx - 10, yy - 4), (xx - 4, yy - 3), (xx, yy + 2),
                  (xx + 6, yy - 3), (xx + 11, yy - 5)], dark, width=2)
    return canvas


def frames(night, count):
    land = scene(night)
    height = H - HORIZON
    water = np.array(land.crop((0, HORIZON - height, W, HORIZON)).transpose(
        Image.Transpose.FLIP_TOP_BOTTOM).filter(ImageFilter.GaussianBlur(1.9)))
    y, x = np.ogrid[:height, :W]
    fade = np.linspace(.04, .72, height)[:, None, None]
    tint = [9, 42, 65] if night else [37, 72, 96]
    water = (water * (1 - fade) + np.array(tint) * fade).astype('uint8')
    rng = Random(37)
    drops = [(rng.randrange(W), rng.randrange(H), rng.random(), rng.randint(2, 5)) for _ in range(485)]
    for frame in range(count):
        phase = frame / count
        t = 2 * pi * phase
        shift = (sin(t) * 1.2 + np.sin(y * .27 + 2 * t) * 4 + np.sin(y * .63 - 3 * t) *
                 (2 + y * .04) + np.sin(y * 1.93 + t) * 3).astype('int32')
        image = Image.new('RGB', (W, H))
        image.paste(land)
        image.paste(Image.fromarray(water[y, (x + shift) % W]), (0, HORIZON))
        pen = ImageDraw.Draw(image, 'RGBA')
        for i, (xx, yy, z, speed) in enumerate(drops):
            if night:
                end = (yy + phase * speed * H) % H
                left = xx + .12 * (yy - end)
                length = int(5 + z * 14)
                pen.line((left, end, left + length * .12, end - length), (217, 245, 249, int(8 + 59 * z)))
            if i % 3 == 0:
                p = (z + 4 * phase) % 1
                yy = HORIZON + 5 + yy % (height - 6)
                radius = 2 + 19 * p
                pen.ellipse((xx - radius, yy - radius * .13, xx + radius, yy + radius * .13),
                            outline=(232, 252, 226, int(81 * (1 - p))))
        yield image


still = next(frames(False, 1))
still.save(OUT / 'espejo.png', optimize=True)
still.resize((640, 360), Image.Resampling.LANCZOS).save(OUT / 'espejo.webp', quality=85)
command = ['ffmpeg', '-loglevel', 'error', '-nostdin', '-n', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
           '-s', f'{W}x{H}', '-r', '24', '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-crf', '19',
           '-threads', '5', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(OUT / 'rain.mp4')]
with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
    for number, image in enumerate(frames(True, 192)):
        if not number:
            image.resize((640, 360), Image.Resampling.LANCZOS).save(OUT / 'rain.webp', quality=85)
        encoder.stdin.write(image.tobytes())
    encoder.stdin.close()
    if encoder.wait():
        raise RuntimeError('Failed to encode the silent splash example')
