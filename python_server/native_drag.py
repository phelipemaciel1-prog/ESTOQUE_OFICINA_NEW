"""
Motor nativo de arraste de arquivos (OLE SHDoDragDrop / CF_HDROP) para Windows.

Permite arrastar fotos e PDFs diretamente da janela desktop (PyWebView / WebView2)
para abas do Google Chrome (LogSmart, WhatsApp Web), Windows Explorer ou qualquer
aplicativo do PC como arquivos reais do sistema operacional (DROPEFFECT_COPY).
"""

from __future__ import annotations

import ctypes
import os
import threading
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional

DROPEFFECT_NONE = 0
DROPEFFECT_COPY = 1
VK_LBUTTON = 0x01
DRAGDROP_S_DROP = 0x00040100
DRAGDROP_S_CANCEL = 0x00040101

_drag_lock = threading.Lock()


class _GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", ctypes.c_uint32),
        ("Data2", ctypes.c_uint16),
        ("Data3", ctypes.c_uint16),
        ("Data4", ctypes.c_ubyte * 8),
    ]


# IID_IDataObject = {0000010E-0000-0000-C000-000000000046}
_IID_IDATAOBJECT = _GUID(
    0x0000010E,
    0x0000,
    0x0000,
    (ctypes.c_ubyte * 8)(0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46),
)


def is_native_drag_supported() -> bool:
    return os.name == "nt"


def normalize_drag_file_paths(file_paths: Iterable[str | Path]) -> List[Path]:
    """Filtra apenas caminhos existentes de arquivos reais dentro da mesma pasta pai."""
    resolved: List[Path] = []
    seen = set()
    parent_key: Optional[str] = None
    for raw in file_paths:
        if not raw:
            continue
        try:
            p = Path(raw).resolve()
        except OSError:
            continue
        if not p.is_file():
            continue
        p_key = str(p).lower()
        if p_key in seen:
            continue
        cur_parent = str(p.parent).lower()
        if parent_key is None:
            parent_key = cur_parent
        elif cur_parent != parent_key:
            continue
        seen.add(p_key)
        resolved.append(p)
    return resolved


def _is_left_mouse_button_down() -> bool:
    if os.name != "nt":
        return False
    try:
        user32 = ctypes.windll.user32
        user32.GetAsyncKeyState.argtypes = [ctypes.c_int]
        user32.GetAsyncKeyState.restype = ctypes.c_short
        return bool(user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000)
    except Exception:
        return True


