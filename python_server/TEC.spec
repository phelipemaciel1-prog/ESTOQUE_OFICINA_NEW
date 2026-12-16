# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
from PyInstaller.utils.hooks import collect_all

project_root = Path(".").resolve()

extra_datas = [
    (str(project_root / "dist"), "dist"),
    (str(project_root / "windows_scripts" / "refrimaxx.ico"), "windows_scripts"),
]
extra_binaries = []
extra_hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.protocols.websockets.websockets_impl",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "websockets",
    "openpyxl",
    "xlrd",
    "qrcode",
    "PIL",
    "cryptography",
    "cryptography.x509",
    "cryptography.hazmat.primitives.asymmetric.rsa",
    "desktop_shell",
    "native_drag",
    "webview",
    "webview.platforms.winforms",
    "webview.platforms.edgechromium",
    "pythonnet",
    "clr_loader",
    "clr",
]

for _pkg in ("webview", "pythonnet", "clr_loader"):
    try:
        _d, _b, _h = collect_all(_pkg)
        extra_datas += _d
        extra_binaries += _b
        extra_hiddenimports += _h
    except Exception:
        pass

a = Analysis(
    [str(project_root / "python_server" / "main.py")],
    pathex=[str(project_root / "python_server")],
    binaries=extra_binaries,
    datas=extra_datas,
    hiddenimports=extra_hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="ControleEstoqueTEC",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch="x86_64",
    icon=str(project_root / "windows_scripts" / "refrimaxx.ico"),
    version=str(project_root / "python_server" / "version_info.txt"),
)
