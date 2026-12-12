#!/usr/bin/env python3
"""
中部3天2夜小旅行 V3.0.1 — 公開檔案白名單與敏感資料本機唯讀驗證工具
（純 Python 標準函式庫、相容 Windows 本機與 GitHub Actions Linux 環境）

預設為唯讀驗證模式：
    python scripts/verify-public-files.py
    python scripts/verify-public-files.py --json
    python scripts/verify-public-files.py --check-git   # 未來已初始化 Git 後可額外檢核暫存區與已追蹤檔案

嚴格原則：
- 絕不自動執行 git init、git add、git commit 或 git push。
- 絕不輸出完整秘密值、私人 UID 或私人 Email。
- 驗證通過回傳 exit code 0；任何失敗項目回傳非零 exit code（1）。
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
GIT_ALLOWLIST_PATH = PROJECT_ROOT / "git-allowlist.json"
PAGES_ALLOWLIST_PATH = PROJECT_ROOT / "pages-deploy-allowlist.json"
GITIGNORE_PATH = PROJECT_ROOT / ".gitignore"

ALLOWED_CATEGORIES = {"網站資源", "開發工具", "測試", "設定", "授權文件", "安全驗證工具"}

REQUIRED_PAGES_CORE = {
    "index.html",
    "favicon.ico",
    "assets/favicon.svg",
    "css/tokens.css",
    "css/base.css",
    "css/layout.css",
    "css/components.css",
    "js/app.js",
    "js/config.js",
    "js/firebaseConfig.js",
}

REQUIRED_GIT_CONFIGS = {
    ".gitignore",
    "firebase.json",
    "firestore.rules",
    "firestore.indexes.json",
    "package.json",
    "package-lock.json",
    "git-allowlist.json",
    "pages-deploy-allowlist.json",
    "scripts/verify-public-files.py",
}

FORBIDDEN_PATH_PREFIXES = ("backups/", "reports/", "node_modules/", ".firebase/", ".git/", "_site/", "dist-pages/", ".vscode/", ".idea/")
FORBIDDEN_FILE_PATTERNS = (
    "*.csv",
    "firestore-backup*.json",
    "*-backup*.json",
    "*-export*.json",
    "*-INCOMPLETE.json",
    "initial-attractions-baseline.json",
    "release-baseline-manifest.json",
    "post-cleanup-verification-summary.json",
    "step7a-sensitive-data-findings.json",
    "step7b-change-manifest.json",
    "step7b-verification-summary.json",
    ".env",
    ".env.*",
    "*serviceAccount*.json",
    "*service-account*.json",
    "*firebase-adminsdk*.json",
    "client_secret*.json",
    "*credentials*.json",
    "*secrets*.json",
    "*token*.json",
    "*.pem",
    "*.key",
    "*.p12",
    "*.pfx",
    "*.secret",
    "*.log",
)

FORBIDDEN_IN_PAGES_ONLY = {
    "git-allowlist.json",
    "pages-deploy-allowlist.json",
    "scripts/verify-public-files.py",
    "server.js",
    "firestore.rules",
    "firestore.indexes.json",
    "firebase.json",
    ".firebaserc",
    ".gitignore",
    "package.json",
    "package-lock.json",
}

TEXT_EXTENSIONS = {
    ".html", ".css", ".js", ".mjs", ".json", ".md", ".gs", ".bat", ".ps1",
    ".txt", ".svg", ".rules", ".py", ".yml", ".yaml",
}

# 敏感資料掃描規則（明確區分 Firebase Web SDK 公開設定與真正秘密金鑰）
SECRET_PATTERNS = [
    ("PRIVATE_KEY_BLOCK", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("SERVICE_ACCOUNT_JSON", re.compile(r'"type"\s*:\s*"service_account"')),
    ("OAUTH_CLIENT_SECRET", re.compile(r'"client_secret"\s*:\s*"[^"]+"|GOCSPX-[A-Za-z0-9_-]{10,}')),
    ("GITHUB_PAT", re.compile(r"ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}")),
    ("JWT_TOKEN", re.compile(r"eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}")),
    ("GEMINI_KEY_HARDCODED", re.compile(r"""GEMINI_API_KEY\s*[:=]\s*['"]AIza[0-9A-Za-z_-]{20,}['"]""")),
    ("WINDOWS_ABS_PATH_OR_FILE_URI", re.compile(r"""[A-Za-z]:\\family-trip-voting|file:///""")),
]

