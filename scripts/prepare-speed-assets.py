#!/usr/bin/env python3
"""Re-create the lighter copies of existing landing-page assets (December 10 speed pass).

Usage: python3 scripts/prepare-speed-assets.py
Requires fontTools with brotli (pip install fonttools brotli) and cwebp (libwebp).
The originals stay in dist/assets; legal pages still use the TTF fonts and logo.png.

- Manrope 400/500 TTF -> WOFF2 with every glyph and feature kept (same font, ~30 KB instead of ~95 KB).
- logo.png -> lossless logo.webp (same pixels).
- david-fear-video-poster.jpg (720x870) -> 480w and 720w WebP for the owner-video facade and poster.
"""
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'dist/assets'


def main():
    from fontTools.ttLib import TTFont
    for weight in ('400', '500'):
        font = TTFont(ASSETS / f'manrope-{weight}.ttf')
        font.flavor = 'woff2'
        font.save(ASSETS / f'manrope-{weight}.woff2')
    cwebp = shutil.which('cwebp')
    if not cwebp:
        raise SystemExit('cwebp not found (brew install webp)')
    subprocess.run([cwebp, '-quiet', '-lossless', '-z', '9', '-metadata', 'none',
                    str(ASSETS / 'logo.png'), '-o', str(ASSETS / 'logo.webp')], check=True)
    for width in (480, 720):
        subprocess.run([cwebp, '-quiet', '-q', '80', '-metadata', 'none', '-resize', str(width), '0',
                        str(ASSETS / 'david-fear-video-poster.jpg'),
                        '-o', str(ASSETS / f'david-fear-video-poster-{width}.webp')], check=True)
    for path in sorted(ASSETS.glob('*.woff2')) + [ASSETS / 'logo.webp'] + sorted(ASSETS.glob('david-fear-video-poster-*.webp')):
        print(f'{path.relative_to(ROOT)}: {path.stat().st_size / 1000:.1f} KB')


if __name__ == '__main__':
    main()
