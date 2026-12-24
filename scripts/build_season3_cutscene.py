#!/usr/bin/env python3
"""Render Rosie's Farm from existing game artwork (Pillow and FFmpeg required)."""

import argparse
from functools import lru_cache
from math import hypot, pi, sin
from pathlib import Path
import random
import subprocess

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
PLATES = ASSETS / "concepts/homegrown-adventures"
IMAGES = ASSETS / "images"
SIZE = (720, 1280)
FPS = 24
DURATION = 22
INK = "#2a1f15"
PAPER = "#fffaf0"
ACCENT = "#a03e2f"


def clamp(value):
    return max(0, min(1, value))


def ease(value):
    value = clamp(value)
    return value * value * (3 - 2 * value)


def between(time, start, end):
    return ease((time - start) / (end - start))


def mix(start, end, amount):
    return start + (end - start) * amount


@lru_cache
def load(path):
    return Image.open(path).convert("RGBA")


@lru_cache(maxsize=512)
def resize(path, width, flip=False, trim=False):
    image = load(path)
    if trim:
        image = image.crop(image.getbbox())
    if flip:
        image = ImageOps.mirror(image)
    return image.resize((width, round(width * image.height / image.width)), Image.Resampling.LANCZOS)


def place(canvas, image, x, y, opacity=1, footing=False):
    if opacity < 1:
        image = image.copy()
        image.putalpha(image.getchannel("A").point([round(i * opacity) for i in range(256)]))
    canvas.alpha_composite(image, (round(x - image.width / 2), round(y - image.height * (1 if footing else 0.5))))


def pig(canvas, name, pose, index, x, y, width, flip=False, height=0, opacity=1):
    path = IMAGES / "sprites" / name / f"{pose}_{index}.png"
    sprite = resize(path, round(width), flip)
    shadow = Image.new("RGBA", (round(width), round(width / 4)))
    stretch = 1 - height / 180
    shadow_width = width * 0.30 * stretch
    ImageDraw.Draw(shadow).ellipse(
        (width / 2 - shadow_width, width * .07, width / 2 + shadow_width, width * .18),
        fill=(42, 31, 21, round(72 * stretch)),
    )
    place(canvas, shadow, x, y - width * .025, opacity)
    place(canvas, sprite, x, y - height, opacity, footing=True)


@lru_cache
def font(family, name, size):
    path = ROOT / "node_modules/@expo-google-fonts" / family / "400Regular" / name
    return ImageFont.truetype(str(path), size)


@lru_cache
def sticker(lines, title=False):
    small = font("patrick-hand", "PatrickHand_400Regular.ttf", 34)
    headline = font("caprasimo", "Caprasimo_400Regular.ttf", 58)
    width = 568 if title else round(max(small.getlength(line) for line in lines) + 68)
    height = 151 if title else 92
    card = Image.new("RGBA", (width + 12, height + 12))
    draw = ImageDraw.Draw(card)
    draw.rounded_rectangle((8, 9, width + 8, height + 9), 17, fill=INK)
    draw.rounded_rectangle((2, 2, width + 2, height + 2), 17, fill=PAPER, outline=INK, width=3)
    if title:
        draw.text((width / 2, 42), lines[0], anchor="mm", font=small, fill=ACCENT)
        draw.text((width / 2, 103), lines[1], anchor="mm", font=headline, fill=INK)
    else:
        for index, line in enumerate(lines):
            draw.text((width / 2, 29 + index * 35), line, anchor="mm", font=small, fill=INK)
    return card.rotate(1.15 if title else -0.8, resample=Image.Resampling.BICUBIC, expand=True)


CAPTIONS = (
    (0.6, 3.7, ("After The Feast,", "one little seed was left.")),
    (4.0, 7.65, ("Rosie found it at dawn", "and tucked it in the soil.")),
    (8.0, 11.7, ("Then came a tickle…", "and one very big giggle.")),
    (12.0, 15.65, ("Up came the clover.", "The whole farm woke up.")),
    (16.0, 18.55, ("And the valley friends", "came running.")),
    (18.7, 23.0, ("SEASON THREE", "Rosie’s Farm")),
)


