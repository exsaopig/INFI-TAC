#!/usr/bin/env python3
"""Generate crisp SVG + PNG PWA icons (192x192, 512x512) using only Python stdlib (zlib + struct)."""
import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "icons"
ICONS.mkdir(parents=True, exist_ok=True)

SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b1220"/>
      <stop offset="100%" stop-color="#111c33"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#22d3ee"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <circle cx="256" cy="256" r="176" fill="none" stroke="#1e3a5f" stroke-width="10"/>
  <circle cx="256" cy="256" r="126" fill="none" stroke="url(#accent)" stroke-width="12" stroke-dasharray="48 22"/>
  <path d="M256 68 L256 126 M256 386 L256 444 M68 256 L126 256 M386 256 L444 256" stroke="#22d3ee" stroke-width="12" stroke-linecap="round"/>
  <polygon points="256,162 338,256 256,350 174,256" fill="none" stroke="#f59e0b" stroke-width="14" stroke-linejoin="round"/>
  <circle cx="256" cy="256" r="24" fill="#22d3ee"/>
</svg>
"""
(ICONS / "icon.svg").write_text(SVG, encoding="utf-8")


def write_png(path: Path, size: int):
    # Render tactical reticle icon procedurally into RGBA pixels
    raw = bytearray()
    cx = cy = size / 2.0
    r_outer = size * 0.36
    r_inner = size * 0.25
    r_dot = size * 0.055
    thick = max(2.0, size * 0.024)

    for y in range(size):
        raw.append(0)  # filter byte
        for x in range(size):
            dx = x - cx
            dy = y - cy
            dist = math.hypot(dx, dy)
            # Base dark navy gradient
            t = (x + y) / (2.0 * size)
            r = int(11 + t * 8)
            g = int(18 + t * 14)
            b = int(32 + t * 24)
            a = 255

            # Outer subtle ring
            if abs(dist - r_outer) < thick * 0.7:
                r, g, b = 30, 58, 95

            # Dashed cyan reticle ring
            angle = math.atan2(dy, dx)
            if abs(dist - r_inner) < thick and math.sin(angle * 4) > -0.35:
                r, g, b = 34, 211, 238

            # Crosshair ticks
            if (abs(dx) < thick * 0.6 and r_inner * 1.1 < abs(dy) < size * 0.43) or (
                abs(dy) < thick * 0.6 and r_inner * 1.1 < abs(dx) < size * 0.43
            ):
                r, g, b = 34, 211, 238

            # Amber diamond (Camo marker silhouette)
            manhattan = abs(dx) + abs(dy)
            if abs(manhattan - size * 0.175) < thick * 0.85:
                r, g, b = 245, 158, 11

            # Center cyan dot
            if dist < r_dot:
                r, g, b = 56, 189, 248

            raw.extend((r, g, b, a))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


write_png(ICONS / "icon-192.png", 192)
write_png(ICONS / "icon-512.png", 512)
print("Generated icon.svg, icon-192.png, icon-512.png")