# 非 Firebase 公開前端設定檔若出現 AIza* 金鑰，立即警示
AIZA_REGEX = re.compile(r"AIza[0-9A-Za-z_-]{20,}")
EMAIL_REGEX = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
SAFE_PLACEHOLDER_DOMAINS = {"familytrip.local", "example.com", "test.local"}


def mask_value(val: str) -> str:
    if "@" in val:
        u, dom = val.split("@", 1)
        return f"{u[:2]}***@{dom}"
    if len(val) <= 10:
        return "***"
    return f"{val[:6]}...{val[-4:]}"


def is_symlink_or_junction(path: Path) -> bool:
    if path.is_symlink():
        return True
    is_junc = getattr(path, "is_junction", None)
    if callable(is_junc) and is_junc():
        return True
    return False


def has_symlink_ancestor_within_root(path: Path, root: Path) -> bool:
    cur = path
    while cur != root and cur.parent != cur:
        if is_symlink_or_junction(cur):
            return True
        cur = cur.parent
    return False


def matches_forbidden_path(rel_path: str) -> str | None:
    low = rel_path.lower()
    for pref in FORBIDDEN_PATH_PREFIXES:
        if low.startswith(pref):
            return f"禁止路徑前綴 {pref}"
    name = rel_path.rsplit("/", 1)[-1]
    for pat in FORBIDDEN_FILE_PATTERNS:
        if fnmatch.fnmatch(name, pat) or fnmatch.fnmatch(rel_path, pat):
            return f"禁止檔名模式 {pat}"
    return None


def load_and_validate_allowlist(path: Path, label: str, errors: list[str]) -> tuple[dict[str, Any] | None, list[str]]:
    if not path.exists():
        errors.append(f"[{label}] 找不到白名單檔案：{path.name}")
        return None, []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        errors.append(f"[{label}] JSON 解析失敗：{exc}")
        return None, []

    for key in ("schemaVersion", "applicationVersion", "inventoryRevision", "description", "files"):
        if key not in data:
            errors.append(f"[{label}] 缺少必要頂層欄位：{key}")

    files = data.get("files")
    if not isinstance(files, list) or len(files) == 0:
        errors.append(f"[{label}] files 必須為非空陣列")
        return data, []

    paths: list[str] = []
    seen_exact: set[str] = set()
    seen_lower: dict[str, str] = {}

    for idx, entry in enumerate(files):
        if not isinstance(entry, dict):
            errors.append(f"[{label}] files[{idx}] 必須為物件")
            continue
        rp = entry.get("path")
        cat = entry.get("category")
        purp = entry.get("purpose")
        if not isinstance(rp, str) or not rp.strip():
            errors.append(f"[{label}] files[{idx}].path 無效")
            continue
        if cat not in ALLOWED_CATEGORIES:
            errors.append(f"[{label}] {rp}: category '{cat}' 不在允許分類中")
        if not isinstance(purp, str) or not purp.strip():
            errors.append(f"[{label}] {rp}: 缺少 purpose 說明")

        # 路徑安全檢查（僅正斜線、禁止絕對路徑、禁止 ..、禁止萬用字元）
        if "\\" in rp:
            errors.append(f"[{label}] {rp}: 必須使用正斜線 /（不得使用反斜線）")
        if rp.startswith("/") or re.match(r"^[A-Za-z]:", rp):
            errors.append(f"[{label}] {rp}: 不允許絕對路徑")
        if ".." in rp.split("/"):
            errors.append(f"[{label}] {rp}: 不允許路徑跳脫（..）")
        if any(ch in rp for ch in ("*", "?", "[")):
            errors.append(f"[{label}] {rp}: 不允許使用萬用字元，必須使用明確檔案路徑")

        if rp in seen_exact:
            errors.append(f"[{label}] 發現重複路徑：{rp}")
        seen_exact.add(rp)

        low = rp.lower()
        if low in seen_lower and seen_lower[low] != rp:
            errors.append(f"[{label}] 發現大小寫衝突：{rp} 與 {seen_lower[low]}")
        seen_lower[low] = rp

        forb = matches_forbidden_path(rp)
        if forb:
            errors.append(f"[{label}] {rp}: 違反私人資料排除原則（{forb}）")

        full = PROJECT_ROOT / rp
        if not full.exists() or not full.is_file():
            errors.append(f"[{label}] {rp}: 實際檔案不存在")
        else:
            if has_symlink_ancestor_within_root(full, PROJECT_ROOT):
                errors.append(f"[{label}] {rp}: 不允許符號連結或 Windows junction")
            resolved = full.resolve()
            if not resolved.is_relative_to(PROJECT_ROOT.resolve()):
                errors.append(f"[{label}] {rp}: 解析後指向專案目錄外部")

        paths.append(rp)

    return data, paths


