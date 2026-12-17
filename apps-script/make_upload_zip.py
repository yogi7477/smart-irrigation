"""Create a clean source ZIP for the Google Apps Script Drive uploader.

Usage (from the project root):
    .venv\\Scripts\\python.exe apps-script\\make_upload_zip.py

The archive excludes virtual environments, node_modules, build output, caches,
local databases, ZIP files, and .env secrets. It includes the Apps Script files
themselves so the Drive copy is complete.
"""

from __future__ import annotations

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "apps-script" / "smart-irrigation-upload.zip"
ARCHIVE_PREFIX = "smart-irrigation"

EXCLUDED_DIR_NAMES = {
    ".venv",
    ".pio-venv",
    ".tools",
    ".git",
    ".pio",
    ".pytest_cache",
    "__pycache__",
    "node_modules",
    "dist",
    "backups",
}
EXCLUDED_RELATIVE_PREFIXES = ("backend/data",)
EXCLUDED_FILE_NAMES = {".env", ".DS_Store", "Thumbs.db"}
EXCLUDED_SUFFIXES = {".pyc", ".pyo", ".zip", ".db", ".db-wal", ".db-shm", ".sqlite", ".sqlite3"}


def should_include(path: Path) -> bool:
    rel = path.relative_to(ROOT)
    rel_posix = rel.as_posix()
    if path == OUTPUT or path.is_dir():
        return False
    if any(part in EXCLUDED_DIR_NAMES for part in rel.parts[:-1]):
        return False
    if any(rel_posix == prefix or rel_posix.startswith(prefix + "/") for prefix in EXCLUDED_RELATIVE_PREFIXES):
        return False
    if path.name in EXCLUDED_FILE_NAMES:
        return False
    if any(path.name.endswith(suffix) for suffix in EXCLUDED_SUFFIXES):
        return False
    return True


def main() -> None:
    files = sorted(path for path in ROOT.rglob("*") if should_include(path))
    if not files:
        raise SystemExit("No files found to package.")
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(OUTPUT, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for path in files:
            rel = path.relative_to(ROOT).as_posix()
            archive.write(path, f"{ARCHIVE_PREFIX}/{rel}")
    size_kb = OUTPUT.stat().st_size / 1024
    print(f"Created {OUTPUT}")
    print(f"Files: {len(files)} | Size: {size_kb:.1f} KB")


if __name__ == "__main__":
    main()
