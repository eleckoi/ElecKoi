"""Test the actual JNI installer on an ARM64 device without installing or launching an APK."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

here = Path(__file__).resolve().parent
repo = here.parents[3]
app = repo / "apps/android/app/src/main"
build = repo / "build/android-runtime"
runtime = build / "assets/runtime"
manifest = json.loads((runtime / "manifest.json").read_bytes())


def fixtures(root):
    for name, error, entries in [
        ("parent", "../outside", [("../outside", tarfile.REGTYPE, "")]),
        ("absolute", "/outside", [("/outside", tarfile.REGTYPE, "")]),
        ("link", "dir/bad", [("dir/bad", tarfile.SYMTYPE, "../..")]),
        ("pivot", "pivot/file", [("pivot", tarfile.SYMTYPE, "dir"), ("pivot/file", tarfile.REGTYPE, "")]),
        ("hardlink", "hard", [("hard", tarfile.LNKTYPE, "dir/base")]),
        ("fifo", "pipe", [("pipe", tarfile.FIFOTYPE, "")]),
        ("size", "unpacked size mismatch", [("small", tarfile.REGTYPE, "")]),
        ("digest", "checksum mismatch", [("file", tarfile.REGTYPE, "")]),
    ]:
        case = root / "fixtures" / name
        (case / "runtime").mkdir(parents=True)
        (case / "error").write_text(error, encoding="utf-8")
        spec = json.loads(json.dumps(manifest))
        for index, (fmt, members) in enumerate([
            (tarfile.GNU_FORMAT, [("dir/base", tarfile.REGTYPE, ""), ("dir/" + "x"*110, tarfile.REGTYPE, "")]),
            (tarfile.USTAR_FORMAT, entries),
        ]):
            part = spec["archives"][index]
            path = case / part["asset"]
            with tarfile.open(path, "w:gz", format=fmt) as archive:
                for filename, kind, link in members:
                    info = tarfile.TarInfo(filename)
                    info.type, info.linkname = kind, link
                    if info.isfile():
                        info.size = 1
                    archive.addfile(info, io.BytesIO(b"x"))
            part.update(bytes=path.stat().st_size, sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                        unpackedBytes=4096 * len(members))
        if name == "size":
            part["unpackedBytes"] += 4096
        if name == "digest":
            part["sha256"] = "0"*64
        (case / "runtime/manifest.json").write_text(json.dumps(spec), encoding="utf-8")


def inventory(root):
    entries = {}
    for part in manifest["archives"]:
        with tarfile.open(runtime.parent / part["asset"], "r|gz") as archive:
            for entry in archive:
                name = entry.name.removeprefix("./").rstrip("/")
                if name in ("", "."):
                    continue
                path = part["target"] + "/" + name
                if entry.issym():
                    link = entry.linkname
                    if link.startswith("/"):
                        link = "../" * name.count("/") + link[1:]
                    entries[path] = ("link", link, b"")
                elif entry.isdir():
                    entries[path] = ("dir", format(entry.mode & 0o1777, "o"), b"")
                else:
                    assert entry.isfile()
                    with archive.extractfile(entry) as stream:
                        value = hashlib.file_digest(stream, "sha256").digest()
                    entries[path] = ("file", format(entry.mode & 0o777, "o"), value)
    if entries.get("rootfs/etc/resolv.conf", (None,))[0] == "link":
        del entries["rootfs/etc/resolv.conf"]  # RuntimeInstaller replaces it with a mount target.
    digest = hashlib.sha256()
    with (root / "inventory").open("w", encoding="utf-8", newline="\n") as output:
        for path, (kind, metadata, value) in entries.items():
            output.write(f"{kind}\t{metadata}\t{path}\n")
            digest.update(value)
    return f"Verified entries={len(entries)} sha256={digest.hexdigest()}"


def run(serial, temp):
    sdk = Path(os.environ["ANDROID_HOME"])
    jar = sdk / "platforms/android-37.2/android.jar"
    classes = temp / "classes"
    payload = temp / "payload"
    payload.mkdir()
    sources = ["RuntimeArchiveCopy", "RuntimeInstaller", "RuntimeInstallProgress", "RuntimeArchiveExtractor", "RuntimePaths"]
    subprocess.run([Path(os.environ["JAVA_HOME"]) / "bin/javac", "--release", "17", "-encoding", "UTF-8",
                    "-cp", jar, "-d", classes, *[app / f"java/com/eleckoi/app/{name}.java" for name in sources],
                    here / "RuntimeArchiveProbe.java"], check=True)
    subprocess.run([sdk / "build-tools/37.0.0/d8.bat", "--lib", jar, "--min-api", "27", "--output", payload,
                    *classes.rglob("*.class")], check=True)
    fixtures(payload)
    expected = inventory(payload)

    def adb(*args):
        return subprocess.check_output(["adb", "-s", serial, *args], encoding="utf-8").strip()

    remote = adb("shell", "mktemp -d /data/local/tmp/eleckoi-extract-XXXXXXXX")
    if not re.fullmatch(r"/data/local/tmp/eleckoi-extract-[a-zA-Z0-9]{8}", remote):
        raise RuntimeError(f"Unexpected device directory {remote!r}")
    try:
        adb("push", *payload.iterdir(), runtime, build / "jniLibs/arm64-v8a/libeleckoi_archive.so",
            app / "jniLibs/arm64-v8a/libeleckoi_glibc_portable.so", remote + "/")
        result = adb("shell", f"cd {remote} && chmod 444 classes.dex && dalvikvm64 -Djava.library.path={remote} "
                              f"-cp {remote}/classes.dex com.eleckoi.app.RuntimeArchiveProbe {remote}")
        print(result)
        success = re.search(r"Installed and reopened ([0-9a-f]{20})$", result)
        if not success or expected not in result:
            raise AssertionError(expected)
        for program in ("node -v", "git --version"):
            print(adb("shell", f"cd {remote}/installations/{success[1]} && chmod 755 {remote}/libeleckoi_glibc_portable.so "
                               f"&& {remote}/libeleckoi_glibc_portable.so --inhibit-cache --library-path "
                               f"rootfs/usr/glibc/lib:rootfs/usr/lib/aarch64-linux-gnu rootfs/usr/bin/{program}"))
    finally:
        adb("shell", f"rm -rf {remote}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    with tempfile.TemporaryDirectory() as directory:
        run(parser.parse_args().serial, Path(directory))
