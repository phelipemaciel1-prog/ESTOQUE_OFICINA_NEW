"""
Janela nativa desktop (PyWebView / Edge WebView2) para o REFRIMAXX GERENCIADOR.

Abre o sistema em uma janela própria do Windows (sem barra de endereço/abas),
mantendo o servidor local ativo em paralelo para acessos pelo navegador, rede local
e celulares. Integra a ponte JS <-> Python para arraste nativo de arquivos reais
(SHDoDragDrop / CF_HDROP) direto para o Google Chrome (LogSmart, WhatsApp Web).
"""

from __future__ import annotations

import os
import urllib.parse
import webbrowser
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from native_drag import is_native_drag_supported, start_native_file_drag

PrepareFilesCallback = Callable[
    [str, str, str, str, Optional[List[str]]],
    List[Path],
]


class DesktopApi:
    """API segura exposta em `window.pywebview.api` apenas dentro da janela local."""

    def __init__(
        self,
        port: int,
        prepare_files_fn: PrepareFilesCallback,
    ) -> None:
        self._port = int(port)
        self._prepare_files_fn = prepare_files_fn
        self._window: Any = None

    def attach_window(self, window: Any) -> None:
        self._window = window

    def _get_winforms_dispatcher(self):
        """Retorna um dispatcher assíncrono para a thread UI STA do WinForms (Windows)."""
        win = self._window
        native = getattr(win, "native", None) if win is not None else None
        if native is None or not hasattr(native, "BeginInvoke"):
            return None

        def _dispatch(fn: Callable[[], None]) -> bool:
            try:
                from System import Action  # type: ignore

                native.BeginInvoke(Action(fn))
                return True
            except Exception:
                return False

        return _dispatch

    def get_capabilities(self) -> Dict[str, Any]:
        return {
            "isDesktopApp": True,
            "nativeFileDrag": is_native_drag_supported(),
            "port": self._port,
            "platform": os.name,
        }

    def start_attachment_drag(
        self,
        order_id: str,
        slot: str = "",
        rg: str = "",
        os_label: str = "",
        alternate_order_ids: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        clean_order_id = str(order_id or "").strip()
        clean_slot = str(slot or "").strip()
        if not clean_order_id:
            return {"ok": False, "supported": is_native_drag_supported(), "error": "OS não informada."}

        try:
            files = self._prepare_files_fn(
                clean_order_id,
                clean_slot,
                str(rg or "").strip(),
                str(os_label or "").strip(),
                alternate_order_ids if isinstance(alternate_order_ids, list) else [],
            )
        except Exception as exc:
            return {"ok": False, "supported": is_native_drag_supported(), "error": str(exc)}

        if not files:
            return {
                "ok": False,
                "supported": is_native_drag_supported(),
                "error": "Arquivo físico do anexo não encontrado no servidor local.",
            }

        return start_native_file_drag(
            files,
            hwnd=0,
            ui_dispatcher=self._get_winforms_dispatcher(),
        )

    def start_order_files_drag(
        self,
        order_id: str,
        rg: str = "",
        os_label: str = "",
        alternate_order_ids: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        return self.start_attachment_drag(
            order_id=order_id,
            slot="",
            rg=rg,
            os_label=os_label,
            alternate_order_ids=alternate_order_ids,
        )

    def open_in_browser(self, path: str = "") -> Dict[str, Any]:
        base = f"http://127.0.0.1:{self._port}"
        clean_path = str(path or "").strip()
        if clean_path and clean_path.startswith("/") and not clean_path.startswith("//"):
            parsed = urllib.parse.urlparse(clean_path)
            target = f"{base}{parsed.path}" + (f"?{parsed.query}" if parsed.query else "")
        else:
            target = base
        try:
            webbrowser.open(target)
            return {"ok": True, "url": target}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}


def _apply_windows_icon(window: Any, icon_path: Optional[Path]) -> None:
    if os.name != "nt" or not icon_path or not icon_path.exists():
        return
    try:
        native = getattr(window, "native", None)
        if native is None:
            return
        from System import Action  # type: ignore
        from System.Drawing import Icon  # type: ignore

        icon_str = str(icon_path)

        def _set_icon() -> None:
            try:
                native.Icon = Icon(icon_str)
            except Exception:
                pass

        if hasattr(native, "BeginInvoke"):
            native.BeginInvoke(Action(_set_icon))
        else:
            _set_icon()
    except Exception:
        pass


def launch_desktop_window(
    port: int,
    prepare_files_fn: PrepareFilesCallback,
    *,
    title: str = "REFRIMAXX GERENCIADOR",
    icon_path: Optional[Path] = None,
    storage_path: Optional[Path] = None,
    on_log: Optional[Callable[[str, str, str], None]] = None,
) -> bool:
    """
    Abre a janela desktop nativa via PyWebView (Edge WebView2 no Windows).
    Retorna True se a janela foi executada e encerrada normalmente;
    retorna False se PyWebView/WebView2 não estiver disponível (acionando fallback do navegador).
    """
    try:
        import webview  # type: ignore
    except Exception as exc:
        if on_log:
            on_log("WARN", "PyWebView indisponível; abrindo no navegador padrão.", str(exc))
        return False

    try:
        webview.settings["ALLOW_DOWNLOADS"] = True
        webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True
    except Exception:
        pass

    url = f"http://127.0.0.1:{int(port)}"
    api = DesktopApi(port=int(port), prepare_files_fn=prepare_files_fn)

    try:
        window = webview.create_window(
            title=title,
            url=url,
            js_api=api,
            width=1360,
            height=840,
            min_size=(960, 620),
            maximized=True,
            resizable=True,
            text_select=True,
            confirm_close=False,
        )
        api.attach_window(window)

        if icon_path and icon_path.exists():
            try:
                window.events.shown += lambda: _apply_windows_icon(window, icon_path)
            except Exception:
                pass

        start_kwargs: Dict[str, Any] = {
            "private_mode": False,
        }
        if os.name == "nt":
            start_kwargs["gui"] = "edgechromium"
        if storage_path is not None:
            try:
                storage_path.mkdir(parents=True, exist_ok=True)
                start_kwargs["storage_path"] = str(storage_path)
            except OSError:
                pass

        webview.start(**start_kwargs)
        return True
    except Exception as exc:
        if on_log:
            on_log("WARN", "Falha ao abrir janela nativa WebView2; usando navegador padrão.", str(exc))
        return False