@lru_cache
def reveal_mask(box, origin):
    left, top, right, bottom = box
    # Each pixel is the time at which the wake-up passes it. Gentle irregularity
    # makes the growing edge follow the painted crop texture.
    mask = Image.new("L", (right - left, bottom - top))
    mask.putdata([
        round(255 * clamp((hypot((x - origin[0]) * .78, y - origin[1])
                           + 7 * sin(x / 14) * sin(y / 17)) / 335))
        for y in range(top, bottom) for x in range(left, right)
    ])
    return mask


@lru_cache
def feather_mask(box):
    left, top, right, bottom = box
    mask = Image.new("L", (right - left, bottom - top))
    mask.putdata([
        round(255 * ease(min(x - left if left > 0 else 100,
                             right - x if right < 853 else 100,
                             y - top, bottom - y) / 28))
        for y in range(top, bottom) for x in range(left, right)
    ])
    return mask


def planted(canvas, plate, amount, box, origin):
    if amount <= 0:
        return
    replacement = load(PLATES / plate).crop(box)
    threshold = reveal_mask(box, origin)
    wake = threshold.point([round(255 * ease((amount - i / 255) / .19)) for i in range(256)])
    replacement.putalpha(ImageChops.multiply(wake, feather_mask(box)))
    canvas.alpha_composite(replacement, box[:2])


def mote(canvas, name, x, y, size, opacity):
    if opacity > .01:
        path = IMAGES / "tickle-particles" / f"{name}.png"
        place(canvas, resize(path, max(4, round(size)), trim=True), x, y, opacity)


rng = random.Random(303)
AMBIENT = [(rng.uniform(55, 790), rng.uniform(430, 1620), rng.uniform(0, 8)) for _ in range(26)]


