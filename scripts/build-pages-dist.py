#!/usr/bin/env python3
"""
中部3天2夜小旅行 V3.0.2 — GitHub Pages 白名單部署產物建置工具
僅依 pages-deploy-allowlist.json 逐一複製明確列出的網站執行期靜態檔案至指定輸出目錄，
並進行完整性、SHA-256、非白名單檔案零殘留與必要核心檔驗證。

使用方式：
    python scripts/build-pages-dist.py --out _site
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
PAGES_ALLOWLIST_PATH = PROJECT_ROOT / "pages-deploy-allowlist.json"

FORBIDDEN_PREFIXES = (
    "backups/",
    "reports/",
    "tests/",
    "gas/",
    "scripts/",
    "node_modules/",
    ".github/",
    ".git/",
    ".firebase/",
    "_site/",
    "dist-pages/",
)

FORBIDDEN_FILES = {
    "git-allowlist.json",
    "pages-deploy-allowlist.json",
    "server.js",
    "start-server.bat",
    "start-server.ps1",
    "firestore.rules",
    "firestore.indexes.json",
    "firebase.json",
    ".firebaserc",
    ".gitignore",
    "package.json",
    "package-lock.json",
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def is_symlink_or_junction(path: Path) -> bool:
    if path.is_symlink():
        return True
    is_junc = getattr(path, "is_junction", None)
    return bool(callable(is_junc) and is_junc())


def has_symlink_ancestor(path: Path, root: Path) -> bool:
    cur = path
    while cur != root and cur.parent != cur:
        if is_symlink_or_junction(cur):
            return True
        cur = cur.parent
    return False


def build_pages_dist(out_dir_name: str) -> int:
    if not PAGES_ALLOWLIST_PATH.exists():
        print(f"[ERROR] 找不到部署白名單：{PAGES_ALLOWLIST_PATH.name}", file=sys.stderr)
        return 1

    out_path = Path(out_dir_name)
    if not out_path.is_absolute():
        out_path = (PROJECT_ROOT / out_path).resolve()
    else:
        out_path = out_path.resolve()

    if out_path == PROJECT_ROOT.resolve():
        print("[ERROR] 輸出目錄不可為專案根目錄本身", file=sys.stderr)
        return 1

    data = json.loads(PAGES_ALLOWLIST_PATH.read_text(encoding="utf-8"))
    entries = data.get("files", [])
    if not isinstance(entries, list) or not entries:
        print("[ERROR] pages-deploy-allowlist.json 的 files 為空或格式錯誤", file=sys.stderr)
        return 1

    allow_paths: list[str] = []
    seen: set[str] = set()
    for idx, entry in enumerate(entries):
        rp = entry.get("path") if isinstance(entry, dict) else None
        if not isinstance(rp, str) or not rp.strip():
            print(f"[ERROR] files[{idx}].path 無效", file=sys.stderr)
            return 1
        if "\\" in rp or rp.startswith("/") or ".." in rp.split("/") or any(c in rp for c in ("*", "?", "[")):
            print(f"[ERROR] 路徑不安全：{rp}", file=sys.stderr)
            return 1
        low = rp.lower()
        if any(low.startswith(pref) for pref in FORBIDDEN_PREFIXES) or rp in FORBIDDEN_FILES or low.endswith((".md", ".csv")):
            print(f"[ERROR] 禁止部署檔案出現在白名單中：{rp}", file=sys.stderr)
            return 1
        if rp in seen:
            print(f"[ERROR] 白名單發現重複路徑：{rp}", file=sys.stderr)
            return 1
        seen.add(rp)
        allow_paths.append(rp)

    if "index.html" not in seen:
        print("[ERROR] 部署白名單缺少必要入口 index.html", file=sys.stderr)
        return 1

    # 清除舊輸出目錄並重建乾淨目錄
    if out_path.exists():
        shutil.rmtree(out_path)
    out_path.mkdir(parents=True, exist_ok=True)

    source_hashes: dict[str, str] = {}
    for rp in allow_paths:
        src = PROJECT_ROOT / rp
        if not src.exists() or not src.is_file():
            print(f"[ERROR] 白名單檔案不存在：{rp}", file=sys.stderr)
            return 1
        if has_symlink_ancestor(src, PROJECT_ROOT):
            print(f"[ERROR] 不允許符號連結：{rp}", file=sys.stderr)
            return 1
        if not src.resolve().is_relative_to(PROJECT_ROOT.resolve()):
            print(f"[ERROR] 來源檔案超出專案目錄：{rp}", file=sys.stderr)
            return 1

        dst = out_path / rp
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        source_hashes[rp] = sha256_file(src)

    # 建置後嚴格反查輸出目錄
    copied_files = sorted(
        p.relative_to(out_path).as_posix()
        for p in out_path.rglob("*")
        if p.is_file()
    )
    expected_files = sorted(allow_paths)

    extra = sorted(set(copied_files) - set(expected_files))
    missing = sorted(set(expected_files) - set(copied_files))
    if extra or missing:
        print(f"[ERROR] 產物檔案清冊不符：多餘={extra}，缺漏={missing}", file=sys.stderr)
        return 1

    if not (out_path / "index.html").is_file():
        print("[ERROR] 輸出目錄缺少 index.html", file=sys.stderr)
        return 1

    for rp in expected_files:
        dst_hash = sha256_file(out_path / rp)
        if dst_hash != source_hashes[rp]:
            print(f"[ERROR] 複製後雜湊不符：{rp}", file=sys.stderr)
            return 1

    print(f"=== build-pages-dist.py 建置驗證結果：PASS ===")
    print(f"- 輸出目錄       : {out_path.name}")
    print(f"- 白名單預期數   : {len(expected_files)}")
    print(f"- 實際產物檔案數 : {len(copied_files)}")
    print(f"- index.html     : PRESENT")
    print(f"- SHA-256 驗證   : {len(expected_files)} / {len(expected_files)} PASS")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="依 pages-deploy-allowlist.json 建置 GitHub Pages 靜態網站產物")
    parser.add_argument("--out", default="_site", help="輸出目錄名稱（預設 _site）")
    args = parser.parse_args()
    return build_pages_dist(args.out)


if __name__ == "__main__":
    sys.exit(main())
