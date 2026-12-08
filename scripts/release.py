#!/usr/bin/env python3
"""
Local one-click release script for INFI-TAC.

Usage:
  python scripts/release.py 1.5.1 --notes "- 修复 xxx\n- 新增 yyy"
  python scripts/release.py 1.5.1 --notes-file notes.md
  python scripts/release.py 1.5.1 --notes "测试打包" --skip-publish

What it automates:
  1. Synchronizes version & versionCode across package.json, src/version.js,
     android/app/build.gradle, and sw.js
  2. Runs full Node unit test suite (aborts on any failure)
  3. Builds & verifies the release-signed APK (dist/INFI-TAC-N5.3.apk)
  4. Computes exact APK size & SHA-256 and updates root version.json
     (used by jsDelivr / Fastly domestic China CDN fallback)
  5. Commits release metadata, creates annotated tag vX.Y.Z, pushes to GitHub,
     and publishes/updates the GitHub Release with INFI-TAC-N5.3.apk attached
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKAGE_JSON = ROOT / "package.json"
VERSION_JS = ROOT / "src" / "version.js"
BUILD_GRADLE = ROOT / "android" / "app" / "build.gradle"
SW_JS = ROOT / "sw.js"
VERSION_MANIFEST = ROOT / "version.json"
APK_PATH = ROOT / "dist" / "INFI-TAC-N5.3.apk"

GITHUB_OWNER = "exsaopig"
GITHUB_REPO = "INFI-TAC"
APK_ASSET_NAME = "INFI-TAC-N5.3.apk"


def run(cmd, cwd=ROOT, check=True, capture=False):
    print("+", " ".join(str(c) for c in cmd), flush=True)
    res = subprocess.run(
        [str(c) for c in cmd],
        cwd=str(cwd),
        capture_output=capture,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if check and res.returncode != 0:
        if capture:
            if res.stdout:
                print(res.stdout)
            if res.stderr:
                print(res.stderr, file=sys.stderr)
        sys.exit(f"Command failed (exit {res.returncode}): {' '.join(str(c) for c in cmd)}")
    return res


def validate_semver(ver):
    clean = ver.strip().lstrip("vV")
    if not re.fullmatch(r"\d+\.\d+\.\d+", clean):
        sys.exit(f"Invalid semantic version '{ver}'. Expected format like 1.5.1")
    return clean


def read_current_version_info():
    pkg = json.loads(PACKAGE_JSON.read_text(encoding="utf-8"))
    cur_ver = pkg.get("version", "0.0.0")
    gradle_txt = BUILD_GRADLE.read_text(encoding="utf-8")
    m = re.search(r"versionCode\s+(\d+)", gradle_txt)
    cur_code = int(m.group(1)) if m else 1
    return cur_ver, cur_code


def sync_version_files(version, version_code):
    # 1. package.json
    pkg = json.loads(PACKAGE_JSON.read_text(encoding="utf-8"))
    pkg["version"] = version
    PACKAGE_JSON.write_text(json.dumps(pkg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # 2. src/version.js
    ver_js = VERSION_JS.read_text(encoding="utf-8")
    ver_js = re.sub(r"export const APP_VERSION = '[^']+';", f"export const APP_VERSION = '{version}';", ver_js)
    ver_js = re.sub(r"export const APP_VERSION_CODE = \d+;", f"export const APP_VERSION_CODE = {version_code};", ver_js)
    VERSION_JS.write_text(ver_js, encoding="utf-8")

    # 3. android/app/build.gradle
    gradle = BUILD_GRADLE.read_text(encoding="utf-8")
    gradle = re.sub(r"(versionCode\s+)\d+", rf"\g<1>{version_code}", gradle, count=1)
    gradle = re.sub(r'(versionName\s+)"[^"]+"', rf'\g<1>"{version}"', gradle, count=1)
    BUILD_GRADLE.write_text(gradle, encoding="utf-8")

    # 4. sw.js cache key bump
    sw = SW_JS.read_text(encoding="utf-8")
    sw = re.sub(
        r"const CACHE_NAME = 'infi-tac-n53-v\d+';",
        f"const CACHE_NAME = 'infi-tac-n53-v{version_code + 4}';",
        sw,
        count=1,
    )
    SW_JS.write_text(sw, encoding="utf-8")
    print(f"Synced version -> v{version} (versionCode {version_code})")


def compute_sha256(file_path):
    h = hashlib.sha256()
    with open(file_path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def write_version_manifest(version, version_code, notes, apk_size, apk_sha256):
    tag = f"v{version}"
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest = {
        "version": version,
        "versionCode": version_code,
        "tag": tag,
        "publishedAt": now_iso,
        "apkName": APK_ASSET_NAME,
        "apkSize": apk_size,
        "apkSha256": apk_sha256,
        "downloadUrl": f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases/download/{tag}/{APK_ASSET_NAME}",
        "releaseUrl": f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases/tag/{tag}",
        "notes": notes,
    }
    VERSION_MANIFEST.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Updated {VERSION_MANIFEST.name} (size={apk_size:,} B, sha256={apk_sha256[:12]}...)")
    return manifest


def publish_to_github(version, notes, apk_sha256, no_commit=False):
    tag = f"v{version}"

    # Verify gh auth before pushing
    run(["gh", "auth", "status"])

    if not no_commit:
        status = run(["git", "status", "--porcelain"], capture=True).stdout.strip()
        if status:
            run(["git", "add", "-A"])
            run(["git", "commit", "-m", f"chore(release): {tag}"])

    # Create or update tag & push main + tag
    run(["git", "tag", "-f", "-a", tag, "-m", f"Release {tag}"])
    run(["git", "push", "origin", "main"])
    run(["git", "push", "origin", tag, "--force"])

    # Best-effort purge jsDelivr CDN cache so version.json reflects the new release immediately
    purge_url = f"https://purge.jsdelivr.net/gh/{GITHUB_OWNER}/{GITHUB_REPO}@main/version.json"
    try:
        req = urllib.request.Request(purge_url, headers={"User-Agent": "INFI-TAC-Release/1.5"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            print(f"Purged jsDelivr CDN cache ({resp.status}): {purge_url}")
    except Exception as exc:
        print(f"Note: jsDelivr cache purge skipped ({exc})")

    full_notes = (
        f"{notes.strip()}\n\n"
        f"---\n"
        f"- **Android APK**：`{APK_ASSET_NAME}`\n"
        f"- **SHA-256**：`{apk_sha256}`\n"
        f"- **国内用户提示**：已在 App 内置更新器支持国内镜像自动加速与故障切换；首次安装请从下方 Assets 下载 APK。"
    )

    # If release already exists, upload/replace asset & update notes; otherwise create new
    exists = run(["gh", "release", "view", tag], check=False, capture=True).returncode == 0
    if exists:
        run(["gh", "release", "upload", tag, str(APK_PATH), "--clobber"])
        run(["gh", "release", "edit", tag, "--title", f"INFI-TAC {tag}", "--notes", full_notes])
    else:
        run([
            "gh", "release", "create", tag, str(APK_PATH),
            "--title", f"INFI-TAC {tag}",
            "--notes", full_notes,
        ])

    print(f"\nRELEASE PUBLISHED! https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases/tag/{tag}")


def main():
    parser = argparse.ArgumentParser(description="One-click local release tool for INFI-TAC")
    parser.add_argument("version", help="New semantic version, e.g. 1.5.1")
    parser.add_argument("--version-code", type=int, default=None, help="Explicit Android versionCode (default: auto +1)")
    parser.add_argument("--notes", default="", help="Release changelog text (supports \\n)")
    parser.add_argument("--notes-file", default="", help="Read release changelog from a Markdown file")
    parser.add_argument("--skip-tests", action="store_true", help="Skip Node unit tests")
    parser.add_argument("--skip-publish", action="store_true", help="Build and update version.json locally without pushing or creating GitHub Release")
    parser.add_argument("--no-commit", action="store_true", help="Do not auto-commit before tagging/pushing")
    args = parser.parse_args()

    version = validate_semver(args.version)
    cur_ver, cur_code = read_current_version_info()

    if args.version_code is not None:
        version_code = args.version_code
    elif version != cur_ver:
        version_code = cur_code + 1
    else:
        version_code = cur_code

    if args.notes_file:
        notes = Path(args.notes_file).read_text(encoding="utf-8").strip()
    elif args.notes:
        notes = args.notes.replace("\\n", "\n").strip()
    else:
        notes = f"INFI-TAC v{version} 更新发布。"

    sync_version_files(version, version_code)

    if not args.skip_tests:
        run(["node", "--test", "tests/*.test.mjs"])

    run([sys.executable, str(ROOT / "scripts" / "build_apk.py")])

    if not APK_PATH.exists():
        sys.exit(f"Built APK missing at {APK_PATH}")

    apk_size = APK_PATH.stat().st_size
    apk_sha256 = compute_sha256(APK_PATH)
    write_version_manifest(version, version_code, notes, apk_size, apk_sha256)

    if not args.skip_publish:
        publish_to_github(version, notes, apk_sha256, no_commit=args.no_commit)
    else:
        print("\nDry build complete (--skip-publish). Ready to review or publish.")


if __name__ == "__main__":
    main()