def parse_gitignore_rules(gitignore_path: Path) -> list[str]:
    if not gitignore_path.exists():
        return []
    rules = []
    for raw in gitignore_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or line.startswith("!"):
            continue
        rules.append(line)
    return rules


def is_ignored_by_rules(rel_path: str, rules: list[str]) -> bool:
    parts = rel_path.split("/")
    name = parts[-1]
    for rule in rules:
        if rule.endswith("/"):
            dname = rule[:-1]
            if dname in parts[:-1] or rel_path.startswith(rule):
                return True
        elif "/" in rule:
            if fnmatch.fnmatch(rel_path, rule):
                return True
        else:
            if fnmatch.fnmatch(name, rule) or fnmatch.fnmatch(rel_path, rule):
                return True
    return False


def scan_sensitive_in_files(rel_paths: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    secret_findings: list[dict[str, Any]] = []
    info_notes: list[dict[str, Any]] = []

    for rp in rel_paths:
        full = PROJECT_ROOT / rp
        if not full.exists() or not full.is_file():
            continue
        if full.suffix.lower() not in TEXT_EXTENSIONS and full.name not in (".gitignore", ".firebaserc"):
            continue
        txt = full.read_text(encoding="utf-8", errors="ignore")
        for line_no, line in enumerate(txt.splitlines(), 1):
            for tag, rx in SECRET_PATTERNS:
                for m in rx.finditer(line):
                    # 忽略本驗證腳本內之規則定義字串本身
                    if rp == "scripts/verify-public-files.py":
                        continue
                    secret_findings.append({
                        "file": rp,
                        "line": line_no,
                        "type": tag,
                        "masked": mask_value(m.group(0)),
                    })

            for m in AIZA_REGEX.finditer(line):
                if rp == "js/firebaseConfig.js":
                    info_notes.append({
                        "file": rp,
                        "line": line_no,
                        "type": "FIREBASE_WEB_PUBLIC_API_KEY",
                        "masked": mask_value(m.group(0)),
                        "note": "Firebase Web SDK 標準公開前端識別設定（非 Service Account 私密金鑰）",
                    })
                elif rp != "scripts/verify-public-files.py":
                    secret_findings.append({
                        "file": rp,
                        "line": line_no,
                        "type": "UNEXPECTED_AIZA_KEY",
                        "masked": mask_value(m.group(0)),
                    })

            if rp != "package-lock.json":
                for m in EMAIL_REGEX.finditer(line):
                    val = m.group(0)
                    domain = val.split("@", 1)[1].lower()
                    if domain not in SAFE_PLACEHOLDER_DOMAINS:
                        secret_findings.append({
                            "file": rp,
                            "line": line_no,
                            "type": "UNEXPECTED_EMAIL_ADDRESS",
                            "masked": mask_value(val),
                        })

    return secret_findings, info_notes


def check_git_tracked_and_staged(git_allow_set: set[str], errors: list[str]) -> dict[str, Any]:
    if not (PROJECT_ROOT / ".git").exists():
        return {"gitInitialized": False, "note": "專案尚未初始化 Git（依安全原則不自動初始化）"}
    env = os.environ.copy()
    env["GIT_OPTIONAL_LOCKS"] = "0"
    tracked = subprocess.run(["git", "ls-files"], cwd=str(PROJECT_ROOT), env=env, capture_output=True, text=True, encoding="utf-8")
    staged = subprocess.run(["git", "diff", "--cached", "--name-only"], cwd=str(PROJECT_ROOT), env=env, capture_output=True, text=True, encoding="utf-8")
    tracked_set = {x.strip() for x in tracked.stdout.splitlines() if x.strip()}
    staged_set = {x.strip() for x in staged.stdout.splitlines() if x.strip()}
    unapproved_tracked = sorted(tracked_set - git_allow_set)
    unapproved_staged = sorted(staged_set - git_allow_set)
    if unapproved_tracked:
        errors.append(f"[git] 發現未列於 git-allowlist.json 之已追蹤檔案：{unapproved_tracked}")
    if unapproved_staged:
        errors.append(f"[git] 發現未列於 git-allowlist.json 之暫存區檔案：{unapproved_staged}")
    return {
        "gitInitialized": True,
        "trackedCount": len(tracked_set),
        "stagedCount": len(staged_set),
        "unapprovedTracked": unapproved_tracked,
        "unapprovedStaged": unapproved_staged,
    }


def run_all_checks(check_git: bool = False) -> dict[str, Any]:
    errors: list[str] = []
    warnings: list[str] = []

    _, git_paths = load_and_validate_allowlist(GIT_ALLOWLIST_PATH, "git-allowlist", errors)
    _, pages_paths = load_and_validate_allowlist(PAGES_ALLOWLIST_PATH, "pages-deploy-allowlist", errors)

    git_set = set(git_paths)
    pages_set = set(pages_paths)

    # 1. 部署白名單必須為 Git 白名單之嚴格子集合
    not_in_git = sorted(pages_set - git_set)
    if not_in_git:
        errors.append(f"[subset] 部署白名單內以下檔案未列入 Git 白名單：{not_in_git}")

    # 2. 部署白名單禁止納入非網站檔案（tests/, gas/, scripts/, 白名單本身等）
    disallowed_in_pages = sorted(
        p for p in pages_paths
        if p in FORBIDDEN_IN_PAGES_ONLY or p.startswith(("tests/", "gas/", "scripts/")) or p.endswith(".md")
    )
    if disallowed_in_pages:
        errors.append(f"[pages] 部署白名單不應包含開發／測試／白名單／文件檔：{disallowed_in_pages}")

    # 3. 檢查 25 張必要靜態圖片均列入部署白名單
    disk_images = sorted(
        p.relative_to(PROJECT_ROOT).as_posix()
        for p in (PROJECT_ROOT / "assets" / "images").rglob("*")
        if p.is_file()
    )
    missing_images = sorted(set(disk_images) - pages_set)
    if len(disk_images) != 25:
        errors.append(f"[images] 本機靜態圖片數量應為 25，實際為 {len(disk_images)}")
    if missing_images:
        errors.append(f"[images] 部署白名單遺漏靜態圖片：{missing_images}")

    # 4. 檢查必要 HTML / CSS / JS / favicon 與 Git 必要設定檔
    missing_pages_core = sorted(REQUIRED_PAGES_CORE - pages_set)
    if missing_pages_core:
        errors.append(f"[pages] 部署白名單缺少必要網站核心檔：{missing_pages_core}")

    missing_git_configs = sorted(REQUIRED_GIT_CONFIGS - git_set)
    if missing_git_configs:
        errors.append(f"[git] Git 白名單缺少必要設定或安全工具檔：{missing_git_configs}")

    # 5. 檢查 .gitignore 是否誤排除白名單內之公開檔案，並列出未納入白名單且未被忽略之候選檔案
    ig_rules = parse_gitignore_rules(GITIGNORE_PATH)
    mistakenly_ignored = sorted(p for p in git_paths if is_ignored_by_rules(p, ig_rules))
    if mistakenly_ignored:
        errors.append(f"[gitignore] 以下白名單公開檔案遭 .gitignore 誤排除：{mistakenly_ignored}")

    uncategorized_non_ignored: list[str] = []
    for p in sorted(PROJECT_ROOT.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(PROJECT_ROOT).as_posix()
        top = rel.split("/")[0]
        if top in ("backups", "node_modules", ".firebase", ".git"):
            continue
        if rel not in git_set and not is_ignored_by_rules(rel, ig_rules):
            uncategorized_non_ignored.append(rel)

    if uncategorized_non_ignored:
        warnings.append(f"偵測到未納入 Git 白名單且未受 .gitignore 忽略之檔案：{uncategorized_non_ignored}")

    # 6. 敏感資料掃描（覆蓋全部 Git 白名單與部署白名單檔案）
    secret_findings, info_notes = scan_sensitive_in_files(git_paths)
    if secret_findings:
        errors.append(f"[secrets] 於白名單檔案中偵測到 {len(secret_findings)} 筆敏感／異常資料項目")

    # 7. 選配 Git 狀態檢核（僅於傳入 --check-git 時執行，絕不自動初始化）
    git_check_result = check_git_tracked_and_staged(git_set, errors) if check_git else {
        "gitInitialized": (PROJECT_ROOT / ".git").exists(),
        "mode": "skipped (default read-only allowlist mode)",
    }

    passed = len(errors) == 0
    return {
        "passed": passed,
        "gitInitialized": (PROJECT_ROOT / ".git").exists(),
        "gitAllowlistCount": len(git_paths),
        "pagesAllowlistCount": len(pages_paths),
        "pagesSubsetVerified": len(not_in_git) == 0,
        "staticImageCount": len(disk_images),
        "missingStaticImages": missing_images,
        "mistakenlyIgnoredPublicFiles": mistakenly_ignored,
        "uncategorizedNonIgnoredFiles": uncategorized_non_ignored,
        "sensitiveFindingsCount": len(secret_findings),
        "sensitiveFindings": secret_findings,
        "infoNotes": info_notes,
        "gitCheck": git_check_result,
        "warnings": warnings,
        "errors": errors,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="V3.0.1 公開檔案白名單與敏感資料本機唯讀驗證工具")
    parser.add_argument("--json", action="store_true", help="以 JSON 格式輸出完整驗證結果")
    parser.add_argument("--check-git", action="store_true", help="（選配）若已初始化 Git，額外檢查已追蹤與暫存區檔案")
    args = parser.parse_args()

    res = run_all_checks(check_git=args.check_git)
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        status = "PASS" if res["passed"] else "FAIL"
        print(f"=== verify-public-files.py 驗證結果：{status} ===")
        print(f"- Git Repository 狀態  : {'INITIALIZED' if res['gitInitialized'] else 'NOT_INITIALIZED'}")
        print(f"- Git 白名單檔案數     : {res['gitAllowlistCount']}")
        print(f"- Pages 部署白名單數   : {res['pagesAllowlistCount']}（子集合驗證：{'PASS' if res['pagesSubsetVerified'] else 'FAIL'}）")
        print(f"- 靜態景點圖片驗證     : {res['staticImageCount']} / 25（缺漏 {len(res['missingStaticImages'])}）")
        print(f"- 誤排除公開檔數量     : {len(res['mistakenlyIgnoredPublicFiles'])}")
        print(f"- 未納白名單且未忽略檔 : {len(res['uncategorizedNonIgnoredFiles'])}")
        print(f"- 敏感資料命中數       : {res['sensitiveFindingsCount']}（Firebase Web 公開設定註記：{len(res['infoNotes'])}）")
        if res["warnings"]:
            print("- 警告：")
            for w in res["warnings"]:
                print(f"  * {w}")
        if res["errors"]:
            print("- 錯誤：")
            for e in res["errors"]:
                print(f"  * {e}")

    return 0 if res["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
