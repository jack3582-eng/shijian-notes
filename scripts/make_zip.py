"""Zip a packaged folder (keeps the folder as the archive root).

Usage: python scripts/make_zip.py <source_dir> <output.zip>
"""
import os
import sys
import zipfile
from pathlib import Path


def main():
    src = Path(sys.argv[1]).resolve()
    out = Path(sys.argv[2]).resolve()
    if not src.is_dir():
        print(f'source folder not found: {src}')
        return 1
    total = 0
    with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for dirpath, dirnames, filenames in os.walk(src):
            dirnames.sort()
            for name in sorted(filenames):
                full = Path(dirpath) / name
                arc = Path(src.name) / full.relative_to(src)
                zf.write(full, arc.as_posix())
                total += 1
    print(f'  zip 写入 {total} 个文件')
    return 0


if __name__ == '__main__':
    sys.exit(main())
