"""Build the APK's tar/gzip reader from a digest-pinned libarchive release."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import urllib.request

repo = Path(__file__).resolve().parents[2]
native = repo / "native/android-runtime"
lock = json.loads((native / "native-build-lock.json").read_bytes())
spec = lock["libarchive"]
sdk = Path(os.environ["ANDROID_HOME"])
ndk = Path(os.environ.get("ANDROID_NDK_HOME", sdk / "ndk" / lock["androidNdkVersion"]))
cmake = sdk / "cmake" / lock["cmakeVersion"] / "bin"
base = repo / "build/android-runtime"
archive = base / "downloads" / Path(spec["url"]).name
archive.parent.mkdir(parents=True, exist_ok=True)
if not archive.exists():
    with urllib.request.urlopen(spec["url"], timeout=90) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != spec["sha256"]:
        raise ValueError("Unexpected libarchive release digest")
    archive.write_bytes(data)
if hashlib.sha256(archive.read_bytes()).hexdigest() != spec["sha256"]:
    raise ValueError("Invalid cached libarchive release")

# Configure once per build recipe, source digest and toolchain, not per APK variant.
key = hashlib.sha256(Path(__file__).read_bytes() + json.dumps(lock).encode()).hexdigest()
cache = base / "libarchive" / key[:12]
source = cache / ("libarchive-" + spec["version"])
build = cache / "build"
if not (build / "build.ninja").is_file():
    with tarfile.open(archive) as tar:
        for item in tar:
            if not (item.isfile() or item.isdir()) or not (cache / item.name).resolve().is_relative_to(source):
                raise ValueError(f"Unexpected libarchive source entry: {item.name}")
            tar.extract(item, cache)
    disabled = ("OPENSSL MD LIBB2 LZ4 LZMA ZSTD BZip2 LIBXML2 BSDXML EXPAT PCREPOSIX "
                "PCRE2POSIX LIBGCC TAR CPIO CAT UNZIP XATTR ACL ICONV TEST INSTALL")
    subprocess.run([
        cmake / "cmake.exe", "-S", source, "-B", build, "-G", "Ninja",
        f"-DCMAKE_MAKE_PROGRAM={cmake / 'ninja.exe'}",
        f"-DCMAKE_TOOLCHAIN_FILE={ndk / 'build/cmake/android.toolchain.cmake'}",
        "-DANDROID_ABI=arm64-v8a", f"-DANDROID_PLATFORM=android-{lock['androidApi']}",
        "-DCMAKE_BUILD_TYPE=MinSizeRel", "-DBUILD_SHARED_LIBS=OFF",
        "-DCMAKE_POSITION_INDEPENDENT_CODE=ON", "-DENABLE_ZLIB=ON",
        *[f"-DENABLE_{feature}=OFF" for feature in disabled.split()]
    ], check=True)
subprocess.run([cmake / "cmake.exe", "--build", build, "--target", "archive_static", "-j", "2"], check=True)

output = base / "jniLibs/arm64-v8a/libeleckoi_archive.so"
output.parent.mkdir(parents=True, exist_ok=True)
compiler = ndk / "toolchains/llvm/prebuilt/windows-x86_64/bin/clang++.exe"
subprocess.run([
    compiler, f"--target=aarch64-linux-android{lock['androidApi']}", "-std=c++17",
    "-Oz", "-Wall", "-Wextra", "-Werror", "-fPIC", "-fvisibility=hidden", "-static-libstdc++",
    "-shared", "-Wl,-z,max-page-size=16384,-z,defs,--gc-sections,--exclude-libs,ALL,-s",
    "-Wl,-soname,libeleckoi_archive.so", "-I", source / "libarchive",
    native / "runtime-archive.cpp", build / "libarchive/libarchive.a", "-lz", "-o", output,
], check=True)
notices = base / "assets/licenses/libarchive"
notices.mkdir(parents=True, exist_ok=True)
shutil.copyfile(source / "COPYING", notices / "COPYING.txt")
# The upstream distribution notice also requires the individual source notices.
licenses = {}
for path in sorted((source / "libarchive").glob("*.[ch]")):
    text = path.read_text(encoding="utf-8", errors="replace")
    for block in re.findall(r"/\*.*?\*/", text, flags=re.S):
        if "copyright" in block.lower() and "redistribution" in block.lower():
            licenses.setdefault(block, []).append(path.name)
(notices / "NOTICE.txt").write_text(
    "\n\n".join(", ".join(names) + "\n" + text for text, names in licenses.items()), encoding="utf-8")
print(f"Built {output.name} with libarchive {spec['version']} ({output.stat().st_size} bytes)")
