"""Create a standalone Windows x64 executable from an installed CPython."""

from __future__ import annotations

import argparse
from importlib.metadata import distribution
import io
from pathlib import Path
import struct
import subprocess
import sys
import zipfile


DEPENDENCIES = ("pypdf", "python-docx", "lxml", "typing-extensions", "Pillow", "latex2mathml", "mathml2omml")
OMIT_STDLIB = {"ensurepip", "idlelib", "lib2to3", "test", "tkinter", "turtledemo", "venv", "site-packages"}


def include(path: Path) -> bool:
    return all(part != "__pycache__" and not part.startswith(".") for part in path.parts)


def add(archive: zipfile.ZipFile, name: str, content: bytes, compression=zipfile.ZIP_DEFLATED) -> None:
    item = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
    item.compress_type = compression
    archive.writestr(item, content, compresslevel=6)


def add_file(archive: zipfile.ZipFile, path: Path, name: str) -> None:
    add(archive, name, path.read_bytes())


def bundle_runtime(archive: zipfile.ZipFile) -> None:
    home = Path(sys.base_prefix)
    tag = f"{sys.version_info.major}{sys.version_info.minor}"
    for name in ("python.exe", "python3.dll", f"python{tag}.dll", "vcruntime140.dll", "vcruntime140_1.dll", "LICENSE.txt"):
        add_file(archive, home / name, f"python/{name}")
    for path in sorted((home / "DLLs").iterdir()):
        if path.suffix in {".pyd", ".dll"} and not path.name.startswith(("_test", "_ctypes_test", "_tkinter", "tcl", "tk")):
            add_file(archive, path, f"python/DLLs/{path.name}")

    stdlib = home / "Lib"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as inner:
        for entry in sorted(stdlib.iterdir()):
            if entry.name in OMIT_STDLIB or not include(Path(entry.name)):
                continue
            paths = sorted(entry.rglob("*.py")) if entry.is_dir() else [entry]
            for path in paths:
                relative = path.relative_to(stdlib)
                if path.suffix == ".py" and include(relative):
                    add_file(inner, path, relative.as_posix())
    add(archive, f"python/python{tag}.zip", buffer.getvalue(), zipfile.ZIP_STORED)
    add(
        archive,
        f"python/python{tag}._pth",
        f"python{tag}.zip\n.\nDLLs\nLib\\site-packages\n..\\app\n".encode("ascii"),
    )

    notices = [
        "Third-party components included in Academic Harness",
        f"CPython {sys.version.split()[0]} — python/LICENSE.txt",
    ]
    for name in DEPENDENCIES:
        library = distribution(name)
        notices.append(f"{name} {library.version} — python/Lib/site-packages/*dist-info")
        for entry in sorted(library.files or ()):
            relative = Path(*entry.parts)
            if relative.is_absolute() or ".." in relative.parts or not include(relative):
                continue
            path = Path(library.locate_file(entry))
            if path.is_file():
                add_file(archive, path, f"python/Lib/site-packages/{relative.as_posix()}")
    add(archive, "app/THIRD-PARTY-NOTICES.txt", ("\n".join(notices) + "\n").encode("utf-8"))


def bundle_app(archive: zipfile.ZipFile, app: Path, probe: bool) -> None:
    if probe:
        add_file(archive, app / "tools" / "runtime_probe.py", "app/app.py")
        return
    if not (app / "app.py").is_file():
        raise ValueError("Application has no app.py")
    for path in sorted(app.glob("*.py")):
        add_file(archive, path, f"app/{path.name}")
    for name in ("static", "sample", "notices"):
        folder = app / name
        if not folder.is_dir():
            raise ValueError(f"Application has no {name}/ assets")
        for path in sorted(folder.rglob("*")):
            relative = path.relative_to(app)
            if path.is_file() and include(relative):
                add_file(archive, path, f"app/{relative.as_posix()}")


def write_icon(path: Path) -> None:
    from PIL import Image, ImageDraw

    image = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((10, 10, 246, 246), radius=48, fill="#142319")
    draw.line([(58, 65), (58, 194), (201, 194)], fill="#789683", width=10)
    draw.line([(66, 170), (94, 150), (128, 122), (161, 103), (194, 89)], fill="#bef08a", width=13, joint="curve")
    for x, y in [(94, 150), (128, 122), (161, 103), (194, 89)]:
        draw.ellipse((x - 8, y - 8, x + 8, y + 8), fill="#bef08a")
    image.save(path, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--build-dir", required=True, type=Path)
    parser.add_argument("--probe", action="store_true", help="package the dependency smoke probe instead")
    options = parser.parse_args()

    if sys.platform != "win32" or struct.calcsize("P") != 8:
        parser.error("Build with 64-bit CPython on Windows.")
    from os import environ

    framework = Path(environ["WINDIR"]) / "Microsoft.NET" / "Framework64" / "v4.0.30319"
    compiler = framework / "csc.exe"
    if not compiler.is_file():
        parser.error("The .NET Framework C# compiler csc.exe is required.")

    tools = Path(__file__).resolve().parent
    app = tools.parent
    output = options.output.resolve()
    build = options.build_dir.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    build.mkdir(parents=True, exist_ok=True)
    payload = build / "academic-harness-payload.zip"
    with zipfile.ZipFile(payload, "w", allowZip64=True) as archive:
        bundle_runtime(archive)
        bundle_app(archive, app, options.probe)
    icon = build / "academic-harness.ico"
    write_icon(icon)

    subprocess.run(
        [
            str(compiler), "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
            f"/out:{output}", f"/resource:{payload},AcademicHarness.Payload",
            f"/win32icon:{icon}",
            "/reference:System.IO.Compression.dll", "/reference:System.Windows.Forms.dll",
            str(tools / "windows_launcher.cs"),
        ],
        check=True,
        cwd=build,
    )
    print(f"Built {output} ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