def _execute_sh_do_drag_drop_sta(paths: List[Path], hwnd: int = 0) -> Dict[str, Any]:
    """
    Executa SHCreateDataObject + SHDoDragDrop na thread STA atual.
    Todos os ponteiros Win32 usam c_void_p explícito (seguro em Windows 64-bit).
    """
    if os.name != "nt":
        return {"ok": False, "supported": False, "error": "Disponível apenas no Windows."}
    if not paths:
        return {"ok": False, "supported": True, "error": "Nenhum arquivo válido para arrastar."}

    ole32 = ctypes.windll.ole32
    shell32 = ctypes.windll.shell32
    user32 = ctypes.windll.user32

    ole32.OleInitialize.argtypes = [ctypes.c_void_p]
    ole32.OleInitialize.restype = ctypes.c_long
    ole32.OleUninitialize.argtypes = []
    ole32.OleUninitialize.restype = None

    shell32.ILCreateFromPathW.argtypes = [ctypes.c_wchar_p]
    shell32.ILCreateFromPathW.restype = ctypes.c_void_p
    shell32.ILFindLastID.argtypes = [ctypes.c_void_p]
    shell32.ILFindLastID.restype = ctypes.c_void_p
    shell32.ILFree.argtypes = [ctypes.c_void_p]
    shell32.ILFree.restype = None
    shell32.SHCreateDataObject.argtypes = [
        ctypes.c_void_p,
        ctypes.c_uint,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.c_void_p,
        ctypes.POINTER(_GUID),
        ctypes.POINTER(ctypes.c_void_p),
    ]
    shell32.SHCreateDataObject.restype = ctypes.c_long
    shell32.SHDoDragDrop.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_uint32,
        ctypes.POINTER(ctypes.c_uint32),
    ]
    shell32.SHDoDragDrop.restype = ctypes.c_long

    user32.ReleaseCapture.argtypes = []
    user32.ReleaseCapture.restype = ctypes.c_int

    ole_hr = ole32.OleInitialize(None)
    # S_OK (0) ou S_FALSE (1) indicam que OLE foi inicializado nesta thread STA
    ole_needs_uninit = ole_hr in (0, 1)

    folder_pidl = None
    full_pidls: List[int] = []
    data_obj = ctypes.c_void_p()

    try:
        if not _is_left_mouse_button_down():
            return {"ok": False, "supported": True, "cancelled": True, "reason": "mouse_released"}

        parent_dir = str(paths[0].parent)
        folder_pidl = shell32.ILCreateFromPathW(parent_dir)
        if not folder_pidl:
            return {"ok": False, "supported": True, "error": "Falha ao resolver pasta do anexo."}

        child_pidls: List[int] = []
        for fp in paths:
            full_pidl = shell32.ILCreateFromPathW(str(fp))
            if not full_pidl:
                continue
            full_pidls.append(full_pidl)
            child = shell32.ILFindLastID(full_pidl)
            if child:
                child_pidls.append(child)

        if not child_pidls:
            return {"ok": False, "supported": True, "error": "Falha ao criar PIDL dos arquivos."}

        apidl_type = ctypes.c_void_p * len(child_pidls)
        apidl = apidl_type(*child_pidls)

        hr = shell32.SHCreateDataObject(
            ctypes.c_void_p(folder_pidl),
            len(child_pidls),
            apidl,
            None,
            ctypes.byref(_IID_IDATAOBJECT),
            ctypes.byref(data_obj),
        )
        if hr != 0 or not data_obj.value:
            return {
                "ok": False,
                "supported": True,
                "error": f"SHCreateDataObject falhou (HRESULT=0x{hr & 0xFFFFFFFF:08X}).",
            }

        # Libera captura residual do WebView2 antes de iniciar o loop OLE do Windows
        try:
            user32.ReleaseCapture()
        except Exception:
            pass

        effect = ctypes.c_uint32(DROPEFFECT_NONE)
        drag_hr = shell32.SHDoDragDrop(
            ctypes.c_void_p(hwnd) if hwnd else None,
            data_obj,
            None,
            DROPEFFECT_COPY,
            ctypes.byref(effect),
        )
        hr_u32 = drag_hr & 0xFFFFFFFF
        dropped = hr_u32 == DRAGDROP_S_DROP and effect.value != DROPEFFECT_NONE
        return {
            "ok": True,
            "supported": True,
            "dropped": dropped,
            "cancelled": hr_u32 == DRAGDROP_S_CANCEL,
            "effect": int(effect.value),
            "count": len(child_pidls),
        }
    except Exception as exc:
        return {"ok": False, "supported": True, "error": str(exc)}
    finally:
        if data_obj.value:
            try:
                vtable = ctypes.cast(
                    data_obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))
                ).contents
                release_fn = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vtable[2])
                release_fn(data_obj)
            except Exception:
                pass
        for pidl in full_pidls:
            try:
                shell32.ILFree(ctypes.c_void_p(pidl))
            except Exception:
                pass
        if folder_pidl:
            try:
                shell32.ILFree(ctypes.c_void_p(folder_pidl))
            except Exception:
                pass
        if ole_needs_uninit:
            try:
                ole32.OleUninitialize()
            except Exception:
                pass


def start_native_file_drag(
    file_paths: Iterable[str | Path],
    *,
    hwnd: int = 0,
    ui_dispatcher: Optional[Callable[[Callable[[], None]], bool]] = None,
) -> Dict[str, Any]:
    """
    Inicia arraste nativo de 1 ou mais arquivos reais no Windows (CF_HDROP / COPY).

    Quando `ui_dispatcher` é fornecido (ex: WinForms `BeginInvoke`), o arraste OLE roda
    de forma assíncrona na própria thread UI STA da janela sem travar o callback JS.
    Caso contrário, roda em uma thread STA dedicada.
    """
    if not is_native_drag_supported():
        return {"ok": False, "supported": False, "error": "Arraste nativo disponível apenas no Windows."}

    paths = normalize_drag_file_paths(file_paths)
    if not paths:
        return {"ok": False, "supported": True, "error": "Nenhum arquivo físico encontrado para arrastar."}

    if not _drag_lock.acquire(blocking=False):
        return {"ok": False, "supported": True, "busy": True}

    def _run_drag() -> None:
        try:
            _execute_sh_do_drag_drop_sta(paths, hwnd=hwnd)
        finally:
            try:
                _drag_lock.release()
            except RuntimeError:
                pass

    if ui_dispatcher is not None:
        try:
            dispatched = ui_dispatcher(_run_drag)
            if dispatched:
                return {"ok": True, "supported": True, "started": True, "count": len(paths)}
        except Exception:
            pass

    try:
        worker = threading.Thread(target=_run_drag, name="tec-native-ole-drag", daemon=True)
        worker.start()
        return {"ok": True, "supported": True, "started": True, "count": len(paths)}
    except Exception as exc:
        try:
            _drag_lock.release()
        except RuntimeError:
            pass
        return {"ok": False, "supported": True, "error": str(exc)}
