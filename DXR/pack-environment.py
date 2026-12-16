"""Compile a linear Radiance panorama to a mipmapped RGBE buffer and solid-angle sampler."""
from pathlib import Path
import argparse
import math
import struct
import subprocess
import numpy as np
from PIL import Image


def compile_panorama(src, out, preview=None):
    shape = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                     "stream=width,height", "-of", "csv=p=0:s=x", str(src)], text=True).strip()
    width, height = map(int, shape.split("x"))
    if width != height * 2 or width & (width - 1):
        raise ValueError("Use a power-of-two equirectangular panorama with 2:1 aspect.")
    planar = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(src), "-frames:v", "1", "-f", "rawvideo",
                                      "-pix_fmt", "gbrpf32le", "-"])
    rgb = np.frombuffer(planar, dtype="<f4").reshape(3, height, width)[[2, 0, 1]].transpose(1, 2, 0)
    if np.any(~np.isfinite(rgb)) or np.any(rgb < 0):
        raise ValueError("HDR contains invalid radiance.")
    aw, ah = 256, 128
    if width < aw:
        aw, ah = width, height
    # Split a resolved solar disc from the residual sky. Sampling a sharp sun
    # through the coarse alias table alone produces bright isolated outliers.
    luminance = rgb @ [0.2126, 0.7152, 0.0722]
    sy, sx = np.unravel_index(luminance.argmax(), luminance.shape)
    theta = (sy + 0.5) * math.pi / height
    az = ((sx + 0.5) / width - 0.5) * 2 * math.pi
    sun = [math.cos(az) * math.sin(theta), math.cos(theta), math.sin(az) * math.sin(theta)]
    residual = rgb.copy()
    delta = np.zeros(3)
    radius = math.radians(.35)
    if luminance[sy, sx] > 100:
        j, i = np.ogrid[:height, :width]
        dist = ((i - sx) * 2 * math.pi / width * math.sin(theta)) ** 2 + ((j - sy) * math.pi / height) ** 2
        disc = dist < math.radians(1.0) ** 2
        ring = (dist >= math.radians(1.0) ** 2) & (dist < math.radians(1.6) ** 2)
        background = np.median(rgb[ring], axis=0)
        residual[disc] = np.minimum(rgb[disc], background)
        weights = (2 * math.pi / width) * (np.cos(np.arange(height) * math.pi / height) -
                    np.cos((np.arange(height) + 1) * math.pi / height))
        delta = ((rgb - residual) * weights[:, None, None]).sum(axis=(0, 1))
    averaged = residual.reshape(ah, height // ah, aw, width // aw, 3).mean(axis=(1, 3))
    y = np.arange(ah)
    solid = (2 * math.pi / aw) * (np.cos(y * math.pi / ah) - np.cos((y + 1) * math.pi / ah))
    light = averaged @ [0.2126, 0.7152, 0.0722]
    integral = (light * solid[:, None]).sum()
    if integral <= 0:
        raise ValueError("HDR has zero total radiance.")
    # 2% uniform sampling retains support for dark cells beside a bright one.
    mass = (0.98 * light / integral + 0.02 / (4 * math.pi)) * solid[:, None]
    density = mass / solid[:, None]
    prob = mass.ravel().copy() * (aw * ah)
    alias = np.arange(aw * ah, dtype="<u4")
    small, large = list(np.flatnonzero(prob < 1)), list(np.flatnonzero(prob >= 1))
    while small and large:
        i, j = small.pop(), large.pop()
        alias[i] = j
        prob[j] += prob[i] - 1
        (small if prob[j] < 1 else large).append(j)
    prob[small + large] = 1
    records = np.zeros((aw * ah, 3), dtype="<u4")
    records[:, 0] = prob.astype("<f4").view("<u4")
    records[:, 1] = alias
    records[:, 2] = density.astype("<f4").ravel().view("<u4")
    mips = []
    level = residual
    while True:
        peak = level.max(axis=2)
        _, exponent = np.frexp(peak)
        scale = np.ldexp(np.ones_like(peak), 8 - exponent)
        rgba = np.empty((*peak.shape, 4), dtype="u1")
        rgba[:, :, :3] = np.clip(level * scale[:, :, None], 0, 255).astype("u1")
        rgba[:, :, 3] = np.where(peak > 1e-32, exponent + 128, 0)
        mips.append(rgba.tobytes())
        h, w = peak.shape
        if h <= 1:
            break
        level = level.reshape(h // 2, 2, w // 2, 2, 3).mean(axis=(1, 3))
    header = struct.pack("<8I8f", width, height, aw, ah, 64, 64 + sum(map(len, mips)), len(mips), 0,
                         *sun, math.cos(radius), *delta, 0)
    with out.open("wb") as f:
        f.write(header)
        for mip in mips:
            f.write(mip)
        f.write(records.tobytes())
    print(f"{width}x{height}, residual mean {integral / (4 * math.pi):.4f}, solar integral {delta}, sun direction {sun}")
    if preview:
        radiance = rgb[::4, ::4] * (0.8 * 4 * math.pi / integral)
        display = np.power(radiance / (1 + radiance), 1 / 2.2)
        Image.fromarray(np.uint8(255 * display)).save(preview)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("input", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--preview", type=Path)
    a = p.parse_args()
    compile_panorama(a.input, a.output, a.preview)
