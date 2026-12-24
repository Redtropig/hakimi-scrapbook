"""Build a deterministic, source-only ZIP. Ignore everything outside the list."""
import hashlib
import io
import json
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGIN = ROOT / "extensions" / "hakimi-scrapbook"
FILES = (
    "LICENSE", "README.md", "extension.json", "index.mjs", "pages.mjs",
    "book.mjs", "consent.mjs", "prompts.mjs", "plugin.mjs", "storage.mjs",
    "panel.css", "panel.html", "panel.js", "story.html", "story.js",
    "tram.svg", "cinema.svg", "window.svg",
)


def main():
    data = {}
    for name in FILES:
        source = PLUGIN / name
        if source.is_symlink() or not source.is_file() or source.resolve().parent != PLUGIN:
            raise ValueError(f"Unexpected path for {name}")
        content = source.read_text(encoding="utf-8")
        if re.search(r"(?i)[A-Z]:\\Users\\|/Users/|/home/|gh[pousr]_[A-Za-z0-9]{25,}|"
                     r"github_pat_[A-Za-z0-9_]{30,}|BEGIN [A-Z ]*PRIVATE KEY|"
                     r"(?:SESSDATA|bili_jct|access_token)\s*[:=]", content):
            raise ValueError(f"Review confidential material in {name}")
        data[name] = content.encode("utf-8")
    meta = json.loads(data["extension.json"])
    version = meta["version"]
    if (meta["id"] != PLUGIN.name or not re.fullmatch(r"\d+\.\d+\.\d+", version)
            or version != json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
            or meta["capabilities"] != ["filesystem"]):
        raise ValueError("Check package id, version and permissions")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, body in data.items():
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, body, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(out) as z:
        if z.testzip() or z.namelist() != list(FILES):
            raise ValueError("Archive verification failed")
    out_dir = ROOT / "dist"
    out_dir.mkdir(exist_ok=True)
    if out_dir.resolve() != out_dir:
        raise ValueError("Unexpected dist directory")
    dest = out_dir / f"{PLUGIN.name}-v{version}.zip"
    for file in (dest, dest.with_suffix(".sha256")):
        if file.is_symlink() or (file.exists() and file.stat().st_nlink != 1):
            raise ValueError("Unexpected output link")
    blob = out.getvalue()
    dest.write_bytes(blob)
    digest = hashlib.sha256(blob).hexdigest()
    dest.with_suffix(".sha256").write_bytes(f"{digest}  {dest.name}\n".encode())
    print(f"{dest.name}: {len(data)} files, {len(blob)} bytes, SHA256 {digest}")


if __name__ == "__main__":
    main()