def render(time):
    canvas = load(PLATES / "01-starting-barn-clean-scene-plate.png").copy()
    # Plates share registration. Progress runs outwards from the seed over the
    # first parcel, then follows the same path through the neighboring parcels.
    parcel = (0, 1148, 291, 1379)
    planted(canvas, "01-starting-barn-growing-clover-scene-plate.png",
            1.2 * between(time, 10.5, 12.0), parcel, (174, 1247))
    planted(canvas, "01-starting-barn-ready-clover-scene-plate.png",
            1.2 * between(time, 11.65, 13.25), parcel, (174, 1247))
    planted(canvas, "11-changed-home-painted-crops-scene-plate.png",
            1.2 * between(time, 13.1, 16.15), (291, 923, 853, 1379), (610, 1215))

    dawn = 1 - between(time, .1, 8.3)
    canvas.alpha_composite(Image.new("RGBA", canvas.size, (246, 165, 125, round(34 * dawn))))
    for x, y, phase in AMBIENT:
        wave = sin(time * 1.9 + phase)
        mote(canvas, "sparkle", x + 23 * sin(phase + time * .60), y + wave * 17,
             8 + 6 * wave, (0.22 + 0.15 * wave) * between(time, .0, 1.2))

    approach = between(time, .75, 4.0)
    settle = between(time, 5.5, 7.1)
    retreat = between(time, 14.1, 16.0)
    x = mix(541, 260, approach) + 96 * retreat
    y = mix(835, 1134, approach) + 44 * settle - 100 * retreat
    width = mix(98, 188, approach) - 18 * retreat
    seed_x, seed_y = 174, 1247
    found_x, found_y = 209, 1125
    if time < 7.6:
        carried = between(time, 5.35, 5.65)
        planted_progress = between(time, 6.9, 7.55)
        x_in_hand = x - 66
        y_in_hand = y - 74
        seed_x = mix(mix(found_x, x_in_hand, carried), seed_x, planted_progress)
        seed_y = mix(mix(found_y, y_in_hand, carried), seed_y, planted_progress)
        seed_y -= 45 * sin(pi * planted_progress)
        seed = resize(IMAGES / "glyphs/dig/acorn.png", round(30 + 20 * carried - 13 * planted_progress), trim=True)
        seed = seed.rotate(-22 + 125 * planted_progress, expand=True, resample=Image.Resampling.BICUBIC)
        place(canvas, seed, seed_x, seed_y, 1 - between(time, 7.38, 7.6))
        if time < 5.5:
            mote(canvas, "sparkle", seed_x + 16, seed_y - 18, 21, .53 + .37 * sin(time * 5))

    for i in range(15):
        start = 8.2 + (i % 5) * .16 + (i // 5) * .43
        if start < time < start + 1.22:
            age = (time - start) / 1.22
            target_x = mix(x - 38, 174 + (i % 5 - 2) * 19, age)
            target_y = mix(y - 107, 1247, age) - (60 + i % 4 * 11) * sin(pi * age)
            mote(canvas, "heart" if i % 4 == 0 else "sparkle", target_x, target_y,
                 11 + (i % 4) * 6, sin(pi * age))

    for i in range(21):
        start = 10.6 + i * .22
        if start < time < start + 1.1:
            age = (time - start) / 1.1
            mote(canvas, "sparkle", 130 + i * 29 + sin(pi * age) * 11,
                 1270 + sin(i * 4.8) * 60 - age * 94, 13 + i % 3 * 8, .85 * sin(pi * age))

    if time >= 15.25:
        for friend, delay, finish_x, finish_y in (
            ("biscuit", 0.0, 204, 1119), ("pepper", .55, 501, 1024),
        ):
            arrival = time - delay
            run = between(arrival, 15.15, 18.4)
            if arrival > 15.25:
                friend_pose = "walk" if arrival < 18.4 else "wave"
                friend_x = mix(612, finish_x, run)
                friend_y = mix(692, finish_y, run)
                pig(canvas, friend, friend_pose, int(arrival * 9) % 4 + 1, friend_x, friend_y,
                    mix(48, 146, run), flip=True, opacity=between(arrival, 15.25, 15.58))

    height = 0
    flip = True
    if time < .75:
        pose, frame = "idle", int(time * 10) % 12 + 1
    elif time < 4.0:
        pose, frame = "walk", int(time * 9) % 4 + 1
    elif time < 5.15:
        pose, frame = "surprise", min(4, int((time - 4) * 7) + 1)
    elif time < 7.65:
        pose, frame = "face_sit", int((time - 5.15) * 5) % 4 + 1
    elif time < 8.2:
        pose, frame = "idle", int(time * 8) % 12 + 1
    elif time < 10.35:
        tickle = (time - 8.2) % 1.075 / 1.075
        pose, frame = "jump", 1 + min(3, int(tickle * 4))
        height = 99 * max(0, sin(pi * clamp((tickle - .2) / .67)))
    elif time < 13.1:
        pose, frame = "happy", int(time * 8) % 4 + 1
    elif time < 14.1:
        pose, frame = "jump", 1 + min(3, int((time - 13.1) * 4))
        height = 80 * max(0, sin(pi * clamp((time - 13.3) / .63)))
    elif time < 16:
        pose, frame = "walk", int(time * 9) % 4 + 1
        flip = False
    else:
        pose, frame = "wave", int(time * 6) % 4 + 1
        flip = False
    pig(canvas, "rosie", pose, frame, x, y, width, flip, height)

    close_up = between(time, 2.3, 5.7) * (1 - between(time, 10.65, 15.55))
    distance = mix(853 - 22 * between(time, 17.1, 22), 514, close_up)
    center_x = mix(426.5, 271, close_up)
    center_y = mix(827, 1136, close_up)
    depth = distance * SIZE[1] / SIZE[0]
    left = min(853 - distance, max(0, center_x - distance / 2))
    top = center_y - depth / 2
    output = canvas.resize(SIZE, Image.Resampling.LANCZOS, box=(left, top, left + distance, top + depth))

    for start, end, lines in CAPTIONS:
        if start <= time <= end:
            title = start > 18
            appear = between(time, start, start + .26)
            opacity = appear * (1 - between(time, end - .19, end))
            if title:
                appear = min(1, appear + .07 * sin(12 * (time - start)))
            place(output, sticker(lines, title), 360,
                  (232 if title else 1020) + (1 - appear) * 21, opacity)
    return output.convert("RGB")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frame", type=float, help="Preview a single frame at this many seconds.")
    parser.add_argument("--output", type=Path, help="Override the output path.")
    args = parser.parse_args()
    if args.frame is not None:
        render(args.frame).save(args.output or Path("cutscene-preview.png"))
        return
    path = args.output or ASSETS / "video/season3_farm_awakening.mp4"
    command = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo",
        "-pixel_format", "rgb24", "-video_size", "720x1280", "-framerate", str(FPS),
        "-i", "pipe:0", "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "20",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(path),
    ]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        for frame in range(DURATION * FPS):
            encoder.stdin.write(render(frame / FPS).tobytes())
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError("FFmpeg failed to encode the cutscene.")


if __name__ == "__main__":
    main()
