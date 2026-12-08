#!/usr/bin/env python3
"""
Build the standalone offline Android APK for INFI-TAC with bundled
ML Kit Chinese+Latin OCR + PdfRenderer + Native GitHub Release Auto-Updater.

Signing credentials are read from `android/keystore.properties` or environment variables:
  INFI_KEYSTORE_PATH, INFI_KEYSTORE_PASS, INFI_KEY_ALIAS, INFI_KEY_PASS

Output: dist/INFI-TAC-N5.3.apk
"""
import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ANDROID_DIR = ROOT / "android"
APP_MAIN = ANDROID_DIR / "app" / "src" / "main"
KEYSTORE_PROPS = ANDROID_DIR / "keystore.properties"
DIST_DIR = ROOT / "dist"
OUT_APK = DIST_DIR / "INFI-TAC-N5.3.apk"


def _detect_java_home():
    candidates = [
        os.environ.get("JAVA_HOME"),
        Path.home() / "tools" / "jdk-21",
        Path.home() / "tools" / "jdk-17",
    ]
    for c in candidates:
        if c and (Path(c) / "bin" / ("javac.exe" if os.name == "nt" else "javac")).exists():
            return Path(c)
    return Path(os.environ.get("JAVA_HOME", str(Path.home() / "tools" / "jdk-21")))


def _detect_android_home():
    candidates = [
        os.environ.get("ANDROID_HOME"),
        os.environ.get("ANDROID_SDK_ROOT"),
        Path.home() / "AppData" / "Local" / "Android" / "Sdk",
        Path.home() / "Android" / "Sdk",
        Path.home() / "Library" / "Android" / "sdk",
    ]
    for c in candidates:
        if c and (Path(c) / "build-tools").exists():
            return Path(c)
    return Path(os.environ.get("ANDROID_HOME", str(Path.home() / "AppData" / "Local" / "Android" / "Sdk")))


JAVA_HOME = _detect_java_home()
ANDROID_HOME = _detect_android_home()
BT_DIR = (
    sorted((ANDROID_HOME / "build-tools").iterdir())[-1]
    if (ANDROID_HOME / "build-tools").exists()
    else ANDROID_HOME / "build-tools" / "35.0.0"
)
APKSIGNER = BT_DIR / ("apksigner.bat" if os.name == "nt" else "apksigner")

WEB_FILES = ["index.html", "manifest.webmanifest"]
WEB_DIRS = ["styles", "icons", "vendor", "data", "src"]


def run(cmd, cwd=None):
    print("+", " ".join(str(c) for c in cmd), flush=True)
    e = os.environ.copy()
    e["JAVA_HOME"] = str(JAVA_HOME)
    e["ANDROID_HOME"] = str(ANDROID_HOME)
    e["ANDROID_SDK_ROOT"] = str(ANDROID_HOME)
    sep = ";" if os.name == "nt" else ":"
    e["PATH"] = f"{JAVA_HOME / 'bin'}{sep}{e.get('PATH', '')}"
    res = subprocess.run([str(c) for c in cmd], cwd=str(cwd) if cwd else None, env=e, capture_output=True)
    stdout = (res.stdout or b"").decode("utf-8", errors="replace").strip()
    stderr = (res.stderr or b"").decode("utf-8", errors="replace").strip()
    if stdout:
        print(stdout, flush=True)
    if stderr:
        print(stderr, flush=True)
    if res.returncode != 0:
        sys.exit(f"Command failed with exit code {res.returncode}")
    return res


def load_keystore_properties():
    props = {}
    if KEYSTORE_PROPS.exists():
        for line in KEYSTORE_PROPS.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            props[k.strip()] = v.strip()
    return props


def verify_signing_ready(allow_debug=False):
    props = load_keystore_properties()
    store_path = os.environ.get("INFI_KEYSTORE_PATH") or props.get("storeFile")
    store_pass = os.environ.get("INFI_KEYSTORE_PASS") or props.get("storePassword")
    key_alias = os.environ.get("INFI_KEY_ALIAS") or props.get("keyAlias")
    key_pass = os.environ.get("INFI_KEY_PASS") or props.get("keyPassword")

    if store_path and store_pass and key_alias and key_pass:
        ks_file = Path(store_path)
        if not ks_file.is_absolute():
            ks_file = ANDROID_DIR / ks_file
        if ks_file.exists():
            return True

    if allow_debug:
        print("WARNING: No release keystore configured; building with default debug signature.", flush=True)
        return False

    sys.exit(
        "ERROR: Release signing keystore is not configured!\n"
        "Copy android/keystore.properties.example -> android/keystore.properties and point to your .jks file,\n"
        "or pass --allow-debug for a local unsigned/debug-signed test build."
    )


def stage_assets():
    # Copy launcher icons
    for folder, src_icon in [
        ("mipmap-xxhdpi", ROOT / "icons" / "icon-192.png"),
        ("mipmap-xxxhdpi", ROOT / "icons" / "icon-512.png"),
    ]:
        dst_dir = APP_MAIN / "res" / folder
        dst_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_icon, dst_dir / "ic_launcher.png")

    # Stage web bundle into app/src/main/assets/www/
    www = APP_MAIN / "assets" / "www"
    if www.exists():
        shutil.rmtree(www)
    www.mkdir(parents=True)
    for f in WEB_FILES:
        shutil.copy2(ROOT / f, www / f)
    for d in WEB_DIRS:
        shutil.copytree(ROOT / d, www / d)


def sync_local_properties():
    escaped = str(ANDROID_HOME).replace("\\", "\\\\").replace(":", "\\:")
    (ANDROID_DIR / "local.properties").write_text(f"sdk.dir={escaped}\n", encoding="utf-8")


def build(allow_debug=False):
    verify_signing_ready(allow_debug=allow_debug)
    sync_local_properties()
    stage_assets()

    gradlew = ANDROID_DIR / ("gradlew.bat" if os.name == "nt" else "gradlew")
    if not gradlew.exists():
        sys.exit(f"Missing Gradle wrapper: {gradlew}")

    run([gradlew, ":app:assembleRelease", "--no-daemon"], cwd=ANDROID_DIR)

    built_apk = ANDROID_DIR / "app" / "build" / "outputs" / "apk" / "release" / "app-release.apk"
    if not built_apk.exists():
        sys.exit(f"Expected APK not found: {built_apk}")

    DIST_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(built_apk, OUT_APK)

    if APKSIGNER.exists():
        run([APKSIGNER, "verify", "--verbose", OUT_APK])

    size_mb = OUT_APK.stat().st_size / 1024 / 1024
    print(f"\nSUCCESS! Built signed APK: {OUT_APK} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build INFI-TAC Android APK")
    parser.add_argument("--allow-debug", action="store_true", help="Allow debug-signed build when release keystore is absent")
    args = parser.parse_args()
    build(allow_debug=args.allow_debug)
