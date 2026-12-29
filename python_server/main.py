import atexit
import base64
import csv
import hashlib
import io
import json
import math
import os
import platform
import re
import secrets
import shutil
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import unicodedata
import urllib.parse
import urllib.request
import webbrowser
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, date, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import openpyxl
try:
    import xlrd  # type: ignore
except Exception:
    xlrd = None
import qrcode
import uvicorn
from fastapi import Body, Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from auth import (
    ALL_PERMISSIONS,
    ROLE_DEFAULT_PERMISSIONS,
    auditor_may_access_path,
    generate_token,
    hash_password,
    is_known_factory_password,
    is_user_using_default_password,
    may_join_sync,
    resolve_permissions,
    verify_password,
)
from security_helpers import (
    OFICINA_UPLOAD_FORMATS,
    SEGREGATED_UPLOAD_FORMATS,
    STOCK_UPLOAD_FORMATS,
    VALID_OFICINA_SLOTS,
    assert_safe_windows_batch_path,
    authorize_and_prepare_oficina_state,
    filter_allowed_settings_for_user,
    find_backend_order_duplicate_conflict,
    get_safe_serving_meta,
    get_technician_lock_reason_message,
    inspect_and_validate_upload,
    is_order_authorized_for_technician_state,
    is_order_concluded_state,
    is_order_locked_for_technician_state,
    is_order_waiting_troca_peca_approval_state,
    is_parecer_troca_de_peca_state,
    normalize_order_rg_key,
    normalize_workshop_text,
    requires_troca_peca_approval_for_technician_state,
    sanitize_technician_order_mutation,
    sanitize_update_filename,
)
from br_time import now_br_sp, today_br_sp, today_date_sp, today_iso_sp
from database import (
    APP_VERSION,
    ALL_EQUIPMENT_COLUMNS,
    DEFAULT_USER_COLUMNS,
    create_full_backup,
    create_sync_snapshot_backup,
    copy_tec_data_directory,
    get_connection,
    get_db_path,
    init_db,
    norm_pt_sql,
    record_audit_log,
    restore_full_backup,
    sync_equipment_catalogs,
)
from https_cert import ensure_local_https_certificate, get_lan_ipv4_addresses
from paths import (
    ensure_tec_directories,
    get_app_base_dir,
    get_backup_directory,
    get_bundled_resource_dir,
    get_oficina_images_directory,
    get_tec_paths,
    inspect_oficina_images_directory,
    rename_file_without_overwrite,
    resolve_safe_subpath,
    save_configured_root,
    set_backup_directory,
    set_oficina_images_directory,
)
from audit_store import (
    attachment_path as get_audit_attachment_path,
    audit_directory,
    create_backup as create_audit_backup,
    get_config as get_audit_config,
    list_records as list_audit_records,
    move_directory as move_audit_directory,
    save_config as save_audit_config,
    save_record as save_audit_record,
)
from workshop_markers import get_active_workshop_rg_set, normalize_rg_for_lookup

import argparse

AVAILABLE_PORTS = [3000, 5000, 8000, 8080, 8888]


def _get_configured_port() -> int:
    paths = ensure_tec_directories()
    cfg_file = Path(paths["configuracoes"]) / "server_config.json"
    if cfg_file.exists():
        try:
            data = json.loads(cfg_file.read_text(encoding="utf-8"))
            p = int(data.get("port", 3000))
            if 1024 <= p <= 65535:
                return p
        except Exception:
            pass
    return 3000


def _is_port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("0.0.0.0", port))
            return True
        except OSError:
            return False


def _resolve_startup_port() -> int:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--port", type=int, default=None)
    args, _ = parser.parse_known_args()
    env_port = os.environ.get("TEC_PORT") or os.environ.get("PORT")
    preferred = args.port or (int(env_port) if env_port else _get_configured_port())
    for candidate in [preferred, *AVAILABLE_PORTS]:
        if 1024 <= candidate <= 65535 and _is_port_free(candidate):
            return candidate
    return preferred


PORT = _resolve_startup_port()

ensure_tec_directories()
init_db()

app = FastAPI(title="REFRIMAXX GERENCIADOR")

_LOGIN_RATE_WINDOW_SEC = 15 * 60
_LOGIN_MAX_FAILURES = 5
_login_failures: Dict[str, tuple[int, float]] = {}
_ALLOWED_SETTINGS_KEYS = {
    "company",
    "theme",
    "inventory_rules",
    "backup_config",
    "alerts_config",
    "stock_columns_config",
}


@app.middleware("http")
async def _security_headers_middleware(request: Request, call_next):
    # CSRF protection for API mutations (Sec-Fetch-Site + Origin/Referer + custom header / bearer)
    if (
        request.url.path.startswith("/api/")
        and request.url.path != "/api/auth/login"
        and request.method.upper() not in ("GET", "HEAD", "OPTIONS")
    ):
        sec_fetch_site = (request.headers.get("sec-fetch-site") or "").strip().lower()
        if sec_fetch_site == "cross-site":
            return JSONResponse(status_code=403, content={"detail": "Requisição cross-site bloqueada."})

        origin_header = (request.headers.get("origin") or request.headers.get("referer") or "").strip()
        allowed_hosts = set()
        for raw_h in (request.headers.get("host", ""), request.headers.get("x-forwarded-host", "")):
            for part in raw_h.split(","):
                cleaned = part.strip().lower()
                if cleaned:
                    allowed_hosts.add(cleaned)
        try:
            active_tunnel_host = _get_active_tunnel_host()
            if active_tunnel_host:
                allowed_hosts.add(active_tunnel_host)
        except Exception:
            pass
        origin_matches_host = False
        if origin_header:
            try:
                origin_host = (urllib.parse.urlparse(origin_header).netloc or "").lower()
                if allowed_hosts and origin_host not in allowed_hosts:
                    return JSONResponse(status_code=403, content={"detail": "Origem da requisição não autorizada."})
                origin_matches_host = bool(allowed_hosts and origin_host in allowed_hosts)
            except Exception:
                return JSONResponse(status_code=403, content={"detail": "Origem da requisição inválida."})

        auth_header = request.headers.get("authorization", "")
        xhr_header = request.headers.get("x-requested-with", "").lower()
        has_cookie = bool(str(request.cookies.get("tec_session") or "").strip())
        if has_cookie and not auth_header.startswith("Bearer ") and xhr_header != "xmlhttprequest":
            if not origin_matches_host:
                return JSONResponse(status_code=403, content={"detail": "Validação CSRF obrigatória ausente."})

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(self), geolocation=(), microphone=()"
    return response


@app.get("/api/system/health")
def system_health():
    return {"ok": True, "version": APP_VERSION}


class SyncManager:
    def __init__(self) -> None:
        self.clients: Set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)
        await ws.send_text(json.dumps({"type": "connected", "timestamp": datetime.now(timezone.utc).isoformat()}))

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast(
        self,
        domain: str,
        action: str,
        entity_id: Any = None,
        actor: str = "Sistema",
        summary: Optional[str] = None,
        details: Optional[Dict[str, Any]] = None,
    ) -> None:
        msg: Dict[str, Any] = {
            "type": "sync",
            "domain": domain,
            "action": action,
            "entityId": entity_id,
            "actor": actor,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
        if summary is not None:
            msg["summary"] = summary
        if details is not None:
            msg["details"] = details
        payload = json.dumps(msg)
        dead = []
        for c in list(self.clients):
            try:
                await c.send_text(payload)
            except Exception:
                dead.append(c)
        for d in dead:
            self.clients.discard(d)


ws_manager = SyncManager()


def get_current_user(request: Request) -> Dict[str, Any]:
    auth_header = request.headers.get("authorization", "")
    token = ""
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
    if not token:
        token = str(request.cookies.get("tec_session") or "").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Autenticação necessária.")
    conn = get_connection()
    row = conn.execute(
        """
        SELECT s.token, s.expires_at, u.id, u.username, u.full_name, u.role, u.permissions_json, u.is_active
        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?
        """,
        (token,),
    ).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=401, detail="Sessão inválida ou expirada.")
    try:
        expires_at = datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00"))
        if expires_at < datetime.now(timezone.utc):
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
            conn.commit()
            conn.close()
            raise HTTPException(status_code=401, detail="Sessão expirada. Faça login novamente.")
    except ValueError:
        pass
    conn.close()
    if not row["is_active"]:
        raise HTTPException(status_code=403, detail="Usuário bloqueado.")
    resolved_perms = resolve_permissions(row["role"], row["permissions_json"])
    if row["role"] == "AUDITOR" and not auditor_may_access_path(request.url.path):
        audit_only = {"view_audit", "create_audit", "edit_audit", "delete_audit", "report_audit"}
        if not any(p not in audit_only for p in resolved_perms):
            raise HTTPException(status_code=403, detail="O perfil Auditor possui acesso exclusivo ao módulo Auditoria Campo.")
    return {
        "id": row["id"],
        "username": row["username"],
        "full_name": row["full_name"],
        "role": row["role"],
        "permissions": resolved_perms,
        "is_active": bool(row["is_active"]),
        "token": token,
    }


def require_perm(perm: str):
    def checker(user: Dict[str, Any] = Depends(get_current_user)):
        if user["role"] == "ADMINISTRADOR" or perm in user["permissions"]:
            return user
        raise HTTPException(status_code=403, detail=f"Permissão insuficiente ({perm}).")
    return checker


def require_any_perm(perms: List[str]):
    def checker(user: Dict[str, Any] = Depends(get_current_user)):
        if user["role"] == "ADMINISTRADOR" or any(p in user["permissions"] for p in perms):
            return user
        raise HTTPException(status_code=403, detail="Permissão insuficiente.")
    return checker


def require_admin(user: Dict[str, Any] = Depends(get_current_user)):
    if user["role"] != "ADMINISTRADOR":
        raise HTTPException(status_code=403, detail="Acesso restrito exclusivamente ao Administrador.")
    return user


def _validate_sync_token(token: str) -> bool:
    if not token:
        return False
    conn = get_connection()
    row = conn.execute(
        """
        SELECT u.role, u.is_active, s.expires_at FROM sessions s
        JOIN users u ON u.id=s.user_id WHERE s.token=?
        """,
        (token,),
    ).fetchone()
    conn.close()
    if not row or not row["is_active"] or not may_join_sync(row["role"]):
        return False
    try:
        expires_at = datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00"))
        return expires_at >= datetime.now(timezone.utc)
    except ValueError:
        return False


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    import asyncio

    cookie_token = str(ws.cookies.get("tec_session") or "").strip()
    if _validate_sync_token(cookie_token):
        await ws_manager.connect(ws)
    else:
        await ws.accept()
        try:
            raw = await asyncio.wait_for(ws.receive_text(), timeout=5.0)
            msg = json.loads(raw)
            msg_token = str(msg.get("token") or "").strip() if isinstance(msg, dict) and msg.get("type") == "auth" else ""
            if not _validate_sync_token(msg_token):
                await ws.close(code=1008)
                return
            ws_manager.clients.add(ws)
            await ws.send_text(json.dumps({"type": "connected", "timestamp": datetime.now(timezone.utc).isoformat()}))
        except Exception:
            try:
                await ws.close(code=1008)
            except Exception:
                pass
            return
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)


@app.get("/api/settings/bootstrap")
def settings_bootstrap():
    conn = get_connection()
    rows = conn.execute("SELECT key, value_json FROM app_settings WHERE key IN ('company', 'theme')").fetchall()
    conn.close()
    return {r["key"]: json.loads(r["value_json"]) for r in rows}


@app.post("/api/auth/login")
async def login(payload: Dict[str, Any], request: Request, response: Response):
    username = str(payload.get("username", "")).strip()
    password = str(payload.get("password", ""))
    if not username or not password:
        raise HTTPException(status_code=400, detail="Informe usuário e senha.")

    now_ts = time.time()
    if len(_login_failures) > 200:
        for k in [k for k, (_, exp) in _login_failures.items() if exp <= now_ts]:
            _login_failures.pop(k, None)
    client_ip = request.client.host if request.client else "unknown"
    rate_key = f"{client_ip}::{username.lower()}"
    existing_rate = _login_failures.get(rate_key)
    if existing_rate and existing_rate[1] > now_ts and existing_rate[0] >= _LOGIN_MAX_FAILURES:
        wait_min = max(1, int((existing_rate[1] - now_ts + 59) // 60))
        raise HTTPException(
            status_code=429,
            detail=f"Muitas tentativas de login inválidas. Aguarde {wait_min} minuto(s) antes de tentar novamente.",
        )

    conn = get_connection()
    user = conn.execute("SELECT * FROM users WHERE LOWER(username) = LOWER(?)", (username,)).fetchone()
    if not user or not verify_password(password, user["password_hash"]):
        conn.close()
        cnt, reset_at = existing_rate if (existing_rate and existing_rate[1] > now_ts) else (0, now_ts + _LOGIN_RATE_WINDOW_SEC)
        _login_failures[rate_key] = (cnt + 1, reset_at)
        raise HTTPException(status_code=401, detail="Usuário ou senha inválidos.")
    if not user["is_active"]:
        conn.close()
        raise HTTPException(status_code=403, detail="Usuário bloqueado.")
    _login_failures.pop(rate_key, None)
    token = generate_token()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=24)
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now.isoformat(),))
    conn.execute(
        "INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
        (token, user["id"], expires.isoformat(), now.isoformat()),
    )
    conn.commit()
    conn.close()

    is_https = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    cookie_parts = [
        f"tec_session={urllib.parse.quote(token, safe='')}",
        "Path=/",
        "HttpOnly",
        "Max-Age=86400",
        "SameSite=None; Secure; Partitioned" if is_https else "SameSite=Lax",
    ]
    response.headers.append("set-cookie", "; ".join(cookie_parts))

    must_change = user["must_change_password"] if "must_change_password" in user.keys() else 0
    using_default_password = is_user_using_default_password(user["username"], user["password_hash"], must_change)

    return {
        "token": token,
        "user": {
            "id": user["id"],
            "username": user["username"],
            "full_name": user["full_name"],
            "role": user["role"],
            "permissions": resolve_permissions(user["role"], user["permissions_json"]),
            "is_active": True,
            "usingDefaultPassword": using_default_password,
        },
    }


@app.post("/api/auth/logout")
def logout(request: Request, response: Response, user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    conn.execute("DELETE FROM sessions WHERE token = ?", (user["token"],))
    conn.commit()
    conn.close()
    is_https = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    cookie_clear = "; ".join([
        "tec_session=",
        "Path=/",
        "HttpOnly",
        "Max-Age=0",
        "SameSite=None; Secure; Partitioned" if is_https else "SameSite=Lax",
    ])
    response.headers.append("set-cookie", cookie_clear)
    return {"ok": True}


@app.get("/api/auth/session")
def get_auth_session(request: Request):
    auth_header = request.headers.get("authorization", "")
    token = auth_header[7:].strip() if auth_header.startswith("Bearer ") else str(request.cookies.get("tec_session") or "").strip()
    if not token:
        return {"authenticated": False, "user": None}
    conn = get_connection()
    row = conn.execute(
        """
        SELECT s.token, s.expires_at, u.id, u.username, u.full_name, u.password_hash, u.role, u.permissions_json, u.is_active, u.must_change_password
        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?
        """,
        (token,),
    ).fetchone()
    if not row:
        conn.close()
        return {"authenticated": False, "user": None}
    try:
        expires_at = datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00"))
        if expires_at < datetime.now(timezone.utc):
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
            conn.commit()
            conn.close()
            return {"authenticated": False, "user": None}
    except ValueError:
        pass
    conn.close()
    if not row["is_active"]:
        return {"authenticated": False, "user": None}
    using_default_password = is_user_using_default_password(
        row["username"], row["password_hash"], row["must_change_password"]
    )
    return {
        "authenticated": True,
        "token": token,
        "user": {
            "id": row["id"],
            "username": row["username"],
            "full_name": row["full_name"],
            "role": row["role"],
            "permissions": resolve_permissions(row["role"], row["permissions_json"]),
            "is_active": True,
            "usingDefaultPassword": using_default_password,
        },
    }


@app.post("/api/auth/change-password")
def change_own_password(payload: Dict[str, Any], user: Dict[str, Any] = Depends(get_current_user)):
    current_pw = payload.get("currentPassword")
    new_pw = payload.get("newPassword")
    if not isinstance(current_pw, str) or not current_pw:
        raise HTTPException(status_code=400, detail="Informe a senha atual.")
    if not isinstance(new_pw, str) or len(new_pw) < 6 or len(new_pw) > 128:
        raise HTTPException(status_code=400, detail="A nova senha deve ter entre 6 e 128 caracteres.")
    if new_pw == current_pw:
        raise HTTPException(status_code=400, detail="A nova senha precisa ser diferente da senha atual.")
    if is_known_factory_password(new_pw):
        raise HTTPException(status_code=400, detail="Escolha uma senha pessoal que não seja uma senha padrão de fábrica.")

    conn = get_connection()
    row = conn.execute("SELECT id, username, password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
    if not row or not verify_password(current_pw, row["password_hash"]):
        conn.close()
        raise HTTPException(status_code=401, detail="Senha atual incorreta.")
    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        "UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?",
        (hash_password(new_pw), now, row["id"]),
    )
    conn.execute("DELETE FROM sessions WHERE user_id = ? AND token != ?", (row["id"], user.get("token", "")))
    record_audit_log(
        conn,
        "USUARIOS",
        "SENHA_ALTERADA",
        f"Senha alterada pelo próprio usuário {row['username']}",
        user["full_name"],
        entity_id=str(row["id"]),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    return {"ok": True, "usingDefaultPassword": False}


@app.get("/api/auth/me")
def me(user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    row = conn.execute("SELECT username, password_hash, must_change_password FROM users WHERE id = ?", (user["id"],)).fetchone()
    conn.close()
    using_default_password = (
        is_user_using_default_password(row["username"], row["password_hash"], row["must_change_password"])
        if row
        else False
    )
    return {"token": user.get("token"), "user": {**user, "usingDefaultPassword": using_default_password}}


@app.get("/api/preferences/columns")
def get_col_prefs(user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    row = conn.execute(
        "SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'table_columns'",
        (user["id"],),
    ).fetchone()
    conn.close()
    if not row:
        return {"visibleColumns": DEFAULT_USER_COLUMNS, "columnOrder": ALL_EQUIPMENT_COLUMNS, "presets": []}
    return json.loads(row["value_json"])


@app.put("/api/preferences/columns")
def put_col_prefs(payload: Dict[str, Any], user: Dict[str, Any] = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    data = {
        "visibleColumns": payload.get("visibleColumns") or DEFAULT_USER_COLUMNS,
        "columnOrder": payload.get("columnOrder") or ALL_EQUIPMENT_COLUMNS,
        "presets": payload.get("presets") or [],
    }
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, 'table_columns', ?, ?)
        ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (user["id"], json.dumps(data), now),
    )
    conn.commit()
    conn.close()
    return data


@app.get("/api/preferences/theme")
def get_theme_pref(user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    row = conn.execute(
        "SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'user_theme'",
        (user["id"],),
    ).fetchone()
    conn.close()
    if not row:
        return {"theme": None}
    try:
        return {"theme": json.loads(row["value_json"])}
    except Exception:
        return {"theme": None}


@app.put("/api/preferences/theme")
def put_theme_pref(payload: Dict[str, Any], user: Dict[str, Any] = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    data = payload if isinstance(payload, dict) else {}
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, 'user_theme', ?, ?)
        ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (user["id"], json.dumps(data), now),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "theme": data}


@app.get("/api/preferences/home-layout")
def get_home_layout_pref(user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    row = conn.execute(
        "SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'home_layout'",
        (user["id"],),
    ).fetchone()
    if row:
        try:
            parsed = json.loads(row["value_json"])
            personal_order = parsed["order"] if isinstance(parsed, dict) and isinstance(parsed.get("order"), list) else (parsed if isinstance(parsed, list) else None)
            if personal_order:
                conn.close()
                return {"order": personal_order, "isDefault": False}
        except Exception:
            pass
    default_row = conn.execute(
        "SELECT value_json FROM app_settings WHERE key = 'default_home_layout'"
    ).fetchone()
    conn.close()
    if default_row:
        try:
            parsed = json.loads(default_row["value_json"])
            default_order = parsed["order"] if isinstance(parsed, dict) and isinstance(parsed.get("order"), list) else (parsed if isinstance(parsed, list) else None)
            if default_order:
                return {"order": default_order, "isDefault": True}
        except Exception:
            pass
    return {"order": None, "isDefault": False}


@app.put("/api/preferences/home-layout")
def put_home_layout_pref(payload: Dict[str, Any], user: Dict[str, Any] = Depends(get_current_user)):
    raw_order = payload.get("order") if isinstance(payload, dict) and isinstance(payload.get("order"), list) else []
    clean_order: List[str] = []
    seen: Set[str] = set()
    for item in raw_order:
        s = str(item or "").strip()[:60]
        if s and s not in seen:
            seen.add(s)
            clean_order.append(s)
            if len(clean_order) >= 50:
                break
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, 'home_layout', ?, ?)
        ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (user["id"], json.dumps({"order": clean_order}), now),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "order": clean_order}


@app.put("/api/preferences/home-layout/default")
async def put_default_home_layout(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_admin)):
    raw_order = payload.get("order") if isinstance(payload, dict) and isinstance(payload.get("order"), list) else []
    clean_order: List[str] = []
    seen: Set[str] = set()
    for item in raw_order:
        s = str(item or "").strip()[:60]
        if s and s not in seen:
            seen.add(s)
            clean_order.append(s)
            if len(clean_order) >= 50:
                break
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO app_settings (key, value_json, updated_at) VALUES ('default_home_layout', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (json.dumps({"order": clean_order}), now),
    )
    record_audit_log(
        conn,
        "SISTEMA",
        "HOME_LAYOUT_PADRAO",
        f"Ordem padrão dos cartões da Tela Inicial atualizada ({len(clean_order)} módulos).",
        user["full_name"],
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("settings", "home_layout_default", "default_home_layout", user["full_name"])
    return {"ok": True, "order": clean_order}


@app.get("/api/preferences/notifications")
def get_notification_prefs(user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    row = conn.execute(
        "SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'browser_notifications'",
        (user["id"],),
    ).fetchone()
    conn.close()
    if not row:
        return {"preferences": None}
    try:
        return {"preferences": json.loads(row["value_json"])}
    except Exception:
        return {"preferences": None}


@app.put("/api/preferences/notifications")
def put_notification_prefs(payload: Dict[str, Any], user: Dict[str, Any] = Depends(get_current_user)):
    raw = payload if isinstance(payload, dict) else {}
    raw_events = raw.get("events") if isinstance(raw.get("events"), dict) else {}
    clean_events: Dict[str, bool] = {}
    for k, v in raw_events.items():
        clean_key = str(k or "").strip()[:64]
        if clean_key and isinstance(v, bool):
            clean_events[clean_key] = v
    clean_payload = {
        "enabled": bool(raw.get("enabled")),
        "notifyWhenVisible": raw.get("notifyWhenVisible") is not False,
        "playSound": raw.get("playSound") is not False,
        "events": clean_events,
    }
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, 'browser_notifications', ?, ?)
        ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (user["id"], json.dumps(clean_payload), now),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "preferences": clean_payload}


@app.get("/api/equipments")
def list_equipments(
    q: str = "",
    cdd: str = "TODOS",
    status: str = "TODOS",
    condicao: str = "TODOS",
    logomarca: str = "TODOS",
    tagFilter: str = "TODOS",
    scrapOnly: str = "0",
    includeCollectedExits: str = "0",
    pendingFiscalOnly: str = "0",
    nfRetornoFilter: str = "TODOS",
    nfRetornoDateFrom: str = "",
    nfRetornoDateTo: str = "",
    sort: str = "rg",
    dir: str = "asc",
    all: str = "0",
    page: int = 1,
    pageSize: int = 50,
    _user: Dict[str, Any] = Depends(require_perm("view_stock")),
):
    allowed_sort = {
        "cdd", "rg", "logomarca", "modelo", "etiqueta", "status", "condicao",
        "data_estoque", "data_fabricacao", "patrimonio", "voltagem", "nf", "os", "hu", "endereco", "rua", "updated_at",
    }
    sort_col = sort if sort in allowed_sort else "rg"
    direction = "DESC" if dir.lower() == "desc" else "ASC"
    return_eligible_sql = (
        "(NORM_PT(e.status) LIKE '%sucat%' OR NORM_PT(e.status) LIKE '%descart%' "
        "OR NORM_PT(e.status) LIKE '%retid%' OR NORM_PT(e.status) LIKE '%hub%' "
        "OR NORM_PT(e.status) LIKE '%devolu%' OR NORM_PT(e.status) LIKE '%inserv%' "
        "OR NORM_PT(e.status) LIKE '%baixa%' OR NORM_PT(e.condicao) LIKE '%sucat%' "
        "OR NORM_PT(e.condicao) LIKE '%descart%' OR NORM_PT(e.condicao) LIKE '%retid%' "
        "OR NORM_PT(e.condicao) LIKE '%hub%' OR NORM_PT(e.condicao) LIKE '%inserv%' "
        "OR NORM_PT(e.tag_type) LIKE '%sucat%' OR NORM_PT(e.tag_type) LIKE '%retid%' "
        "OR NORM_PT(e.tag_type) LIKE '%descart%' "
        "OR EXISTS (SELECT 1 FROM fiscal_records fr_any WHERE fr_any.equipment_rg = e.rg AND fr_any.nf_type = 'RETORNO'))"
    )
    active_clause = (
        "(e.is_active = 1 OR EXISTS (SELECT 1 FROM fiscal_records fr_col WHERE fr_col.equipment_rg = e.rg AND fr_col.nf_type = 'RETORNO' AND (fr_col.status = 'Recolhido' OR TRIM(COALESCE(fr_col.collected_date, '')) != '')))"
        if includeCollectedExits in ("1", "true")
        else "e.is_active = 1"
    )
    where = [active_clause]
    params: List[Any] = []
    if q.strip():
        from database import norm_pt_sql
        like = f"%{norm_pt_sql(q.strip())}%"
        where.append(
            "(NORM_PT(e.rg) LIKE ? OR NORM_PT(e.etiqueta) LIKE ? OR NORM_PT(e.modelo) LIKE ? OR NORM_PT(e.logomarca) LIKE ? OR NORM_PT(e.patrimonio) LIKE ? OR NORM_PT(e.descricao) LIKE ? OR NORM_PT(e.nf) LIKE ? OR NORM_PT(e.os) LIKE ? OR NORM_PT(e.hu) LIKE ? OR NORM_PT(e.rua) LIKE ? OR NORM_PT(e.tag_comment) LIKE ? OR EXISTS (SELECT 1 FROM fiscal_records fr_q WHERE fr_q.equipment_rg = e.rg AND fr_q.nf_type = 'RETORNO' AND (NORM_PT(fr_q.nf_number) LIKE ? OR NORM_PT(fr_q.notes) LIKE ?)))"
        )
        params.extend([like] * 13)
    if cdd and cdd != "TODOS":
        where.append("NORM_PT(e.cdd) = NORM_PT(?)")
        params.append(cdd)
    if status and status != "TODOS":
        where.append("NORM_PT(e.status) = NORM_PT(?)")
        params.append(status)
    if condicao and condicao != "TODOS":
        if condicao == "SEM_CONDICAO":
            where.append("TRIM(COALESCE(e.condicao, '')) = ''")
        else:
            where.append("NORM_PT(e.condicao) = NORM_PT(?)")
            params.append(condicao)
    if logomarca and logomarca != "TODOS":
        where.append("NORM_PT(e.logomarca) = NORM_PT(?)")
        params.append(logomarca)
    if tagFilter and tagFilter != "TODOS":
        if tagFilter == "MARCADOS":
            where.append("TRIM(COALESCE(e.tag_type, '')) != ''")
        elif tagFilter == "SEM_MARCACAO":
            where.append("TRIM(COALESCE(e.tag_type, '')) = ''")
        else:
            where.append("e.tag_type = ?")
            params.append(tagFilter)
    if scrapOnly in ("1", "true"):
        where.append(return_eligible_sql)
    if pendingFiscalOnly in ("1", "true"):
        where.append(
            "(NOT EXISTS (SELECT 1 FROM fiscal_records f1 WHERE f1.equipment_rg = e.rg AND f1.nf_type='RETORNO' AND f1.status IN ('Conferida','Documento anexado','Emitida','Enviada MTF','Recolhido','Não se aplica')) OR NOT EXISTS (SELECT 1 FROM fiscal_records f2 WHERE f2.equipment_rg = e.rg AND f2.nf_type='ARMAZENAGEM' AND f2.status IN ('Conferida','Documento anexado','Emitida','Não se aplica')))"
        )
    nf_ret_norm = nfRetornoFilter.strip().upper()
    nf_filter_clause: Optional[str] = None
    if nf_ret_norm in ("ENVIADA", "EMITIDA"):
        nf_filter_clause = (
            "((SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1) IN ('Enviada MTF', 'Enviada') "
            "AND TRIM(COALESCE((SELECT collected_date FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1), '')) = '')"
        )
    elif nf_ret_norm == "RECOLHIDO":
        nf_filter_clause = (
            "((SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1) = 'Recolhido' "
            "OR TRIM(COALESCE((SELECT collected_date FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1), '')) != '')"
        )
    elif nf_ret_norm == "QUALQUER_NF":
        nf_filter_clause = (
            "((SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1) IN ('Enviada MTF', 'Enviada', 'Emitida', 'Conferida', 'Documento anexado', 'Recolhido'))"
        )
    elif nf_ret_norm == "SEM_NF_ARMAZENAGEM":
        nf_filter_clause = (
            "((SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1) IN ('Sem NF Armazenagem', 'Sem NF de Armazenagem') "
            "AND TRIM(COALESCE((SELECT collected_date FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1), '')) = '')"
        )
    elif nf_ret_norm == "COM_NF_ARMAZENAGEM":
        nf_filter_clause = (
            "(EXISTS (SELECT 1 FROM fiscal_records fr_arm WHERE fr_arm.equipment_rg = e.rg AND fr_arm.nf_type = 'ARMAZENAGEM' "
            "AND (TRIM(COALESCE(fr_arm.nf_number, '')) != '' OR fr_arm.pdf_attachment_id IS NOT NULL OR fr_arm.xml_attachment_id IS NOT NULL "
            "OR fr_arm.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Enviada MTF'))))"
        )
    elif nf_ret_norm == "PENDENTE":
        nf_filter_clause = (
            f"({return_eligible_sql} AND COALESCE((SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1), 'Pendente') NOT IN ('Enviada MTF', 'Enviada', 'Recolhido', 'Não se aplica', 'Sem NF Armazenagem', 'Sem NF de Armazenagem'))"
        )
    if nf_filter_clause:
        where.append(nf_filter_clause)

    nf_dt_from = nfRetornoDateFrom.strip()[:10]
    nf_dt_to = nfRetornoDateTo.strip()[:10]
    latest_ret_date_expr = (
        "SUBSTR(COALESCE((SELECT COALESCE(NULLIF(sent_date, ''), issue_date) FROM fiscal_records fr_dt "
        "WHERE fr_dt.equipment_rg = e.rg AND fr_dt.nf_type = 'RETORNO' ORDER BY fr_dt.id DESC LIMIT 1), ''), 1, 10)"
    )
    if re.match(r"^\d{4}-\d{2}-\d{2}$", nf_dt_from):
        where.append(f"({latest_ret_date_expr} != '' AND {latest_ret_date_expr} >= ?)")
        params.append(nf_dt_from)
    if re.match(r"^\d{4}-\d{2}-\d{2}$", nf_dt_to):
        where.append(f"({latest_ret_date_expr} != '' AND {latest_ret_date_expr} <= ?)")
        params.append(nf_dt_to)

    where_sql = " AND ".join(where)
    conn = get_connection()
    total = conn.execute(f"SELECT COUNT(*) FROM equipments e WHERE {where_sql}", params).fetchone()[0]

    base_sql = f"""
        SELECT e.*,
          (SELECT COUNT(*) FROM observations o WHERE o.equipment_rg = e.rg) as obs_count,
          (SELECT COUNT(*) FROM attachments a WHERE a.equipment_rg = e.rg) as attachment_count,
          (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_status,
          (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_num,
          (SELECT COALESCE(NULLIF(sent_date, ''), issue_date) FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_date,
          (SELECT collected_date FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_collected_date,
          (SELECT collected_by FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_collected_by,
          (SELECT collected_notes FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_collected_notes,
          (SELECT collected_driver_cpf FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_driver_cpf,
          (SELECT collected_truck_plate FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_truck_plate,
          (SELECT collection_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_collection_id,
          (SELECT notes FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_notes,
          (SELECT access_key FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_access_key,
          (SELECT CASE WHEN pdf_attachment_id IS NOT NULL THEN 1 ELSE 0 END FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_has_pdf,
          (SELECT CASE WHEN xml_attachment_id IS NOT NULL THEN 1 ELSE 0 END FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_has_xml,
          (SELECT pdf_attachment_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_pdf_id,
          (SELECT xml_attachment_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_xml_id,
          (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_status,
          (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_num,
          (SELECT CASE WHEN pdf_attachment_id IS NOT NULL THEN 1 ELSE 0 END FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_has_pdf,
          (SELECT CASE WHEN xml_attachment_id IS NOT NULL THEN 1 ELSE 0 END FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_has_xml,
          (SELECT pdf_attachment_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_pdf_id,
          (SELECT xml_attachment_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_xml_id
        FROM equipments e WHERE {where_sql} ORDER BY e.{sort_col} {direction}, e.id ASC
    """
    if all in ("1", "true"):
        rows = [dict(r) for r in conn.execute(base_sql, params).fetchall()]
    else:
        offset = (max(1, page) - 1) * pageSize
        rows = [dict(r) for r in conn.execute(f"{base_sql} LIMIT ? OFFSET ?", [*params, pageSize, offset]).fetchall()]

    workshop_scan_error = ""
    workshop_rgs: Set[str] = set()
    workshop_row = conn.execute(
        "SELECT value_json FROM oficina_state WHERE key = 'orders'"
    ).fetchone()
    if workshop_row:
        try:
            workshop_orders = json.loads(workshop_row["value_json"])
            if not isinstance(workshop_orders, list):
                raise ValueError("A lista de OS da Oficina não é válida.")
            workshop_rgs = get_active_workshop_rg_set(workshop_orders)
        except (TypeError, ValueError, json.JSONDecodeError) as exc:
            workshop_scan_error = f"Não foi possível verificar as OS da Oficina: {exc}"
    for equipment in rows:
        equipment["in_workshop"] = normalize_rg_for_lookup(equipment.get("rg")) in workshop_rgs

    non_status_where = [active_clause]
    non_status_params: List[Any] = []
    if q.strip():
        like = f"%{norm_pt_sql(q.strip())}%"
        non_status_where.append(
            "(NORM_PT(e.rg) LIKE ? OR NORM_PT(e.etiqueta) LIKE ? OR NORM_PT(e.modelo) LIKE ? OR NORM_PT(e.logomarca) LIKE ? OR NORM_PT(e.patrimonio) LIKE ? OR NORM_PT(e.descricao) LIKE ? OR NORM_PT(e.nf) LIKE ? OR NORM_PT(e.os) LIKE ? OR NORM_PT(e.hu) LIKE ? OR NORM_PT(e.rua) LIKE ? OR NORM_PT(e.tag_comment) LIKE ? OR EXISTS (SELECT 1 FROM fiscal_records fr_q WHERE fr_q.equipment_rg = e.rg AND fr_q.nf_type = 'RETORNO' AND (NORM_PT(fr_q.nf_number) LIKE ? OR NORM_PT(fr_q.notes) LIKE ?)))"
        )
        non_status_params.extend([like] * 13)
    if cdd and cdd != "TODOS":
        non_status_where.append("NORM_PT(e.cdd) = NORM_PT(?)")
        non_status_params.append(cdd)
    if condicao and condicao != "TODOS":
        if condicao == "SEM_CONDICAO":
            non_status_where.append("TRIM(COALESCE(e.condicao, '')) = ''")
        else:
            non_status_where.append("NORM_PT(e.condicao) = NORM_PT(?)")
            non_status_params.append(condicao)
    if logomarca and logomarca != "TODOS":
        non_status_where.append("NORM_PT(e.logomarca) = NORM_PT(?)")
        non_status_params.append(logomarca)
    if tagFilter and tagFilter != "TODOS":
        if tagFilter == "MARCADOS":
            non_status_where.append("TRIM(COALESCE(e.tag_type, '')) != ''")
        elif tagFilter == "SEM_MARCACAO":
            non_status_where.append("TRIM(COALESCE(e.tag_type, '')) = ''")
        else:
            non_status_where.append("e.tag_type = ?")
            non_status_params.append(tagFilter)
    if scrapOnly in ("1", "true"):
        non_status_where.append(return_eligible_sql)
    if pendingFiscalOnly in ("1", "true"):
        non_status_where.append(
            "(NOT EXISTS (SELECT 1 FROM fiscal_records f1 WHERE f1.equipment_rg = e.rg AND f1.nf_type='RETORNO' AND f1.status IN ('Conferida','Documento anexado','Emitida','Enviada MTF','Recolhido','Não se aplica')) OR NOT EXISTS (SELECT 1 FROM fiscal_records f2 WHERE f2.equipment_rg = e.rg AND f2.nf_type='ARMAZENAGEM' AND f2.status IN ('Conferida','Documento anexado','Emitida','Não se aplica')))"
        )
    if nf_filter_clause:
        non_status_where.append(nf_filter_clause)

    non_status_sql = " AND ".join(non_status_where)
    status_counts = [dict(r) for r in conn.execute(f"SELECT e.status, COUNT(*) as count FROM equipments e WHERE {non_status_sql} GROUP BY e.status ORDER BY count DESC", non_status_params).fetchall()]
    cdd_counts = [dict(r) for r in conn.execute(f"SELECT e.cdd, COUNT(*) as count FROM equipments e WHERE {non_status_sql} GROUP BY e.cdd ORDER BY e.cdd ASC", non_status_params).fetchall()]
    filtered_total = conn.execute(f"SELECT COUNT(*) FROM equipments e WHERE {non_status_sql}", non_status_params).fetchone()[0]
    total_active = conn.execute("SELECT COUNT(*) FROM equipments WHERE is_active = 1").fetchone()[0]
    conn.close()

    return {
        "items": rows,
        "total": total,
        "page": page,
        "pageSize": pageSize,
        "totalPages": max(1, (total + pageSize - 1) // pageSize),
        "workshopScanError": workshop_scan_error,
        "summary": {
            "totalActive": total_active,
            "filteredTotal": filtered_total,
            "statusCounts": status_counts,
            "cddCounts": cdd_counts,
        },
    }


@app.post("/api/equipments", status_code=201)
async def create_equipment(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_any_perm(["create_stock", "edit_stock"]))):
    rg = str(payload.get("rg", "")).strip()
    if not rg:
        raise HTTPException(status_code=400, detail="RG é obrigatório.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    existing = conn.execute("SELECT id, is_active FROM equipments WHERE rg = ?", (rg,)).fetchone()
    if existing and existing["is_active"] == 1:
        conn.close()
        raise HTTPException(status_code=409, detail=f"RG {rg} já cadastrado.")
    if existing:
        conn.execute(
            "UPDATE equipments SET cdd=?, logomarca=?, modelo=?, etiqueta=?, status=?, condicao=?, descricao=?, rua=?, voltagem=?, is_active=1, updated_at=?, updated_by=? WHERE rg=?",
            (payload.get("cdd", ""), payload.get("logomarca", ""), payload.get("modelo", ""), payload.get("etiqueta", ""), payload.get("status", "Disponível"), payload.get("condicao", ""), payload.get("descricao", ""), payload.get("rua", ""), payload.get("voltagem", ""), now, user["full_name"], rg),
        )
    else:
        conn.execute(
            "INSERT INTO equipments (rg, cdd, logomarca, modelo, etiqueta, status, condicao, descricao, rua, voltagem, cliente_nacional, canal, conectividade, is_active, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
            (rg, payload.get("cdd", ""), payload.get("logomarca", ""), payload.get("modelo", ""), payload.get("etiqueta", ""), payload.get("status", "Disponível"), payload.get("condicao", ""), payload.get("descricao", ""), payload.get("rua", ""), payload.get("voltagem", ""), payload.get("cliente_nacional", "Não"), payload.get("canal", "Off"), payload.get("conectividade", "Não"), now, now, user["full_name"]),
        )
    conn.execute("INSERT INTO movement_logs (equipment_rg, action_type, summary, user_id, user_name, created_at) VALUES (?, 'CADASTRO_MANUAL', 'Equipamento cadastrado no TEC', ?, ?, ?)", (rg, user["id"], user["full_name"], now))
    record_audit_log(conn, "ESTOQUE", "CADASTRO_EQUIPAMENTO", f"Equipamento RG {rg} cadastrado ({payload.get('modelo', '')})", user["full_name"], entity_rg=rg, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "create", rg, user["full_name"])
    return {"rg": rg}


def ensure_oficina_attachments_schema(conn: sqlite3.Connection) -> None:
    try:
        cols_info = conn.execute("PRAGMA table_info(oficina_attachments)").fetchall()
        of_cols = {r[1] for r in cols_info}
        if of_cols:
            if "rg" not in of_cols:
                conn.execute("ALTER TABLE oficina_attachments ADD COLUMN rg TEXT NOT NULL DEFAULT ''")
            if "uploaded_by" not in of_cols:
                conn.execute("ALTER TABLE oficina_attachments ADD COLUMN uploaded_by TEXT NOT NULL DEFAULT 'Sistema'")
            if "created_at" not in of_cols:
                conn.execute("ALTER TABLE oficina_attachments ADD COLUMN created_at TEXT NOT NULL DEFAULT ''")
            conn.commit()
    except Exception:
        pass


def _get_unified_rg_data(conn: sqlite3.Connection, rg: str) -> Dict[str, Any]:
    ensure_oficina_attachments_schema(conn)
    eq = conn.execute("SELECT * FROM equipments WHERE rg = ?", (rg,)).fetchone()
    obs = [dict(r) for r in conn.execute("SELECT * FROM observations WHERE equipment_rg = ? ORDER BY created_at DESC", (rg,)).fetchall()]
    movs = [dict(r) for r in conn.execute("SELECT * FROM movement_logs WHERE equipment_rg = ? ORDER BY created_at DESC LIMIT 100", (rg,)).fetchall()]
    atts = [dict(r) for r in conn.execute("SELECT * FROM attachments WHERE equipment_rg = ? ORDER BY created_at DESC", (rg,)).fetchall()]
    fis = [dict(r) for r in conn.execute("SELECT * FROM fiscal_records WHERE equipment_rg = ? ORDER BY nf_type ASC, created_at DESC", (rg,)).fetchall()]
    inv_hist = [
        dict(r)
        for r in conn.execute(
            "SELECT s.*, i.code as inventory_code, i.title as inventory_title, i.inventory_type FROM inventory_scans s JOIN inventories i ON i.id = s.inventory_id WHERE s.rg = ? ORDER BY s.scanned_at DESC",
            (rg,),
        ).fetchall()
    ]
    exits = [dict(r) for r in conn.execute("SELECT * FROM exit_history WHERE equipment_rg = ? ORDER BY created_at DESC", (rg,)).fetchall()]

    oficina_orders: List[Dict[str, Any]] = []
    ord_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'orders'").fetchone()
    if ord_row:
        try:
            parsed = json.loads(ord_row["value_json"])
            if isinstance(parsed, list):
                target_norm = re.sub(r"[^a-zA-Z0-9]", "", rg).upper()
                for o in parsed:
                    if isinstance(o, dict):
                        o_rg = str(o.get("rg") or "").strip()
                        o_norm = re.sub(r"[^a-zA-Z0-9]", "", o_rg).upper()
                        if o_rg == rg or (target_norm and o_norm == target_norm):
                            oficina_orders.append(o)
        except Exception:
            pass

    order_ids = [str(o.get("id") or "") for o in oficina_orders if o.get("id")]
    of_atts: List[Dict[str, Any]] = []
    try:
        if order_ids:
            ph = ",".join("?" for _ in order_ids)
            of_atts = [
                dict(r)
                for r in conn.execute(
                    f"SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id IN ({ph}) OR rg = ? ORDER BY uploaded_at DESC",
                    (*order_ids, rg),
                ).fetchall()
            ]
        else:
            of_atts = [
                dict(r)
                for r in conn.execute(
                    "SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE rg = ? ORDER BY uploaded_at DESC",
                    (rg,),
                ).fetchall()
            ]
    except Exception:
        try:
            of_atts = [
                {
                    "order_id": r["order_id"],
                    "slot": r["slot"],
                    "file_name": r["file_name"],
                    "mime_type": r["mime_type"],
                    "size_bytes": r["size_bytes"],
                    "uploaded_at": r["uploaded_at"],
                    "rg": "",
                    "uploaded_by": "Sistema",
                }
                for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments ORDER BY uploaded_at DESC").fetchall()
            ]
        except Exception:
            of_atts = []

    return {
        "equipment": dict(eq) if eq else None,
        "observations": obs,
        "movements": movs,
        "attachments": atts,
        "fiscalRecords": fis,
        "inventoryHistory": inv_hist,
        "exits": exits,
        "oficinaOrders": oficina_orders,
        "oficinaAttachments": of_atts,
    }


@app.get("/api/equipments/{rg}/unified")
def get_equipment_unified(rg: str, _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"]))):
    decoded = urllib.parse.unquote(rg).strip()
    conn = get_connection()
    data = _get_unified_rg_data(conn, decoded)
    conn.close()
    if not data["equipment"] and not data["oficinaOrders"]:
        raise HTTPException(status_code=404, detail=f"Nenhum registro encontrado para o RG {decoded}.")
    return data


@app.get("/api/equipments/{rg:path}")
def get_equipment(rg: str, _user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    decoded = urllib.parse.unquote(rg)
    if decoded.endswith("/unified"):
        decoded_rg = decoded[: -len("/unified")]
        conn = get_connection()
        data = _get_unified_rg_data(conn, decoded_rg)
        conn.close()
        if not data["equipment"] and not data["oficinaOrders"]:
            raise HTTPException(status_code=404, detail=f"Nenhum registro encontrado para o RG {decoded_rg}.")
        return data
    conn = get_connection()
    data = _get_unified_rg_data(conn, decoded)
    conn.close()
    if not data["equipment"]:
        raise HTTPException(status_code=404, detail="Equipamento não encontrado.")
    return data


@app.put("/api/equipments/{rg:path}")
async def update_equipment(rg: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("edit_stock"))):
    decoded = urllib.parse.unquote(rg)
    conn = get_connection()
    eq = conn.execute("SELECT * FROM equipments WHERE rg = ?", (decoded,)).fetchone()
    if not eq:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento não encontrado.")
    editable = [
        "cdd", "logomarca", "modelo", "etiqueta", "status", "condicao", "sta", "data_estoque", "hu", "contrato",
        "nf", "os", "descricao", "endereco", "rua", "data_fabricacao", "patrimonio", "voltagem", "legenda",
        "cliente_nacional", "canal", "conectividade", "tag_type", "tag_comment", "tag_highlight",
    ]
    sets, params = [], []
    for f in editable:
        if f in payload:
            sets.append(f"{f} = ?")
            params.append(payload[f])
    if "custom_fields" in payload:
        sets.append("custom_fields_json = ?")
        params.append(json.dumps(payload["custom_fields"]))
    now = datetime.now(timezone.utc).isoformat()
    sets.extend(["updated_at = ?", "updated_by = ?"])
    params.extend([now, user["full_name"], decoded])
    conn.execute(f"UPDATE equipments SET {', '.join(sets)} WHERE rg = ?", params)
    conn.execute("INSERT INTO movement_logs (equipment_rg, action_type, summary, user_id, user_name, created_at) VALUES (?, 'EDICAO_TEC', 'Ficha técnica atualizada no TEC', ?, ?, ?)", (decoded, user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "update", decoded, user["full_name"])
    return {"ok": True}


@app.post("/api/equipments/batch-update")
async def batch_update(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("batch_edit"))):
    rgs = payload.get("rgs") or []
    updates = payload.get("updates") or {}
    obs = str(payload.get("observation") or "").strip()
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    for rg in rgs:
        sets, params = [], []
        for k in ("status", "condicao", "cdd", "endereco", "rua", "logomarca"):
            if updates.get(k):
                sets.append(f"{k} = ?")
                params.append(updates[k])
        if sets:
            sets.extend(["updated_at = ?", "updated_by = ?"])
            params.extend([now, user["full_name"], rg])
            conn.execute(f"UPDATE equipments SET {', '.join(sets)} WHERE rg = ?", params)
        if obs:
            conn.execute("INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)", (rg, obs, user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "batch_update", len(rgs), user["full_name"])
    return {"ok": True, "count": len(rgs)}


@app.post("/api/equipments/batch-mark")
async def batch_mark(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "batch_edit"]))):
    rgs = payload.get("rgs") or []
    if not rgs:
        raise HTTPException(status_code=400, detail="Selecione ao menos um equipamento.")
    clean_tag = str(payload.get("tag_type") or "").strip()
    clean_comment = str(payload.get("tag_comment") or "").strip() if clean_tag else ""
    highlight_val = 1 if (clean_tag and payload.get("tag_highlight") in (True, 1, "1")) else 0
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    for rg in rgs:
        conn.execute(
            "UPDATE equipments SET tag_type = ?, tag_comment = ?, tag_highlight = ?, updated_at = ?, updated_by = ? WHERE rg = ?",
            (clean_tag, clean_comment, highlight_val, now, user["full_name"], rg),
        )
        summary = f"Marcação aplicada: {clean_tag}" + (f" — {clean_comment}" if clean_comment else "") if clean_tag else "Marcação removida do equipamento"
        conn.execute(
            "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'MARCACAO_LOTE', ?, ?, ?, ?, ?)",
            (rg, summary, json.dumps({"tag_type": clean_tag, "tag_comment": clean_comment, "tag_highlight": highlight_val}), user["id"], user["full_name"], now),
        )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "batch_mark", len(rgs), user["full_name"])
    return {"ok": True, "count": len(rgs)}


@app.post("/api/equipments/batch-delete")
async def batch_delete(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_any_perm(["delete_stock", "edit_stock", "batch_edit"]))):
    rgs = payload.get("rgs") or []
    if not rgs:
        raise HTTPException(status_code=400, detail="Selecione ao menos um equipamento para excluir.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    deleted_count = 0
    for rg in rgs:
        cur = conn.execute("DELETE FROM equipments WHERE rg = ?", (rg,))
        if cur.rowcount > 0:
            deleted_count += 1
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'EXCLUSAO_LOTE', 'Equipamento excluído diretamente pelo painel de estoque', '{}', ?, ?, ?)",
                (rg, user["id"], user["full_name"], now),
            )
    record_audit_log(conn, "ESTOQUE", "EXCLUSAO_LOTE", f"{deleted_count} equipamento(s) excluído(s) do estoque", user["full_name"], details={"rgs": rgs}, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "batch_delete", deleted_count, user["full_name"])
    return {"ok": True, "deletedCount": deleted_count}


@app.post("/api/equipments/{rg:path}/observations", status_code=201)
async def add_observation(rg: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("edit_stock"))):
    decoded = urllib.parse.unquote(rg)
    content = str(payload.get("content", "")).strip()
    if not content:
        raise HTTPException(status_code=400, detail="Texto obrigatório.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute("INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)", (decoded, content, user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "observation", decoded, user["full_name"])
    return {"ok": True}


@app.put("/api/observations/{obs_id}")
async def update_observation(obs_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("edit_stock"))):
    content = str(payload.get("content", "")).strip()
    if not content:
        raise HTTPException(status_code=400, detail="Texto obrigatório.")
    conn = get_connection()
    row = conn.execute("SELECT equipment_rg FROM observations WHERE id = ?", (obs_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Observação não encontrada.")
    now = datetime.now(timezone.utc).isoformat()
    conn.execute("UPDATE observations SET content = ? WHERE id = ?", (content, obs_id))
    conn.execute("INSERT INTO movement_logs (equipment_rg, action_type, summary, user_id, user_name, created_at) VALUES (?, 'OBSERVACAO_EDITADA', ?, ?, ?, ?)", (row["equipment_rg"], f"Observação editada: {content[:120]}", user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "observation_update", row["equipment_rg"], user["full_name"])
    return {"ok": True}


@app.delete("/api/observations/{obs_id}")
async def delete_observation(obs_id: int, user: Dict[str, Any] = Depends(require_perm("edit_stock"))):
    conn = get_connection()
    row = conn.execute("SELECT equipment_rg, content FROM observations WHERE id = ?", (obs_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Observação não encontrada.")
    now = datetime.now(timezone.utc).isoformat()
    conn.execute("DELETE FROM observations WHERE id = ?", (obs_id,))
    conn.execute("INSERT INTO movement_logs (equipment_rg, action_type, summary, user_id, user_name, created_at) VALUES (?, 'OBSERVACAO_EXCLUIDA', ?, ?, ?, ?)", (row["equipment_rg"], f"Observação excluída: {row['content'][:100]}", user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "observation_delete", row["equipment_rg"], user["full_name"])
    return {"ok": True}


@app.post("/api/equipments/{rg:path}/attachments", status_code=201)
async def upload_attachments(
    rg: str,
    category: str = Form("DOCUMENTO"),
    files: List[UploadFile] = File(...),
    user: Dict[str, Any] = Depends(require_any_perm(["manage_attachments", "manage_fiscal"])),
):
    cat_upper = category.upper()
    if not cat_upper.startswith("NF_") and user.get("role") != "ADMINISTRADOR" and "manage_attachments" not in (user.get("permissions") or []):
        raise HTTPException(status_code=403, detail="Sem permissão para enviar anexos gerais.")
    decoded = urllib.parse.unquote(rg)
    paths = ensure_tec_directories()
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    saved = []
    validated_items = []
    for f in files:
        data = await f.read()
        orig_name = Path(f.filename or "file").name
        try:
            _fmt, canonical_ext, canonical_mime = inspect_and_validate_upload(
                data, orig_name, f.content_type or "", STOCK_UPLOAD_FORMATS
            )
        except ValueError as exc:
            conn.close()
            raise HTTPException(status_code=400, detail=str(exc))
        validated_items.append((data, orig_name, canonical_ext, canonical_mime))

    for data, orig_name, ext, canonical_mime in validated_items:
        is_photo = category.upper() == "FOTO" or ext in (".jpg", ".png")
        base_folder = Path(paths["fotografias"] if is_photo else paths["documentos"])
        prefix = "fotografias" if is_photo else "documentos"
        safe_rg = "".join(c if c.isalnum() or c in "-_" else "_" for c in decoded)
        rg_dir = base_folder / safe_rg
        rg_dir.mkdir(parents=True, exist_ok=True)
        clean_stem = re.sub(r"[^a-zA-Z0-9._-]", "_", Path(orig_name).stem) or "anexo"
        stored_name = f"{int(datetime.now().timestamp()*1000)}_{clean_stem}{ext}"
        abs_target = resolve_safe_subpath(str(rg_dir), stored_name)
        abs_target.write_bytes(data)
        rel_path = f"{prefix}/{safe_rg}/{stored_name}"
        cur = conn.execute(
            "INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (decoded, category.upper(), orig_name, stored_name, rel_path, canonical_mime, len(data), user["full_name"], now),
        )
        saved.append({"id": cur.lastrowid, "original_name": orig_name, "rel_path": rel_path})
    conn.commit()
    conn.close()
    await ws_manager.broadcast("attachments", "upload", decoded, user["full_name"])
    return {"attachments": saved}


def _sanitize_fiscal_segment(raw: Any, fallback: str, max_len: int = 40) -> str:
    text = str(raw or "").strip()
    norm = unicodedata.normalize("NFD", text)
    ascii_only = "".join(ch for ch in norm if unicodedata.category(ch) != "Mn").upper()
    cleaned = re.sub(r"[^A-Z0-9]+", "_", ascii_only).strip("_")
    if not cleaned:
        return fallback
    return cleaned[:max_len].rstrip("_") or fallback


def build_fiscal_download_filename(
    rg: Any,
    logomarca: Any = None,
    nf_number: Any = None,
    nf_type: Any = "RETORNO",
    ext: str = "pdf",
) -> str:
    safe_rg = _sanitize_fiscal_segment(rg, "SEM_RG", 32)
    safe_logo = _sanitize_fiscal_segment(logomarca, "SEM_LOGO", 36)
    safe_nf = _sanitize_fiscal_segment(nf_number, "SEM_NF", 24)
    norm_type = unicodedata.normalize("NFD", str(nf_type or "").strip())
    type_upper = "".join(ch for ch in norm_type if unicodedata.category(ch) != "Mn").upper()
    type_label = "REMESSA" if ("ARMAZENAGEM" in type_upper or "REMESSA" in type_upper) else "RETORNO"
    safe_ext = "xml" if str(ext or "").strip().lower().lstrip(".") == "xml" else "pdf"
    return f"{safe_rg}_{safe_logo}_{safe_nf}_{type_label}.{safe_ext}"


@app.get("/api/attachments/{att_id}/file")
def get_attachment_file(
    att_id: int,
    download: str = "0",
    _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina", "manage_attachments"])),
):
    conn = get_connection()
    row = conn.execute("SELECT * FROM attachments WHERE id = ?", (att_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
    abs_path = resolve_safe_subpath(get_tec_paths()["root"], row["rel_path"])
    if not abs_path.exists():
        conn.close()
        raise HTTPException(status_code=404, detail="Arquivo físico ausente.")
    content_type, force_att = get_safe_serving_meta(row["mime_type"], row["original_name"])
    is_download = download == "1" or force_att
    disp = "attachment" if is_download else "inline"
    safe_header_name = urllib.parse.quote(Path(row["original_name"]).name)

    if is_download:
        fiscal_link = conn.execute(
            """
            SELECT fr.equipment_rg, fr.nf_type, fr.nf_number, e.logomarca
            FROM fiscal_records fr
            LEFT JOIN equipments e ON e.rg = fr.equipment_rg
            WHERE fr.pdf_attachment_id = ? OR fr.xml_attachment_id = ?
            ORDER BY fr.id DESC
            LIMIT 1
            """,
            (att_id, att_id),
        ).fetchone()
        cat_upper = str(row["category"] or "").upper()
        orig_lower = str(row["original_name"] or "").lower()
        mime_lower = str(row["mime_type"] or "").lower()
        is_xml = cat_upper.endswith("_XML") or orig_lower.endswith(".xml") or "xml" in mime_lower
        is_pdf = cat_upper.endswith("_PDF") or orig_lower.endswith(".pdf") or "pdf" in mime_lower

        if fiscal_link and (is_xml or is_pdf):
            safe_header_name = build_fiscal_download_filename(
                fiscal_link["equipment_rg"],
                fiscal_link["logomarca"],
                fiscal_link["nf_number"],
                fiscal_link["nf_type"],
                "xml" if is_xml else "pdf",
            )
        elif (
            row["equipment_rg"]
            and (cat_upper.startswith("NF_RETORNO_") or cat_upper.startswith("NF_ARMAZENAGEM_"))
            and (is_xml or is_pdf)
        ):
            derived_type = "ARMAZENAGEM" if cat_upper.startswith("NF_ARMAZENAGEM_") else "RETORNO"
            eq_info = conn.execute(
                """
                SELECT e.logomarca,
                  (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = ? ORDER BY fr.id DESC LIMIT 1) as nf_number
                FROM equipments e
                WHERE e.rg = ?
                """,
                (derived_type, row["equipment_rg"]),
            ).fetchone()
            safe_header_name = build_fiscal_download_filename(
                row["equipment_rg"],
                eq_info["logomarca"] if eq_info else None,
                eq_info["nf_number"] if eq_info else None,
                derived_type,
                "xml" if is_xml else "pdf",
            )

    conn.close()
    return FileResponse(
        str(abs_path),
        media_type=content_type,
        headers={
            "Content-Security-Policy": "sandbox; default-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": f'{disp}; filename="{safe_header_name}"',
        },
    )


@app.delete("/api/attachments/{att_id}")
async def delete_attachment(att_id: int, user: Dict[str, Any] = Depends(require_perm("manage_attachments"))):
    conn = get_connection()
    row = conn.execute("SELECT * FROM attachments WHERE id = ?", (att_id,)).fetchone()
    if row:
        p = Path(get_tec_paths()["root"]) / row["rel_path"]
        if p.exists():
            p.unlink()
        conn.execute("DELETE FROM attachments WHERE id = ?", (att_id,))
        conn.commit()
    conn.close()
    await ws_manager.broadcast("attachments", "delete", att_id, user["full_name"])
    return {"ok": True}


# ============================================================
# EQUIPAMENTOS SEGREGADOS (Isolados das contagens do estoque)
# ============================================================
SEGREGATED_EDITABLE_FIELDS = (
    "rg", "cdd", "logomarca", "modelo", "etiqueta", "status", "condicao",
    "sta", "data_estoque", "hu", "contrato", "nf", "os", "descricao",
    "endereco", "rua", "data_fabricacao", "patrimonio", "voltagem",
    "legenda", "cliente_nacional", "canal", "conectividade",
    "segregation_reason", "investigation_status",
    "tag_type", "tag_comment", "tag_highlight",
)

SEGREGATED_ALLOWED_EXT = {
    ".jpg", ".jpeg", ".png", ".webp", ".pdf", ".xml",
    ".csv", ".xlsx", ".xls", ".doc", ".docx", ".txt",
}


def _safe_subpath(root_dir: Path, rel_path: str) -> Path:
    root_resolved = root_dir.resolve()
    target = (root_resolved / rel_path).resolve()
    if target != root_resolved and not str(target).startswith(str(root_resolved) + os.sep):
        raise HTTPException(status_code=400, detail="Caminho de arquivo inválido.")
    return target


@app.get("/api/segregated")
def list_segregated(
    q: str = "",
    cdd: str = "",
    investigationStatus: str = "",
    tagFilter: str = "",
    logomarca: str = "",
    _user: Dict[str, Any] = Depends(require_perm("view_stock")),
):
    conn = get_connection()
    where = ["1 = 1"]
    params: List[Any] = []

    if q.strip():
        like = f"%{norm_pt_sql(q)}%"
        where.append(
            "("
            "NORM_PT(s.rg) LIKE ? OR NORM_PT(s.etiqueta) LIKE ? OR NORM_PT(s.cdd) LIKE ? OR "
            "NORM_PT(s.logomarca) LIKE ? OR NORM_PT(s.modelo) LIKE ? OR NORM_PT(s.patrimonio) LIKE ? OR "
            "NORM_PT(s.rua) LIKE ? OR NORM_PT(s.segregation_reason) LIKE ? OR NORM_PT(s.tag_comment) LIKE ? OR "
            "NORM_PT(s.nf) LIKE ? OR NORM_PT(s.os) LIKE ?"
            ")"
        )
        params.extend([like] * 11)
    if cdd and cdd != "TODOS":
        where.append("s.cdd = ?")
        params.append(cdd)
    if investigationStatus and investigationStatus != "TODOS":
        where.append("s.investigation_status = ?")
        params.append(investigationStatus)
    if logomarca and logomarca != "TODOS":
        where.append("s.logomarca = ?")
        params.append(logomarca)
    if tagFilter and tagFilter != "TODOS":
        if tagFilter == "MARCADOS":
            where.append("TRIM(COALESCE(s.tag_type, '')) != ''")
        elif tagFilter == "SEM_MARCACAO":
            where.append("TRIM(COALESCE(s.tag_type, '')) = ''")
        else:
            where.append("s.tag_type = ?")
            params.append(tagFilter)

    items = [
        dict(r)
        for r in conn.execute(
            f"""
            SELECT s.*,
              (SELECT COUNT(*) FROM segregated_attachments a WHERE a.segregated_id = s.id) AS attachments_count,
              (SELECT COUNT(*) FROM segregated_observations o WHERE o.segregated_id = s.id) AS observations_count
            FROM segregated_equipments s
            WHERE {' AND '.join(where)}
            ORDER BY s.updated_at DESC, s.id DESC
            """,
            params,
        ).fetchall()
    ]

    all_stats = conn.execute("SELECT investigation_status, cdd FROM segregated_equipments").fetchall()
    conn.close()

    em_analise = aguardando = regularizados = descarte = 0
    cdd_map: Dict[str, int] = {}
    for row in all_stats:
        st = norm_pt_sql(row["investigation_status"])
        if "regulariz" in st:
            regularizados += 1
        elif "aguard" in st:
            aguardando += 1
        elif "descart" in st or "baixa" in st:
            descarte += 1
        else:
            em_analise += 1
        if row["cdd"]:
            cdd_map[row["cdd"]] = cdd_map.get(row["cdd"], 0) + 1

    return {
        "items": items,
        "total": len(items),
        "summary": {
            "total": len(all_stats),
            "emAnalise": em_analise,
            "aguardando": aguardando,
            "regularizados": regularizados,
            "descarte": descarte,
            "cddCounts": [
                {"cdd": k, "count": v}
                for k, v in sorted(cdd_map.items(), key=lambda kv: kv[1], reverse=True)
            ],
        },
    }


@app.post("/api/segregated", status_code=201)
async def create_segregated(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["create_stock", "edit_stock"])),
):
    rg = str(payload.get("rg") or "").strip()
    if not rg:
        raise HTTPException(status_code=400, detail="Informe o RG (ou código identificador) do equipamento segregado.")
    now = datetime.now(timezone.utc).isoformat()
    today_br = datetime.now().strftime("%d/%m/%Y")
    conn = get_connection()
    duplicate = conn.execute(
        """
        SELECT id, investigation_status FROM segregated_equipments
        WHERE LOWER(TRIM(rg)) = LOWER(?) AND COALESCE(investigation_status, '') != 'Regularizado'
        LIMIT 1
        """,
        (rg,),
    ).fetchone()
    if duplicate:
        st = duplicate["investigation_status"] or "Em análise"
        conn.close()
        raise HTTPException(
            status_code=409,
            detail=f"O RG {rg} já está cadastrado em Equipamentos Segregados ({st}). Abra a ficha existente em vez de duplicar.",
        )
    cur = conn.execute(
        """
        INSERT INTO segregated_equipments (
          rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque,
          hu, contrato, nf, os, descricao, endereco, rua, data_fabricacao, patrimonio,
          voltagem, legenda, cliente_nacional, canal, conectividade,
          segregation_reason, investigation_status, tag_type, tag_comment, tag_highlight,
          created_at, updated_at, created_by, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            rg,
            str(payload.get("cdd") or ""),
            str(payload.get("logomarca") or ""),
            str(payload.get("modelo") or ""),
            str(payload.get("etiqueta") or ""),
            str(payload.get("status") or ""),
            str(payload.get("condicao") or ""),
            str(payload.get("sta") or ""),
            str(payload.get("data_estoque") or today_br),
            str(payload.get("hu") or ""),
            str(payload.get("contrato") or ""),
            str(payload.get("nf") or ""),
            str(payload.get("os") or ""),
            str(payload.get("descricao") or ""),
            str(payload.get("endereco") or ""),
            str(payload.get("rua") or ""),
            str(payload.get("data_fabricacao") or ""),
            str(payload.get("patrimonio") or ""),
            str(payload.get("voltagem") or ""),
            str(payload.get("legenda") or ""),
            str(payload.get("cliente_nacional") or "Não"),
            str(payload.get("canal") or "Off"),
            str(payload.get("conectividade") or "Não"),
            str(payload.get("segregation_reason") or "Não localizado no estoque padrão"),
            str(payload.get("investigation_status") or "Em análise"),
            str(payload.get("tag_type") or ""),
            str(payload.get("tag_comment") or ""),
            1 if payload.get("tag_highlight") else 0,
            now,
            now,
            user["full_name"],
            user["full_name"],
        ),
    )
    created_id = cur.lastrowid
    item = dict(conn.execute("SELECT * FROM segregated_equipments WHERE id = ?", (created_id,)).fetchone())
    conn.commit()
    conn.close()
    await ws_manager.broadcast("segregated", "create", str(created_id), user["full_name"])
    return {"item": item}


@app.get("/api/segregated/{seg_id}")
def get_segregated_detail(seg_id: int, _user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    row = conn.execute("SELECT * FROM segregated_equipments WHERE id = ?", (seg_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento segregado não encontrado.")
    item = dict(row)
    observations = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM segregated_observations WHERE segregated_id = ? ORDER BY created_at DESC, id DESC",
            (seg_id,),
        ).fetchall()
    ]
    attachments = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM segregated_attachments WHERE segregated_id = ? ORDER BY created_at DESC, id DESC",
            (seg_id,),
        ).fetchall()
    ]
    rg_str = str(item.get("rg") or "").strip()
    stock_row = (
        conn.execute(
            "SELECT rg, is_active, cdd, status, condicao, updated_at FROM equipments WHERE rg = ? LIMIT 1",
            (rg_str,),
        ).fetchone()
        if rg_str
        else None
    )
    last_exit = (
        conn.execute(
            "SELECT exit_date, reason FROM exit_history WHERE equipment_rg = ? ORDER BY id DESC LIMIT 1",
            (rg_str,),
        ).fetchone()
        if rg_str
        else None
    )
    conn.close()

    if stock_row:
        stock_match: Dict[str, Any] = {
            "exists": True,
            "is_active": int(stock_row["is_active"] or 0),
            "cdd": str(stock_row["cdd"] or ""),
            "status": str(stock_row["status"] or ""),
            "condicao": str(stock_row["condicao"] or ""),
            "updated_at": str(stock_row["updated_at"] or ""),
            "last_exit_date": last_exit["exit_date"] if last_exit else None,
            "last_exit_reason": last_exit["reason"] if last_exit else None,
        }
    else:
        stock_match = {
            "exists": False,
            "last_exit_date": last_exit["exit_date"] if last_exit else None,
            "last_exit_reason": last_exit["reason"] if last_exit else None,
        }

    return {
        "item": item,
        "observations": observations,
        "attachments": attachments,
        "stockMatch": stock_match,
    }


@app.put("/api/segregated/{seg_id}")
async def update_segregated(
    seg_id: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "create_stock"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM segregated_equipments WHERE id = ?", (seg_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento segregado não encontrado.")

    if "rg" in payload:
        next_rg = str(payload.get("rg") or "").strip()
        next_status = (
            str(payload.get("investigation_status") or "").strip()
            if "investigation_status" in payload
            else str(existing["investigation_status"] or "")
        )
        if next_rg and next_status != "Regularizado":
            dup = conn.execute(
                """
                SELECT id, investigation_status FROM segregated_equipments
                WHERE id != ? AND LOWER(TRIM(rg)) = LOWER(?) AND COALESCE(investigation_status, '') != 'Regularizado'
                LIMIT 1
                """,
                (seg_id, next_rg),
            ).fetchone()
            if dup:
                st = dup["investigation_status"] or "Em análise"
                conn.close()
                raise HTTPException(
                    status_code=409,
                    detail=f"Já existe outro registro em Equipamentos Segregados com o RG {next_rg} ({st}).",
                )

    sets = []
    params: List[Any] = []
    for field in SEGREGATED_EDITABLE_FIELDS:
        if field in payload:
            sets.append(f"{field} = ?")
            if field == "tag_highlight":
                params.append(1 if payload[field] else 0)
            else:
                params.append(str(payload[field] if payload[field] is not None else "").strip())

    if sets:
        now = datetime.now(timezone.utc).isoformat()
        sets.extend(["updated_at = ?", "updated_by = ?"])
        params.extend([now, user["full_name"], seg_id])
        conn.execute(f"UPDATE segregated_equipments SET {', '.join(sets)} WHERE id = ?", params)
        conn.commit()

    updated = dict(conn.execute("SELECT * FROM segregated_equipments WHERE id = ?", (seg_id,)).fetchone())
    conn.close()
    await ws_manager.broadcast("segregated", "update", str(seg_id), user["full_name"])
    return {"item": updated}


@app.post("/api/segregated/batch-tag")
async def batch_tag_segregated(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "batch_edit"])),
):
    ids = [int(x) for x in (payload.get("ids") or []) if str(x).isdigit() and int(x) > 0]
    if not ids:
        raise HTTPException(status_code=400, detail="Selecione ao menos um equipamento segregado.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    for sid in ids:
        conn.execute(
            "UPDATE segregated_equipments SET tag_type = ?, tag_comment = ?, tag_highlight = ?, updated_at = ?, updated_by = ? WHERE id = ?",
            (
                str(payload.get("tag_type") or ""),
                str(payload.get("tag_comment") or ""),
                1 if payload.get("tag_highlight") else 0,
                now,
                user["full_name"],
                sid,
            ),
        )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("segregated", "batch_tag", str(len(ids)), user["full_name"])
    return {"ok": True, "count": len(ids)}


@app.delete("/api/segregated/{seg_id}")
async def delete_segregated(
    seg_id: int,
    user: Dict[str, Any] = Depends(require_any_perm(["delete_stock", "edit_stock"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT rg FROM segregated_equipments WHERE id = ?", (seg_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento segregado não encontrado.")

    atts = conn.execute("SELECT rel_path FROM segregated_attachments WHERE segregated_id = ?", (seg_id,)).fetchall()
    root_dir = Path(get_tec_paths()["root"])
    for att in atts:
        try:
            p = _safe_subpath(root_dir, att["rel_path"])
            if p.exists():
                p.unlink()
        except Exception:
            pass

    conn.execute("DELETE FROM segregated_equipments WHERE id = ?", (seg_id,))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("segregated", "delete", str(seg_id), user["full_name"])
    return {"ok": True}


@app.post("/api/segregated/{seg_id}/observations", status_code=201)
async def add_segregated_observation(
    seg_id: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "create_stock", "view_stock"])),
):
    content = str(payload.get("content") or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Informe o texto da observação.")
    conn = get_connection()
    exists = conn.execute("SELECT id FROM segregated_equipments WHERE id = ?", (seg_id,)).fetchone()
    if not exists:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento segregado não encontrado.")
    now = datetime.now(timezone.utc).isoformat()
    cur = conn.execute(
        "INSERT INTO segregated_observations (segregated_id, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)",
        (seg_id, content, user["id"], user["full_name"], now),
    )
    conn.execute("UPDATE segregated_equipments SET updated_at = ?, updated_by = ? WHERE id = ?", (now, user["full_name"], seg_id))
    conn.commit()
    obs_id = cur.lastrowid
    conn.close()
    await ws_manager.broadcast("segregated", "observation", str(seg_id), user["full_name"])
    return {
        "observation": {
            "id": obs_id,
            "segregated_id": seg_id,
            "content": content,
            "author_id": user["id"],
            "author_name": user["full_name"],
            "created_at": now,
        }
    }


@app.delete("/api/segregated/observations/{obs_id}")
async def delete_segregated_observation(
    obs_id: int,
    user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "delete_stock"])),
):
    conn = get_connection()
    conn.execute("DELETE FROM segregated_observations WHERE id = ?", (obs_id,))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("segregated", "observation_delete", str(obs_id), user["full_name"])
    return {"ok": True}


@app.post("/api/segregated/{seg_id}/attachments", status_code=201)
async def upload_segregated_attachments(
    seg_id: int,
    category: str = Form("DOCUMENTO"),
    files: List[UploadFile] = File(...),
    user: Dict[str, Any] = Depends(require_any_perm(["manage_attachments", "edit_stock", "create_stock"])),
):
    conn = get_connection()
    exists = conn.execute("SELECT id FROM segregated_equipments WHERE id = ?", (seg_id,)).fetchone()
    if not exists:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento segregado não encontrado.")

    paths = ensure_tec_directories()
    now = datetime.now(timezone.utc).isoformat()
    cat_upper = category.upper()
    saved = []
    validated_items = []
    for f in files:
        orig_name = Path(f.filename or "arquivo").name
        data = await f.read()
        try:
            _fmt, canonical_ext, canonical_mime = inspect_and_validate_upload(
                data, orig_name, f.content_type or "", SEGREGATED_UPLOAD_FORMATS
            )
        except ValueError as exc:
            conn.close()
            raise HTTPException(status_code=400, detail=str(exc))
        validated_items.append((data, orig_name, canonical_ext, canonical_mime))

    for data, orig_name, ext, canonical_mime in validated_items:
        is_photo = cat_upper == "FOTO" or ext in (".jpg", ".png", ".webp")
        base_folder = Path(paths["fotografias"] if is_photo else paths["documentos"])
        prefix = "fotografias" if is_photo else "documentos"
        sub_folder = f"segregado_{seg_id}"
        target_dir = _safe_subpath(base_folder, sub_folder)
        target_dir.mkdir(parents=True, exist_ok=True)
        clean_stem = re.sub(r"[^a-zA-Z0-9._-]", "_", Path(orig_name).stem) or "anexo"
        stored_name = f"{int(datetime.now().timestamp() * 1000)}_{clean_stem}{ext}"
        abs_target = _safe_subpath(target_dir, stored_name)
        abs_target.write_bytes(data)

        rel_path = f"{prefix}/{sub_folder}/{stored_name}"
        cur = conn.execute(
            """
            INSERT INTO segregated_attachments (
              segregated_id, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (seg_id, cat_upper, orig_name, stored_name, rel_path, canonical_mime, len(data), user["full_name"], now),
        )
        saved.append({
            "id": cur.lastrowid,
            "segregated_id": seg_id,
            "category": cat_upper,
            "original_name": orig_name,
            "stored_name": stored_name,
            "rel_path": rel_path,
            "mime_type": canonical_mime,
            "size_bytes": len(data),
            "uploaded_by": user["full_name"],
            "created_at": now,
        })

    conn.execute("UPDATE segregated_equipments SET updated_at = ?, updated_by = ? WHERE id = ?", (now, user["full_name"], seg_id))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("segregated", "attachment_upload", str(seg_id), user["full_name"])
    return {"attachments": saved}


@app.get("/api/segregated/attachments/{att_id}/file")
def get_segregated_attachment_file(
    att_id: int,
    download: str = "0",
    _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "manage_attachments"])),
):
    conn = get_connection()
    row = conn.execute("SELECT * FROM segregated_attachments WHERE id = ?", (att_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
    abs_path = _safe_subpath(Path(get_tec_paths()["root"]), row["rel_path"])
    if not abs_path.exists():
        raise HTTPException(status_code=404, detail="Arquivo físico ausente.")
    content_type, force_att = get_safe_serving_meta(row["mime_type"], row["original_name"])
    disp = "attachment" if (download == "1" or force_att) else "inline"
    safe_header_name = urllib.parse.quote(Path(row["original_name"]).name)
    return FileResponse(
        str(abs_path),
        media_type=content_type,
        headers={
            "Content-Security-Policy": "sandbox; default-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": f'{disp}; filename="{safe_header_name}"',
        },
    )


@app.delete("/api/segregated/attachments/{att_id}")
async def delete_segregated_attachment(
    att_id: int,
    user: Dict[str, Any] = Depends(require_any_perm(["manage_attachments", "edit_stock", "delete_stock"])),
):
    conn = get_connection()
    row = conn.execute("SELECT * FROM segregated_attachments WHERE id = ?", (att_id,)).fetchone()
    if row:
        try:
            p = _safe_subpath(Path(get_tec_paths()["root"]), row["rel_path"])
            if p.exists():
                p.unlink()
        except Exception:
            pass
        conn.execute("DELETE FROM segregated_attachments WHERE id = ?", (att_id,))
        conn.commit()
    conn.close()
    await ws_manager.broadcast("segregated", "attachment_delete", str(att_id), user["full_name"])
    return {"ok": True}


@app.post("/api/segregated/{seg_id}/promote")
async def promote_segregated_to_stock(
    seg_id: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["create_stock", "edit_stock"])),
):
    remove_from_seg = bool(payload.get("removeFromSegregated"))
    conn = get_connection()
    seg = conn.execute("SELECT * FROM segregated_equipments WHERE id = ?", (seg_id,)).fetchone()
    if not seg:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento segregado não encontrado.")

    rg = str(seg["rg"] or "").strip()
    if not rg:
        conn.close()
        raise HTTPException(status_code=400, detail="Informe um RG válido antes de mover para o Estoque Padrão.")

    existing_eq = conn.execute("SELECT id, is_active FROM equipments WHERE rg = ?", (rg,)).fetchone()
    if existing_eq and int(existing_eq["is_active"] or 0) == 1:
        conn.close()
        raise HTTPException(
            status_code=409,
            detail=f"O RG {rg} já está ativo no Estoque Padrão. Atualize no Estoque Padrão ou marque como Regularizado.",
        )

    now = datetime.now(timezone.utc).isoformat()
    today_br = datetime.now().strftime("%d/%m/%Y")
    if existing_eq:
        conn.execute(
            """
            UPDATE equipments SET
              cdd=?, logomarca=?, modelo=?, etiqueta=?, status=?, condicao=?,
              sta=?, data_estoque=?, hu=?, contrato=?, nf=?, os=?,
              descricao=?, endereco=?, rua=?, data_fabricacao=?, patrimonio=?,
              voltagem=?, legenda=?, cliente_nacional=?, canal=?, conectividade=?,
              tag_type=?, tag_comment=?, tag_highlight=?,
              is_active=1, updated_at=?, updated_by=?
            WHERE rg=?
            """,
            (
                seg["cdd"], seg["logomarca"], seg["modelo"], seg["etiqueta"],
                seg["status"] or "Disponível", seg["condicao"],
                seg["sta"], seg["data_estoque"] or today_br, seg["hu"], seg["contrato"],
                seg["nf"], seg["os"], seg["descricao"], seg["endereco"], seg["rua"],
                seg["data_fabricacao"], seg["patrimonio"], seg["voltagem"], seg["legenda"],
                seg["cliente_nacional"] or "Não", seg["canal"] or "Off", seg["conectividade"] or "Não",
                seg["tag_type"], seg["tag_comment"], int(seg["tag_highlight"] or 0),
                now, user["full_name"], rg,
            ),
        )
    else:
        conn.execute(
            """
            INSERT INTO equipments (
              rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque,
              hu, contrato, nf, os, descricao, endereco, rua, data_fabricacao, patrimonio,
              voltagem, legenda, cliente_nacional, canal, conectividade,
              tag_type, tag_comment, tag_highlight,
              is_active, created_at, updated_at, updated_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
            """,
            (
                rg, seg["cdd"], seg["logomarca"], seg["modelo"], seg["etiqueta"],
                seg["status"] or "Disponível", seg["condicao"], seg["sta"], seg["data_estoque"] or today_br,
                seg["hu"], seg["contrato"], seg["nf"], seg["os"], seg["descricao"], seg["endereco"], seg["rua"],
                seg["data_fabricacao"], seg["patrimonio"], seg["voltagem"], seg["legenda"],
                seg["cliente_nacional"] or "Não", seg["canal"] or "Off", seg["conectividade"] or "Não",
                seg["tag_type"], seg["tag_comment"], int(seg["tag_highlight"] or 0),
                now, now, user["full_name"],
            ),
        )

    for obs in conn.execute("SELECT content, author_id, author_name, created_at FROM segregated_observations WHERE segregated_id = ?", (seg_id,)).fetchall():
        conn.execute(
            "INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)",
            (rg, f"[Segregado] {obs['content']}", obs["author_id"], obs["author_name"], obs["created_at"]),
        )

    paths = ensure_tec_directories()
    root_dir = Path(paths["root"])
    safe_rg = "".join(c if c.isalnum() or c in "-_" else "_" for c in rg)
    for att in conn.execute("SELECT * FROM segregated_attachments WHERE segregated_id = ?", (seg_id,)).fetchall():
        try:
            src_abs = _safe_subpath(root_dir, att["rel_path"])
            if not src_abs.exists():
                continue
            is_photo = str(att["rel_path"]).startswith("fotografias/")
            dest_base = Path(paths["fotografias"] if is_photo else paths["documentos"])
            prefix = "fotografias" if is_photo else "documentos"
            dest_dir = _safe_subpath(dest_base, safe_rg)
            dest_dir.mkdir(parents=True, exist_ok=True)
            dest_stored = f"{int(datetime.now().timestamp() * 1000)}_{att['stored_name']}"
            dest_abs = _safe_subpath(dest_dir, dest_stored)
            shutil.copy2(str(src_abs), str(dest_abs))
            conn.execute(
                "INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (rg, att["category"], att["original_name"], dest_stored, f"{prefix}/{safe_rg}/{dest_stored}", att["mime_type"], att["size_bytes"], att["uploaded_by"], att["created_at"]),
            )
        except Exception:
            pass

    conn.execute(
        "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'SEGREGADO_REGULARIZADO', ?, ?, ?, ?, ?)",
        (rg, f"Regularizado a partir de Equipamentos Segregados ({seg['segregation_reason'] or 'Apuração concluída'})", json.dumps({"segregated_id": seg_id}), user["id"], user["full_name"], now),
    )

    if remove_from_seg:
        conn.execute("DELETE FROM segregated_equipments WHERE id = ?", (seg_id,))
    else:
        conn.execute(
            "UPDATE segregated_equipments SET investigation_status = 'Regularizado', promoted_to_stock = 1, promoted_at = ?, updated_at = ?, updated_by = ? WHERE id = ?",
            (now, now, user["full_name"], seg_id),
        )

    conn.commit()
    conn.close()
    await ws_manager.broadcast("segregated", "promote", rg, user["full_name"])
    await ws_manager.broadcast("equipments", "create", rg, user["full_name"])
    return {"ok": True, "rg": rg}


@app.post("/api/equipments/{rg:path}/fiscal", status_code=201)
async def add_fiscal(rg: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_fiscal"))):
    decoded = urllib.parse.unquote(rg)
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    cur = conn.execute(
        "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (decoded, payload["nf_type"], payload.get("nf_number", ""), payload.get("access_key", ""), payload.get("issue_date", ""), payload.get("status", "Pendente"), payload.get("notes", ""), payload.get("pdf_attachment_id"), payload.get("xml_attachment_id"), user["full_name"], now, now),
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "create", decoded, user["full_name"])
    return {"id": cur.lastrowid}


@app.post("/api/equipments/batch-fiscal", status_code=201)
async def batch_fiscal(
    rgs: str = Form("[]"),
    nf_type: str = Form("RETORNO"),
    nf_number: str = Form(""),
    access_key: str = Form(""),
    issue_date: str = Form(""),
    status: str = Form("Pendente"),
    notes: str = Form(""),
    pdf_file: Optional[UploadFile] = File(None),
    xml_file: Optional[UploadFile] = File(None),
    user: Dict[str, Any] = Depends(require_perm("manage_fiscal")),
):
    try:
        rg_list = [str(x).strip() for x in (json.loads(rgs) or []) if str(x).strip()]
    except Exception:
        rg_list = []
    if not rg_list:
        raise HTTPException(status_code=400, detail="Nenhum equipamento selecionado.")
    nf_t = nf_type.strip().upper()
    if nf_t not in ("RETORNO", "ARMAZENAGEM"):
        raise HTTPException(status_code=400, detail="Tipo de NF inválido.")

    pdf_bytes = await pdf_file.read() if pdf_file else None
    xml_bytes = await xml_file.read() if xml_file else None
    pdf_orig = pdf_file.filename if pdf_file else ""
    xml_orig = xml_file.filename if xml_file else ""
    if pdf_file is not None and pdf_bytes is not None:
        try:
            inspect_and_validate_upload(pdf_bytes, pdf_orig, pdf_file.content_type or "", {"pdf"})
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
    if xml_file is not None and xml_bytes is not None:
        try:
            inspect_and_validate_upload(xml_bytes, xml_orig, xml_file.content_type or "", {"xml"})
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    paths = ensure_tec_directories()
    docs_base = Path(paths["documentos"])
    now = datetime.now(timezone.utc).isoformat()
    stamp = int(datetime.now().timestamp() * 1000)
    nf_num = nf_number.strip()
    acc_key = access_key.strip()
    iss_dt = issue_date.strip()
    st_val = status.strip() or "Pendente"
    notes_val = notes.strip()

    conn = get_connection()
    for rg in rg_list:
        safe_rg = "".join(c if c.isalnum() or c in "-_" else "_" for c in rg)
        rg_dir = docs_base / safe_rg
        if pdf_bytes is not None or xml_bytes is not None:
            rg_dir.mkdir(parents=True, exist_ok=True)

        pdf_id = None
        if pdf_bytes is not None:
            safe_name = "".join(c if c.isalnum() or c in "._-" else "_" for c in pdf_orig) or "nota.pdf"
            stored_name = f"{stamp}_{safe_name}"
            (rg_dir / stored_name).write_bytes(pdf_bytes)
            rel_path = f"documentos/{safe_rg}/{stored_name}"
            cat = "NF_RETORNO_PDF" if nf_t == "RETORNO" else "NF_ARMAZENAGEM_PDF"
            cur_att = conn.execute(
                "INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (rg, cat, pdf_orig, stored_name, rel_path, "application/pdf", len(pdf_bytes), user["full_name"], now),
            )
            pdf_id = cur_att.lastrowid

        xml_id = None
        if xml_bytes is not None:
            safe_name = "".join(c if c.isalnum() or c in "._-" else "_" for c in xml_orig) or "nota.xml"
            stored_name = f"{stamp}_{safe_name}"
            (rg_dir / stored_name).write_bytes(xml_bytes)
            rel_path = f"documentos/{safe_rg}/{stored_name}"
            cat = "NF_RETORNO_XML" if nf_t == "RETORNO" else "NF_ARMAZENAGEM_XML"
            cur_att = conn.execute(
                "INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (rg, cat, xml_orig, stored_name, rel_path, "application/xml", len(xml_bytes), user["full_name"], now),
            )
            xml_id = cur_att.lastrowid

        conn.execute(
            "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (rg, nf_t, nf_num, acc_key, iss_dt, st_val, notes_val, pdf_id, xml_id, user["full_name"], now, now),
        )
        conn.execute(
            "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'FISCAL_LOTE', ?, ?, ?, ?, ?)",
            (rg, f"NF {nf_t} #{nf_num or 'S/N'} ({st_val}) vinculada em lote", json.dumps({"nf_type": nf_t, "nf_number": nf_num, "status": st_val, "batchCount": len(rg_list)}), user["id"], user["full_name"], now),
        )

    record_audit_log(conn, "ESTOQUE", "NF_LOTE", f"NF {nf_t} #{nf_num or 'S/N'} anexada em lote para {len(rg_list)} equipamento(s)", user["full_name"], user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "batch_create", nf_num or nf_t, user["full_name"])
    return {"ok": True, "count": len(rg_list)}


@app.post("/api/equipments/quick-nf-retorno")
async def quick_nf_retorno(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "manage_fiscal"])),
):
    raw_rgs = payload.get("rgs")
    rg_list = [str(r or "").strip() for r in raw_rgs if str(r or "").strip()] if isinstance(raw_rgs, list) else []
    if not rg_list:
        raise HTTPException(status_code=400, detail="Nenhum equipamento informado.")

    raw_stage = str(payload.get("stage") or "").strip().upper()
    if raw_stage in ("PENDENTE", "SEM_NF_ARMAZENAGEM", "ENVIADA_MTF", "RECOLHIDO"):
        resolved_stage = raw_stage
    else:
        resolved_stage = "PENDENTE" if payload.get("marked") is False else "ENVIADA_MTF"

    def _sanitize_iso_date(val: Any) -> str:
        s = str(val or "").strip()[:10]
        return s if re.match(r"^\d{4}-\d{2}-\d{2}$", s) else ""

    nf_number = str(payload.get("nf_number") or "").strip()[:80]
    access_key = re.sub(r"\D+", "", str(payload.get("access_key") or ""))[:44]
    issue_date = _sanitize_iso_date(payload.get("issue_date"))
    sent_date = _sanitize_iso_date(payload.get("sent_date"))
    collected_date = _sanitize_iso_date(payload.get("collected_date"))
    collected_by = str(payload.get("collected_by") or "").strip()[:160]
    collected_notes = str(payload.get("collected_notes") or "").strip()[:500]
    notes = str(payload.get("notes") or "").strip()[:500]
    record_exit = bool(payload.get("record_exit"))
    now = datetime.now(timezone.utc).isoformat()
    today_iso = now[:10]
    conn = get_connection()

    for rg in rg_list:
        existing = conn.execute(
            "SELECT id, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, notes FROM fiscal_records WHERE equipment_rg = ? AND nf_type = 'RETORNO' ORDER BY id DESC LIMIT 1",
            (rg,),
        ).fetchone()
        if resolved_stage == "ENVIADA_MTF":
            final_num = nf_number or str((existing["nf_number"] if existing else "") or "").strip()
            final_access_key = access_key or str((existing["access_key"] if existing else "") or "").strip()
            final_sent = sent_date or issue_date or str((existing["sent_date"] if existing else "") or (existing["issue_date"] if existing else "") or "").strip() or today_iso
            final_issue = issue_date or str((existing["issue_date"] if existing else "") or "").strip() or final_sent
            final_notes = notes or str((existing["notes"] if existing else "") or "").strip()
            if existing:
                conn.execute(
                    "UPDATE fiscal_records SET status = ?, nf_number = ?, access_key = ?, issue_date = ?, sent_date = ?, collected_date = '', collected_by = '', collected_notes = '', notes = ?, updated_by = ?, updated_at = ? WHERE id = ?",
                    ("Enviada MTF", final_num, final_access_key, final_issue, final_sent, final_notes, user["full_name"], now, existing["id"]),
                )
            else:
                conn.execute(
                    "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, 'RETORNO', ?, ?, ?, ?, '', '', '', 'Enviada MTF', ?, NULL, NULL, ?, ?, ?)",
                    (rg, final_num, final_access_key, final_issue, final_sent, final_notes, user["full_name"], now, now),
                )
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'FISCAL_RETORNO', ?, ?, ?, ?, ?)",
                (rg, f"NF de Retorno enviada p/ Metalfrio em {final_sent}{f' (NF {final_num})' if final_num else ''}", json.dumps({"stage": "ENVIADA_MTF", "nf_number": final_num, "access_key": final_access_key, "sent_date": final_sent}), user["id"], user["full_name"], now),
            )
        elif resolved_stage == "RECOLHIDO":
            final_num = nf_number or str((existing["nf_number"] if existing else "") or "").strip()
            final_access_key = access_key or str((existing["access_key"] if existing else "") or "").strip()
            final_sent = sent_date or issue_date or str((existing["sent_date"] if existing else "") or (existing["issue_date"] if existing else "") or "").strip() or today_iso
            final_issue = issue_date or str((existing["issue_date"] if existing else "") or "").strip() or final_sent
            final_col = collected_date or str((existing["collected_date"] if existing else "") or "").strip() or today_iso
            final_col_by = collected_by or str((existing["collected_by"] if existing else "") or "").strip() or user["full_name"]
            final_col_notes = collected_notes or notes or str((existing["collected_notes"] if existing else "") or "").strip()
            final_notes = str((existing["notes"] if existing else "") or "").strip() or notes
            if existing:
                conn.execute(
                    "UPDATE fiscal_records SET status = ?, nf_number = ?, access_key = ?, issue_date = ?, sent_date = ?, collected_date = ?, collected_by = ?, collected_notes = ?, notes = ?, updated_by = ?, updated_at = ? WHERE id = ?",
                    ("Recolhido", final_num, final_access_key, final_issue, final_sent, final_col, final_col_by, final_col_notes, final_notes, user["full_name"], now, existing["id"]),
                )
            else:
                conn.execute(
                    "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, 'RETORNO', ?, ?, ?, ?, ?, ?, ?, 'Recolhido', ?, NULL, NULL, ?, ?, ?)",
                    (rg, final_num, final_access_key, final_issue, final_sent, final_col, final_col_by, final_col_notes, final_notes, user["full_name"], now, now),
                )
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'FISCAL_RETORNO', ?, ?, ?, ?, ?)",
                (rg, f"Equipamento marcado como Recolhido pela Metalfrio em {final_col}{f' (NF {final_num})' if final_num else ''}", json.dumps({"stage": "RECOLHIDO", "nf_number": final_num, "access_key": final_access_key, "collected_date": final_col, "collected_by": final_col_by, "record_exit": record_exit}), user["id"], user["full_name"], now),
            )
            if record_exit:
                eq_row = conn.execute("SELECT is_active, cdd, logomarca, modelo FROM equipments WHERE rg = ?", (rg,)).fetchone()
                if eq_row and eq_row["is_active"] == 1:
                    conn.execute("UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?", (now, user["full_name"], rg))
                    conn.execute(
                        "INSERT INTO exit_history (equipment_rg, cdd, logomarca, modelo, exit_date, responsible, reason, observations, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (rg, eq_row["cdd"] or "", eq_row["logomarca"] or "", eq_row["modelo"] or "", final_col, final_col_by, f"Recolhido Metalfrio{f' (NF Retorno {final_num})' if final_num else ''}", final_col_notes or final_notes, user["full_name"], now),
                    )
        elif resolved_stage == "SEM_NF_ARMAZENAGEM":
            has_explicit_sent = "sent_date" in payload
            final_sent = sent_date if has_explicit_sent else str((existing["sent_date"] if existing else "") or "").strip()
            final_num = nf_number or str((existing["nf_number"] if existing else "") or "").strip()
            final_access_key = access_key or str((existing["access_key"] if existing else "") or "").strip()
            final_issue = issue_date or str((existing["issue_date"] if existing else "") or "").strip()
            final_notes = notes or str((existing["notes"] if existing else "") or "").strip()
            if existing:
                conn.execute(
                    "UPDATE fiscal_records SET status = ?, nf_number = ?, access_key = ?, issue_date = ?, sent_date = ?, collected_date = '', collected_by = '', collected_notes = '', notes = ?, updated_by = ?, updated_at = ? WHERE id = ?",
                    ("Sem NF Armazenagem", final_num, final_access_key, final_issue, final_sent, final_notes, user["full_name"], now, existing["id"]),
                )
            else:
                conn.execute(
                    "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, 'RETORNO', ?, ?, ?, ?, '', '', '', 'Sem NF Armazenagem', ?, NULL, NULL, ?, ?, ?)",
                    (rg, final_num, final_access_key, final_issue, final_sent, final_notes, user["full_name"], now, now),
                )
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'FISCAL_RETORNO', ?, ?, ?, ?, ?)",
                (rg, "Equipamento marcado como Sem NF de Armazenagem", json.dumps({"stage": "SEM_NF_ARMAZENAGEM", "sent_date": final_sent, "notes": final_notes}), user["id"], user["full_name"], now),
            )
        else:
            has_explicit_sent = "sent_date" in payload
            final_sent = sent_date if has_explicit_sent else str((existing["sent_date"] if existing else "") or "").strip()
            final_num = nf_number or str((existing["nf_number"] if existing else "") or "").strip()
            final_access_key = access_key or str((existing["access_key"] if existing else "") or "").strip()
            final_issue = issue_date or str((existing["issue_date"] if existing else "") or "").strip()
            final_notes = notes or str((existing["notes"] if existing else "") or "").strip()
            if existing:
                conn.execute(
                    "UPDATE fiscal_records SET status = ?, nf_number = ?, access_key = ?, issue_date = ?, sent_date = ?, collected_date = '', collected_by = '', collected_notes = '', notes = ?, updated_by = ?, updated_at = ? WHERE id = ?",
                    ("Pendente", final_num, final_access_key, final_issue, final_sent, final_notes, user["full_name"], now, existing["id"]),
                )
            elif final_sent or final_num or final_notes:
                conn.execute(
                    "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, 'RETORNO', ?, ?, ?, ?, '', '', '', 'Pendente', ?, NULL, NULL, ?, ?, ?)",
                    (rg, final_num, final_access_key, final_issue, final_sent, final_notes, user["full_name"], now, now),
                )
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'FISCAL_RETORNO', ?, ?, ?, ?, ?)",
                (rg, "NF de Retorno retornada para Pendente", json.dumps({"stage": "PENDENTE", "sent_date": final_sent}), user["id"], user["full_name"], now),
            )

    audit_action = (
        "NF_RETORNO_RECOLHIDO"
        if resolved_stage == "RECOLHIDO"
        else "NF_RETORNO_ENVIADA_MTF"
        if resolved_stage == "ENVIADA_MTF"
        else "NF_RETORNO_SEM_ARMAZENAGEM"
        if resolved_stage == "SEM_NF_ARMAZENAGEM"
        else "NF_RETORNO_PENDENTE"
    )
    audit_summary = (
        f"{len(rg_list)} equipamento(s) marcados como Recolhidos pela Metalfrio"
        if resolved_stage == "RECOLHIDO"
        else f"NF de Retorno enviada p/ Metalfrio para {len(rg_list)} equipamento(s)" + (f" (NF {nf_number})" if nf_number else "")
        if resolved_stage == "ENVIADA_MTF"
        else f"{len(rg_list)} equipamento(s) marcados como Sem NF de Armazenagem"
        if resolved_stage == "SEM_NF_ARMAZENAGEM"
        else f"NF de Retorno retornada para Pendente em {len(rg_list)} equipamento(s)"
    )
    record_audit_log(conn, "ESTOQUE", audit_action, audit_summary, user["full_name"], user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "quick_retorno", rg_list[0], user["full_name"])
    await ws_manager.broadcast("equipments", "quick_retorno", rg_list[0], user["full_name"])
    return {
        "ok": True,
        "count": len(rg_list),
        "stage": resolved_stage,
        "marked": resolved_stage not in ("PENDENTE", "SEM_NF_ARMAZENAGEM"),
    }


@app.post("/api/fiscal/batch-return-dates")
async def batch_update_return_dates(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "manage_fiscal", "manage_scrap"])),
):
    raw_rgs = payload.get("rgs")
    rg_list: List[str] = []
    seen_rgs: Set[str] = set()
    if isinstance(raw_rgs, list):
        for r in raw_rgs:
            val = str(r or "").strip()
            if val and val not in seen_rgs:
                seen_rgs.add(val)
                rg_list.append(val)
                if len(rg_list) >= 500:
                    break
    if not rg_list:
        raise HTTPException(status_code=400, detail="Nenhum equipamento selecionado.")

    update_sent_date = bool(payload.get("update_sent_date"))
    update_collected_date = bool(payload.get("update_collected_date"))
    if not update_sent_date and not update_collected_date:
        raise HTTPException(status_code=400, detail="Selecione ao menos uma data (Envio p/ MTF ou Recolha) para atualizar.")

    iso_re = re.compile(r"^\d{4}-\d{2}-\d{2}$")
    sent_date = str(payload.get("sent_date") or "").strip()
    collected_date = str(payload.get("collected_date") or "").strip()
    if update_sent_date and sent_date and not iso_re.match(sent_date):
        raise HTTPException(status_code=400, detail="Data de envio p/ MTF inválida. Use o formato AAAA-MM-DD.")
    if update_collected_date and collected_date and not iso_re.match(collected_date):
        raise HTTPException(status_code=400, detail="Data de recolha inválida. Use o formato AAAA-MM-DD.")

    sync_stage = payload.get("sync_stage") is not False
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()

    updated_count = 0
    missing_rgs: List[str] = []
    change_parts: List[str] = []
    if update_sent_date:
        change_parts.append(f"Envio MTF: {sent_date}" if sent_date else "Envio MTF: limpa")
    if update_collected_date:
        change_parts.append(f"Recolha: {collected_date}" if collected_date else "Recolha: limpa")
    change_label = " · ".join(change_parts)

    for rg in rg_list:
        eq = conn.execute("SELECT rg FROM equipments WHERE rg = ?", (rg,)).fetchone()
        if not eq:
            missing_rgs.append(rg)
            continue

        existing = conn.execute(
            "SELECT id, nf_number, issue_date, sent_date, collected_date, status FROM fiscal_records WHERE equipment_rg = ? AND nf_type = 'RETORNO' ORDER BY id DESC LIMIT 1",
            (rg,),
        ).fetchone()

        if existing:
            prev_sent = str(existing["sent_date"] or "").strip()
            prev_issue = str(existing["issue_date"] or "").strip()
            next_sent = sent_date if update_sent_date else prev_sent
            next_issue = prev_issue
            if update_sent_date:
                if sent_date and not prev_issue:
                    next_issue = sent_date
                elif not sent_date and prev_issue == prev_sent:
                    next_issue = ""
            next_col = collected_date if update_collected_date else str(existing["collected_date"] or "").strip()
            next_status = str(existing["status"] or "").strip() or "Pendente"

            if sync_stage:
                st_low = next_status.lower()
                if next_col:
                    next_status = "Recolhido"
                elif update_collected_date and not next_col and "recolh" in st_low:
                    next_status = "Enviada MTF" if next_sent else "Pendente"
                elif update_sent_date and next_sent and (not next_status or "pendent" in st_low):
                    next_status = "Enviada MTF"
                elif update_sent_date and not next_sent and not next_col and "enviad" in st_low:
                    next_status = "Pendente"

            conn.execute(
                "UPDATE fiscal_records SET sent_date = ?, issue_date = ?, collected_date = ?, status = ?, updated_by = ?, updated_at = ? WHERE id = ?",
                (next_sent, next_issue, next_col, next_status, user["full_name"], now, existing["id"]),
            )
            nf_suffix = f" [NF {existing['nf_number']}]" if existing["nf_number"] else ""
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'FISCAL_RETORNO', ?, ?, ?, ?, ?)",
                (
                    rg,
                    f"Datas de NF de Retorno ajustadas em lote ({change_label}){nf_suffix}",
                    json.dumps({
                        "action": "BATCH_RETURN_DATES",
                        "update_sent_date": update_sent_date,
                        "sent_date": next_sent,
                        "update_collected_date": update_collected_date,
                        "collected_date": next_col,
                        "status": next_status,
                    }),
                    user["id"],
                    user["full_name"],
                    now,
                ),
            )
            updated_count += 1
        elif (update_sent_date and sent_date) or (update_collected_date and collected_date):
            next_sent = sent_date if update_sent_date else ""
            next_col = collected_date if update_collected_date else ""
            if sync_stage:
                next_status = "Recolhido" if next_col else ("Enviada MTF" if next_sent else "Pendente")
            else:
                next_status = "Recolhido" if next_col else "Pendente"
            conn.execute(
                "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, 'RETORNO', '', '', ?, ?, ?, '', '', ?, '', NULL, NULL, ?, ?, ?)",
                (rg, next_sent, next_sent, next_col, next_status, user["full_name"], now, now),
            )
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'FISCAL_RETORNO', ?, ?, ?, ?, ?)",
                (
                    rg,
                    f"Datas de NF de Retorno definidas em lote ({change_label})",
                    json.dumps({
                        "action": "BATCH_RETURN_DATES",
                        "update_sent_date": update_sent_date,
                        "sent_date": next_sent,
                        "update_collected_date": update_collected_date,
                        "collected_date": next_col,
                        "status": next_status,
                    }),
                    user["id"],
                    user["full_name"],
                    now,
                ),
            )
            updated_count += 1

    if updated_count > 0:
        record_audit_log(
            conn,
            "FISCAL",
            "NF_RETORNO_DATAS_LOTE",
            f"Datas de NF de Retorno atualizadas em lote para {updated_count} equipamento(s) ({change_label})",
            user["full_name"],
            user_id=user["id"],
        )

    conn.commit()
    conn.close()
    if updated_count > 0:
        await ws_manager.broadcast("fiscal", "batch_dates", rg_list[0], user["full_name"])
        await ws_manager.broadcast("equipments", "batch_dates", rg_list[0], user["full_name"])
    return {"ok": True, "updatedCount": updated_count, "missingRgs": missing_rgs}


def _is_internal_danfe_mirror_pdf(original_name: str, pdf_bytes: Optional[bytes] = None) -> bool:
    name = str(original_name or "").strip()
    if re.match(r"^DANFE_NF_[a-zA-Z0-9_-]+_(?:[0-9]{8}|XML)\.pdf$", name, re.I):
        return True
    if pdf_bytes:
        raw_text = pdf_bytes[:512 * 1024].decode("latin1", errors="ignore")
        if "TEC_ESPELHO_DANFE_INTERNO" in raw_text:
            return True
        if "Espelho DANFE gerado localmente" in raw_text:
            return True
        if "jsPDF" in raw_text and ("CONTROLE INTERNO" in raw_text or re.match(r"^DANFE_NF_", name, re.I)):
            return True
    return False


@app.post("/api/fiscal/download-batch")
async def download_fiscal_batch(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "manage_fiscal", "export_reports"])),
):
    raw_rgs = payload.get("rgs")
    rg_list: List[str] = []
    seen_rgs: Set[str] = set()
    if isinstance(raw_rgs, list):
        for r in raw_rgs:
            val = str(r or "").strip()
            if val and val not in seen_rgs:
                seen_rgs.add(val)
                rg_list.append(val)
                if len(rg_list) >= 2000:
                    break
    if not rg_list:
        raise HTTPException(status_code=400, detail="Nenhum equipamento selecionado para baixar os arquivos.")

    raw_ft = str(payload.get("fileTypes") or "ALL").strip().upper()
    file_types = "XML" if raw_ft == "XML" else "PDF" if raw_ft == "PDF" else "ALL"
    raw_nt = str(payload.get("nfType") or "ALL").strip().upper()
    nf_type = (
        "ARMAZENAGEM"
        if raw_nt in ("ARMAZENAGEM", "REMESSA")
        else "RETORNO"
        if raw_nt == "RETORNO"
        else "ALL"
    )
    deduplicate = payload.get("deduplicate") is True

    conn = get_connection()
    root_dir = Path(get_tec_paths()["root"])
    placeholders = ", ".join(["?"] * len(rg_list))

    equip_rows = conn.execute(
        f"SELECT rg, logomarca FROM equipments WHERE rg IN ({placeholders})",
        rg_list,
    ).fetchall()
    logo_by_rg: Dict[str, str] = {
        str(er["rg"]): str(er["logomarca"] or "").strip() for er in equip_rows
    }

    nf_filter_sql = "" if nf_type == "ALL" else " AND fr.nf_type = ?"
    fiscal_params: List[Any] = list(rg_list) if nf_type == "ALL" else [*rg_list, nf_type]

    fiscal_rows = conn.execute(
        f"""
        SELECT
          fr.id,
          fr.equipment_rg,
          fr.nf_type,
          fr.nf_number,
          fr.access_key,
          COALESCE(NULLIF(fr.sent_date, ''), fr.issue_date) as ref_date,
          fr.status,
          e.logomarca,
          pdf.id as pdf_id,
          pdf.original_name as pdf_name,
          pdf.rel_path as pdf_rel_path,
          xml.id as xml_id,
          xml.original_name as xml_name,
          xml.rel_path as xml_rel_path
        FROM fiscal_records fr
        LEFT JOIN equipments e ON e.rg = fr.equipment_rg
        LEFT JOIN attachments pdf ON pdf.id = fr.pdf_attachment_id
        LEFT JOIN attachments xml ON xml.id = fr.xml_attachment_id
        WHERE fr.equipment_rg IN ({placeholders}){nf_filter_sql}
        ORDER BY fr.id DESC
        """,
        fiscal_params,
    ).fetchall()

    seen_rg_type: Set[str] = set()
    latest_records = []
    for row in fiscal_rows:
        k = f"{row['equipment_rg']}::{row['nf_type']}"
        if k not in seen_rg_type:
            seen_rg_type.add(k)
            latest_records.append(row)

    candidates: List[Dict[str, Any]] = []
    seen_rg_att_keys: Set[str] = set()

    def push_candidate(c: Dict[str, Any]):
        if file_types == "XML" and c["kind"] != "XML":
            return
        if file_types == "PDF" and c["kind"] != "PDF":
            return
        key = f"{c['rg']}::{c['nf_type']}::{c['kind']}::{c['attachment_id']}"
        if key in seen_rg_att_keys:
            return
        seen_rg_att_keys.add(key)
        candidates.append(c)

    for row in latest_records:
        row_nf_type = "ARMAZENAGEM" if str(row["nf_type"] or "").upper() == "ARMAZENAGEM" else "RETORNO"
        logo = str(row["logomarca"] or logo_by_rg.get(row["equipment_rg"], "") or "").strip()
        if row["xml_id"] and row["xml_rel_path"]:
            push_candidate({
                "kind": "XML",
                "rg": row["equipment_rg"],
                "logomarca": logo,
                "nf_type": row_nf_type,
                "nf_number": str(row["nf_number"] or "").strip(),
                "access_key": str(row["access_key"] or "").strip(),
                "ref_date": str(row["ref_date"] or "").strip(),
                "original_name": str(row["xml_name"] or f"NF_{row['nf_number'] or row['equipment_rg']}.xml"),
                "rel_path": row["xml_rel_path"],
                "attachment_id": int(row["xml_id"]),
            })
        if row["pdf_id"] and row["pdf_rel_path"]:
            push_candidate({
                "kind": "PDF",
                "rg": row["equipment_rg"],
                "logomarca": logo,
                "nf_type": row_nf_type,
                "nf_number": str(row["nf_number"] or "").strip(),
                "access_key": str(row["access_key"] or "").strip(),
                "ref_date": str(row["ref_date"] or "").strip(),
                "original_name": str(row["pdf_name"] or f"NF_{row['nf_number'] or row['equipment_rg']}.pdf"),
                "rel_path": row["pdf_rel_path"],
                "attachment_id": int(row["pdf_id"]),
            })

    allowed_categories: List[str] = []
    if nf_type in ("RETORNO", "ALL"):
        allowed_categories.extend(["NF_RETORNO_PDF", "NF_RETORNO_XML"])
    if nf_type in ("ARMAZENAGEM", "ALL"):
        allowed_categories.extend(["NF_ARMAZENAGEM_PDF", "NF_ARMAZENAGEM_XML"])

    if allowed_categories:
        cat_placeholders = ", ".join(["?"] * len(allowed_categories))
        extra_atts = conn.execute(
            f"""
            SELECT id, equipment_rg, category, original_name, rel_path
            FROM attachments
            WHERE equipment_rg IN ({placeholders}) AND category IN ({cat_placeholders})
            ORDER BY id DESC
            """,
            [*rg_list, *allowed_categories],
        ).fetchall()
        latest_by_rg_type: Dict[str, Any] = {}
        for r in latest_records:
            key = f"{r['equipment_rg']}::{str(r['nf_type'] or '').upper()}"
            if key not in latest_by_rg_type:
                latest_by_rg_type[key] = r
        for att in extra_atts:
            att_cat = str(att["category"] or "").upper()
            att_nf_type = "ARMAZENAGEM" if att_cat.startswith("NF_ARMAZENAGEM_") else "RETORNO"
            orig_name = str(att["original_name"] or f"doc_{att['id']}")
            is_xml = att_cat.endswith("_XML") or orig_name.lower().endswith(".xml")
            info = latest_by_rg_type.get(f"{att['equipment_rg']}::{att_nf_type}")
            push_candidate({
                "kind": "XML" if is_xml else "PDF",
                "rg": att["equipment_rg"],
                "logomarca": str((info["logomarca"] if info else None) or logo_by_rg.get(att["equipment_rg"], "") or "").strip(),
                "nf_type": att_nf_type,
                "nf_number": str((info["nf_number"] if info else "") or "").strip(),
                "access_key": str((info["access_key"] if info else "") or "").strip(),
                "ref_date": str((info["ref_date"] if info else "") or "").strip(),
                "original_name": orig_name,
                "rel_path": att["rel_path"],
                "attachment_id": int(att["id"]),
            })

    prepared_entries: List[Dict[str, Any]] = []
    seen_hashes: Dict[str, str] = {}
    seen_per_rg_hash: Set[str] = set()
    xml_count = 0
    pdf_count = 0

    for c in candidates:
        try:
            abs_path = _safe_subpath(root_dir, str(c["rel_path"]))
        except Exception:
            continue
        if not abs_path.exists() or not abs_path.is_file():
            continue
        try:
            data = abs_path.read_bytes()
        except Exception:
            continue

        # Never include auto-generated internal DANFE mirror PDFs in batch downloads
        if c["kind"] == "PDF" and _is_internal_danfe_mirror_pdf(str(c.get("original_name") or ""), data):
            continue

        sha = hashlib.sha256(data).hexdigest()
        per_rg_key = f"{c['rg']}::{c['nf_type']}::{c['kind']}::{sha}"
        if per_rg_key in seen_per_rg_hash:
            continue
        seen_per_rg_hash.add(per_rg_key)

        global_hash_key = f"{c['nf_type']}:{c['kind']}:{sha}"
        if deduplicate and global_hash_key in seen_hashes:
            continue

        ext = "xml" if c["kind"] == "XML" else "pdf"
        base_file = build_fiscal_download_filename(
            c["rg"], c["logomarca"], c["nf_number"], c["nf_type"], ext
        )
        seen_hashes[global_hash_key] = base_file
        prepared_entries.append({
            "kind": c["kind"],
            "base_file": base_file,
            "data": data,
            "group_key": f"{c['nf_type']}||{c['nf_number'] or 'SEM_NF'}||{c['access_key'] or ''}",
            "rg": c["rg"],
            "nf_type": c["nf_type"],
            "nf_number": c["nf_number"],
            "access_key": c["access_key"],
            "ref_date": c["ref_date"],
        })
        if c["kind"] == "XML":
            xml_count += 1
        else:
            pdf_count += 1

    total_files = xml_count + pdf_count
    if total_files == 0:
        conn.close()
        nf_label = (
            "de Remessa/Armazenagem"
            if nf_type == "ARMAZENAGEM"
            else "de Retorno"
            if nf_type == "RETORNO"
            else "de Retorno ou Remessa/Armazenagem"
        )
        err_msg = (
            f"Nenhum arquivo XML {nf_label} anexado foi encontrado para os equipamentos selecionados."
            if file_types == "XML"
            else f"Nenhum arquivo PDF {nf_label} anexado foi encontrado para os equipamentos selecionados."
            if file_types == "PDF"
            else f"Nenhum arquivo XML ou PDF {nf_label} anexado foi encontrado para os equipamentos selecionados."
        )
        raise HTTPException(status_code=404, detail=err_msg)

    if total_files == 1:
        only = prepared_entries[0]
        record_audit_log(
            conn,
            "ESTOQUE",
            "NF_DOWNLOAD_ARQUIVO",
            f"Download fiscal ({nf_type}/{file_types}): {only['base_file']} (RG {only['rg']})",
            user["full_name"],
            user_id=user["id"],
        )
        conn.commit()
        conn.close()
        return Response(
            content=only["data"],
            media_type="application/xml; charset=utf-8" if only["kind"] == "XML" else "application/pdf",
            headers={
                "Content-Security-Policy": "sandbox; default-src 'none'",
                "X-Content-Type-Options": "nosniff",
                "Content-Disposition": f'attachment; filename="{only["base_file"]}"',
                "X-Files-Count": "1",
                "X-Xml-Count": str(xml_count),
                "X-Pdf-Count": str(pdf_count),
                "Access-Control-Expose-Headers": "Content-Disposition, X-Files-Count, X-Xml-Count, X-Pdf-Count",
            },
        )

    mem_zip = io.BytesIO()
    used_zip_names: Set[str] = set()
    files_per_group: Dict[str, Set[str]] = {}
    use_subfolders = xml_count > 0 and pdf_count > 0

    with zipfile.ZipFile(mem_zip, "w", zipfile.ZIP_DEFLATED) as zf:
        for entry in prepared_entries:
            ext = "xml" if entry["kind"] == "XML" else "pdf"
            folder_prefix = ("XML/" if entry["kind"] == "XML" else "PDF/") if use_subfolders else ""
            entry_path = f"{folder_prefix}{entry['base_file']}"
            if entry_path.lower() in used_zip_names:
                stem = entry["base_file"][: -(len(ext) + 1)]
                suffix = 2
                while f"{folder_prefix}{stem}_{suffix}.{ext}".lower() in used_zip_names:
                    suffix += 1
                entry_path = f"{folder_prefix}{stem}_{suffix}.{ext}"
            used_zip_names.add(entry_path.lower())
            files_per_group.setdefault(entry["group_key"], set()).add(entry_path)
            zf.writestr(entry_path, entry["data"])

        group_map: Dict[str, Dict[str, Any]] = {}
        for entry in prepared_entries:
            g_key = entry["group_key"]
            if g_key not in group_map:
                group_map[g_key] = {
                    "nf_type": "REMESSA (ARMAZENAGEM)" if entry["nf_type"] == "ARMAZENAGEM" else "RETORNO",
                    "nf_number": entry["nf_number"],
                    "access_key": entry["access_key"],
                    "ref_date": entry["ref_date"],
                    "rgs": [],
                    "files": set(files_per_group.get(g_key, set())),
                }
            g = group_map[g_key]
            if entry["rg"] not in g["rgs"]:
                g["rgs"].append(entry["rg"])
            if not g["ref_date"] and entry["ref_date"]:
                g["ref_date"] = entry["ref_date"]

        nf_scope_title = (
            "REMESSA (ARMAZENAGEM)"
            if nf_type == "ARMAZENAGEM"
            else "RETORNO"
            if nf_type == "RETORNO"
            else "RETORNO E REMESSA (ARMAZENAGEM)"
        )
        manifest_lines = [
            "========================================================================",
            f"PACOTE DE NOTAS FISCAIS ({nf_scope_title}) - TEC REFRIMAXX",
            "========================================================================",
            f"Gerado em: {datetime.now().strftime('%d/%m/%Y %H:%M:%S')}",
            f"Equipamentos no lote: {len(rg_list)}",
            f"Arquivos no pacote: {total_files} ({xml_count} XML(s) | {pdf_count} PDF(s))",
            f"Filtro aplicado: {'XML + PDF' if file_types == 'ALL' else file_types} | Tipo: {nf_scope_title}",
            "Padrão de nome: {RG}_{LOGO}_{NUMERO_NF}_{RETORNO|REMESSA}.{xml|pdf}",
            "",
        ]
        for idx, g in enumerate(group_map.values(), start=1):
            manifest_lines.append(
                f"[{idx}] {g['nf_type']} · NF: {g['nf_number'] or '(Sem número)'}" + (f" | Data: {g['ref_date']}" if g["ref_date"] else "")
            )
            manifest_lines.append(f"    Chave de Acesso (44 díg.): {g['access_key'] or '(Não informada)'}")
            manifest_lines.append(f"    RGs ({len(g['rgs'])}): {', '.join(g['rgs'])}")
            if g["files"]:
                manifest_lines.append(f"    Arquivos: {' | '.join(sorted(g['files']))}")
            manifest_lines.append("")

        zf.writestr("RESUMO_NFS.txt", ("\ufeff" + "\r\n".join(manifest_lines)).encode("utf-8"))

    record_audit_log(
        conn,
        "ESTOQUE",
        "NF_RETORNO_DOWNLOAD_LOTE",
        f"Download em lote ({nf_type}/{file_types}): {total_files} arquivo(s) ({xml_count} XML, {pdf_count} PDF) de {len(rg_list)} equipamento(s)",
        user["full_name"],
        user_id=user["id"],
    )
    conn.commit()
    conn.close()

    date_stamp = datetime.now().strftime("%Y-%m-%d")
    suffix_label = "XMLs" if file_types == "XML" else "PDFs" if file_types == "PDF" else "XML_PDF"
    type_slug = "Remessa" if nf_type == "ARMAZENAGEM" else "Retorno" if nf_type == "RETORNO" else "Retorno_Remessa"
    download_name = f"NFs_{type_slug}_{suffix_label}_{date_stamp}.zip"

    return Response(
        content=mem_zip.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Security-Policy": "sandbox; default-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": f'attachment; filename="{download_name}"',
            "X-Files-Count": str(total_files),
            "X-Xml-Count": str(xml_count),
            "X-Pdf-Count": str(pdf_count),
            "Access-Control-Expose-Headers": "Content-Disposition, X-Files-Count, X-Xml-Count, X-Pdf-Count",
        },
    )


@app.post("/api/fiscal/extract-xml-package")
async def extract_xml_package(
    files: List[UploadFile] = File(...),
    user: Dict[str, Any] = Depends(require_perm("manage_fiscal")),
):
    if not files:
        raise HTTPException(status_code=400, detail="Envie ao menos um arquivo .zip ou .xml.")

    MAX_ENTRIES = 200
    MAX_TOTAL_UNCOMPRESSED = 50 * 1024 * 1024
    MAX_XML_BYTES = 5 * 1024 * 1024
    MAX_PDF_BYTES = 15 * 1024 * 1024

    total_uncompressed = 0
    total_entries = 0
    xml_entries: List[Dict[str, Any]] = []
    pdf_entries: List[Dict[str, Any]] = []

    def decode_xml_bytes(raw: bytes) -> str:
        text = raw.decode("utf-8", errors="replace")
        if re.search(r'encoding=["\']iso-8859-1["\']', text[:220], re.I) or "\ufffd" in text:
            text = raw.decode("latin-1", errors="replace")
        return text

    def sanitize_entry_name(raw_name: str) -> str:
        norm = str(raw_name or "").replace("\\", "/")
        if ".." in norm or "__MACOSX/" in norm:
            return ""
        base = os.path.basename(norm).strip()
        if not base or base.startswith("._"):
            return ""
        return base

    def extract_quick_hints(xml_text: str, fname: str):
        ch_prot = re.search(r"<chNFe>\s*(\d{44})\s*</chNFe>", xml_text, re.I)
        id_attr = re.search(r'<infNFe[^>]*\bId=["\']NFe(\d{44})["\']', xml_text, re.I)
        fn_key = re.search(r"(\d{44})", fname)
        access_key = (ch_prot.group(1) if ch_prot else "") or (id_attr.group(1) if id_attr else "") or (fn_key.group(1) if fn_key else "")
        nnf_m = re.search(r"<nNF>\s*(\d+)\s*</nNF>", xml_text, re.I)
        if nnf_m:
            nf_num = nnf_m.group(1).lstrip("0") or "0"
        elif len(access_key) == 44:
            nf_num = access_key[25:34].lstrip("0") or "0"
        else:
            nf_num = ""
        return access_key, nf_num

    def register_buffer(raw_name: str, data: bytes):
        nonlocal total_uncompressed, total_entries
        base = sanitize_entry_name(raw_name)
        if not base:
            return
        ext = Path(base).suffix.lower()
        if ext not in (".xml", ".pdf"):
            return
        total_entries += 1
        if total_entries > MAX_ENTRIES:
            raise HTTPException(status_code=400, detail=f"Limite máximo de {MAX_ENTRIES} arquivos XML/PDF por pacote excedido.")
        total_uncompressed += len(data)
        if total_uncompressed > MAX_TOTAL_UNCOMPRESSED:
            raise HTTPException(status_code=400, detail="O tamanho total descompactado excede o limite de 50 MB.")
        stem = base[: -len(ext)].lower()
        if ext == ".xml":
            if len(data) > MAX_XML_BYTES:
                raise HTTPException(status_code=400, detail=f'O XML "{base}" excede o limite de 5 MB.')
            xml_text = decode_xml_bytes(data)
            acc_hint, nf_hint = extract_quick_hints(xml_text, base)
            xml_entries.append({
                "id": f"xml_{len(xml_entries) + 1}_{int(time.time() * 1000)}",
                "fileName": base,
                "xmlText": xml_text,
                "accessKeyHint": acc_hint,
                "nfNumberHint": nf_hint,
                "stem": stem,
                "matchedPdfName": None,
                "matchedPdfBase64": None,
                "autoMatchedRgs": [],
            })
        elif ext == ".pdf":
            if len(data) > MAX_PDF_BYTES:
                raise HTTPException(status_code=400, detail=f'O PDF "{base}" excede o limite de 15 MB.')
            fn_key = re.search(r"(\d{44})", base)
            pdf_entries.append({
                "fileName": base,
                "stem": stem,
                "base64": base64.b64encode(data).decode("ascii"),
                "accessKeyHint": fn_key.group(1) if fn_key else "",
                "used": False,
            })

    for up in files:
        orig_name = up.filename or ""
        ext = Path(orig_name).suffix.lower()
        raw_bytes = await up.read()
        if ext == ".zip":
            try:
                with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
                    for info in zf.infolist():
                        if info.is_dir():
                            continue
                        if ".." in info.filename or "__MACOSX/" in info.filename:
                            continue
                        e_ext = Path(info.filename).suffix.lower()
                        if e_ext not in (".xml", ".pdf"):
                            continue
                        register_buffer(info.filename, zf.read(info))
            except HTTPException:
                raise
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Não foi possível ler o arquivo ZIP: {exc}")
        elif ext in (".xml", ".pdf"):
            register_buffer(orig_name, raw_bytes)
        else:
            raise HTTPException(status_code=400, detail=f'Arquivo "{orig_name}" não suportado. Envie .zip, .xml ou .pdf.')

    if not xml_entries and not pdf_entries:
        raise HTTPException(status_code=400, detail="Nenhum arquivo .xml ou .pdf válido foi encontrado nos arquivos enviados.")

    for xml in xml_entries:
        matched = None
        if xml["accessKeyHint"]:
            matched = next((p for p in pdf_entries if not p["used"] and p["accessKeyHint"] == xml["accessKeyHint"]), None)
        if not matched:
            matched = next((p for p in pdf_entries if not p["used"] and p["stem"] == xml["stem"]), None)
        if not matched and xml["nfNumberHint"] and len(xml["nfNumberHint"]) >= 3:
            nf_pat = re.compile(rf"(^|[^0-9])0*{re.escape(xml['nfNumberHint'])}([^0-9]|$)")
            cands = [p for p in pdf_entries if not p["used"] and nf_pat.search(p["fileName"])]
            if len(cands) == 1:
                matched = cands[0]
        if matched:
            matched["used"] = True
            xml["matchedPdfName"] = matched["fileName"]
            xml["matchedPdfBase64"] = matched["base64"]

    conn = get_connection()
    eq_rows = [
        dict(r)
        for r in conn.execute(
            """
            SELECT
              e.rg, e.cdd, e.logomarca, e.modelo, e.etiqueta, e.status, e.condicao, e.is_active, e.tag_type, e.legenda,
              (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_status,
              (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_num
            FROM equipments e
            WHERE e.is_active = 1
               OR EXISTS (SELECT 1 FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO')
            ORDER BY e.is_active DESC, e.updated_at DESC
            """
        ).fetchall()
    ]
    existing_ret_rows = [
        dict(r)
        for r in conn.execute(
            """
            SELECT
              fr.equipment_rg,
              fr.nf_number,
              fr.access_key,
              COALESCE(NULLIF(fr.sent_date, ''), fr.issue_date, '') as sent_date,
              fr.status,
              fr.xml_attachment_id,
              fr.pdf_attachment_id,
              ax.original_name as xml_original_name,
              ap.original_name as pdf_original_name
            FROM fiscal_records fr
            LEFT JOIN attachments ax ON ax.id = fr.xml_attachment_id
            LEFT JOIN attachments ap ON ap.id = fr.pdf_attachment_id
            WHERE fr.nf_type = 'RETORNO'
            ORDER BY fr.id DESC
            """
        ).fetchall()
    ]
    conn.close()

    latest_ret_by_rg: Dict[str, Dict[str, Any]] = {}
    for r in existing_ret_rows:
        rk = str(r.get("equipment_rg") or "").strip().upper()
        if rk and rk not in latest_ret_by_rg:
            latest_ret_by_rg[rk] = r

    linked_by_key: Dict[str, List[Dict[str, Any]]] = {}
    linked_by_nf: Dict[str, List[Dict[str, Any]]] = {}
    linked_by_file: Dict[str, List[Dict[str, Any]]] = {}

    def _push_hit(bucket: Dict[str, List[Dict[str, Any]]], key_val: str, hit: Dict[str, Any]) -> None:
        if not key_val:
            return
        lst = bucket.setdefault(key_val, [])
        if not any(x["rg"].upper() == hit["rg"].upper() for x in lst):
            lst.append(hit)

    for r in latest_ret_by_rg.values():
        base_hit = {
            "rg": str(r.get("equipment_rg") or "").strip(),
            "nfNumber": str(r.get("nf_number") or "").strip(),
            "accessKey": re.sub(r"\D", "", str(r.get("access_key") or "")),
            "sentDate": str(r.get("sent_date") or "")[:10],
            "status": str(r.get("status") or ""),
            "hasXml": r.get("xml_attachment_id") is not None,
            "hasPdf": r.get("pdf_attachment_id") is not None,
        }
        if len(base_hit["accessKey"]) == 44:
            _push_hit(linked_by_key, base_hit["accessKey"], {**base_hit, "matchReason": "CHAVE"})
        nf_digits = re.sub(r"\D", "", base_hit["nfNumber"]).lstrip("0")
        if len(nf_digits) >= 3:
            _push_hit(linked_by_nf, nf_digits, {**base_hit, "matchReason": "NF"})
        for fn in (r.get("xml_original_name"), r.get("pdf_original_name")):
            clean_fn = str(fn or "").strip().lower()
            if clean_fn:
                _push_hit(linked_by_file, clean_fn, {**base_hit, "matchReason": "ARQUIVO"})

    def _find_already_linked(acc_hint: str, nf_hint: str, file_names: List[Optional[str]]) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        seen_r: Set[str] = set()

        def _add(hits: Optional[List[Dict[str, Any]]]) -> None:
            if not hits:
                return
            for h in hits:
                rk = h["rg"].upper()
                if rk not in seen_r:
                    seen_r.add(rk)
                    out.append(h)

        clean_k = re.sub(r"\D", "", acc_hint or "")
        if len(clean_k) == 44:
            _add(linked_by_key.get(clean_k))
        if not out:
            for fn in file_names:
                cf = str(fn or "").strip().lower()
                if cf:
                    _add(linked_by_file.get(cf))
        if not out:
            clean_nf = re.sub(r"\D", "", nf_hint or "").lstrip("0")
            if len(clean_nf) >= 3:
                _add(linked_by_nf.get(clean_nf))
        return out

    token_to_rg: Dict[str, str] = {}
    for eq in eq_rows:
        rg_clean = str(eq.get("rg") or "").strip()
        rg_norm = rg_clean.upper()
        if len(rg_norm) >= 5:
            token_to_rg[rg_norm] = rg_clean
            rg_digits = re.sub(r"\D", "", rg_norm)
            if len(rg_digits) >= 6 and rg_digits not in token_to_rg:
                token_to_rg[rg_digits] = rg_clean
        etq = str(eq.get("etiqueta") or "").strip().upper()
        if len(etq) >= 5 and etq not in token_to_rg:
            token_to_rg[etq] = rg_clean

    tag_patterns = [
        re.compile(r"<infCpl>([\s\S]*?)</infCpl>", re.I),
        re.compile(r"<xProd>([\s\S]*?)</xProd>", re.I),
        re.compile(r"<infAdProd>([\s\S]*?)</infAdProd>", re.I),
        re.compile(r"<cProd>([\s\S]*?)</cProd>", re.I),
    ]

    for xml in xml_entries:
        parts = [xml["fileName"]]
        for pat in tag_patterns:
            parts.extend(pat.findall(xml["xmlText"]))
        haystack = " ".join(parts).upper()
        found: List[str] = []
        seen_found: Set[str] = set()
        for tok in re.findall(r"[A-Z0-9]{5,24}", haystack):
            if len(tok) == 44:
                continue
            hit = token_to_rg.get(tok)
            if not hit and tok.startswith("RG") and len(tok) >= 7:
                hit = token_to_rg.get(tok[2:])
            if hit and hit not in seen_found:
                seen_found.add(hit)
                found.append(hit)
        xml["autoMatchedRgs"] = found

    standalone_pdfs: List[Dict[str, Any]] = []
    for idx_p, p in enumerate(pdf_entries):
        if p["used"]:
            continue
        ak = p["accessKeyHint"]
        nf_hint = ""
        if len(ak) == 44:
            nf_hint = ak[25:34].lstrip("0") or "0"
        else:
            m_nf = re.search(r"(?:nf[e]?|danfe|nota)[\s._#-]*0*(\d{3,9})", p["fileName"], re.I)
            if m_nf:
                nf_hint = m_nf.group(1)
        found_p: List[str] = []
        seen_p: Set[str] = set()
        for tok in re.findall(r"[A-Z0-9]{5,24}", p["fileName"].upper()):
            if len(tok) == 44:
                continue
            hit = token_to_rg.get(tok)
            if not hit and tok.startswith("RG") and len(tok) >= 7:
                hit = token_to_rg.get(tok[2:])
            if hit and hit not in seen_p:
                seen_p.add(hit)
                found_p.append(hit)
        standalone_pdfs.append(
            {
                "id": f"pdf_{idx_p + 1}_{int(time.time() * 1000)}",
                "fileName": p["fileName"],
                "pdfBase64": p["base64"],
                "accessKeyHint": ak,
                "nfNumberHint": nf_hint,
                "autoMatchedRgs": found_p,
                "alreadyLinked": _find_already_linked(ak, nf_hint, [p["fileName"]]),
            }
        )

    return {
        "xmlFiles": [
            {
                "id": x["id"],
                "fileName": x["fileName"],
                "xmlText": x["xmlText"],
                "matchedPdfName": x["matchedPdfName"],
                "matchedPdfBase64": x["matchedPdfBase64"],
                "autoMatchedRgs": x["autoMatchedRgs"],
                "alreadyLinked": _find_already_linked(
                    x["accessKeyHint"], x["nfNumberHint"], [x["fileName"], x["matchedPdfName"]]
                ),
            }
            for x in xml_entries
        ],
        "standalonePdfFiles": standalone_pdfs,
        "unmatchedPdfCount": len(standalone_pdfs),
        "stockEquipments": eq_rows,
    }


@app.post("/api/fiscal/commit-xml-batch", status_code=201)
async def commit_xml_batch(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_perm("manage_fiscal")),
):
    raw_items = payload.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        raise HTTPException(status_code=400, detail="Nenhum XML vinculado foi enviado.")
    if len(raw_items) > 150:
        raise HTTPException(status_code=400, detail="Limite máximo de 150 XMLs por envio em lote.")

    ALLOWED_STATUSES = {"Enviada MTF", "Documento anexado", "Emitida", "Conferida", "Recolhido", "Pendente"}
    paths = ensure_tec_directories()
    docs_base = Path(paths["documentos"]).resolve()
    now = datetime.now(timezone.utc).isoformat()
    today_iso = now[:10]
    stamp = int(time.time() * 1000)

    conn = get_connection()
    linked_count = 0
    xml_processed = 0
    missing_rgs: List[str] = []
    missing_set: Set[str] = set()

    try:
        for idx, item in enumerate(raw_items):
            raw_rgs = item.get("rgs") if isinstance(item, dict) else []
            rgs: List[str] = []
            seen_r: Set[str] = set()
            if isinstance(raw_rgs, list):
                for r in raw_rgs:
                    val = str(r or "").strip()
                    if val and val not in seen_r:
                        seen_r.add(val)
                        rgs.append(val)
            if not rgs:
                continue

            xml_text = str(item.get("xml_text") or "")
            xml_bytes: Optional[bytes] = None
            safe_xml_orig = ""
            if xml_text.strip():
                xml_bytes = xml_text.encode("utf-8")
                if len(xml_bytes) > 5 * 1024 * 1024:
                    raise HTTPException(status_code=400, detail=f"XML #{idx + 1} excede o limite de 5 MB.")
                raw_xml_name = os.path.basename(str(item.get("xml_filename") or f"NF_{idx + 1}.xml").replace("\\", "/"))
                safe_xml_orig = raw_xml_name if raw_xml_name.lower().endswith(".xml") else f"{raw_xml_name}.xml"
                try:
                    inspect_and_validate_upload(xml_bytes, safe_xml_orig, "application/xml", {"xml"})
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail=str(exc))

            pdf_bytes: Optional[bytes] = None
            safe_pdf_orig = ""
            raw_pdf_b64 = item.get("pdf_base64")
            if isinstance(raw_pdf_b64, str) and raw_pdf_b64.strip():
                pdf_bytes = base64.b64decode(raw_pdf_b64)
                if len(pdf_bytes) > 15 * 1024 * 1024:
                    raise HTTPException(status_code=400, detail=f"PDF do item #{idx + 1} excede o limite de 15 MB.")
                raw_pdf_name = os.path.basename(str(item.get("pdf_filename") or f"DANFE_{idx + 1}.pdf").replace("\\", "/"))
                safe_pdf_orig = raw_pdf_name if raw_pdf_name.lower().endswith(".pdf") else f"{raw_pdf_name}.pdf"
                try:
                    inspect_and_validate_upload(pdf_bytes, safe_pdf_orig, "application/pdf", {"pdf"})
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail=str(exc))

            if not xml_bytes and not pdf_bytes:
                continue

            raw_item_type = str(item.get("nf_type") or payload.get("nf_type") or "RETORNO").strip().upper()
            item_nf_type = "ARMAZENAGEM" if raw_item_type in ("ARMAZENAGEM", "REMESSA") else "RETORNO"
            xml_category = "NF_ARMAZENAGEM_XML" if item_nf_type == "ARMAZENAGEM" else "NF_RETORNO_XML"
            pdf_category = "NF_ARMAZENAGEM_PDF" if item_nf_type == "ARMAZENAGEM" else "NF_RETORNO_PDF"

            nf_number = str(item.get("nf_number") or "").strip()
            access_key = re.sub(r"\D", "", str(item.get("access_key") or ""))[:44]
            issue_date = str(item.get("issue_date") or "").strip()
            default_status = "Documento anexado"
            raw_status = str(item.get("status") or default_status).strip()
            final_status = raw_status if raw_status in ALLOWED_STATUSES else default_status
            sent_date = str(item.get("sent_date") or "").strip() or (today_iso if final_status == "Enviada MTF" else "")
            notes = str(item.get("notes") or "").strip()

            item_linked_any = False

            for raw_rg in rgs:
                exists = conn.execute("SELECT rg FROM equipments WHERE UPPER(rg) = UPPER(?)", (raw_rg,)).fetchone()
                if not exists:
                    if raw_rg not in missing_set:
                        missing_set.add(raw_rg)
                        missing_rgs.append(raw_rg)
                    continue
                rg = exists["rg"]

                safe_rg = re.sub(r"[^a-zA-Z0-9_-]", "_", rg)
                rg_folder = (docs_base / safe_rg).resolve()
                if not str(rg_folder).startswith(str(docs_base) + os.sep):
                    raise HTTPException(status_code=400, detail="Caminho de pasta inválido para o RG informado.")
                rg_folder.mkdir(parents=True, exist_ok=True)

                xml_id = None
                if xml_bytes:
                    xml_stored = f"{stamp}_{idx}_{re.sub(r'[^a-zA-Z0-9._-]', '_', safe_xml_orig)}"
                    xml_target = (rg_folder / xml_stored).resolve()
                    if not str(xml_target).startswith(str(rg_folder) + os.sep):
                        raise HTTPException(status_code=400, detail="Nome de arquivo XML inválido.")
                    xml_target.write_bytes(xml_bytes)
                    xml_rel = f"documentos/{safe_rg}/{xml_stored}"
                    cur = conn.execute(
                        "INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, 'application/xml', ?, ?, ?)",
                        (rg, xml_category, safe_xml_orig, xml_stored, xml_rel, len(xml_bytes), user["full_name"], now),
                    )
                    xml_id = cur.lastrowid

                pdf_id = None
                if pdf_bytes:
                    pdf_stored = f"{stamp}_{idx}_{re.sub(r'[^a-zA-Z0-9._-]', '_', safe_pdf_orig)}"
                    pdf_target = (rg_folder / pdf_stored).resolve()
                    if not str(pdf_target).startswith(str(rg_folder) + os.sep):
                        raise HTTPException(status_code=400, detail="Nome de arquivo PDF inválido.")
                    pdf_target.write_bytes(pdf_bytes)
                    pdf_rel = f"documentos/{safe_rg}/{pdf_stored}"
                    pcur = conn.execute(
                        "INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, 'application/pdf', ?, ?, ?)",
                        (rg, pdf_category, safe_pdf_orig, pdf_stored, pdf_rel, len(pdf_bytes), user["full_name"], now),
                    )
                    pdf_id = pcur.lastrowid

                existing = conn.execute(
                    "SELECT id, nf_number, access_key, issue_date, sent_date, collected_date, notes, pdf_attachment_id, xml_attachment_id FROM fiscal_records WHERE equipment_rg = ? AND nf_type = ? ORDER BY id DESC LIMIT 1",
                    (rg, item_nf_type),
                ).fetchone()

                final_issue = issue_date or (str(existing["issue_date"] or "").strip() if existing else "") or sent_date
                final_sent = (
                    ""
                    if item_nf_type == "ARMAZENAGEM"
                    else (sent_date or (str(existing["sent_date"] or "").strip() if existing else ""))
                )
                final_collected = (
                    (str(existing["collected_date"] or "").strip() if existing else "") or sent_date or today_iso
                    if (item_nf_type == "RETORNO" and final_status == "Recolhido")
                    else ""
                )
                final_pdf_id = pdf_id if pdf_id is not None else (existing["pdf_attachment_id"] if existing else None)
                final_xml_id = xml_id if xml_id is not None else (existing["xml_attachment_id"] if existing else None)

                if existing:
                    conn.execute(
                        "UPDATE fiscal_records SET nf_number = ?, access_key = ?, issue_date = ?, sent_date = ?, collected_date = ?, status = ?, notes = ?, pdf_attachment_id = ?, xml_attachment_id = ?, updated_by = ?, updated_at = ? WHERE id = ?",
                        (
                            nf_number or str(existing["nf_number"] or ""),
                            access_key or str(existing["access_key"] or ""),
                            final_issue,
                            final_sent,
                            final_collected,
                            final_status,
                            notes or str(existing["notes"] or ""),
                            final_pdf_id,
                            final_xml_id,
                            user["full_name"],
                            now,
                            existing["id"],
                        ),
                    )
                else:
                    conn.execute(
                        "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?)",
                        (
                            rg,
                            item_nf_type,
                            nf_number,
                            access_key,
                            final_issue,
                            final_sent,
                            final_collected,
                            final_status,
                            notes,
                            final_pdf_id,
                            final_xml_id,
                            user["full_name"],
                            now,
                            now,
                        ),
                    )

                doc_kind = "XML + PDF" if (xml_id and pdf_id) else ("XML" if xml_id else "PDF")
                nf_title = "NF Remessa/Armazenagem" if item_nf_type == "ARMAZENAGEM" else "NF Retorno"
                conn.execute(
                    "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'FISCAL_XML_LOTE', ?, ?, ?, ?, ?)",
                    (
                        rg,
                        f"{nf_title} #{nf_number or 'S/N'} ({final_status}) vinculada via {doc_kind} em lote{f' · Envio MTF: {final_sent}' if final_sent else ''}",
                        json.dumps({"nf_type": item_nf_type, "nf_number": nf_number, "access_key": access_key, "sent_date": final_sent, "status": final_status, "xml_filename": safe_xml_orig or None, "pdf_filename": safe_pdf_orig or None, "has_xml": bool(xml_id), "has_pdf": bool(pdf_id)}),
                        user["id"],
                        user["full_name"],
                        now,
                    ),
                )

                linked_count += 1
                item_linked_any = True

            if item_linked_any:
                xml_processed += 1

        if linked_count == 0:
            conn.rollback()
            conn.close()
            if missing_rgs:
                raise HTTPException(
                    status_code=400,
                    detail=f"Nenhum equipamento encontrado no estoque para os RGs informados: {', '.join(missing_rgs[:10])}.",
                )
            raise HTTPException(status_code=400, detail="Nenhum XML com RG vinculado foi processado.")

        record_audit_log(
            conn,
            "ESTOQUE",
            "NF_XML_LOTE",
            f"Importação XML em lote: {xml_processed} nota(s) vinculada(s) em {linked_count} equipamento(s)",
            user["full_name"],
            user_id=user["id"],
        )
        conn.commit()
    except HTTPException:
        conn.rollback()
        conn.close()
        raise
    except Exception as exc:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=400, detail=f"Erro ao gravar vínculos dos XMLs: {exc}")
    conn.close()

    await ws_manager.broadcast("fiscal", "xml_batch_commit", str(xml_processed), user["full_name"])
    await ws_manager.broadcast("equipments", "xml_batch_commit", str(linked_count), user["full_name"])
    return {"ok": True, "xmlCount": xml_processed, "linkedCount": linked_count, "missingRgs": missing_rgs}


_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _norm_plate(raw: Any) -> str:
    clean = re.sub(r"[^A-Z0-9]", "", str(raw or "").upper())[:7]
    if len(clean) == 7 and re.match(r"^[A-Z]{3}\d{4}$", clean):
        return f"{clean[:3]}-{clean[3:]}"
    return clean


def _norm_cpf(raw: Any) -> str:
    digits = re.sub(r"\D", "", str(raw or ""))[:11]
    if len(digits) == 11:
        return f"{digits[:3]}.{digits[3:6]}.{digits[6:9]}-{digits[9:]}"
    return str(raw or "").strip()[:20]


def _gen_manifest_code(conn, collection_date: str) -> str:
    prefix = f"COL-{collection_date.replace('-', '')}-"
    rows = conn.execute(
        "SELECT manifest_code FROM nf_return_collections WHERE manifest_code LIKE ? ORDER BY id DESC",
        (f"{prefix}%",),
    ).fetchall()
    max_seq = 0
    for r in rows:
        try:
            n = int(str(r["manifest_code"])[len(prefix):])
            if n > max_seq:
                max_seq = n
        except Exception:
            pass
    return f"{prefix}{max_seq + 1:03d}"


def _hydrate_return_collections(conn, manifests: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    if not manifests:
        return []
    ids = [int(m["id"]) for m in manifests]
    placeholders = ",".join("?" for _ in ids)
    rows = conn.execute(
        f"SELECT * FROM nf_return_collection_items WHERE collection_id IN ({placeholders}) ORDER BY id ASC",
        ids,
    ).fetchall()
    by_col: Dict[int, List[Dict[str, Any]]] = {}
    for r in rows:
        d = dict(r)
        by_col.setdefault(int(d["collection_id"]), []).append(d)
    out = []
    for m in manifests:
        items = by_col.get(int(m["id"]), [])
        out.append({**m, "item_count": len(items), "items": items})
    return out


@app.get("/api/fiscal/return-collections")
def list_return_collections(
    date: str = "",
    date_from: str = "",
    date_to: str = "",
    q: str = "",
    user: Dict[str, Any] = Depends(get_current_user),
):
    perms = set(user.get("permissions") or [])
    if user.get("role") != "ADMINISTRADOR" and not (perms & {"view_nf_retorno", "manage_fiscal", "manage_scrap", "report_nf_retorno"}):
        raise HTTPException(status_code=403, detail="Permissão insuficiente.")
    conn = get_connection()
    where = ["1=1"]
    params: List[Any] = []
    d_exact = date.strip()
    d_from = date_from.strip()
    d_to = date_to.strip()
    if d_exact and _ISO_DATE_RE.match(d_exact):
        where.append("c.collection_date = ?")
        params.append(d_exact)
    else:
        if d_from and _ISO_DATE_RE.match(d_from):
            where.append("c.collection_date >= ?")
            params.append(d_from)
        if d_to and _ISO_DATE_RE.match(d_to):
            where.append("c.collection_date <= ?")
            params.append(d_to)

    q_clean = q.strip().lower()
    if q_clean:
        like = f"%{q_clean}%"
        where.append(
            """(
              LOWER(c.manifest_code) LIKE ? OR LOWER(c.driver_name) LIKE ? OR
              LOWER(c.driver_cpf) LIKE ? OR LOWER(c.truck_plate) LIKE ? OR
              LOWER(c.trailer_plate) LIKE ? OR LOWER(c.carrier_name) LIKE ? OR
              LOWER(c.checker_name) LIKE ? OR LOWER(c.notes) LIKE ? OR
              EXISTS (
                SELECT 1 FROM nf_return_collection_items i
                WHERE i.collection_id = c.id AND (
                  LOWER(i.equipment_rg) LIKE ? OR LOWER(i.etiqueta) LIKE ? OR
                  LOWER(i.modelo) LIKE ? OR LOWER(i.logomarca) LIKE ? OR LOWER(i.nf_retorno_num) LIKE ?
                )
              )
            )"""
        )
        params.extend([like] * 13)

    manifests = [
        dict(r)
        for r in conn.execute(
            f"SELECT c.* FROM nf_return_collections c WHERE {' AND '.join(where)} ORDER BY c.collection_date DESC, c.id DESC LIMIT 500",
            params,
        ).fetchall()
    ]
    recent_drivers = [
        dict(r)
        for r in conn.execute(
            """SELECT
                 driver_name,
                 MAX(driver_cpf) as driver_cpf,
                 MAX(driver_rg_doc) as driver_rg_doc,
                 MAX(driver_phone) as driver_phone,
                 MAX(truck_plate) as truck_plate,
                 MAX(trailer_plate) as trailer_plate,
                 MAX(carrier_name) as carrier_name,
                 COUNT(*) as uses
               FROM nf_return_collections
               WHERE TRIM(driver_name) != ''
               GROUP BY LOWER(TRIM(driver_name))
               ORDER BY MAX(id) DESC
               LIMIT 30"""
        ).fetchall()
    ]
    hydrated = _hydrate_return_collections(conn, manifests)
    conn.close()
    return {"items": hydrated, "recentDrivers": recent_drivers}


@app.post("/api/fiscal/return-collections", status_code=201)
async def create_return_collection(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(get_current_user),
):
    perms = set(user.get("permissions") or [])
    if user.get("role") != "ADMINISTRADOR" and not (perms & {"create_nf_retorno", "manage_fiscal"}):
        raise HTTPException(status_code=403, detail="Permissão insuficiente para registrar romaneios.")

    now = datetime.now(timezone.utc).isoformat()
    today_iso = now[:10]
    collection_date = str(payload.get("collection_date") or today_iso).strip()[:10]
    if not _ISO_DATE_RE.match(collection_date):
        raise HTTPException(status_code=400, detail="Data de recolhimento inválida (use AAAA-MM-DD).")

    driver_name = str(payload.get("driver_name") or "").strip()[:140]
    if not driver_name:
        raise HTTPException(status_code=400, detail="Informe o nome do motorista responsável pela coleta.")

    raw_items = payload.get("items") if isinstance(payload.get("items"), list) else []
    if not raw_items or len(raw_items) > 500:
        raise HTTPException(status_code=400, detail="Informe entre 1 e 500 equipamentos no romaneio.")

    driver_cpf = _norm_cpf(payload.get("driver_cpf"))
    driver_rg_doc = str(payload.get("driver_rg_doc") or "").strip()[:40]
    driver_phone = str(payload.get("driver_phone") or "").strip()[:40]
    truck_plate = _norm_plate(payload.get("truck_plate"))
    trailer_plate = _norm_plate(payload.get("trailer_plate"))
    carrier_name = str(payload.get("carrier_name") or "").strip()[:120]
    checker_name = str(payload.get("checker_name") or user["full_name"] or "").strip()[:120]
    departure_time = str(payload.get("departure_time") or "").strip()[:16]
    notes = str(payload.get("notes") or "").strip()[:1200]
    mark_collected = payload.get("mark_equipments_collected") is not False
    plates_combined = " / ".join([p for p in [truck_plate, trailer_plate] if p])
    actor = user["full_name"]

    dedup: Dict[str, Dict[str, Any]] = {}
    for it in raw_items:
        if not isinstance(it, dict):
            continue
        rg_u = str(it.get("equipment_rg") or "").strip().upper()[:60]
        if rg_u and rg_u not in dedup:
            dedup[rg_u] = it
    if not dedup:
        raise HTTPException(status_code=400, detail="Nenhum RG válido informado.")

    conn = get_connection()
    try:
        manifest_code = _gen_manifest_code(conn, collection_date)
        cur = conn.execute(
            """INSERT INTO nf_return_collections (
                 manifest_code, collection_date, driver_name, driver_cpf, driver_rg_doc, driver_phone,
                 truck_plate, trailer_plate, carrier_name, checker_name, departure_time, notes,
                 created_by, updated_by, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                manifest_code, collection_date, driver_name, driver_cpf, driver_rg_doc, driver_phone,
                truck_plate, trailer_plate, carrier_name, checker_name, departure_time, notes,
                actor, actor, now, now,
            ),
        )
        created_id = int(cur.lastrowid)

        for rg_u, raw in dedup.items():
            eq = conn.execute(
                "SELECT rg, etiqueta, modelo, logomarca, cdd, status FROM equipments WHERE UPPER(rg) = ?",
                (rg_u,),
            ).fetchone()
            canonical_rg = eq["rg"] if eq else rg_u
            latest_f = (
                conn.execute(
                    "SELECT id, nf_number, access_key, issue_date, sent_date FROM fiscal_records WHERE equipment_rg = ? AND nf_type = 'RETORNO' ORDER BY id DESC LIMIT 1",
                    (canonical_rg,),
                ).fetchone()
                if eq
                else None
            )
            nf_num = str(raw.get("nf_retorno_num") or (latest_f["nf_number"] if latest_f else "") or "").strip()[:60]
            access_key = re.sub(r"\D", "", str(raw.get("nf_retorno_access_key") or (latest_f["access_key"] if latest_f else "") or ""))[:44]
            sent_date = str((latest_f["sent_date"] or latest_f["issue_date"]) if latest_f else "").strip()[:10]
            etiqueta = str(raw.get("etiqueta") or (eq["etiqueta"] if eq else "") or "").strip()[:60]
            modelo = str(raw.get("modelo") or (eq["modelo"] if eq else "") or "").strip()[:120]
            logomarca = str(raw.get("logomarca") or (eq["logomarca"] if eq else "") or "").strip()[:100]
            cdd = str(raw.get("cdd") or (eq["cdd"] if eq else "") or "").strip()[:80]
            status_snap = str(eq["status"] if eq else "").strip()[:60]
            item_notes = str(raw.get("item_notes") or "").strip()[:300]

            conn.execute(
                """INSERT INTO nf_return_collection_items (
                     collection_id, equipment_rg, etiqueta, modelo, logomarca, cdd, status_snapshot,
                     nf_retorno_num, nf_retorno_access_key, nf_retorno_sent_date, item_notes, created_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    created_id, canonical_rg, etiqueta, modelo, logomarca, cdd, status_snap,
                    nf_num, access_key, sent_date, item_notes, now,
                ),
            )

            if mark_collected and eq:
                col_note = " · ".join(
                    [p for p in [f"Romaneio {manifest_code}", f"CPF {driver_cpf}" if driver_cpf else "", f"Placa {plates_combined}" if plates_combined else "", notes or item_notes] if p]
                )
                if latest_f:
                    conn.execute(
                        """UPDATE fiscal_records
                           SET status = 'Recolhido',
                               nf_number = CASE WHEN ? != '' THEN ? ELSE nf_number END,
                               access_key = CASE WHEN ? != '' THEN ? ELSE access_key END,
                               collected_date = ?, collected_by = ?, collected_driver_cpf = ?,
                               collected_truck_plate = ?, collection_id = ?, collected_notes = ?,
                               updated_by = ?, updated_at = ?
                           WHERE id = ?""",
                        (
                            nf_num, nf_num, access_key, access_key,
                            collection_date, driver_name, driver_cpf,
                            plates_combined, created_id, col_note,
                            actor, now, latest_f["id"],
                        ),
                    )
                else:
                    conn.execute(
                        """INSERT INTO fiscal_records (
                             equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date,
                             collected_date, collected_by, collected_notes, collected_driver_cpf, collected_truck_plate, collection_id,
                             status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
                           ) VALUES (?, 'RETORNO', ?, ?, '', '', ?, ?, ?, ?, ?, ?, 'Recolhido', ?, NULL, NULL, ?, ?, ?)""",
                        (
                            canonical_rg, nf_num, access_key,
                            collection_date, driver_name, col_note, driver_cpf, plates_combined, created_id,
                            col_note, actor, now, now,
                        ),
                    )
                conn.execute(
                    """INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
                       VALUES (?, 'NF_RETORNO_COLETA', ?, ?, ?, ?, ?)""",
                    (
                        canonical_rg,
                        f"Recolhido em {collection_date} ({manifest_code}) · Motorista: {driver_name}" + (f" · Placa: {plates_combined}" if plates_combined else ""),
                        json.dumps({"manifest_code": manifest_code, "collection_id": created_id, "collection_date": collection_date, "driver_name": driver_name, "driver_cpf": driver_cpf, "truck_plate": truck_plate, "trailer_plate": trailer_plate, "nf_number": nf_num}, ensure_ascii=False),
                        user["id"],
                        actor,
                        now,
                    ),
                )

        conn.commit()
        created_row = dict(conn.execute("SELECT * FROM nf_return_collections WHERE id = ?", (created_id,)).fetchone())
        hydrated = _hydrate_return_collections(conn, [created_row])[0]
    except HTTPException:
        conn.rollback()
        conn.close()
        raise
    except Exception as exc:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=400, detail=f"Erro ao salvar romaneio: {exc}")
    conn.close()

    await ws_manager.broadcast("fiscal", "return_collection_create", manifest_code, actor)
    await ws_manager.broadcast("equipments", "return_collection_create", manifest_code, actor)
    return hydrated


@app.put("/api/fiscal/return-collections/{cid}")
async def update_return_collection(
    cid: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(get_current_user),
):
    perms = set(user.get("permissions") or [])
    if not (perms & {"manage_fiscal", "manage_scrap"}):
        raise HTTPException(status_code=403, detail="Permissão insuficiente.")
    conn = get_connection()
    existing = conn.execute("SELECT * FROM nf_return_collections WHERE id = ?", (cid,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Romaneio não encontrado.")

    collection_date = str(payload.get("collection_date", existing["collection_date"]) or "").strip()[:10]
    if not _ISO_DATE_RE.match(collection_date):
        conn.close()
        raise HTTPException(status_code=400, detail="Data de recolhimento inválida.")
    driver_name = str(payload.get("driver_name", existing["driver_name"]) or "").strip()[:140]
    if not driver_name:
        conn.close()
        raise HTTPException(status_code=400, detail="Informe o nome do motorista.")

    driver_cpf = _norm_cpf(payload.get("driver_cpf", existing["driver_cpf"]))
    driver_rg_doc = str(payload.get("driver_rg_doc", existing["driver_rg_doc"]) or "").strip()[:40]
    driver_phone = str(payload.get("driver_phone", existing["driver_phone"]) or "").strip()[:40]
    truck_plate = _norm_plate(payload.get("truck_plate", existing["truck_plate"]))
    trailer_plate = _norm_plate(payload.get("trailer_plate", existing["trailer_plate"]))
    carrier_name = str(payload.get("carrier_name", existing["carrier_name"]) or "").strip()[:120]
    checker_name = str(payload.get("checker_name", existing["checker_name"]) or "").strip()[:120]
    departure_time = str(payload.get("departure_time", existing["departure_time"]) or "").strip()[:16]
    notes = str(payload.get("notes", existing["notes"]) or "").strip()[:1200]
    plates_combined = " / ".join([p for p in [truck_plate, trailer_plate] if p])
    mark_collected = payload.get("mark_equipments_collected") is not False
    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    manifest_code = existing["manifest_code"]

    try:
        conn.execute(
            """UPDATE nf_return_collections
               SET collection_date = ?, driver_name = ?, driver_cpf = ?, driver_rg_doc = ?, driver_phone = ?,
                   truck_plate = ?, trailer_plate = ?, carrier_name = ?, checker_name = ?, departure_time = ?,
                   notes = ?, updated_by = ?, updated_at = ?
               WHERE id = ?""",
            (
                collection_date, driver_name, driver_cpf, driver_rg_doc, driver_phone,
                truck_plate, trailer_plate, carrier_name, checker_name, departure_time,
                notes, actor, now, cid,
            ),
        )
        if isinstance(payload.get("items"), list):
            raw_items = payload["items"]
            if not raw_items or len(raw_items) > 500:
                raise HTTPException(status_code=400, detail="Informe entre 1 e 500 equipamentos.")
            dedup: Dict[str, Dict[str, Any]] = {}
            for it in raw_items:
                if isinstance(it, dict):
                    rg_u = str(it.get("equipment_rg") or "").strip().upper()[:60]
                    if rg_u and rg_u not in dedup:
                        dedup[rg_u] = it
            conn.execute("DELETE FROM nf_return_collection_items WHERE collection_id = ?", (cid,))
            conn.execute("UPDATE fiscal_records SET collection_id = NULL WHERE collection_id = ?", (cid,))
            for rg_u, raw in dedup.items():
                eq = conn.execute(
                    "SELECT rg, etiqueta, modelo, logomarca, cdd, status FROM equipments WHERE UPPER(rg) = ?",
                    (rg_u,),
                ).fetchone()
                canonical_rg = eq["rg"] if eq else rg_u
                latest_f = (
                    conn.execute(
                        "SELECT id, nf_number, access_key, issue_date, sent_date FROM fiscal_records WHERE equipment_rg = ? AND nf_type = 'RETORNO' ORDER BY id DESC LIMIT 1",
                        (canonical_rg,),
                    ).fetchone()
                    if eq
                    else None
                )
                nf_num = str(raw.get("nf_retorno_num") or (latest_f["nf_number"] if latest_f else "") or "").strip()[:60]
                access_key = re.sub(r"\D", "", str(raw.get("nf_retorno_access_key") or (latest_f["access_key"] if latest_f else "") or ""))[:44]
                sent_date = str((latest_f["sent_date"] or latest_f["issue_date"]) if latest_f else "").strip()[:10]
                conn.execute(
                    """INSERT INTO nf_return_collection_items (
                         collection_id, equipment_rg, etiqueta, modelo, logomarca, cdd, status_snapshot,
                         nf_retorno_num, nf_retorno_access_key, nf_retorno_sent_date, item_notes, created_at
                       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        cid, canonical_rg,
                        str(raw.get("etiqueta") or (eq["etiqueta"] if eq else "") or "").strip()[:60],
                        str(raw.get("modelo") or (eq["modelo"] if eq else "") or "").strip()[:120],
                        str(raw.get("logomarca") or (eq["logomarca"] if eq else "") or "").strip()[:100],
                        str(raw.get("cdd") or (eq["cdd"] if eq else "") or "").strip()[:80],
                        str(eq["status"] if eq else "").strip()[:60],
                        nf_num, access_key, sent_date,
                        str(raw.get("item_notes") or "").strip()[:300],
                        now,
                    ),
                )
                if mark_collected and eq:
                    col_note = " · ".join(
                        [p for p in [f"Romaneio {manifest_code}", f"CPF {driver_cpf}" if driver_cpf else "", f"Placa {plates_combined}" if plates_combined else "", notes] if p]
                    )
                    if latest_f:
                        conn.execute(
                            """UPDATE fiscal_records
                               SET status = 'Recolhido',
                                   nf_number = CASE WHEN ? != '' THEN ? ELSE nf_number END,
                                   access_key = CASE WHEN ? != '' THEN ? ELSE access_key END,
                                   collected_date = ?, collected_by = ?, collected_driver_cpf = ?,
                                   collected_truck_plate = ?, collection_id = ?, collected_notes = ?,
                                   updated_by = ?, updated_at = ?
                               WHERE id = ?""",
                            (nf_num, nf_num, access_key, access_key, collection_date, driver_name, driver_cpf, plates_combined, cid, col_note, actor, now, latest_f["id"]),
                        )
                    else:
                        conn.execute(
                            """INSERT INTO fiscal_records (
                                 equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date,
                                 collected_date, collected_by, collected_notes, collected_driver_cpf, collected_truck_plate, collection_id,
                                 status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
                               ) VALUES (?, 'RETORNO', ?, ?, '', '', ?, ?, ?, ?, ?, ?, 'Recolhido', ?, NULL, NULL, ?, ?, ?)""",
                            (canonical_rg, nf_num, access_key, collection_date, driver_name, col_note, driver_cpf, plates_combined, cid, col_note, actor, now, now),
                        )
        elif mark_collected:
            conn.execute(
                """UPDATE fiscal_records
                   SET collected_date = ?, collected_by = ?, collected_driver_cpf = ?, collected_truck_plate = ?, updated_by = ?, updated_at = ?
                   WHERE collection_id = ?""",
                (collection_date, driver_name, driver_cpf, plates_combined, actor, now, cid),
            )
        conn.commit()
        updated_row = dict(conn.execute("SELECT * FROM nf_return_collections WHERE id = ?", (cid,)).fetchone())
        hydrated = _hydrate_return_collections(conn, [updated_row])[0]
    except HTTPException:
        conn.rollback()
        conn.close()
        raise
    except Exception as exc:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=400, detail=f"Erro ao atualizar romaneio: {exc}")
    conn.close()

    await ws_manager.broadcast("fiscal", "return_collection_update", manifest_code, actor)
    await ws_manager.broadcast("equipments", "return_collection_update", manifest_code, actor)
    return hydrated


@app.delete("/api/fiscal/return-collections/{cid}")
async def delete_return_collection(
    cid: int,
    revert_collected: str = "0",
    user: Dict[str, Any] = Depends(get_current_user),
):
    perms = set(user.get("permissions") or [])
    if user.get("role") != "ADMINISTRADOR" and "delete_nf_retorno" not in perms:
        raise HTTPException(status_code=403, detail="Permissão insuficiente.")
    conn = get_connection()
    existing = conn.execute("SELECT id, manifest_code FROM nf_return_collections WHERE id = ?", (cid,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Romaneio não encontrado.")
    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    if revert_collected == "1":
        conn.execute(
            """UPDATE fiscal_records
               SET status = CASE WHEN TRIM(COALESCE(nf_number, '')) != '' THEN 'Enviada MTF' ELSE 'Pendente' END,
                   collected_date = '', collected_by = '', collected_driver_cpf = '', collected_truck_plate = '',
                   collection_id = NULL, updated_by = ?, updated_at = ?
               WHERE collection_id = ?""",
            (actor, now, cid),
        )
    else:
        conn.execute("UPDATE fiscal_records SET collection_id = NULL WHERE collection_id = ?", (cid,))
    conn.execute("DELETE FROM nf_return_collection_items WHERE collection_id = ?", (cid,))
    conn.execute("DELETE FROM nf_return_collections WHERE id = ?", (cid,))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "return_collection_delete", existing["manifest_code"], actor)
    await ws_manager.broadcast("equipments", "return_collection_delete", existing["manifest_code"], actor)
    return {"ok": True}


@app.put("/api/fiscal/{fid}")
async def update_fiscal(fid: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_fiscal"))):
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute("UPDATE fiscal_records SET status = COALESCE(?, status), updated_by = ?, updated_at = ? WHERE id = ?", (payload.get("status"), user["full_name"], now, fid))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "update", fid, user["full_name"])
    return {"ok": True}


@app.delete("/api/fiscal/{fid}")
async def delete_fiscal(fid: int, user: Dict[str, Any] = Depends(require_perm("manage_fiscal"))):
    conn = get_connection()
    conn.execute("DELETE FROM fiscal_records WHERE id = ?", (fid,))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "delete", fid, user["full_name"])
    return {"ok": True}


@app.get("/api/imports")
def list_imports(_user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        """
        UPDATE import_versions
        SET status = 'APROVADA', approved_at = COALESCE(approved_at, ?)
        WHERE status != 'APROVADA'
          AND (SELECT COUNT(*) FROM import_diffs d WHERE d.version_id = import_versions.id AND d.resolution = 'PENDENTE') = 0
        """,
        (now,),
    )
    conn.commit()
    rows = [
        dict(r)
        for r in conn.execute(
            "SELECT v.*, (SELECT COUNT(*) FROM import_diffs d WHERE d.version_id = v.id AND d.resolution = 'PENDENTE') as pending_count FROM import_versions v ORDER BY v.version_number DESC"
        ).fetchall()
    ]
    conn.close()
    return {"versions": rows}


def _norm_header(h: str) -> str:
    s = unicodedata.normalize("NFD", str(h or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return "".join(ch for ch in s.lower() if ch.isalnum())


def _expand_scientific_notation(s: str) -> Optional[str]:
    m = re.match(r"^([+-]?\d+)(?:[.,](\d+))?[eE]([+-]?\d+)$", s)
    if not m:
        return None
    sign = "-" if m.group(1).startswith("-") else ""
    int_digits = m.group(1).lstrip("+-")
    frac_digits = m.group(2) or ""
    exp = int(m.group(3))
    if abs(exp) > 30:
        return None
    if exp >= 0:
        combined = int_digits + frac_digits
        target_len = len(int_digits) + exp
        if target_len >= len(combined):
            return sign + combined + ("0" * (target_len - len(combined)))
        whole = combined[:target_len]
        rem = combined[target_len:].rstrip("0")
        return sign + (f"{whole}.{rem}" if rem else whole)
    return None


def _clean_cell(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, (datetime, date)):
        return val.strftime("%d/%m/%Y")
    if isinstance(val, float):
        if val.is_integer():
            return str(int(val))
        return re.sub(r"\.0+$", "", str(val))
    if isinstance(val, int):
        return str(val)
    s = str(val).replace("\u00a0", " ").replace("\ufeff", "").replace("\u200b", "").strip()
    while s.startswith("'"):
        s = s[1:].strip()
    exp_val = _expand_scientific_notation(s)
    if exp_val is not None:
        s = exp_val
    if re.match(r"^\d+\.0+$", s):
        s = re.sub(r"\.0+$", "", s)
    return s


def _clean_compare(val: Any) -> str:
    return re.sub(r"\s+", " ", _clean_cell(val))


def _norm_rg_exact(rg: str) -> str:
    return re.sub(r"\s+", "", _clean_cell(rg)).upper()


def _norm_rg_loose(rg: str) -> str:
    alnum = re.sub(r"[^a-zA-Z0-9]", "", _clean_cell(rg)).upper()
    return alnum.lstrip("0") or alnum


def _norm_rg_base(rg: str) -> str:
    raw = re.sub(r"\s+", "", _clean_cell(rg)).upper()
    m = re.match(r"^([A-Z0-9]{5,})[-/][A-Z0-9]{1,2}$", raw)
    if m:
        base = re.sub(r"[^A-Z0-9]", "", m.group(1)).lstrip("0")
        if len(base) >= 5:
            return base
    return ""


class _HtmlTableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.rows: List[List[str]] = []
        self._in_row = False
        self._in_cell = False
        self._curr_row: List[str] = []
        self._curr_cell: List[str] = []

    def handle_starttag(self, tag: str, attrs: Any) -> None:
        t = tag.lower()
        if t == "tr":
            self._in_row = True
            self._curr_row = []
        elif t in ("td", "th") and self._in_row:
            self._in_cell = True
            self._curr_cell = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("td", "th") and self._in_cell:
            self._curr_row.append("".join(self._curr_cell).strip())
            self._in_cell = False
        elif t == "tr" and self._in_row:
            if any(c.strip() for c in self._curr_row):
                self.rows.append(self._curr_row)
            self._in_row = False

    def handle_data(self, data: str) -> None:
        if self._in_cell:
            self._curr_cell.append(data)


def _extract_matrix_from_upload(content: bytes, filename: str) -> List[List[Any]]:
    ext = Path(filename or "").suffix.lower()
    head = content[:64].lstrip()

    # 1. HTML table disguised as .xls (very common in Log Smart / ERP exports)
    head_lower = content[:1024].lower()
    if b"<table" in head_lower or b"<html" in head_lower:
        parser = _HtmlTableParser()
        decoded = None
        for enc in ("utf-8-sig", "latin-1", "cp1252"):
            try:
                decoded = content.decode(enc)
                break
            except Exception:
                continue
        if decoded:
            parser.feed(decoded)
            if len(parser.rows) >= 2:
                return parser.rows

    # 2. SpreadsheetML XML (.xls XML 2003)
    if b"<workbook" in head_lower or (head.startswith(b"<?xml") and b"<row" in content[:4096].lower()):
        try:
            root = ET.fromstring(content.decode("utf-8-sig", errors="ignore"))
            rows_xml: List[List[str]] = []
            for row_el in root.iter():
                if row_el.tag.lower().endswith("row"):
                    r_vals: List[str] = []
                    for cell_el in row_el:
                        if cell_el.tag.lower().endswith("cell"):
                            txt = "".join(cell_el.itertext()).strip()
                            r_vals.append(txt)
                    if any(v for v in r_vals):
                        rows_xml.append(r_vals)
            if len(rows_xml) >= 2:
                return rows_xml
        except Exception:
            pass

    # 3. Binary .xls (OLE2 compound doc)
    if (ext == ".xls" or content[:4] == b"\xd0\xcf\x11\xe0") and xlrd is not None:
        try:
            book = xlrd.open_workbook(file_contents=content)
            sheet = book.sheet_by_index(0)
            matrix: List[List[Any]] = []
            for r in range(sheet.nrows):
                row_vals: List[Any] = []
                for c in range(sheet.ncols):
                    cell = sheet.cell(r, c)
                    if cell.ctype == xlrd.XL_CELL_DATE:
                        dt_tuple = xlrd.xldate_as_tuple(cell.value, book.datemode)
                        row_vals.append(f"{dt_tuple[2]:02d}/{dt_tuple[1]:02d}/{dt_tuple[0]:04d}")
                    elif cell.ctype == xlrd.XL_CELL_NUMBER and float(cell.value).is_integer():
                        row_vals.append(int(cell.value))
                    else:
                        row_vals.append(cell.value)
                matrix.append(row_vals)
            return matrix
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Erro ao ler arquivo .xls: {exc}")

    # 4. CSV
    if ext == ".csv":
        text = content.decode("utf-8-sig", errors="replace")
        delim = ";" if text.count(";") > text.count(",") else ","
        return list(csv.reader(io.StringIO(text), delimiter=delim))

    # 5. XLSX (ZIP)
    try:
        wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True)
        ws = wb.active
        return [list(r) for r in ws.iter_rows(values_only=True)]
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Não foi possível ler a planilha ({ext or 'arquivo'}): {exc}")


@app.post("/api/imports/upload", status_code=201)
async def upload_import(file: UploadFile = File(...), user: Dict[str, Any] = Depends(require_perm("import_logsmart"))):
    content = await file.read()
    rows_iter = _extract_matrix_from_upload(content, file.filename or "")
    if len(rows_iter) < 2:
        raise HTTPException(status_code=400, detail="Planilha vazia ou sem dados válidos.")

    col_map = {
        "sta": "sta", "cdd": "cdd", "dataestoque": "data_estoque", "dataentradaestoque": "data_estoque",
        "hu": "hu", "contrato": "contrato", "rg": "rg", "nf": "nf", "nflogsmart": "nf", "os": "os",
        "equipamento": "modelo", "modelo": "modelo", "descricao": "descricao", "endereco": "endereco",
        "quantidade": "quantidade", "reservado": "reservado", "saldo": "saldo",
        "status": "status", "condicao": "condicao", "datafabricacao": "data_fabricacao",
        "logomarca": "logomarca", "marca": "logomarca", "etiqueta": "etiqueta",
        "patrimonio": "patrimonio", "voltagem": "voltagem", "legenda": "legenda",
        "clientenacional": "cliente_nacional", "cliente": "cliente_nacional",
        "canal": "canal", "conectividade": "conectividade",
    }

    # Auto-detect header row in first 25 rows
    header_idx = 0
    fallback_idx = -1
    for i in range(min(25, len(rows_iter))):
        has_rg = False
        known = 0
        for c in rows_iter[i]:
            k = _norm_header(_clean_cell(c))
            if k == "rg":
                has_rg = True
            if k in col_map:
                known += 1
        if has_rg and known >= 2:
            header_idx = i
            break
        if has_rg and fallback_idx < 0:
            fallback_idx = i
    else:
        if fallback_idx >= 0:
            header_idx = fallback_idx

    headers = [_clean_cell(h) or f"col_{idx}" for idx, h in enumerate(rows_iter[header_idx])]
    parsed: Dict[str, Dict[str, Any]] = {}
    for row in rows_iter[header_idx + 1:]:
        item: Dict[str, Any] = {"raw": {}}
        for idx, val in enumerate(row):
            h = headers[idx] if idx < len(headers) else f"col_{idx}"
            sval = _clean_cell(val)
            item["raw"][h] = sval
            mapped = col_map.get(_norm_header(h))
            if mapped:
                item[mapped] = sval
        rg = _clean_cell(item.get("rg", ""))
        if not rg or _norm_header(rg) == "rg":
            continue
        item["rg"] = rg
        parsed[rg] = item

    if not parsed:
        raise HTTPException(status_code=400, detail="Nenhum registro com coluna RG válida foi encontrado na planilha.")

    conn = get_connection()
    try:
        create_sync_snapshot_backup(conn, user["full_name"], f"Backup automático pré-importação Log Smart ({file.filename})")
    except Exception:
        pass
    max_v = conn.execute("SELECT COALESCE(MAX(version_number), 0) FROM import_versions").fetchone()[0]
    next_v = max_v + 1
    now = datetime.now(timezone.utc).isoformat()
    active_rows = [dict(r) for r in conn.execute("SELECT * FROM equipments WHERE is_active = 1").fetchall()]

    exact_map: Dict[str, Dict[str, Any]] = {}
    loose_map: Dict[str, List[Dict[str, Any]]] = {}
    base_map: Dict[str, List[Dict[str, Any]]] = {}
    for eq in active_rows:
        db_rg = str(eq["rg"])
        exact_map[db_rg] = eq
        exact_map[_norm_rg_exact(db_rg)] = eq
        loose = _norm_rg_loose(db_rg)
        if loose:
            loose_map.setdefault(loose, []).append(eq)
        base = _norm_rg_base(db_rg)
        if base and base != loose:
            base_map.setdefault(base, []).append(eq)

    def _pick_best_cand(cands: Optional[List[Dict[str, Any]]], inc_row: Dict[str, Any], seen: Set[str]) -> Optional[Dict[str, Any]]:
        if not cands:
            return None
        unvisited = [c for c in cands if str(c["rg"]) not in seen]
        pool = unvisited or cands
        if len(pool) == 1:
            return pool[0]
        inc_cdd = _clean_compare(inc_row.get("cdd", "")).upper()
        inc_mod = _clean_compare(inc_row.get("modelo", "")).upper()
        inc_etq = _clean_compare(inc_row.get("etiqueta", "")).upper()
        best = pool[0]
        best_score = -1
        for c in pool:
            score = 0
            if inc_etq and _clean_compare(c.get("etiqueta", "")).upper() == inc_etq:
                score += 3
            if inc_cdd and _clean_compare(c.get("cdd", "")).upper() == inc_cdd:
                score += 2
            if inc_mod and _clean_compare(c.get("modelo", "")).upper() == inc_mod:
                score += 1
            if score > best_score:
                best_score = score
                best = c
        return best

    comparable_fields = [
        ("cdd", "CDD"), ("logomarca", "Logomarca"), ("modelo", "Modelo"), ("etiqueta", "Etiqueta"),
        ("status", "Status"), ("condicao", "Condição"), ("sta", "STA"), ("data_estoque", "Data Estoque"),
        ("hu", "HU"), ("contrato", "Contrato"), ("nf", "NF"), ("os", "OS"), ("descricao", "Descrição"),
        ("endereco", "Endereço"), ("data_fabricacao", "Data Fabricação"), ("patrimonio", "Patrimônio"),
        ("voltagem", "Voltagem"), ("legenda", "Legenda"), ("cliente_nacional", "Cliente Nacional"),
        ("canal", "Canal"), ("conectividade", "Conectividade"),
    ]

    diffs = []
    seen_db_rgs: Set[str] = set()
    novos = ausentes = alterados = sem_mudanca = 0
    for rg, inc in parsed.items():
        ex = exact_map.get(rg) or exact_map.get(_norm_rg_exact(rg))
        if not ex:
            ex = _pick_best_cand(loose_map.get(_norm_rg_loose(rg)), inc, seen_db_rgs)
        if not ex:
            inc_base = _norm_rg_base(rg) or _norm_rg_loose(rg)
            if inc_base and len(inc_base) >= 6:
                ex = _pick_best_cand(base_map.get(inc_base) or loose_map.get(inc_base), inc, seen_db_rgs)
        if not ex:
            novos += 1
            diffs.append((rg, "NOVO", "[]", "{}", json.dumps(inc)))
            continue

        canonical_rg = str(ex["rg"])
        seen_db_rgs.add(canonical_rg)
        changed = []
        for f, lbl in comparable_fields:
            if f not in inc:
                continue
            nv = _clean_compare(inc.get(f, ""))
            ov = _clean_compare(ex.get(f, ""))
            if nv != ov:
                changed.append({"field": f, "label": lbl, "previousValue": ov, "newValue": nv, "tecCurrentValue": ov, "isLockedInTec": False})
        if changed:
            alterados += 1
            diffs.append((canonical_rg, "ALTERADO", json.dumps(changed), json.dumps(ex), json.dumps({**inc, "rg": canonical_rg})))
        else:
            sem_mudanca += 1

    for ex in active_rows:
        db_rg = str(ex["rg"])
        if db_rg not in seen_db_rgs:
            ausentes += 1
            diffs.append((db_rg, "AUSENTE", "[]", json.dumps(ex), "{}"))

    summary = {"novos": novos, "ausentes": ausentes, "alterados": alterados, "sem_mudanca": sem_mudanca}
    status_ver = "APROVADA" if not diffs else "EM_CONFERENCIA"
    approved_at = now if not diffs else None
    cur = conn.execute(
        "INSERT INTO import_versions (version_number, filename, stored_path, total_rows, status, summary_json, uploaded_by, created_at, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (next_v, file.filename, file.filename, len(parsed), status_ver, json.dumps(summary), user["full_name"], now, approved_at),
    )
    ver_id = cur.lastrowid
    for rg, dt, cf, pd, nd in diffs:
        conn.execute(
            "INSERT INTO import_diffs (version_id, rg, diff_type, changed_fields_json, previous_data_json, new_data_json, resolution) VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE')",
            (ver_id, rg, dt, cf, pd, nd),
        )
    record_audit_log(conn, "IMPORTACAO", "UPLOAD_LOGSMART", f"Importação v{next_v} ({file.filename}) enviada", user["full_name"], entity_id=ver_id, details=summary, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("imports", "upload", ver_id, user["full_name"])
    return {"versionId": ver_id, "versionNumber": next_v, "totalRows": len(parsed), "status": status_ver, "summary": summary}


@app.get("/api/imports/{ver_id}/diffs")
def get_diffs(ver_id: int, diffType: str = "TODOS", resolution: str = "TODOS", _user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    where = ["version_id = ?"]
    params: List[Any] = [ver_id]
    if diffType and diffType != "TODOS":
        where.append("diff_type = ?")
        params.append(diffType)
    if resolution and resolution != "TODOS":
        where.append("resolution = ?")
        params.append(resolution)
    diffs = [dict(r) for r in conn.execute(f"SELECT * FROM import_diffs WHERE {' AND '.join(where)} ORDER BY id ASC", params).fetchall()]
    conn.close()
    return {"diffs": diffs}


def _apply_diff_resolution(conn: sqlite3.Connection, diff_id: int, resolution: str, actor_name: str):
    diff = conn.execute("SELECT * FROM import_diffs WHERE id = ?", (diff_id,)).fetchone()
    if not diff:
        return
    now = datetime.now(timezone.utc).isoformat()
    rg = diff["rg"]
    dt = diff["diff_type"]
    nd = json.loads(diff["new_data_json"] or "{}")
    allowed_fields = {
        "cdd", "logomarca", "modelo", "etiqueta", "status", "condicao", "sta", "data_estoque",
        "hu", "contrato", "nf", "os", "descricao", "endereco", "data_fabricacao", "patrimonio",
        "voltagem", "legenda", "cliente_nacional", "canal", "conectividade",
    }
    if dt == "NOVO" and resolution == "ACEITAR":
        existing = conn.execute("SELECT id FROM equipments WHERE rg = ?", (rg,)).fetchone()
        if existing:
            conn.execute(
                """
                UPDATE equipments SET
                  cdd=?, logomarca=?, modelo=?, etiqueta=?, status=?, condicao=?, sta=?, data_estoque=?,
                  hu=?, contrato=?, nf=?, os=?, descricao=?, endereco=?, data_fabricacao=?, patrimonio=?,
                  voltagem=?, legenda=?, cliente_nacional=?, canal=?, conectividade=?, logsmart_raw_json=?,
                  source_version_id=?, is_active=1, updated_at=?, updated_by=?
                WHERE rg=?
                """,
                (
                    nd.get("cdd", ""), nd.get("logomarca", ""), nd.get("modelo", ""), nd.get("etiqueta", ""),
                    nd.get("status", "Disponível"), nd.get("condicao", ""), nd.get("sta", ""), nd.get("data_estoque", ""),
                    nd.get("hu", ""), nd.get("contrato", ""), nd.get("nf", ""), nd.get("os", ""),
                    nd.get("descricao", ""), nd.get("endereco", ""), nd.get("data_fabricacao", ""), nd.get("patrimonio", ""),
                    nd.get("voltagem", ""), nd.get("legenda", ""), nd.get("cliente_nacional", ""), nd.get("canal", ""),
                    nd.get("conectividade", ""), json.dumps(nd.get("raw", {})), diff["version_id"], now, actor_name, rg,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO equipments (
                  rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque, hu,
                  contrato, nf, os, descricao, endereco, data_fabricacao, patrimonio, voltagem,
                  legenda, cliente_nacional, canal, conectividade, logsmart_raw_json, source_version_id,
                  is_active, created_at, updated_at, updated_by
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
                """,
                (
                    rg, nd.get("cdd", ""), nd.get("logomarca", ""), nd.get("modelo", ""), nd.get("etiqueta", ""),
                    nd.get("status", "Disponível"), nd.get("condicao", ""), nd.get("sta", ""), nd.get("data_estoque", ""),
                    nd.get("hu", ""), nd.get("contrato", ""), nd.get("nf", ""), nd.get("os", ""),
                    nd.get("descricao", ""), nd.get("endereco", ""), nd.get("data_fabricacao", ""), nd.get("patrimonio", ""),
                    nd.get("voltagem", ""), nd.get("legenda", ""), nd.get("cliente_nacional", ""), nd.get("canal", ""),
                    nd.get("conectividade", ""), json.dumps(nd.get("raw", {})), diff["version_id"], now, now, actor_name,
                ),
            )
    elif dt == "ALTERADO" and resolution == "ACEITAR":
        changed = json.loads(diff["changed_fields_json"] or "[]")
        sets, params = [], []
        for ch in changed:
            fld = ch.get("field")
            if fld in allowed_fields:
                sets.append(f"{fld} = ?")
                params.append(ch.get("newValue", ""))
        sets.extend(["logsmart_raw_json = ?", "source_version_id = ?", "updated_at = ?", "updated_by = ?"])
        params.extend([json.dumps(nd.get("raw", {})), diff["version_id"], now, actor_name, rg])
        conn.execute(f"UPDATE equipments SET {', '.join(sets)} WHERE rg = ?", params)
    elif dt == "AUSENTE" and resolution == "CONFIRMAR_SAIDA":
        ex = conn.execute("SELECT * FROM equipments WHERE rg = ?", (rg,)).fetchone()
        if ex:
            conn.execute("UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?", (now, actor_name, rg))
            conn.execute(
                "INSERT INTO exit_history (equipment_rg, cdd, logomarca, modelo, etiqueta, exit_date, responsible, reason, observations, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'Saída confirmada via planilha', '', ?, ?)",
                (rg, ex["cdd"], ex["logomarca"], ex["modelo"], ex["etiqueta"], now[:10], actor_name, actor_name, now),
            )
    conn.execute("UPDATE import_diffs SET resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?", (resolution, actor_name, now, diff_id))
    pending_count = conn.execute(
        "SELECT COUNT(*) FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'",
        (diff["version_id"],),
    ).fetchone()[0]
    conn.execute(
        "UPDATE import_versions SET status = ?, approved_at = ? WHERE id = ?",
        ("APROVADA" if pending_count == 0 else "PARCIAL", now if pending_count == 0 else None, diff["version_id"]),
    )


@app.post("/api/imports/diffs/{diff_id}/resolve")
async def resolve_diff(diff_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("approve_import"))):
    conn = get_connection()
    _apply_diff_resolution(conn, diff_id, payload["resolution"], user["full_name"])
    sync_equipment_catalogs(conn)
    conn.commit()
    conn.close()
    await ws_manager.broadcast("imports", "resolve", diff_id, user["full_name"])
    return {"ok": True}


@app.post("/api/imports/{ver_id}/batch-resolve")
async def batch_resolve_diffs(ver_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("approve_import"))):
    conn = get_connection()
    ids = payload.get("diffIds") or [r["id"] for r in conn.execute("SELECT id FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'", (ver_id,)).fetchall()]
    for did in ids:
        _apply_diff_resolution(conn, did, payload["resolution"], user["full_name"])
    sync_equipment_catalogs(conn)
    conn.commit()
    conn.close()
    await ws_manager.broadcast("imports", "batch_resolve", ver_id, user["full_name"])
    return {"ok": True, "count": len(ids)}


@app.post("/api/imports/{ver_id}/approve-all")
async def approve_all_diffs(ver_id: int, payload: Dict[str, Any] = None, user: Dict[str, Any] = Depends(require_perm("approve_import"))):
    absent_action = "CONFIRMAR_SAIDA" if (payload or {}).get("absentAction") == "CONFIRMAR_SAIDA" else "MANTER_CADASTRO"
    conn = get_connection()
    pending = conn.execute(
        "SELECT id, diff_type FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'",
        (ver_id,),
    ).fetchall()
    for row in pending:
        res = absent_action if row["diff_type"] == "AUSENTE" else "ACEITAR"
        _apply_diff_resolution(conn, row["id"], res, user["full_name"])
    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        "UPDATE import_versions SET status = 'APROVADA', approved_at = COALESCE(approved_at, ?) WHERE id = ?",
        (now, ver_id),
    )
    sync_equipment_catalogs(conn)
    conn.commit()
    conn.close()
    await ws_manager.broadcast("imports", "approve_all", ver_id, user["full_name"])
    await ws_manager.broadcast("equipments", "import_approve", ver_id, user["full_name"])
    return {"ok": True, "resolvedCount": len(pending)}


@app.get("/api/inventories")
def list_inventories(_user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    rows = [
        dict(r)
        for r in conn.execute(
            "SELECT i.*, (SELECT COUNT(DISTINCT s.rg) FROM inventory_scans s WHERE s.inventory_id = i.id AND s.scan_status = 'ENCONTRADO') as found_count, (SELECT COUNT(*) FROM inventory_scans s WHERE s.inventory_id = i.id AND s.scan_status = 'NAO_CADASTRADO') as unregistered_count FROM inventories i ORDER BY i.id DESC"
        ).fetchall()
    ]
    conn.close()
    return {"inventories": rows}


def _parse_multi_filter(raw: Any) -> List[str]:
    if isinstance(raw, list):
        out: List[str] = []
        seen = set()
        for item in raw:
            val = str(item or "").strip()
            if val and val.upper() != "TODOS" and val not in seen:
                seen.add(val)
                out.append(val)
        return out
    s = str(raw or "").strip()
    if not s or s.upper() == "TODOS":
        return []
    if s.startswith("["):
        try:
            parsed = json.loads(s)
            if isinstance(parsed, list):
                return _parse_multi_filter(parsed)
        except Exception:
            pass
    out = []
    seen = set()
    for part in s.split(","):
        val = part.strip()
        if val and val.upper() != "TODOS" and val not in seen:
            seen.add(val)
            out.append(val)
    return out


def _append_multi_in_clause(column: str, values: List[str], params: List[Any]) -> str:
    if not values:
        return ""
    if len(values) == 1:
        params.append(values[0])
        return f" AND {column} = ?"
    params.extend(values)
    placeholders = ", ".join("?" for _ in values)
    return f" AND {column} IN ({placeholders})"


@app.post("/api/inventories", status_code=201)
async def create_inventory(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("run_inventory"))):
    cdd_vals = _parse_multi_filter(payload.get("cdd_filter"))
    brand_vals = _parse_multi_filter(payload.get("brand_filter"))
    status_vals = _parse_multi_filter(payload.get("status_filter"))
    cond_vals = _parse_multi_filter(payload.get("condition_filter"))

    cdd = ", ".join(cdd_vals) if cdd_vals else "TODOS"
    brand = ", ".join(brand_vals) if brand_vals else "TODOS"
    status = ", ".join(status_vals) if status_vals else "TODOS"
    cond = ", ".join(cond_vals) if cond_vals else "TODOS"

    conn = get_connection()
    count_sql = "SELECT COUNT(*) FROM equipments WHERE is_active = 1"
    params: List[Any] = []
    count_sql += _append_multi_in_clause("cdd", cdd_vals, params)
    count_sql += _append_multi_in_clause("logomarca", brand_vals, params)
    count_sql += _append_multi_in_clause("status", status_vals, params)
    count_sql += _append_multi_in_clause("condicao", cond_vals, params)
    expected = conn.execute(count_sql, tuple(params)).fetchone()[0]
    now = datetime.now(timezone.utc)
    code = f"INV-{now.strftime('%Y%m%d-%H%M%S')}"
    cur = conn.execute(
        "INSERT INTO inventories (code, title, inventory_type, cdd_filter, brand_filter, status_filter, condition_filter, status, responsible_name, expected_count, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'ABERTO', ?, ?, ?, ?)",
        (code, payload.get("title") or "Inventário TEC", payload.get("inventory_type", "SEMANAL"), cdd, brand, status, cond, payload.get("responsible_name") or user["full_name"], expected, user["full_name"], now.isoformat()),
    )
    conn.commit()
    inv_id = cur.lastrowid
    conn.close()
    await ws_manager.broadcast("inventories", "create", inv_id, user["full_name"])
    return {"id": inv_id, "code": code}


def _parse_scanned_code_input(raw_code: str) -> str:
    trimmed = str(raw_code or "").strip()
    if not trimmed:
        return ""
    m = re.search(r"(?:^|\n|\r)\s*RG\s*[:=-]\s*([^\n\r]+)", trimmed, flags=re.IGNORECASE)
    if m and m.group(1):
        val = m.group(1).strip()
        if val and val != "-":
            return val
    return trimmed


def _find_closest_equipments_by_rg(conn: sqlite3.Connection, code: str) -> List[Dict[str, Any]]:
    clean_digits = re.sub(r"[^a-zA-Z0-9]", "", code).upper()
    if len(clean_digits) < 3:
        return []
    rows = conn.execute("SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao FROM equipments WHERE is_active = 1").fetchall()
    scored = []
    for r in rows:
        r_dict = dict(r)
        r_rg = re.sub(r"[^a-zA-Z0-9]", "", str(r_dict.get("rg") or "")).upper()
        r_etiq = re.sub(r"[^a-zA-Z0-9]", "", str(r_dict.get("etiqueta") or "")).upper()
        score = 0
        if r_rg == clean_digits or r_etiq == clean_digits:
            score = 100
        elif clean_digits in r_rg or (r_rg and r_rg in clean_digits):
            score = 80
        elif len(clean_digits) >= 4 and r_rg.endswith(clean_digits[-5:]):
            score = 70
        elif len(clean_digits) >= 4 and clean_digits in r_etiq:
            score = 65
        else:
            min_len = min(len(r_rg), len(clean_digits))
            common = sum(1 for i in range(min_len) if r_rg[i] == clean_digits[i])
            if common >= max(4, min_len - 2):
                score = 45 + common
        if score >= 45:
            scored.append((score, r_dict))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [item[1] for item in scored[:6]]


@app.get("/api/inventories/{inv_id}")
def get_inventory(inv_id: int, _user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    inv = conn.execute("SELECT * FROM inventories WHERE id = ?", (inv_id,)).fetchone()
    if not inv:
        conn.close()
        raise HTTPException(status_code=404, detail="Inventário não encontrado.")
    cdd_vals = _parse_multi_filter(inv["cdd_filter"])
    brand_vals = _parse_multi_filter(inv["brand_filter"] if "brand_filter" in inv.keys() else "TODOS")
    status_vals = _parse_multi_filter(inv["status_filter"] if "status_filter" in inv.keys() else "TODOS")
    cond_vals = _parse_multi_filter(inv["condition_filter"] if "condition_filter" in inv.keys() else "TODOS")
    eq_sql = "SELECT id, rg, cdd, logomarca, modelo, etiqueta, status, condicao FROM equipments WHERE is_active = 1"
    params: List[Any] = []
    eq_sql += _append_multi_in_clause("cdd", cdd_vals, params)
    eq_sql += _append_multi_in_clause("logomarca", brand_vals, params)
    eq_sql += _append_multi_in_clause("status", status_vals, params)
    eq_sql += _append_multi_in_clause("condicao", cond_vals, params)
    eq_sql += " ORDER BY cdd, rg"
    expected = [dict(r) for r in conn.execute(eq_sql, tuple(params)).fetchall()]
    scans = [dict(r) for r in conn.execute("SELECT * FROM inventory_scans WHERE inventory_id = ? ORDER BY scanned_at DESC, id DESC", (inv_id,)).fetchall()]
    duplicate_logs = [dict(r) for r in conn.execute("SELECT * FROM inventory_duplicate_logs WHERE inventory_id = ? ORDER BY attempted_at DESC, id DESC", (inv_id,)).fetchall()]
    conn.close()
    confirmed = [s for s in scans if s.get("review_status") not in ("PARA_CONFERIR", "DESCARTADO")]
    review_queue = [s for s in scans if s.get("review_status") == "PARA_CONFERIR"]
    scanned_rgs = {s["rg"] for s in confirmed}
    missing = [e for e in expected if e["rg"] not in scanned_rgs]
    found = [e for e in expected if e["rg"] in scanned_rgs]
    unreg = [s for s in confirmed if s["scan_status"] == "NAO_CADASTRADO"]
    return {
        "inventory": dict(inv),
        "stats": {
            "expected": len(expected),
            "found": len(found),
            "missing": len(missing),
            "unregistered": len(unreg),
            "pendingReview": len(review_queue),
            "duplicates": len(duplicate_logs),
        },
        "scans": confirmed,
        "reviewQueue": review_queue,
        "duplicateLogs": duplicate_logs,
        "missingEquipments": missing,
        "foundEquipments": found,
        "unregisteredScans": unreg,
    }


@app.put("/api/inventories/{inv_id}/status")
async def update_inv_status(inv_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("run_inventory"))):
    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    st = payload["status"]
    if st == "PAUSADO":
        conn.execute("UPDATE inventories SET status = ?, paused_at = ? WHERE id = ?", (st, now, inv_id))
    elif st == "CONCLUIDO":
        conn.execute("UPDATE inventories SET status = ?, closed_at = ? WHERE id = ?", (st, now, inv_id))
    else:
        conn.execute("UPDATE inventories SET status = ? WHERE id = ?", (st, inv_id))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("inventories", "status", inv_id, user["full_name"])
    return {"ok": True}


@app.post("/api/inventories/{inv_id}/scan", status_code=201)
async def scan_inventory(inv_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("run_inventory"))):
    clean_code = _parse_scanned_code_input(str(payload.get("rg", "")))
    if not clean_code:
        raise HTTPException(status_code=400, detail="Informe o RG ou código de etiqueta lido.")
    conn = get_connection()
    inv = conn.execute("SELECT * FROM inventories WHERE id = ?", (inv_id,)).fetchone()
    if not inv:
        conn.close()
        raise HTTPException(status_code=404, detail="Sessão de inventário não encontrada.")
    if inv["status"] != "ABERTO":
        conn.close()
        raise HTTPException(status_code=400, detail=f"Inventário está em status {inv['status']}. Reabra para continuar bipando.")

    norm_clean = re.sub(r"[^a-zA-Z0-9]", "", clean_code).upper()
    eq = conn.execute("SELECT * FROM equipments WHERE is_active = 1 AND (rg = ? OR etiqueta = ?)", (clean_code, clean_code)).fetchone()
    if not eq and len(norm_clean) >= 4:
        eq = conn.execute(
            "SELECT * FROM equipments WHERE is_active = 1 AND (REPLACE(UPPER(rg), '-', '') = ? OR REPLACE(UPPER(etiqueta), '-', '') = ?)",
            (norm_clean, norm_clean),
        ).fetchone()

    allow_unreg = bool(payload.get("allowUnregistered"))
    review_only = bool(payload.get("reviewOnly"))
    if not eq and not allow_unreg and not review_only:
        closest = _find_closest_equipments_by_rg(conn, clean_code)
        conn.close()
        return JSONResponse(
            status_code=404,
            content={
                "notFound": True,
                "scannedCode": clean_code,
                "error": f'RG/Etiqueta "{clean_code}" não encontrado no cadastro do Estoque.',
                "closestMatches": closest,
            },
        )

    resolved_rg = str(eq["rg"]) if eq else clean_code
    now = datetime.now(timezone.utc).isoformat()
    dup = conn.execute(
        "SELECT * FROM inventory_scans WHERE inventory_id = ? AND rg = ? AND review_status NOT IN ('DESCARTADO')",
        (inv_id, resolved_rg),
    ).fetchone()
    if dup:
        can_override = user["role"] in ("ADMINISTRADOR", "SUPERVISOR") or "approve_inventory" in user["permissions"]
        override_dup = bool(payload.get("overrideDuplicate"))
        override_reason = str(payload.get("overrideReason") or "").strip()
        if not override_dup or not can_override:
            conn.execute(
                "INSERT INTO inventory_duplicate_logs (inventory_id, rg, first_scanned_by, first_scanned_at, attempted_by, attempted_at, was_overridden, override_reason) VALUES (?, ?, ?, ?, ?, ?, 0, '')",
                (inv_id, resolved_rg, dup["scanned_by"], dup["scanned_at"], user["full_name"], now),
            )
            conn.execute(
                "UPDATE inventory_scans SET duplicate_count = COALESCE(duplicate_count, 0) + 1, last_duplicate_at = ?, last_duplicate_by = ? WHERE id = ?",
                (now, user["full_name"], dup["id"]),
            )
            conn.commit()
            conn.close()
            await ws_manager.broadcast("inventories", "duplicate_attempt", inv_id, user["full_name"])
            return JSONResponse(
                status_code=409,
                content={
                    "duplicate": True,
                    "canOverride": can_override,
                    "error": f"DUPLICIDADE BLOQUEADA: RG {resolved_rg} já foi bipado por {dup['scanned_by']}.",
                    "existingScan": dict(dup),
                    "equipment": dict(eq) if eq else None,
                },
            )
        if not override_reason:
            conn.close()
            raise HTTPException(status_code=400, detail="Informe a justificativa para liberar a releitura autorizada.")
        conn.execute(
            "INSERT INTO inventory_duplicate_logs (inventory_id, rg, first_scanned_by, first_scanned_at, attempted_by, attempted_at, was_overridden, override_reason) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
            (inv_id, resolved_rg, dup["scanned_by"], dup["scanned_at"], user["full_name"], now, override_reason),
        )
        merged_notes = " | ".join(x for x in [str(dup["notes"] or ""), f"Releitura autorizada: {override_reason}"] if x)
        conn.execute(
            "UPDATE inventory_scans SET duplicate_count = COALESCE(duplicate_count, 0) + 1, last_duplicate_at = ?, last_duplicate_by = ?, override_reason = ?, notes = ? WHERE id = ?",
            (now, user["full_name"], override_reason, merged_notes, dup["id"]),
        )
        record_audit_log(conn, "INVENTARIO", "DUPLICIDADE_AUTORIZADA", f"Releitura autorizada ({override_reason})", user["full_name"], entity_rg=resolved_rg, entity_id=inv_id, user_id=user["id"])
        conn.commit()
        conn.close()
        await ws_manager.broadcast("inventories", "scan", inv_id, user["full_name"])
        return {"scanId": dup["id"], "rg": resolved_rg, "scanStatus": dup["scan_status"], "overriddenDuplicate": True, "equipment": dict(eq) if eq else None}

    scan_status = (
        ("DIVERGENTE" if inv["cdd_filter"] != "TODOS" and str(eq["cdd"]) != str(inv["cdd_filter"]) else "ENCONTRADO")
        if eq
        else "NAO_CADASTRADO"
    )
    review_status = "PARA_CONFERIR" if review_only else ("CONFIRMADO" if eq else "NAO_CADASTRADO_CONFIRMADO")
    read_method = str(payload.get("read_method") or "MANUAL")
    cur = conn.execute(
        "INSERT INTO inventory_scans (inventory_id, rg, scan_status, read_method, found_cdd, notes, scanned_by, scanned_at, resolved_action, review_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDENTE', ?)",
        (inv_id, resolved_rg, scan_status, read_method, payload.get("found_cdd") or (eq["cdd"] if eq else ""), str(payload.get("notes") or "").strip(), user["full_name"], now, review_status),
    )
    record_audit_log(conn, "INVENTARIO", "LEITURA_PARA_CONFERIR" if review_status == "PARA_CONFERIR" else "LEITURA_INVENTARIO", f'Leitura "{resolved_rg}" ({scan_status} / {review_status})', user["full_name"], entity_rg=resolved_rg, entity_id=inv_id, user_id=user["id"])
    conn.commit()
    scan_id = cur.lastrowid
    conn.close()
    await ws_manager.broadcast("inventories", "scan", inv_id, user["full_name"])
    return {"scanId": scan_id, "rg": resolved_rg, "scanStatus": scan_status, "reviewStatus": review_status, "equipment": dict(eq) if eq else None}


@app.put("/api/inventories/{inv_id}/review/{scan_id}")
async def review_inventory_scan(inv_id: int, scan_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("run_inventory"))):
    action = str(payload.get("action") or "")
    target_rg = str(payload.get("targetRg") or "").strip()
    notes = str(payload.get("notes") or "")
    conn = get_connection()
    scan = conn.execute("SELECT * FROM inventory_scans WHERE id = ? AND inventory_id = ?", (scan_id, inv_id)).fetchone()
    if not scan:
        conn.close()
        raise HTTPException(status_code=404, detail="Leitura em revisão não encontrada.")
    if action == "DESCARTAR":
        conn.execute("UPDATE inventory_scans SET review_status = 'DESCARTADO', resolved_action = 'DESCARTADO', notes = ? WHERE id = ?", (notes or scan["notes"], scan_id))
    elif action == "CONFIRMAR_NAO_CADASTRADO":
        conn.execute("UPDATE inventory_scans SET review_status = 'NAO_CADASTRADO_CONFIRMADO', scan_status = 'NAO_CADASTRADO', notes = ? WHERE id = ?", (notes or scan["notes"], scan_id))
    elif action == "VINCULAR_RG":
        eq = conn.execute("SELECT * FROM equipments WHERE is_active = 1 AND rg = ?", (target_rg,)).fetchone()
        if not eq:
            conn.close()
            raise HTTPException(status_code=404, detail=f"RG {target_rg} não encontrado no estoque.")
        dup = conn.execute("SELECT id FROM inventory_scans WHERE inventory_id = ? AND rg = ? AND id != ? AND review_status NOT IN ('DESCARTADO')", (inv_id, eq["rg"], scan_id)).fetchone()
        if dup:
            conn.close()
            raise HTTPException(status_code=409, detail=f"O RG {eq['rg']} já foi contado neste inventário.")
        conn.execute("UPDATE inventory_scans SET rg = ?, scan_status = 'ENCONTRADO', found_cdd = ?, review_status = 'CONFIRMADO', notes = ? WHERE id = ?", (eq["rg"], eq["cdd"], notes or scan["notes"], scan_id))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("inventories", "review", inv_id, user["full_name"])
    return {"ok": True}


@app.post("/api/inventories/{inv_id}/apply-conference")
async def apply_inv_conference(inv_id: int, user: Dict[str, Any] = Depends(require_perm("approve_inventory"))):
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute("UPDATE inventories SET status = 'CONCLUIDO', closed_at = ?, applied_to_stock = 1 WHERE id = ?", (now, inv_id))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("inventories", "conclude", inv_id, user["full_name"])
    return {"ok": True}


@app.get("/api/scanner/lookup")
def scanner_lookup(code: str = "", _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"]))):
    parsed = _parse_scanned_code_input(code)
    conn = get_connection()
    norm_code = re.sub(r"[^a-zA-Z0-9]", "", parsed).upper()
    eq = conn.execute("SELECT * FROM equipments WHERE is_active = 1 AND (rg = ? OR etiqueta = ?)", (parsed, parsed)).fetchone()
    if not eq and len(norm_code) >= 4:
        eq = conn.execute(
            "SELECT * FROM equipments WHERE is_active = 1 AND (REPLACE(UPPER(rg), '-', '') = ? OR REPLACE(UPPER(etiqueta), '-', '') = ?)",
            (norm_code, norm_code),
        ).fetchone()
    closest = [] if eq else _find_closest_equipments_by_rg(conn, parsed)
    conn.close()
    return {"found": bool(eq), "parsedCode": parsed, "equipment": dict(eq) if eq else None, "closestMatches": closest}


@app.get("/api/exits")
def list_exits(q: str = "", _user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    if q.strip():
        like = f"%{q.strip()}%"
        rows = [dict(r) for r in conn.execute("SELECT * FROM exit_history WHERE equipment_rg LIKE ? OR modelo LIKE ? OR responsible LIKE ? OR reason LIKE ? ORDER BY exit_date DESC", (like, like, like, like)).fetchall()]
    else:
        rows = [dict(r) for r in conn.execute("SELECT * FROM exit_history ORDER BY exit_date DESC").fetchall()]
    conn.close()
    return {"exits": rows}


@app.post("/api/equipments/{rg:path}/exit")
async def record_exit(rg: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("record_exit"))):
    decoded = urllib.parse.unquote(rg)
    conn = get_connection()
    eq = conn.execute("SELECT * FROM equipments WHERE rg = ? AND is_active = 1", (decoded,)).fetchone()
    if not eq:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento não encontrado.")
    now = datetime.now(timezone.utc).isoformat()
    conn.execute("UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?", (now, user["full_name"], decoded))
    conn.execute(
        "INSERT INTO exit_history (equipment_rg, cdd, logomarca, modelo, etiqueta, exit_date, responsible, reason, observations, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (decoded, eq["cdd"], eq["logomarca"], eq["modelo"], eq["etiqueta"], payload.get("exit_date", now[:10]), payload.get("responsible", user["full_name"]), payload.get("reason", ""), payload.get("observations", ""), user["full_name"], now),
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("exits", "create", decoded, user["full_name"])
    return {"ok": True}


@app.post("/api/exits/{eid}/restore")
async def restore_exit(eid: int, user: Dict[str, Any] = Depends(require_perm("record_exit"))):
    conn = get_connection()
    row = conn.execute("SELECT equipment_rg FROM exit_history WHERE id = ?", (eid,)).fetchone()
    if row:
        now = datetime.now(timezone.utc).isoformat()
        conn.execute("UPDATE equipments SET is_active = 1, updated_at = ?, updated_by = ? WHERE rg = ?", (now, user["full_name"], row["equipment_rg"]))
        conn.execute("DELETE FROM exit_history WHERE id = ?", (eid,))
        conn.commit()
    conn.close()
    await ws_manager.broadcast("exits", "restore", eid, user["full_name"])
    return {"ok": True}


@app.get("/api/catalogs")
def get_catalogs(_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    sync_equipment_catalogs(conn)
    conn.commit()
    raw_rows = [dict(r) for r in conn.execute("SELECT * FROM catalogs WHERE is_active = 1 ORDER BY catalog_type, sort_order, name").fetchall()]
    conn.close()
    seen: Set[str] = set()
    rows = []
    for c in raw_rows:
        key = f"{c['catalog_type']}:{str(c['name'] or '').strip().lower()}"
        if key in seen:
            continue
        seen.add(key)
        rows.append(c)
    return {"catalogs": rows}


@app.post("/api/catalogs", status_code=201)
async def upsert_catalog(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    conn = get_connection()
    cur = conn.execute(
        "INSERT INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active) VALUES (?, ?, ?, ?, 99, 1) ON CONFLICT(catalog_type, name) DO UPDATE SET color = excluded.color, metadata_json = excluded.metadata_json, is_active = 1",
        (payload["catalog_type"], str(payload["name"]).strip(), payload.get("color", "#475569"), json.dumps(payload.get("metadata") or {})),
    )
    conn.commit()
    cid = cur.lastrowid
    conn.close()
    await ws_manager.broadcast("catalogs", "upsert", payload["name"], user["full_name"])
    return {"id": cid}


@app.put("/api/catalogs/{cid}")
async def update_catalog(cid: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    conn = get_connection()
    existing = conn.execute("SELECT id FROM catalogs WHERE id = ?", (cid,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Item de catálogo não encontrado.")
    conn.execute(
        "UPDATE catalogs SET name = COALESCE(?, name), color = COALESCE(?, color), metadata_json = COALESCE(?, metadata_json) WHERE id = ?",
        (str(payload["name"]).strip() if payload.get("name") else None, payload.get("color"), json.dumps(payload["metadata"]) if "metadata" in payload else None, cid),
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("catalogs", "update", cid, user["full_name"])
    return {"ok": True}


@app.delete("/api/catalogs/{cid}")
async def delete_catalog(cid: int, user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    conn = get_connection()
    conn.execute("UPDATE catalogs SET is_active = 0 WHERE id = ?", (cid,))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("catalogs", "delete", cid, user["full_name"])
    return {"ok": True}


@app.get("/api/settings")
def get_settings(user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    rows = conn.execute("SELECT key, value_json FROM app_settings").fetchall()
    conn.close()
    return {
        "settings": filter_allowed_settings_for_user(
            rows, user.get("role", "CONSULTA"), list(user.get("permissions") or [])
        )
    }


@app.put("/api/settings/{key}")
async def put_setting(key: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    if key.strip() not in _ALLOWED_SETTINGS_KEYS:
        raise HTTPException(status_code=400, detail="Chave de configuração não permitida.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        (key.strip(), json.dumps(payload), now),
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("settings", "update", key.strip(), user["full_name"])
    return {"ok": True}


@app.get("/api/users")
def list_users(_user: Dict[str, Any] = Depends(require_any_perm(["manage_users", "reset_user_passwords"]))):
    conn = get_connection()
    rows = conn.execute("SELECT id, username, full_name, role, permissions_json, is_active FROM users ORDER BY id").fetchall()
    conn.close()
    return {
        "users": [
            {
                "id": r["id"],
                "username": r["username"],
                "full_name": r["full_name"],
                "role": r["role"],
                "is_active": bool(r["is_active"]),
                "permissions": resolve_permissions(r["role"], r["permissions_json"]),
            }
            for r in rows
        ],
        "allPermissions": ALL_PERMISSIONS,
        "roleDefaults": ROLE_DEFAULT_PERMISSIONS,
    }


@app.get("/api/oficina/technician-users")
def list_oficina_technician_users(
    _user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "edit_os", "create_os"])),
):
    conn = get_connection()
    rows = conn.execute(
        "SELECT id, username, full_name, role FROM users WHERE is_active = 1 AND UPPER(role) = 'TECNICO' ORDER BY full_name ASC, username ASC"
    ).fetchall()
    conn.close()
    return {
        "users": [
            {
                "id": r["id"],
                "username": r["username"],
                "full_name": r["full_name"],
                "role": r["role"],
            }
            for r in rows
        ]
    }


@app.post("/api/users", status_code=201)
async def create_user(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_users"))):
    uname = str(payload.get("username", "")).strip()
    fname = str(payload.get("full_name", "")).strip()
    pw = str(payload.get("password", ""))
    role = payload.get("role", "OPERADOR")
    if not uname or not fname or len(pw) < 6 or len(pw) > 128:
        raise HTTPException(status_code=400, detail="Informe usuário, nome completo e senha com ao menos 6 caracteres.")
    if not isinstance(role, str) or role not in ROLE_DEFAULT_PERMISSIONS:
        raise HTTPException(status_code=400, detail="Perfil de usuário inválido.")
    if role == "ADMINISTRADOR" and user["role"] != "ADMINISTRADOR":
        raise HTTPException(status_code=403, detail="Somente um Administrador pode criar outro Administrador.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    exists = conn.execute("SELECT id FROM users WHERE LOWER(username) = LOWER(?)", (uname,)).fetchone()
    if exists:
        conn.close()
        raise HTTPException(status_code=409, detail="Nome de usuário já cadastrado.")
    requested_perms = payload.get("permissions")
    perms = (
        [permission for permission in requested_perms if permission in ALL_PERMISSIONS]
        if isinstance(requested_perms, list)
        else None
    )
    perms_json = json.dumps(perms) if perms is not None else None
    cur = conn.execute(
        "INSERT INTO users (username, full_name, password_hash, role, permissions_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
        (uname, fname, hash_password(pw), role, perms_json, now, now),
    )
    uid = cur.lastrowid
    effective_perms = resolve_permissions(role, perms_json)
    record_audit_log(
        conn,
        "USUARIOS",
        "CRIAR_USUARIO",
        f"Usuário {fname} (@{uname}) criado com perfil {role} ({len(effective_perms)} permissões).",
        user["full_name"],
        entity_id=str(uid),
        details={"role": role, "permissionsCount": len(effective_perms)},
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("users", "create", uid, user["full_name"])
    return {"id": uid}


@app.put("/api/users/{uid}/password")
async def update_user_password(
    uid: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["manage_users", "reset_user_passwords"])),
):
    new_pw = payload.get("password")
    if not isinstance(new_pw, str) or len(new_pw) < 6 or len(new_pw) > 128:
        raise HTTPException(status_code=400, detail="A nova senha deve ter entre 6 e 128 caracteres.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    target = conn.execute("SELECT id, username, full_name, role FROM users WHERE id = ?", (uid,)).fetchone()
    if not target:
        conn.close()
        raise HTTPException(status_code=404, detail="Usuário não encontrado.")
    if target["role"] == "ADMINISTRADOR" and user["role"] != "ADMINISTRADOR":
        conn.close()
        raise HTTPException(status_code=403, detail="Apenas Administradores podem alterar a senha de um Administrador.")
    must_change = 1 if is_known_factory_password(new_pw) else 0
    conn.execute(
        "UPDATE users SET password_hash = ?, must_change_password = ?, updated_at = ? WHERE id = ?",
        (hash_password(new_pw), must_change, now, uid),
    )
    conn.execute("DELETE FROM sessions WHERE user_id = ? AND token != ?", (uid, user.get("token", "")))
    record_audit_log(
        conn,
        "USUARIOS",
        "ALTERAR_SENHA",
        f"Senha redefinida para {target['full_name']} (@{target['username']}).",
        user["full_name"],
        entity_id=str(uid),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("users", "update", uid, user["full_name"])
    return {"ok": True}


@app.put("/api/users/{uid}")
async def update_user(uid: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_users"))):
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    target = conn.execute(
        "SELECT id, username, full_name, role, permissions_json, is_active FROM users WHERE id = ?",
        (uid,),
    ).fetchone()
    if not target:
        conn.close()
        raise HTTPException(status_code=404, detail="Usuário não encontrado.")
    if target["role"] == "ADMINISTRADOR" and user["role"] != "ADMINISTRADOR":
        conn.close()
        raise HTTPException(status_code=403, detail="Apenas Administradores podem alterar contas de Administradores.")
    if payload.get("role") == "ADMINISTRADOR" and user["role"] != "ADMINISTRADOR":
        conn.close()
        raise HTTPException(status_code=403, detail="Apenas Administradores podem atribuir o perfil Administrador.")
    if uid == user["id"] and payload.get("is_active") is False:
        conn.close()
        raise HTTPException(status_code=400, detail="Você não pode bloquear o próprio usuário logado.")

    requested_role = payload.get("role")
    next_role = requested_role if isinstance(requested_role, str) and requested_role in ROLE_DEFAULT_PERMISSIONS else target["role"]
    next_active = (1 if payload["is_active"] else 0) if "is_active" in payload else int(target["is_active"])
    if target["role"] == "ADMINISTRADOR" and int(target["is_active"]) == 1 and (next_role != "ADMINISTRADOR" or next_active == 0):
        other_admins = conn.execute(
            "SELECT COUNT(*) AS c FROM users WHERE role = 'ADMINISTRADOR' AND is_active = 1 AND id != ?",
            (uid,),
        ).fetchone()["c"]
        if int(other_admins) < 1:
            conn.close()
            raise HTTPException(
                status_code=400,
                detail="Sempre deve existir pelo menos um Administrador ativo no sistema.",
            )

    prev_perms = resolve_permissions(target["role"], target["permissions_json"])
    sets = ["updated_at = ?"]
    params: List[Any] = [now]
    if isinstance(payload.get("full_name"), str) and payload["full_name"].strip():
        sets.append("full_name = ?")
        params.append(payload["full_name"].strip())
    if requested_role:
        if not isinstance(requested_role, str) or requested_role not in ROLE_DEFAULT_PERMISSIONS:
            conn.close()
            raise HTTPException(status_code=400, detail="Perfil de usuário inválido.")
        sets.append("role = ?")
        params.append(requested_role)

    next_perms_json = target["permissions_json"]
    if "permissions" in payload:
        perms = payload["permissions"]
        safe_perms = [permission for permission in perms if permission in ALL_PERMISSIONS] if isinstance(perms, list) else None
        next_perms_json = json.dumps(safe_perms) if safe_perms is not None else None
        sets.append("permissions_json = ?")
        params.append(next_perms_json)
    if "is_active" in payload:
        sets.append("is_active = ?")
        params.append(1 if payload["is_active"] else 0)
    pw = payload.get("password")
    pw_changed = False
    if isinstance(pw, str) and len(pw) > 0:
        if len(pw) < 6 or len(pw) > 128:
            conn.close()
            raise HTTPException(status_code=400, detail="A nova senha deve ter entre 6 e 128 caracteres.")
        sets.extend(["password_hash = ?", "must_change_password = ?"])
        params.extend([hash_password(pw), 1 if is_known_factory_password(pw) else 0])
        pw_changed = True
    params.append(uid)
    conn.execute(f"UPDATE users SET {', '.join(sets)} WHERE id = ?", tuple(params))
    if "is_active" in payload and not next_active:
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (uid,))
    elif pw_changed:
        conn.execute("DELETE FROM sessions WHERE user_id = ? AND token != ?", (uid, user.get("token", "")))

    next_perms = resolve_permissions(next_role, next_perms_json)
    added = [p for p in next_perms if p not in prev_perms]
    removed = [p for p in prev_perms if p not in next_perms]
    if added or removed or next_role != target["role"] or next_active != int(target["is_active"]):
        summary_parts = [f"Usuário {target['full_name']} (@{target['username']}) atualizado por {user['full_name']}"]
        if next_role != target["role"]:
            summary_parts.append(f"perfil {target['role']} -> {next_role}")
        if next_active != int(target["is_active"]):
            summary_parts.append("ativado" if next_active else "bloqueado")
        if added:
            summary_parts.append(f"+{len(added)} autorizações")
        if removed:
            summary_parts.append(f"-{len(removed)} autorizações")
        record_audit_log(
            conn,
            "USUARIOS",
            "PERMISSOES_ALTERADAS",
            " · ".join(summary_parts),
            user["full_name"],
            entity_id=str(uid),
            details={"added": added, "removed": removed, "previousRole": target["role"], "nextRole": next_role},
            user_id=user["id"],
        )

    conn.commit()
    conn.close()
    await ws_manager.broadcast("users", "permissions_updated", uid, user["full_name"])
    return {"ok": True}


def _get_https_config() -> Dict[str, Any]:
    conn = get_connection()
    row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'https_config'").fetchone()
    conn.close()
    if row:
        try:
            parsed = json.loads(row["value_json"])
            p = int(parsed.get("port", 3443))
            return {"enabled": parsed.get("enabled", True) is not False, "port": p if 1024 <= p <= 65535 else 3443}
        except Exception:
            pass
    return {"enabled": True, "port": 3443}


def _get_current_version() -> str:
    if getattr(sys, "frozen", False):
        return APP_VERSION
    conn = get_connection()
    row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'current_version'").fetchone()
    conn.close()
    if row:
        try:
            v = json.loads(row["value_json"])
            if isinstance(v, str) and v.strip():
                return v.strip()
        except Exception:
            pass
    return APP_VERSION


def _make_qr_data_url(url: str) -> str:
    img = qrcode.make(url)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


@app.get("/api/system/network-info")
def network_info(user: Dict[str, Any] = Depends(get_current_user)):
    configured_port = _get_configured_port()
    https_cfg = _get_https_config()
    cert_status = ensure_local_https_certificate(False)
    lan_ips = []
    for item in get_lan_ipv4_addresses():
        ip = item["ip"]
        lan_ips.append({
            "interface": item["interface"],
            "ip": ip,
            "url": f"http://{ip}:{PORT}",
            "configuredUrl": f"http://{ip}:{configured_port}",
            "httpsUrl": f"https://{ip}:{https_cfg['port']}",
        })
    primary = lan_ips[0]["url"] if lan_ips else f"http://localhost:{PORT}"
    configured_primary = lan_ips[0]["configuredUrl"] if lan_ips else f"http://localhost:{configured_port}"
    https_primary = lan_ips[0]["httpsUrl"] if lan_ips else f"https://localhost:{https_cfg['port']}"
    return {
        "port": PORT,
        "configuredPort": configured_port,
        "availablePorts": AVAILABLE_PORTS,
        "primaryUrl": primary,
        "configuredPrimaryUrl": configured_primary,
        "qrDataUrl": _make_qr_data_url(primary),
        "httpsEnabled": https_cfg["enabled"],
        "httpsPort": https_cfg["port"],
        "httpsActive": bool(https_cfg["enabled"] and cert_status.get("exists")),
        "httpsPrimaryUrl": https_primary,
        "httpsQrDataUrl": _make_qr_data_url(https_primary),
        "certificate": {
            "exists": cert_status.get("exists", False),
            "fingerprint": cert_status.get("fingerprint", ""),
            "expiresAt": cert_status.get("expiresAt", ""),
            "sans": cert_status.get("sans", []),
        },
        "currentVersion": _get_current_version(),
        "lanIps": lan_ips,
        "paths": get_tec_paths() if user["role"] == "ADMINISTRADOR" else None,
    }


@app.get("/api/system/camera-access-info")
def camera_access_info(_user: Dict[str, Any] = Depends(get_current_user)):
    https_cfg = _get_https_config()
    cert_status = ensure_local_https_certificate(False)
    tunnel_url = None
    try:
        tunnel_status = _get_remote_tunnel_status()
        pub = tunnel_status.get("publicUrl")
        if tunnel_status.get("running") and isinstance(pub, str) and pub.startswith("https://"):
            tunnel_url = pub
    except Exception:
        tunnel_url = None
    return {
        "httpsActive": bool(https_cfg["enabled"] and cert_status.get("exists")),
        "httpsPort": https_cfg["port"],
        "tunnelUrl": tunnel_url,
    }


@app.get("/api/system/certificate")
def download_certificate(_user: Dict[str, Any] = Depends(get_current_user)):
    status = ensure_local_https_certificate(False)
    cert_path = Path(status["certPath"])
    if not cert_path.exists():
        raise HTTPException(status_code=404, detail="Certificado HTTPS local não encontrado.")
    return FileResponse(str(cert_path), media_type="application/x-x509-ca-cert", filename="tec_local_certificado.crt")


@app.post("/api/system/certificate/regenerate")
def regenerate_certificate(user: Dict[str, Any] = Depends(require_admin)):
    status = ensure_local_https_certificate(True)
    conn = get_connection()
    record_audit_log(conn, "SISTEMA", "CERTIFICADO_HTTPS", "Certificado HTTPS local regenerado com IPs atualizados", user["full_name"], details=status.get("sans"), user_id=user["id"])
    conn.commit()
    conn.close()
    return {"ok": True, "certificate": status}


@app.put("/api/system/https-config")
def update_https_config(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_admin)):
    enabled = payload.get("enabled", True) is not False
    port_num = int(payload.get("port", 3443))
    if port_num < 1024 or port_num > 65535 or port_num == PORT:
        raise HTTPException(status_code=400, detail=f"Informe uma porta HTTPS válida entre 1024 e 65535 (diferente da porta HTTP {PORT}).")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('https_config', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        (json.dumps({"enabled": enabled, "port": port_num}), now),
    )
    record_audit_log(conn, "SISTEMA", "CONFIG_HTTPS", f"Configuração HTTPS local atualizada ({'Ativo na porta ' + str(port_num) if enabled else 'Desativado'})", user["full_name"], user_id=user["id"])
    conn.commit()
    conn.close()
    return {"ok": True, "enabled": enabled, "port": port_num, "requiresRestart": True}


@app.put("/api/system/port")
def update_port(payload: Dict[str, Any], _user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    try:
        port_num = int(payload.get("port", 3000))
    except Exception:
        raise HTTPException(status_code=400, detail="Porta inválida.")
    if port_num < 1024 or port_num > 65535:
        raise HTTPException(status_code=400, detail="Informe uma porta entre 1024 e 65535.")
    paths = ensure_tec_directories()
    cfg_file = Path(paths["configuracoes"]) / "server_config.json"
    cfg_file.write_text(
        json.dumps({"port": port_num, "availablePorts": AVAILABLE_PORTS, "updatedAt": datetime.now(timezone.utc).isoformat()}, indent=2),
        encoding="utf-8",
    )
    return {"ok": True, "configuredPort": port_num}


@app.put("/api/system/paths")
def update_paths(payload: Dict[str, Any], _user: Dict[str, Any] = Depends(require_admin)):
    root = str(payload.get("root", "")).strip()
    if not root:
        raise HTTPException(status_code=400, detail="Caminho inválido.")
    if os.environ.get("TEC_DATA_DIR", "").strip() and Path(root).resolve() != Path(get_tec_paths()["root"]).resolve():
        raise HTTPException(
            status_code=400,
            detail="A pasta de dados está definida pela variável TEC_DATA_DIR e não pode ser alterada por esta tela.",
        )
    try:
        paths = copy_tec_data_directory(root)
        save_configured_root(paths["root"])
    except (OSError, ValueError, sqlite3.Error) as exc:
        raise HTTPException(status_code=400, detail=f"Não foi possível copiar os dados para a nova pasta: {exc}") from exc
    return {"ok": True, "paths": paths}


# Free External Internet Access (Cloudflare Tunnel)
_tunnel_lock = threading.Lock()
_tunnel_proc: Optional[subprocess.Popen] = None
_tunnel_url: Optional[str] = None
_tunnel_starting: bool = False
_tunnel_installing: bool = False
_tunnel_error: Optional[str] = None
_tunnel_started_at: Optional[str] = None
_tunnel_mode: str = "quick"


def _get_active_tunnel_host() -> Optional[str]:
    if _tunnel_proc is None or _tunnel_proc.poll() is not None:
        return None
    candidate = _tunnel_url or ""
    if not candidate.startswith("http"):
        try:
            candidate = str(_get_remote_tunnel_config().get("customFixedUrl") or "").strip()
        except Exception:
            candidate = ""
    if not candidate.startswith("http"):
        return None
    try:
        host = (urllib.parse.urlparse(candidate).netloc or "").strip().lower()
        return host or None
    except Exception:
        return None


def _get_remote_tunnel_config() -> Dict[str, Any]:
    try:
        conn = get_connection()
        row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'remote_tunnel_config'").fetchone()
        conn.close()
        if row and row["value_json"]:
            parsed = json.loads(row["value_json"])
            return {
                "autoStart": bool(parsed.get("autoStart", False)),
                "tunnelToken": str(parsed.get("tunnelToken") or "").strip(),
                "customFixedUrl": str(parsed.get("customFixedUrl") or "").strip(),
            }
    except Exception:
        pass
    return {"autoStart": False, "tunnelToken": "", "customFixedUrl": ""}


def _save_remote_tunnel_config(patch: Dict[str, Any]) -> Dict[str, Any]:
    prev = _get_remote_tunnel_config()
    merged = {
        "autoStart": bool(patch["autoStart"]) if "autoStart" in patch and patch["autoStart"] is not None else prev["autoStart"],
        "tunnelToken": str(patch["tunnelToken"]).strip() if "tunnelToken" in patch and patch["tunnelToken"] is not None else prev["tunnelToken"],
        "customFixedUrl": str(patch["customFixedUrl"]).strip() if "customFixedUrl" in patch and patch["customFixedUrl"] is not None else prev["customFixedUrl"],
    }
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('remote_tunnel_config', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        (json.dumps(merged), now),
    )
    conn.commit()
    conn.close()
    return merged


def _find_cloudflared_binary() -> Optional[str]:
    paths = ensure_tec_directories()
    exe_name = "cloudflared.exe" if os.name == "nt" else "cloudflared"
    candidates = [
        Path(paths["root"]) / "tools" / exe_name,
        get_app_base_dir() / exe_name,
    ]
    if os.name == "nt":
        candidates.extend([
            Path("C:/Program Files/cloudflared/cloudflared.exe"),
            Path("C:/Program Files (x86)/cloudflared/cloudflared.exe"),
        ])
    else:
        candidates.extend([Path("/usr/local/bin/cloudflared"), Path("/usr/bin/cloudflared")])
    for cand in candidates:
        if cand.exists():
            return str(cand)
    found = shutil.which("cloudflared")
    return found


def _install_cloudflared_binary() -> str:
    global _tunnel_installing, _tunnel_error
    existing = _find_cloudflared_binary()
    if existing:
        return existing
    if _tunnel_installing:
        raise RuntimeError("Download do cloudflared já está em andamento.")
    _tunnel_installing = True
    _tunnel_error = None
    try:
        paths = ensure_tec_directories()
        tools_dir = Path(paths["root"]) / "tools"
        tools_dir.mkdir(parents=True, exist_ok=True)
        machine = platform.machine().lower()
        if os.name == "nt":
            url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-386.exe" if "86" in machine and "64" not in machine else "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
            exe_name = "cloudflared.exe"
        elif sys.platform == "darwin":
            raise RuntimeError("No macOS, instale via: brew install cloudflared")
        else:
            url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64" if ("arm" in machine or "aarch64" in machine) else "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
            exe_name = "cloudflared"
        target = tools_dir / exe_name
        tmp = tools_dir / f"{exe_name}.download"
        req = urllib.request.Request(url, headers={"User-Agent": "EstoqueTec/2.6"})
        with urllib.request.urlopen(req, timeout=120) as resp, open(tmp, "wb") as out_f:
            shutil.copyfileobj(resp, out_f)
        if tmp.stat().st_size < 1024 * 1024:
            tmp.unlink(missing_ok=True)
            raise RuntimeError("Arquivo cloudflared baixado está incompleto.")
        if target.exists():
            target.unlink()
        tmp.replace(target)
        if os.name != "nt":
            os.chmod(target, 0o755)
        return str(target)
    except Exception as err:
        _tunnel_error = str(err)
        raise
    finally:
        _tunnel_installing = False


def _stop_remote_tunnel() -> None:
    global _tunnel_proc, _tunnel_url, _tunnel_started_at, _tunnel_starting
    with _tunnel_lock:
        if _tunnel_proc is not None:
            try:
                _tunnel_proc.terminate()
                _tunnel_proc.wait(timeout=3)
            except Exception:
                try:
                    _tunnel_proc.kill()
                except Exception:
                    pass
            _tunnel_proc = None
        _tunnel_url = None
        _tunnel_started_at = None
        _tunnel_starting = False


def _start_remote_tunnel(local_port: int) -> Dict[str, Any]:
    global _tunnel_proc, _tunnel_url, _tunnel_starting, _tunnel_error, _tunnel_started_at, _tunnel_mode
    if _tunnel_proc is not None and _tunnel_proc.poll() is None and _tunnel_url:
        return _get_remote_tunnel_status()
    _stop_remote_tunnel()
    _tunnel_starting = True
    _tunnel_error = None
    try:
        bin_path = _find_cloudflared_binary() or _install_cloudflared_binary()
        cfg = _get_remote_tunnel_config()
        token = cfg["tunnelToken"]
        _tunnel_mode = "token" if token else "quick"
        cmd = [bin_path, "tunnel", "--no-autoupdate", "--protocol", "http2", "run", "--token", token] if token else [bin_path, "tunnel", "--no-autoupdate", "--protocol", "http2", "--url", f"http://127.0.0.1:{local_port}"]
        kwargs: Dict[str, Any] = {
            "stdin": subprocess.DEVNULL,
            "stdout": subprocess.PIPE,
            "stderr": subprocess.STDOUT,
            "text": True,
            "encoding": "utf-8",
            "errors": "ignore",
        }
        if os.name == "nt":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        proc = subprocess.Popen(cmd, **kwargs)
        _tunnel_proc = proc

        if token:
            _tunnel_url = cfg["customFixedUrl"] or "https://tunnel-cloudflare-ativo"
            _tunnel_started_at = datetime.now(timezone.utc).isoformat()
            return _get_remote_tunnel_status()

        found_url: Optional[str] = None
        tail_lines: List[str] = []
        url_event = threading.Event()

        def _reader() -> None:
            nonlocal found_url
            if proc.stdout is None:
                return
            for line in proc.stdout:
                tail_lines.append(line.strip())
                if len(tail_lines) > 30:
                    tail_lines.pop(0)
                m = re.search(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com", line)
                if m and found_url is None:
                    found_url = m.group(0)
                    url_event.set()

        t = threading.Thread(target=_reader, daemon=True)
        t.start()
        url_event.wait(timeout=25.0)
        if not found_url:
            _stop_remote_tunnel()
            raise RuntimeError("Tempo limite ao obter endereço público do Cloudflare Tunnel. Verifique sua internet.")
        _tunnel_url = found_url
        _tunnel_started_at = datetime.now(timezone.utc).isoformat()
        return _get_remote_tunnel_status()
    except Exception as err:
        _tunnel_error = str(err)
        _stop_remote_tunnel()
        raise
    finally:
        _tunnel_starting = False


def _get_remote_tunnel_status() -> Dict[str, Any]:
    cfg = _get_remote_tunnel_config()
    bin_path = _find_cloudflared_binary()
    running = _tunnel_proc is not None and _tunnel_proc.poll() is None
    eff_url = (_tunnel_url or (cfg["customFixedUrl"] if cfg["tunnelToken"] else None)) if running else None
    qr_url = _make_qr_data_url(eff_url) if eff_url and eff_url.startswith("http") else None
    return {
        "running": running,
        "starting": _tunnel_starting,
        "installing": _tunnel_installing,
        "installed": bool(bin_path),
        "binaryPath": bin_path,
        "publicUrl": eff_url,
        "qrDataUrl": qr_url,
        "mode": _tunnel_mode,
        "autoStart": cfg["autoStart"],
        "hasToken": bool(cfg["tunnelToken"]),
        "customFixedUrl": cfg["customFixedUrl"],
        "lastError": _tunnel_error,
        "startedAt": _tunnel_started_at,
    }


@app.get("/api/system/remote-tunnel")
def get_remote_tunnel_route(_user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    return _get_remote_tunnel_status()


@app.post("/api/system/remote-tunnel/install")
def install_remote_tunnel_route(_user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    try:
        _install_cloudflared_binary()
        return _get_remote_tunnel_status()
    except Exception as err:
        raise HTTPException(status_code=500, detail=str(err))


@app.post("/api/system/remote-tunnel/start")
def start_remote_tunnel_route(payload: Optional[Dict[str, Any]] = None, user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    try:
        body = payload or {}
        if any(k in body for k in ("autoStart", "tunnelToken", "customFixedUrl")):
            _save_remote_tunnel_config(body)
        status = _start_remote_tunnel(PORT)
        conn = get_connection()
        record_audit_log(conn, "SISTEMA", "ACESSO_EXTERNO_INICIADO", f"Acesso externo ativado ({status.get('publicUrl') or 'Túnel Cloudflare'})", user["full_name"], user_id=user["id"])
        conn.commit()
        conn.close()
        return status
    except Exception as err:
        raise HTTPException(status_code=500, detail=str(err))


@app.post("/api/system/remote-tunnel/stop")
def stop_remote_tunnel_route(payload: Optional[Dict[str, Any]] = None, user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    body = payload or {}
    if body.get("disableAutoStart"):
        _save_remote_tunnel_config({"autoStart": False})
    _stop_remote_tunnel()
    conn = get_connection()
    record_audit_log(conn, "SISTEMA", "ACESSO_EXTERNO_PARADO", "Acesso externo encerrado pelo administrador", user["full_name"], user_id=user["id"])
    conn.commit()
    conn.close()
    return _get_remote_tunnel_status()


@app.put("/api/system/remote-tunnel/config")
def save_remote_tunnel_config_route(payload: Dict[str, Any], _user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    _save_remote_tunnel_config(payload or {})
    return _get_remote_tunnel_status()


@app.get("/api/system/updates")
def list_system_updates(_user: Dict[str, Any] = Depends(require_admin)):
    conn = get_connection()
    rows = [dict(r) for r in conn.execute("SELECT * FROM system_updates ORDER BY id DESC LIMIT 50").fetchall()]
    conn.close()
    return {"currentVersion": _get_current_version(), "dataDirectory": get_tec_paths()["root"], "updates": rows}


@app.get("/api/system/latest-release")
def get_latest_github_release(_user: Dict[str, Any] = Depends(require_admin)):
    url = "https://api.github.com/repos/phelipemaciel1-prog/controle_oficina_estoque/releases/latest"
    fallback_page = "https://github.com/phelipemaciel1-prog/controle_oficina_estoque/releases"
    try:
        req = urllib.request.Request(
            url,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": f"RefrimaXX-Gerenciador/{APP_VERSION}",
            },
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        assets = data.get("assets") if isinstance(data.get("assets"), list) else []
        exe_asset = next((a for a in assets if "setup" in str(a.get("name", "")).lower() and str(a.get("name", "")).lower().endswith(".exe")), None)
        if not exe_asset:
            exe_asset = next((a for a in assets if str(a.get("name", "")).lower().endswith(".exe")), None)
        latest = str(data.get("tag_name") or data.get("name") or "").lstrip("vV").strip() or None
        return {
            "ok": True,
            "currentVersion": _get_current_version(),
            "latestVersion": latest,
            "publishedAt": data.get("published_at"),
            "exeName": exe_asset.get("name") if exe_asset else None,
            "exeSize": exe_asset.get("size", 0) if exe_asset else 0,
            "exeDownloadUrl": exe_asset.get("browser_download_url") if exe_asset else None,
            "releasePageUrl": data.get("html_url") or fallback_page,
        }
    except Exception:
        return {
            "ok": False,
            "currentVersion": _get_current_version(),
            "latestVersion": None,
            "exeDownloadUrl": None,
            "releasePageUrl": fallback_page,
            "message": "Não foi possível consultar o GitHub agora (verifique a conexão com a internet).",
        }


@app.post("/api/system/update", status_code=201)
async def apply_system_update(file: UploadFile = File(...), user: Dict[str, Any] = Depends(require_admin)):
    raw = await file.read()
    raw_name = Path(file.filename or "update.exe").name
    ext = Path(raw_name).suffix.lower()
    if ext not in (".zip", ".exe"):
        raise HTTPException(status_code=400, detail="Formato inválido. Envie o instalador .exe ou pacote .zip.")
    fname = sanitize_update_filename(raw_name, f"update{ext}")
    if len(raw) < 1024:
        raise HTTPException(status_code=400, detail="Arquivo corrompido ou vazio.")
    pkg_version = ""
    if ext == ".zip":
        if not raw.startswith(b"PK"):
            raise HTTPException(status_code=400, detail="Assinatura ZIP inválida.")
        try:
            with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
                names = zf.namelist()
                if not names:
                    raise HTTPException(status_code=400, detail="Pacote ZIP vazio.")
                for mname in names:
                    norm_m = mname.replace("\\", "/").lstrip("/")
                    if norm_m.endswith(("manifest.json", "package.json")) and "/" not in norm_m.strip("/"):
                        try:
                            parsed = json.loads(zf.read(mname).decode("utf-8"))
                            if parsed.get("version"):
                                pkg_version = str(parsed["version"])
                                break
                        except Exception:
                            pass
        except HTTPException:
            raise
        except Exception as err:
            raise HTTPException(status_code=400, detail=f"Arquivo ZIP inválido ou corrompido: {err}")
    else:
        if not raw.startswith(b"MZ"):
            raise HTTPException(status_code=400, detail="Executável Windows (.exe) inválido.")

    conn = get_connection()
    backup_name = ""
    try:
        snap = create_sync_snapshot_backup(conn, user["full_name"], f"Backup automático pré-atualização ({fname})")
        backup_name = snap["filename"] if snap else ""
    except Exception as b_err:
        conn.close()
        raise HTTPException(status_code=500, detail=f"Falha ao criar backup de segurança pré-atualização: {b_err}")

    paths = ensure_tec_directories()
    now = datetime.now(timezone.utc).isoformat()
    stamp = now.replace(":", "-").replace(".", "-")[:19]
    stage_dir = Path(paths["updates"]) / f"stage_{stamp}"
    staged_app = stage_dir / "program_files"
    staged_app.mkdir(parents=True, exist_ok=True)
    pkg_path = resolve_safe_subpath(str(stage_dir), fname)
    pkg_path.write_bytes(raw)

    setup_exe_path: Optional[Path] = None

    def _extract_bundle_zip(zip_bytes: bytes) -> None:
        nonlocal setup_exe_path, pkg_version
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            infolist = [m for m in zf.infolist() if not m.is_dir()]
            names = [m.filename.replace("\\", "/").lstrip("/") for m in infolist]
            # Prefer the portable package when the outer GitHub artifact contains both it and Setup.exe.
            nested_bundle = next((m for m in infolist if m.filename.lower().endswith("controleestoquetec-windows-x64.zip")), None)
            nested_setup = next((m for m in infolist if "setup" in Path(m.filename).name.lower() and m.filename.lower().endswith(".exe")), None)
            if nested_bundle is not None:
                _extract_bundle_zip(zf.read(nested_bundle.filename))
                return
            if nested_setup is not None:
                safe_setup = sanitize_update_filename(nested_setup.filename, "setup.exe")
                setup_target = resolve_safe_subpath(str(staged_app), safe_setup)
                setup_target.write_bytes(zf.read(nested_setup.filename))
                setup_exe_path = setup_target
                return

            first_segs = [n.split("/")[0] for n in names if "/" in n]
            common_prefix = (first_segs[0] + "/") if first_segs and all(s == first_segs[0] for s in first_segs) else ""

            for member in infolist:
                clean_name = member.filename.replace("\\", "/").lstrip("/")
                if common_prefix and clean_name.startswith(common_prefix):
                    clean_name = clean_name[len(common_prefix):]
                path_parts = [part.lower() for part in clean_name.split("/") if part]
                if (
                    not clean_name
                    or any(part in {"tec", "tec_dados", "node_modules"} for part in path_parts)
                    or Path(clean_name).suffix.lower() == ".db"
                    or Path(clean_name).name.lower() == ".env"
                ):
                    continue
                if clean_name == "manifest.json":
                    try:
                        parsed = json.loads(zf.read(member.filename).decode("utf-8"))
                        if parsed.get("version"):
                            pkg_version = str(parsed["version"])
                    except Exception:
                        pass
                # Achata dist/ControleEstoqueTEC.exe ou release_bundle/ControleEstoqueTEC.exe direto na raiz do staged_app
                if clean_name.lower().endswith("controleestoquetec.exe"):
                    target_exe = staged_app / "ControleEstoqueTEC.exe"
                    target_exe.write_bytes(zf.read(member.filename))
                    continue
                if clean_name.lower().endswith(".exe") and "setup" in Path(clean_name).name.lower():
                    setup_target = staged_app / Path(clean_name).name
                    setup_target.write_bytes(zf.read(member.filename))
                    setup_exe_path = setup_target
                    continue
                dest = resolve_safe_subpath(str(staged_app), clean_name)
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(zf.read(member.filename))

    try:
        if ext == ".zip":
            _extract_bundle_zip(raw)
        elif "setup" in fname.lower():
            setup_exe_path = staged_app / fname
            setup_exe_path.write_bytes(raw)
            version_match = re.search(r"setup[^0-9]*v?(\d+(?:\.\d+){1,3})", fname, re.IGNORECASE)
            if version_match:
                pkg_version = version_match.group(1)
        else:
            # Direct standalone executable (.exe) upload
            direct_exe = staged_app / "ControleEstoqueTEC.exe"
            direct_exe.write_bytes(raw)
            version_match = re.search(r"v?(\d+\.\d+(?:\.\d+)?)", fname, re.IGNORECASE)
            if version_match:
                pkg_version = version_match.group(1)
            else:
                pkg_version = f"{_get_current_version()}+exe"

        if setup_exe_path is not None:
            if not setup_exe_path.is_file() or setup_exe_path.read_bytes()[:2] != b"MZ":
                raise HTTPException(status_code=400, detail="O instalador não é um executável Windows válido.")
            if not pkg_version:
                version_match = re.search(
                    r"setup[^0-9]*v?(\d+(?:\.\d+){1,3})",
                    setup_exe_path.name,
                    re.IGNORECASE,
                )
                pkg_version = version_match.group(1) if version_match else f"{_get_current_version()}+setup"
        else:
            bundled_exe = staged_app / "ControleEstoqueTEC.exe"
            if not bundled_exe.is_file() or bundled_exe.read_bytes()[:2] != b"MZ":
                raise HTTPException(
                    status_code=400,
                    detail="Este pacote não contém o executável Windows atualizável. Baixe o instalador .exe em Releases.",
                )

        if not pkg_version:
            pkg_version = f"{_get_current_version()}+upd"

        app_dir = str(get_app_base_dir())
        swap_bat = stage_dir / "aplicar_atualizacao_e_reiniciar.bat"
        apply_script = stage_dir / "aplicar_arquivos_atualizacao.ps1"
        pid = os.getpid()
        update_log = str(Path(paths["logs"]) / "update_swap.log")
        apply_script.write_text(
            r"""param(
  [Parameter(Mandatory=$true)][string]$SourceDir,
  [Parameter(Mandatory=$true)][string]$DestinationDir,
  [Parameter(Mandatory=$true)][string]$LogPath
)
$ErrorActionPreference = 'Stop'
function Write-UpdateLog([string]$Message) {
  Add-Content -LiteralPath $LogPath -Value "[$(Get-Date -Format o)] $Message"
}
function Copy-UpdateFiles {
  $root = $SourceDir.TrimEnd('\')
  $files = @(Get-ChildItem -LiteralPath $root -File -Recurse | Where-Object {
    $relative = $_.FullName.Substring($root.Length).TrimStart('\')
    $parts = $relative -split '[\\/]'
    -not ($parts | Where-Object { $_ -in @('TEC', 'TEC_Dados', 'node_modules') }) -and
      $_.Extension -ine '.db' -and $_.Name -ine '.env'
  } | Sort-Object { if ($_.Name -ieq 'ControleEstoqueTEC.exe') { 1 } else { 0 } })
  foreach ($file in $files) {
    $relative = $file.FullName.Substring($root.Length).TrimStart('\')
    $target = Join-Path $DestinationDir $relative
    $targetDir = Split-Path -Parent $target
    New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
    $temporary = "$target.update-tmp"
    Copy-Item -LiteralPath $file.FullName -Destination $temporary -Force
    if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne
        (Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash) {
      throw "Falha na verificação do arquivo $relative."
    }
    Move-Item -LiteralPath $temporary -Destination $target -Force
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne
        (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
      throw "Falha ao confirmar o arquivo instalado $relative."
    }
  }
  if (-not (Test-Path -LiteralPath (Join-Path $DestinationDir 'ControleEstoqueTEC.exe'))) {
    throw 'O executável não foi encontrado após a cópia.'
  }
}
try {
  Copy-UpdateFiles
  Write-UpdateLog 'Arquivos copiados e verificados.'
  exit 0
} catch {
  Write-UpdateLog "Falha ao copiar arquivos: $_"
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    try {
      $arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -SourceDir "{1}" -DestinationDir "{2}" -LogPath "{3}"' -f $PSCommandPath, $SourceDir, $DestinationDir, $LogPath
      $process = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList $arguments
      exit $process.ExitCode
    } catch {
      Write-UpdateLog "Elevação cancelada ou falhou: $_"
    }
  }
  exit 1
}
""",
            encoding="utf-8",
        )
        safe_app_dir = assert_safe_windows_batch_path(app_dir, "app_dir")
        safe_stage_dir = assert_safe_windows_batch_path(str(stage_dir), "stage_dir")
        safe_staged_app = assert_safe_windows_batch_path(str(staged_app), "staged_app")
        safe_update_log = assert_safe_windows_batch_path(update_log, "update_log")
        safe_apply_script = assert_safe_windows_batch_path(str(apply_script), "apply_script")
        safe_sys_exe = assert_safe_windows_batch_path(sys.executable, "python")
        safe_main_py = assert_safe_windows_batch_path(str(Path(__file__).resolve()), "main_py")
        safe_setup_exe = (
            assert_safe_windows_batch_path(str(setup_exe_path), "setup_exe")
            if setup_exe_path and setup_exe_path.exists()
            else ""
        )

        bat_header = (
            f'@echo off\r\n'
            f'setlocal EnableExtensions DisableDelayedExpansion\r\n'
            f'set "TEC_STAGE_DIR={safe_stage_dir}"\r\n'
            f'set "TEC_STAGED_APP={safe_staged_app}"\r\n'
            f'set "TEC_APP_DIR={safe_app_dir}"\r\n'
            f'set "TEC_APPLY_PS={safe_apply_script}"\r\n'
            f'set "TEC_PY_EXE={safe_sys_exe}"\r\n'
            f'set "TEC_MAIN_PY={safe_main_py}"\r\n'
            f'set "UPDATE_LOG={safe_update_log}"\r\n'
            + (f'set "TEC_SETUP_EXE={safe_setup_exe}"\r\n' if safe_setup_exe else "")
            + f'cd /d "%TEC_STAGE_DIR%"\r\n'
            + f'echo [%DATE% %TIME%] Iniciando aplicacao da atualizacao >> "%UPDATE_LOG%"\r\n'
        )
        shortcut_cmd = (
            'if exist "%TEC_APP_DIR%\\iniciar_servidor.bat" (\r\n'
            '  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\REFRIMAXX GERENCIADOR.lnk\'); $s.TargetPath = Join-Path $env:TEC_APP_DIR \'iniciar_servidor.bat\'; $s.WorkingDirectory = $env:TEC_APP_DIR; $exe = Join-Path $env:TEC_APP_DIR \'ControleEstoqueTEC.exe\'; if (Test-Path -LiteralPath $exe) { $s.IconLocation = ($exe + \',0\') }; $s.Save()" >nul 2>&1\r\n'
            ') else if exist "%TEC_APP_DIR%\\ControleEstoqueTEC.exe" (\r\n'
            '  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\REFRIMAXX GERENCIADOR.lnk\'); $exe = Join-Path $env:TEC_APP_DIR \'ControleEstoqueTEC.exe\'; $s.TargetPath = $exe; $s.WorkingDirectory = $env:TEC_APP_DIR; $s.IconLocation = ($exe + \',0\'); $s.Save()" >nul 2>&1\r\n'
            ') else (\r\n'
            '  powershell -NoProfile -Command "$q = [char]34; $ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\REFRIMAXX GERENCIADOR.lnk\'); $s.TargetPath = $env:TEC_PY_EXE; $s.Arguments = $q + $env:TEC_MAIN_PY + $q; $s.WorkingDirectory = $env:TEC_APP_DIR; $s.Save()" >nul 2>&1\r\n'
            ')\r\n'
        )
        restart_cmd = (
            'if exist "%TEC_APP_DIR%\\iniciar_servidor_silencioso.vbs" (\r\n'
            '  start "" wscript.exe "%TEC_APP_DIR%\\iniciar_servidor_silencioso.vbs"\r\n'
            ') else if exist "%TEC_APP_DIR%\\iniciar_servidor.bat" (\r\n'
            '  start "" "%TEC_APP_DIR%\\iniciar_servidor.bat"\r\n'
            ') else if exist "%TEC_APP_DIR%\\ControleEstoqueTEC.exe" (\r\n'
            '  start "" "%TEC_APP_DIR%\\ControleEstoqueTEC.exe"\r\n'
            ') else (\r\n'
            '  start "" "%TEC_PY_EXE%" "%TEC_MAIN_PY%"\r\n'
            ')\r\n'
        )
        if safe_setup_exe:
            bat_content = (
                bat_header +
                f'title ESTOQUE TEC - Atualizando Sistema\r\n'
                f'timeout /t 2 /nobreak >nul\r\n'
                f'taskkill /F /PID {pid} >> "%UPDATE_LOG%" 2>&1\r\n'
                f'taskkill /F /IM ControleEstoqueTEC.exe >> "%UPDATE_LOG%" 2>&1\r\n'
                f'timeout /t 2 /nobreak >nul\r\n'
                f'start /wait "" "%TEC_SETUP_EXE%" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART >> "%UPDATE_LOG%" 2>&1\r\n'
                f'if errorlevel 1 goto update_failed\r\n'
                f'{shortcut_cmd}'
                f'{restart_cmd}'
                f'echo [%DATE% %TIME%] Atualizacao concluida >> "%UPDATE_LOG%"\r\n'
                f'exit /b 0\r\n'
                f':update_failed\r\n'
                f'echo [%DATE% %TIME%] Instalador falhou (errorlevel %ERRORLEVEL%). Nao reiniciando a versao antiga. >> "%UPDATE_LOG%"\r\n'
                f'exit /b 1\r\n'
            )
        else:
            bat_content = (
                bat_header +
                f'title ESTOQUE TEC - Aplicando Atualizacao Segura\r\n'
                f'timeout /t 2 /nobreak >nul\r\n'
                f'taskkill /F /PID {pid} >> "%UPDATE_LOG%" 2>&1\r\n'
                f'taskkill /F /IM ControleEstoqueTEC.exe >> "%UPDATE_LOG%" 2>&1\r\n'
                f'timeout /t 2 /nobreak >nul\r\n'
                f'powershell -NoProfile -ExecutionPolicy Bypass -File "%TEC_APPLY_PS%" -SourceDir "%TEC_STAGED_APP%" -DestinationDir "%TEC_APP_DIR%" -LogPath "%UPDATE_LOG%"\r\n'
                f'if errorlevel 1 goto update_failed\r\n'
                f'{shortcut_cmd}'
                f'{restart_cmd}'
                f'echo [%DATE% %TIME%] Atualizacao concluida >> "%UPDATE_LOG%"\r\n'
                f'exit /b 0\r\n'
                f':update_failed\r\n'
                f'echo [%DATE% %TIME%] Aplicacao falhou. Nao reiniciando a versao antiga. >> "%UPDATE_LOG%"\r\n'
                f'exit /b 1\r\n'
            )
        swap_bat.write_text(bat_content, encoding="utf-8")

        if os.name != "nt":
            for src_item in staged_app.rglob("*"):
                if src_item.is_dir():
                    continue
                rel_p = src_item.relative_to(staged_app)
                if any(part in ("TEC", "TEC_Dados", "node_modules") for part in rel_p.parts) or rel_p.name.endswith(".db") or rel_p.name == ".env":
                    continue
                dest_item = Path(app_dir) / rel_p
                dest_item.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_item, dest_item)

        conn.execute(
            "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('current_version', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            (json.dumps(pkg_version), now),
        )
        cur = conn.execute(
            "INSERT INTO system_updates (version, package_name, package_type, status, backup_filename, notes, applied_by, applied_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                pkg_version,
                fname,
                ext.lstrip(".").upper(),
                "APLICADA_REINICIANDO" if os.name == "nt" else "APLICADA",
                backup_name,
                f"Atualização aplicada automaticamente em {stage_dir}. Dados preservados em {paths['root']}.",
                user["full_name"],
                now,
            ),
        )
        audit_detail = (
            f'Atualização "{fname}" validada; substituição e reinício iniciados'
            if os.name == "nt"
            else f'Atualização "{fname}" validada e aplicada'
        )
        record_audit_log(conn, "SISTEMA", "ATUALIZACAO_SISTEMA", audit_detail, user["full_name"], entity_id=cur.lastrowid, user_id=user["id"])
        conn.commit()
        uid = cur.lastrowid
        conn.close()
        await ws_manager.broadcast("system", "update", pkg_version, user["full_name"])

        if os.name == "nt":
            def _run_swap() -> None:
                try:
                    os.startfile(str(swap_bat))
                    _write_system_log("INFO", "Script de atualização iniciado automaticamente", str(swap_bat))
                except Exception as exc:
                    _write_system_log("ERROR", "Falha ao iniciar o script de atualização", str(exc))
            threading.Timer(1.2, _run_swap).start()

        return {
            "ok": True,
            "updateId": uid,
            "version": pkg_version,
            "backupFilename": backup_name,
            "dataDirectoryPreserved": paths["root"],
            "stageDir": str(stage_dir),
            "swapScript": str(swap_bat),
            "autoRestarting": os.name == "nt",
            "message": "Backup de segurança criado e atualização iniciada automaticamente. Aguarde ~5 segundos enquanto o servidor reinicia." if os.name == "nt" else "Backup de segurança criado e atualização aplicada com sucesso.",
        }
    except HTTPException:
        conn.close()
        raise
    except Exception as err:
        try:
            conn.execute(
                "INSERT INTO system_updates (version, package_name, package_type, status, backup_filename, notes, applied_by, applied_at) VALUES (?, ?, ?, 'FALHOU_REVERTIDA', ?, ?, ?, ?)",
                (_get_current_version(), fname, ext.lstrip(".").upper(), backup_name, str(err), user["full_name"], now),
            )
            conn.commit()
            conn.close()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail=f"Falha ao processar atualização (seus dados em {paths['root']} e backup {backup_name} estão intactos): {err}")


@app.post("/api/system/updates/{uid}/rollback")
async def rollback_system_update(uid: int, user: Dict[str, Any] = Depends(require_admin)):
    conn = get_connection()
    row = conn.execute("SELECT * FROM system_updates WHERE id = ?", (uid,)).fetchone()
    if not row or not row["backup_filename"]:
        conn.close()
        raise HTTPException(status_code=404, detail="Backup vinculado não encontrado.")
    backup_filename = Path(row["backup_filename"]).name
    conn.close()
    bpath = resolve_safe_subpath(get_backup_directory(), backup_filename)
    if not bpath.exists():
        raise HTTPException(status_code=404, detail="Arquivo de backup ausente no disco.")
    try:
        restore_full_backup(bpath.read_bytes())
        init_db()
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        raise HTTPException(status_code=400, detail=f"Falha ao restaurar backup da atualização: {exc}") from exc
    conn2 = get_connection()
    conn2.execute("UPDATE system_updates SET status = 'REVERTIDA_MANUAL' WHERE id = ?", (uid,))
    conn2.commit()
    conn2.close()
    await ws_manager.broadcast("backups", "restore", backup_filename, user["full_name"])
    return {"ok": True, "restoredBackup": backup_filename}


def require_audit_access(user: Dict[str, Any] = Depends(get_current_user)):
    if user["role"] != "ADMINISTRADOR" and not any(
        p in user["permissions"] for p in ("view_audit", "create_audit", "edit_audit", "delete_audit", "report_audit")
    ):
        raise HTTPException(status_code=403, detail="Permissão insuficiente para acessar Auditoria Campo.")
    return user


def require_audit_write(user: Dict[str, Any] = Depends(get_current_user)):
    if user["role"] != "ADMINISTRADOR" and not any(
        p in user["permissions"] for p in ("create_audit", "edit_audit")
    ):
        raise HTTPException(status_code=403, detail="Permissão insuficiente para criar ou editar auditorias.")
    return user


@app.get("/api/audit/config")
def get_audit_settings(user: Dict[str, Any] = Depends(require_audit_access)):
    return {"config": get_audit_config(), "directory": str(audit_directory())}


@app.put("/api/audit/config")
def put_audit_settings(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_audit_access)):
    if user["role"] != "ADMINISTRADOR":
        raise HTTPException(status_code=403, detail="Somente Administrador pode configurar a auditoria.")
    save_audit_config(payload)
    return {"ok": True}


@app.put("/api/audit/directory")
def put_audit_directory(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_audit_access)):
    if user["role"] not in ("ADMINISTRADOR", "SUPERVISOR"):
        raise HTTPException(status_code=403, detail="Somente Administrador ou Supervisor pode alterar a pasta da auditoria.")
    try:
        return {"directory": move_audit_directory(str(payload.get("directory", "")))}
    except (OSError, ValueError, sqlite3.Error) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/audit/records")
def get_audit_records(from_date: str = Query("", alias="from"), to_date: str = Query("", alias="to"),
                      pdv: str = "", user: Dict[str, Any] = Depends(require_audit_access)):
    return {"records": list_audit_records({"from": from_date, "to": to_date, "pdv": pdv})}

@app.post("/api/audit/backup", status_code=201)
def post_audit_backup(user: Dict[str, Any] = Depends(require_audit_access)):
    if user["role"] not in ("ADMINISTRADOR", "SUPERVISOR"):
        raise HTTPException(status_code=403, detail="Somente Administrador ou Supervisor pode criar backups.")
    try:
        backup_dir = str(audit_directory() / "backups")
        return {"filename": create_audit_backup(), "directory": backup_dir, "path": backup_dir}
    except (OSError, sqlite3.Error) as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/audit/records", status_code=201)
def post_audit_record(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_audit_write)):
    try:
        return {"id": save_audit_record(payload, user["full_name"])}
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/audit/attachments/{attachment_id}")
def get_audit_attachment(attachment_id: int, user: Dict[str, Any] = Depends(require_audit_access)):
    try:
        attachment = get_audit_attachment_path(attachment_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not attachment or not attachment[0].is_file():
        raise HTTPException(status_code=404, detail="Foto não encontrada.")
    content_type, _force = get_safe_serving_meta(attachment[2], attachment[1])
    safe_name = urllib.parse.quote(Path(attachment[1]).name)
    return FileResponse(
        attachment[0],
        media_type=content_type,
        headers={
            "Content-Security-Policy": "sandbox; default-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": f'attachment; filename="{safe_name}"',
        },
    )


@app.get("/api/audit-logs")
def get_audit_logs(
    q: str = "",
    module: str = "",
    user: str = "",
    rg: str = "",
    limit: int = 200,
    _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"])),
):
    conn = get_connection()
    aud = [dict(r) for r in conn.execute("SELECT id, module, action, entity_rg as rg, entity_id, summary, details_json, user_name, created_at FROM audit_logs ORDER BY id DESC LIMIT 400").fetchall()]
    mov = [dict(r) for r in conn.execute("SELECT id, 'ESTOQUE' as module, action_type as action, equipment_rg as rg, '' as entity_id, summary, details_json, user_name, created_at FROM movement_logs ORDER BY id DESC LIMIT 300").fetchall()]
    conn.close()
    combined = sorted([*aud, *mov], key=lambda x: str(x.get("created_at") or ""), reverse=True)
    ql, mf, uf, rf = q.strip().lower(), module.strip().upper(), user.strip().lower(), rg.strip().lower()
    out = []
    for row in combined:
        if mf and mf != "TODOS" and str(row.get("module") or "").upper() != mf:
            continue
        if uf and uf not in str(row.get("user_name") or "").lower():
            continue
        if rf and rf not in str(row.get("rg") or "").lower():
            continue
        if ql and ql not in f"{row.get('module','')} {row.get('action','')} {row.get('rg','')} {row.get('summary','')} {row.get('user_name','')}".lower():
            continue
        out.append(row)
    return {"logs": out[: max(20, min(500, limit))], "total": len(out)}


@app.get("/api/alerts")
def get_operational_alerts(_user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"]))):
    conn = get_connection()
    maint_days, low_part_thr = 7, 2
    cfg_row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'alerts_config'").fetchone()
    if cfg_row:
        try:
            p = json.loads(cfg_row["value_json"])
            maint_days = int(p.get("maintenanceAlertDays", 7))
            low_part_thr = int(p.get("lowPartThreshold", 2))
        except Exception:
            pass
    today_iso = date.today().isoformat()
    overdue_os = []
    ord_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'orders'").fetchone()
    if ord_row:
        try:
            for o in json.loads(ord_row["value_json"]):
                if not isinstance(o, dict):
                    continue
                if "CONCLU" in str(o.get("statusOS") or "").upper() or o.get("dataConclusao"):
                    continue
                prev = str(o.get("previsaoEntrega") or o.get("dataPrevisao") or "").strip()
                dav = str(o.get("dataAvaliacao") or "").strip()
                reason = ""
                if prev and len(prev) == 10 and prev < today_iso:
                    reason = f"Previsão vencida ({prev})"
                elif dav and len(dav) == 10:
                    try:
                        age = (date.today() - date.fromisoformat(dav)).days
                        if age > maint_days:
                            reason = f"Aberta há {age} dias"
                    except Exception:
                        pass
                if reason:
                    overdue_os.append({
                        "id": str(o.get("id") or ""),
                        "osOrcamento": str(o.get("osOrcamento") or ""),
                        "rg": str(o.get("rg") or ""),
                        "marca": str(o.get("marca") or ""),
                        "modelo": str(o.get("modelo") or ""),
                        "situacao": str(o.get("situacao") or ""),
                        "reason": reason,
                    })
        except Exception:
            pass
    low_parts = []
    for pr in conn.execute("SELECT name, metadata_json FROM catalogs WHERE catalog_type IN ('PECA', 'PECA_ESTOQUE') AND is_active = 1").fetchall():
        try:
            meta = json.loads(pr["metadata_json"] or "{}")
            qty = float(meta.get("quantidade", meta.get("qty")))
            mn = float(meta.get("minimo", low_part_thr))
            if qty <= mn:
                low_parts.append({"name": pr["name"], "quantity": qty, "reason": f"Saldo {qty:g} (mín. {mn:g})"})
        except Exception:
            pass
    try:
        for wp in conn.execute(
            "SELECT name, code, quantity, min_stock, address_code FROM workshop_parts WHERE to_identify = 0 AND quantity <= min_stock ORDER BY quantity ASC, name ASC LIMIT 50"
        ).fetchall():
            label = f"{wp['name']} ({wp['code']})" if wp["code"] else wp["name"]
            loc = f" · {wp['address_code']}" if wp["address_code"] else ""
            low_parts.append({
                "name": label,
                "quantity": int(wp["quantity"] or 0),
                "reason": f"Saldo {int(wp['quantity'] or 0)} (mín. {int(wp['min_stock'] or 0)}){loc}",
            })
    except Exception:
        pass
    prolonged_maint = []
    now_dt = datetime.now(timezone.utc)
    for eq in conn.execute("SELECT rg, cdd, logomarca, modelo, updated_at FROM equipments WHERE is_active = 1 AND (NORM_PT(condicao) LIKE '%manutencao%' OR NORM_PT(status) LIKE '%manutencao%')").fetchall():
        try:
            dt = datetime.fromisoformat(str(eq["updated_at"]).replace("Z", "+00:00"))
            days = (now_dt - dt).days
            if days >= maint_days:
                prolonged_maint.append({"rg": eq["rg"], "cdd": eq["cdd"], "logomarca": eq["logomarca"], "modelo": eq["modelo"], "days": days})
        except Exception:
            pass
    pending_rev = conn.execute("SELECT COUNT(*) FROM inventory_scans WHERE review_status = 'PARA_CONFERIR'").fetchone()[0]
    pending_diffs = conn.execute("SELECT COUNT(*) FROM import_diffs WHERE resolution = 'PENDENTE'").fetchone()[0]
    tech_activities: List[Dict[str, Any]] = []
    unread_tech_count = 0
    try:
        tech_activities = [
            dict(r)
            for r in conn.execute(
                "SELECT id, user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at FROM technician_activity_logs ORDER BY id DESC LIMIT 40"
            ).fetchall()
        ]
        unread_tech_count = int(conn.execute("SELECT COUNT(*) FROM technician_activity_logs WHERE is_read = 0").fetchone()[0])
    except Exception:
        tech_activities = []
        unread_tech_count = 0
    awaiting_conf_orders: List[Dict[str, Any]] = []
    try:
        import unicodedata as _ud
        for ord_item in _read_workshop_orders(conn):
            if ord_item.get("concluidoManual") or ord_item.get("conferido"):
                continue
            raw_sit = f"{ord_item.get('situacaoAtual') or ''} {ord_item.get('statusOS') or ''}"
            norm_sit = "".join(c for c in _ud.normalize("NFD", raw_sit) if _ud.category(c) != "Mn").upper()
            if "CONFERENCIA" in norm_sit or bool(str(ord_item.get("aguardandoConferenciaEm") or "").strip()):
                awaiting_conf_orders.append(
                    {
                        "id": str(ord_item.get("id") or ""),
                        "osOrcamento": str(ord_item.get("osOrcamento") or ""),
                        "rg": str(ord_item.get("rg") or ""),
                        "marca": str(ord_item.get("marca") or ""),
                        "modelo": str(ord_item.get("modelo") or ""),
                        "finishedBy": str(ord_item.get("aguardandoConferenciaPor") or ord_item.get("tecnicoResponsavel") or ""),
                        "finishedAt": str(ord_item.get("aguardandoConferenciaEm") or ""),
                        "obs": str(ord_item.get("aguardandoConferenciaObs") or ""),
                        "origin": "ESCRITORIO" if str(ord_item.get("aguardandoConferenciaOrigem") or "") == "ESCRITORIO" else "TECNICO",
                    }
                )
    except Exception:
        pass
    conn.close()
    return {
        "config": {"maintenanceAlertDays": maint_days, "lowPartThreshold": low_part_thr},
        "overdueOs": overdue_os,
        "awaitingConferenceOrders": awaiting_conf_orders,
        "lowParts": low_parts,
        "prolongedMaintenance": prolonged_maint,
        "pendingReviewScans": pending_rev,
        "pendingImportDiffs": pending_diffs,
        "technicianActivities": tech_activities,
        "unreadTechnicianCount": unread_tech_count,
        "totalAlerts": len(overdue_os) + len(awaiting_conf_orders) + len(low_parts) + len(prolonged_maint) + (1 if pending_rev > 0 else 0) + unread_tech_count,
    }


@app.post("/api/alerts/technician-read")
async def mark_technician_alerts_read(
    payload: Dict[str, Any] = None,
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "edit_stock", "manage_settings"])),
):
    body = payload or {}
    mark_all = bool(body.get("all"))
    item_id = body.get("id")
    conn = get_connection()
    if mark_all:
        conn.execute("UPDATE technician_activity_logs SET is_read = 1 WHERE is_read = 0")
    elif item_id is not None:
        conn.execute("UPDATE technician_activity_logs SET is_read = 1 WHERE id = ?", (int(item_id),))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("technician_activity", "read", "all" if mark_all else item_id, user["full_name"])
    return {"ok": True}


@app.delete("/api/alerts/technician-log/{log_id}")
async def delete_technician_log_item(
    log_id: int,
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "edit_stock", "manage_settings"])),
):
    conn = get_connection()
    conn.execute("DELETE FROM technician_activity_logs WHERE id = ?", (int(log_id),))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("technician_activity", "delete", log_id, user["full_name"])
    return {"ok": True}


@app.delete("/api/alerts/technician-log")
async def clear_technician_logs(
    mode: str = "read",
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "edit_stock", "manage_settings"])),
):
    conn = get_connection()
    if mode == "all":
        conn.execute("DELETE FROM technician_activity_logs")
    else:
        conn.execute("DELETE FROM technician_activity_logs WHERE is_read = 1")
    conn.commit()
    conn.close()
    await ws_manager.broadcast("technician_activity", "clear", mode, user["full_name"])
    return {"ok": True}


@app.get("/api/global-search")
def global_search(q: str = "", _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"]))):
    nq = norm_pt_sql(q)
    if not nq:
        return {"equipments": [], "exits": [], "oficinaOrders": []}
    like = f"%{nq}%"
    conn = get_connection()
    eqs = [dict(r) for r in conn.execute("SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao, patrimonio FROM equipments WHERE is_active = 1 AND (NORM_PT(rg) LIKE ? OR NORM_PT(etiqueta) LIKE ? OR NORM_PT(modelo) LIKE ? OR NORM_PT(logomarca) LIKE ? OR NORM_PT(patrimonio) LIKE ? OR NORM_PT(os) LIKE ?) ORDER BY rg ASC LIMIT 20", (like,) * 6).fetchall()]
    exits = [dict(r) for r in conn.execute("SELECT id, equipment_rg as rg, cdd, logomarca, modelo, exit_date, responsible, reason FROM exit_history WHERE NORM_PT(equipment_rg) LIKE ? OR NORM_PT(modelo) LIKE ? OR NORM_PT(responsible) LIKE ? ORDER BY exit_date DESC LIMIT 10", (like, like, like)).fetchall()]
    oficina_orders = []
    ord_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'orders'").fetchone()
    if ord_row:
        try:
            for o in json.loads(ord_row["value_json"]):
                if isinstance(o, dict):
                    hay = norm_pt_sql(f"{o.get('osOrcamento','')} {o.get('osReprocesso','')} {o.get('rg','')} {o.get('marca','')} {o.get('modelo','')} {o.get('cdd','')} {o.get('situacao','')} {o.get('resumoPecas','')}")
                    if nq in hay:
                        oficina_orders.append(o)
                        if len(oficina_orders) >= 20:
                            break
        except Exception:
            pass
    conn.close()
    return {"equipments": eqs, "exits": exits, "oficinaOrders": oficina_orders}


@app.get("/api/backups")
def list_backups(_user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    conn = get_connection()
    rows = [dict(r) for r in conn.execute(
        "SELECT id, filename, size_bytes, backup_type, created_by, created_at, notes FROM backup_history ORDER BY created_at DESC"
    ).fetchall()]
    conn.close()
    return {"backups": rows}


@app.get("/api/backups/location")
def get_backup_location(_user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    try:
        return {"directory": get_backup_directory()}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.put("/api/backups/location")
def save_backup_location(payload: Dict[str, Any], _user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    try:
        directory = set_backup_directory(str(payload.get("directory") or ""))
        return {"ok": True, "directory": directory}
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/backups/create", status_code=201)
async def create_backup(payload: Dict[str, Any] = None, user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    conn = get_connection()
    try:
        result = create_full_backup(conn, "MANUAL", user["full_name"], str((payload or {}).get("notes", "")))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Falha ao criar backup completo: {exc}") from exc
    finally:
        conn.close()
    await ws_manager.broadcast("backups", "create", result["filename"], user["full_name"])
    return result


@app.get("/api/backups/{filename}/download")
def download_backup(filename: str, _user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    safe_name = Path(filename).name
    conn = get_connection()
    row = conn.execute(
        "SELECT filename, rel_path FROM backup_history WHERE filename = ? ORDER BY created_at DESC LIMIT 1",
        (safe_name,),
    ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Backup não encontrado.")
    abs_path = Path(row["rel_path"])
    if not abs_path.is_absolute():
        abs_path = Path(get_tec_paths()["backups"]) / safe_name
    if not abs_path.exists():
        raise HTTPException(status_code=404, detail="Backup não encontrado.")
    return FileResponse(str(abs_path), media_type="application/zip", filename=abs_path.name)


@app.post("/api/backups/inspect")
async def inspect_backup(file: UploadFile = File(...), _user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    raw = await file.read()
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        names = [n.replace("\\", "/") for n in zf.namelist()]
        if "banco_de_dados/tec_estoque.db" not in names:
            raise HTTPException(status_code=400, detail="Backup inválido.")
        manifest = json.loads(zf.read("manifest.json").decode("utf-8")) if "manifest.json" in names else {}
        has_audit_db = "auditoria_campo_refrimaxx/audit.db" in names
        oficina_images_count = sum(1 for n in names if n.startswith("oficina_anexos/") and not n.endswith("/"))
        return {
            "valid": True,
            "totalEntries": len(names),
            "hasDatabase": True,
            "hasAuditDatabase": has_audit_db,
            "oficinaImagesCount": oficina_images_count,
            "manifest": manifest,
        }


@app.post("/api/backups/restore")
async def restore_backup(file: UploadFile = File(...), user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    raw = await file.read()
    try:
        with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
            if "banco_de_dados/tec_estoque.db" not in zf.namelist():
                raise HTTPException(status_code=400, detail="Backup inválido: banco de dados ausente.")
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=400, detail="Arquivo de backup ZIP inválido.") from exc

    safety_conn = get_connection()
    try:
        create_full_backup(
            safety_conn,
            "MANUAL",
            user["full_name"],
            f"Backup automático pré-restauração ({Path(file.filename or 'backup.zip').name})",
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Falha ao criar backup de segurança pré-restauração: {exc}") from exc
    finally:
        safety_conn.close()
    try:
        restore_full_backup(raw)
        init_db()
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        raise HTTPException(status_code=400, detail=f"Falha ao restaurar backup: {exc}") from exc
    await ws_manager.broadcast("backups", "restore", "full", user["full_name"])
    return {"ok": True}


# ==================== OFICINA (OS) & INTEGRACAO COM ESTOQUE ====================

def _sanitize_oficina_part(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]", "_", str(value or ""))
    return cleaned[:80]


def _resolve_oficina_file(rel_path: str) -> Path:
    base = Path(get_oficina_images_directory()).resolve()
    clean_rel = str(rel_path or "").replace("\\", "/").lstrip("/")
    target = (base / clean_rel).resolve()
    if target != base and base not in target.parents:
        raise HTTPException(status_code=400, detail="Caminho de anexo inválido.")
    return target


def _read_workshop_orders(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    rows = conn.execute(
        "SELECT id, version, data_json FROM workshop_orders ORDER BY rowid DESC"
    ).fetchall()
    out: List[Dict[str, Any]] = []
    for r in rows:
        try:
            obj = json.loads(r["data_json"])
            if isinstance(obj, dict):
                obj["id"] = r["id"]
                obj["version"] = int(r["version"] or 1)
                out.append(obj)
        except Exception:
            pass
    return out


def _sync_workshop_orders_mirror(conn: sqlite3.Connection) -> int:
    orders = _read_workshop_orders(conn)
    now = datetime.now(timezone.utc).isoformat()
    next_updated_at = int(datetime.now(timezone.utc).timestamp() * 1000)
    for k, v in (
        ("initialized", True),
        ("updatedAt", next_updated_at),
        ("orders", orders),
    ):
        conn.execute(
            """
            INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (k, json.dumps(v), now),
        )
    return next_updated_at


def _normalize_workshop_rg_key(val: Any) -> str:
    return re.sub(r"^0+", "", str(val or "").strip().upper())


def _is_workshop_order_row_completed(order: Dict[str, Any]) -> bool:
    if isinstance(order.get("concluidoManual"), bool):
        return bool(order.get("concluidoManual"))
    sit = str(order.get("situacaoAtual") or "").strip().upper()
    st = str(order.get("statusOS") or "").strip().upper()
    return sit in ("CONCLUIDO", "CONCLUÍDO", "CONCLUIDA", "CONCLUÍDA", "PRONTO PARA RETIRADA") or st in (
        "ENCERRADA",
        "OK",
        "CONCLUIDO",
        "CONCLUÍDO",
        "CONCLUIDOS",
        "CONCLUÍDOS",
    )


def _load_workshop_order_row(conn: sqlite3.Connection, oid: str) -> Optional[Dict[str, Any]]:
    clean_oid = str(oid or "").strip()
    if not clean_oid:
        return None
    direct = conn.execute(
        "SELECT id, version, data_json, updated_by, updated_at FROM workshop_orders WHERE id = ?",
        (clean_oid,),
    ).fetchone()
    if direct:
        return {
            "id": direct["id"],
            "version": int(direct["version"] or 1),
            "data_json": direct["data_json"],
            "updated_by": direct["updated_by"],
            "updated_at": direct["updated_at"],
        }
    try:
        mirror_row = conn.execute(
            "SELECT value_json, updated_at FROM oficina_state WHERE key = 'orders'"
        ).fetchone()
        if not mirror_row or not mirror_row["value_json"]:
            return None
        parsed = json.loads(mirror_row["value_json"])
        if not isinstance(parsed, list):
            return None
        found = next(
            (
                item
                for item in parsed
                if isinstance(item, dict) and str(item.get("id") or "").strip() == clean_oid
            ),
            None,
        )
        if not found:
            return None
        ver = max(1, int(found.get("version") or 1))
        now_iso = str(mirror_row["updated_at"] or datetime.now(timezone.utc).isoformat())
        normalized = {**found, "id": clean_oid, "version": ver}
        data_json = json.dumps(normalized)
        actor = str(found.get("lastTouchedBy") or "Sistema")
        conn.execute(
            """
            INSERT OR IGNORE INTO workshop_orders (id, version, data_json, updated_by, updated_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (clean_oid, ver, data_json, actor, now_iso),
        )
        return {
            "id": clean_oid,
            "version": ver,
            "data_json": data_json,
            "updated_by": actor,
            "updated_at": now_iso,
        }
    except Exception:
        return None


def _find_open_workshop_order_row_by_rg(
    conn: sqlite3.Connection, raw_rg: Any
) -> Optional[Dict[str, Any]]:
    target_rg = _normalize_workshop_rg_key(raw_rg)
    if not target_rg:
        return None
    rows = conn.execute(
        "SELECT id, version, data_json, updated_by, updated_at FROM workshop_orders ORDER BY updated_at DESC"
    ).fetchall()
    for row in rows:
        try:
            parsed = json.loads(row["data_json"])
            if (
                isinstance(parsed, dict)
                and _normalize_workshop_rg_key(parsed.get("rg")) == target_rg
                and not _is_workshop_order_row_completed(parsed)
            ):
                return {
                    "id": row["id"],
                    "version": int(row["version"] or 1),
                    "data_json": row["data_json"],
                    "updated_by": row["updated_by"],
                    "updated_at": row["updated_at"],
                }
        except Exception:
            pass
    try:
        mirror_row = conn.execute(
            "SELECT value_json, updated_at FROM oficina_state WHERE key = 'orders'"
        ).fetchone()
        if not mirror_row or not mirror_row["value_json"]:
            return None
        parsed_list = json.loads(mirror_row["value_json"])
        if not isinstance(parsed_list, list):
            return None
        found = next(
            (
                item
                for item in parsed_list
                if isinstance(item, dict)
                and _normalize_workshop_rg_key(item.get("rg")) == target_rg
                and not _is_workshop_order_row_completed(item)
            ),
            None,
        )
        if not found or not str(found.get("id") or "").strip():
            return None
        return _load_workshop_order_row(conn, str(found.get("id")).strip())
    except Exception:
        return None


def _build_initial_workshop_order_from_stock(
    conn: sqlite3.Connection,
    raw_rg: str,
    stock_equipment: Optional[Dict[str, Any]] = None,
    authorized: bool = False,
    default_situation: str = "AGUARDANDO LIBERAÇÃO ADM",
    default_status: str = "ABERTA / ENTRADA",
) -> Dict[str, Any]:
    st_eq = stock_equipment if isinstance(stock_equipment, dict) else {}
    clean_rg = str(raw_rg or st_eq.get("rg") or "").strip()[:60]
    eq = (
        conn.execute("SELECT * FROM equipments WHERE rg = ? AND is_active = 1", (clean_rg,)).fetchone()
        if clean_rg
        else None
    )
    eq_dict = dict(eq) if eq else {}
    today_br = today_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    new_id = f"os-req-{int(time.time() * 1000)}-{secrets.token_hex(3)}"
    return {
        "id": new_id,
        "version": 1,
        "createdAt": now_iso,
        "osOrcamento": "",
        "osReprocesso": "",
        "situacaoAtual": default_situation,
        "tipoManutencao": "REPROCESSO",
        "cdd": str(st_eq.get("cdd") or eq_dict.get("cdd") or "").strip(),
        "marca": str(st_eq.get("logomarca") or eq_dict.get("logomarca") or "").strip(),
        "rg": clean_rg or str(eq_dict.get("rg") or "").strip(),
        "modelo": str(st_eq.get("modelo") or eq_dict.get("modelo") or "").strip(),
        "referenciaAmbev": str(st_eq.get("etiqueta") or eq_dict.get("etiqueta") or "").strip(),
        "stockOrigin": True,
        "dataEntradaEstoque": str(st_eq.get("data_estoque") or eq_dict.get("data_estoque") or "").strip(),
        "dataAvaliacao": today_br,
        "dataFinalizacao": "",
        "dataPrevisao": "",
        "previsaoEntrega": "",
        "dataConclusao": "",
        "statusOS": default_status,
        "valor": 0,
        "tecnico": "",
        "tecnicoResponsavel": "",
        "autorizadoTecnico": bool(authorized),
        "recapOrcado": "",
        "statusChecklist": "PENDENTE",
        "encerradoColdOrcamento": False,
        "encerradoColdReprocesso": False,
        "concluidoManual": False,
        "checklistTecnico": [],
        "parecerTecnico": "",
        "observacoes": str(st_eq.get("observacao") or eq_dict.get("observacao") or "").strip(),
        "pecasSelecionadas": [],
        "resumoPecas": "",
        "pecasObservacao": "",
        "temperaturaFinal": "",
        "anexos": [],
        "historico": [],
    }


@app.get("/api/oficina/orders")
def list_oficina_orders(_user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "view_stock"]))):
    conn = get_connection()
    orders = _read_workshop_orders(conn)
    if not orders:
        row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'orders'").fetchone()
        if row and row["value_json"]:
            try:
                parsed = json.loads(row["value_json"])
                if isinstance(parsed, list):
                    orders = parsed
            except Exception:
                pass
    upd_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'updatedAt'").fetchone()
    updated_at = 0
    if upd_row and upd_row["value_json"]:
        try:
            updated_at = int(json.loads(upd_row["value_json"]) or 0)
        except Exception:
            updated_at = 0
    conn.close()
    return {"orders": orders, "updatedAt": updated_at}


def _format_priority_seal_label(raw: Any) -> str:
    s = str(raw or "").strip().upper()
    if s == "URGENTE":
        return "URGENTE"
    if s == "ANALISE_ANTIGOS":
        return "ANÁLISE ANTIGOS"
    return "PRIORIDADE"


def _build_priority_assigned_payload(
    prev_order: Optional[Dict[str, Any]],
    next_order: Dict[str, Any],
    actor: Dict[str, Any],
) -> Optional[Tuple[str, Dict[str, Any]]]:
    next_day = str(next_order.get("prioridadeDiaData") or "").strip()[:10]
    prev_day = str((prev_order or {}).get("prioridadeDiaData") or "").strip()[:10]
    next_has_seal = bool(next_order.get("prioridadeTecnico"))
    prev_has_seal = bool(prev_order and prev_order.get("prioridadeTecnico"))
    next_active = (next_has_seal or bool(next_day)) and not bool(next_order.get("concluidoManual"))
    if not next_active:
        return None
    prev_active = (prev_has_seal or bool(prev_day)) and not bool(prev_order and prev_order.get("concluidoManual"))
    next_seal = str(next_order.get("prioridadeTecnicoSelo") or "").strip().upper()
    prev_seal = str((prev_order or {}).get("prioridadeTecnicoSelo") or "").strip().upper()
    next_target_id = next_order.get("prioridadeTecnicoUserId")
    prev_target_id = (prev_order or {}).get("prioridadeTecnicoUserId")
    next_target_user = str(next_order.get("prioridadeTecnicoUsername") or "").strip()
    prev_target_user = str((prev_order or {}).get("prioridadeTecnicoUsername") or "").strip()
    next_target_name = str(next_order.get("prioridadeTecnicoNome") or "").strip()
    prev_target_name = str((prev_order or {}).get("prioridadeTecnicoNome") or "").strip()
    next_obs = str(next_order.get("prioridadeTecnicoObs") or "").strip()
    prev_obs = str((prev_order or {}).get("prioridadeTecnicoObs") or "").strip()

    changed = (
        (not prev_active)
        or next_has_seal != prev_has_seal
        or next_seal != prev_seal
        or next_day != prev_day
        or str(next_target_id or "") != str(prev_target_id or "")
        or next_target_user != prev_target_user
        or next_target_name != prev_target_name
        or next_obs != prev_obs
    )
    if not changed:
        return None

    oid = str(next_order.get("id") or "").strip()
    rg = str(next_order.get("rg") or "").strip()
    os_code = str(next_order.get("osOrcamento") or "").strip()
    if next_has_seal:
        seal_label = _format_priority_seal_label(next_seal)
        action_prefix = f"Prioridade ({seal_label}) enviada por {actor['full_name']}"
    else:
        day_br = f"{next_day[8:10]}/{next_day[5:7]}" if len(next_day) == 10 else ""
        seal_label = f"AGENDA {day_br}" if day_br else "AGENDA DO DIA"
        action_prefix = f"Agendada para {day_br or 'o dia'} por {actor['full_name']}"
    ref_parts = " · ".join([p for p in [f"RG {rg}" if rg else "", f"OS {os_code}" if os_code else ""] if p])
    summary = f"{ref_parts + ' — ' if ref_parts else ''}{action_prefix}" + (f": {next_obs}" if next_obs else "")
    return (
        summary,
        {
            "orderId": oid,
            "rg": rg,
            "osOrcamento": os_code,
            "seal": next_seal if next_has_seal else "AGENDA",
            "sealLabel": seal_label,
            "scheduledDate": next_day,
            "obs": next_obs,
            "targetUserId": next_target_id,
            "targetUsername": next_target_user,
            "targetName": next_target_name,
            "actorId": actor["id"],
            "actorUsername": actor.get("username", ""),
        },
    )


@app.post("/api/oficina/orders", status_code=201)
async def create_oficina_order(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["create_os", "edit_os", "import_os"])),
):
    raw_order = payload.get("order") if isinstance(payload.get("order"), dict) else payload
    oid = str(raw_order.get("id") or f"os-{int(time.time() * 1000)}").strip()
    if not oid:
        raise HTTPException(status_code=400, detail="ID da OS inválido.")
    conn = get_connection()
    existing = conn.execute(
        "SELECT id, version, data_json, updated_by, updated_at FROM workshop_orders WHERE id = ?",
        (oid,),
    ).fetchone()
    if existing:
        conn.close()
        srv_order: Dict[str, Any] = {"id": existing["id"], "version": int(existing["version"] or 1)}
        try:
            srv_order = {**json.loads(existing["data_json"]), "id": existing["id"], "version": int(existing["version"] or 1)}
        except Exception:
            pass
        conn.close()
        return JSONResponse(
            status_code=409,
            content={
                "error": "Já existe uma OS cadastrada com este identificador.",
                "code": "VERSION_CONFLICT",
                "serverVersion": int(existing["version"] or 1),
                "serverOrder": srv_order,
                "updatedBy": existing["updated_by"],
                "updatedAt": existing["updated_at"],
            },
        )

    is_admin = user.get("role") == "ADMINISTRADOR"
    perms = list(user.get("permissions") or [])
    can_create_os = is_admin or "create_os" in perms or "import_os" in perms
    can_tech_stock = user.get("role") == "TECNICO" and bool(raw_order.get("stockOrigin"))
    if not can_create_os and not can_tech_stock:
        conn.close()
        raise HTTPException(status_code=403, detail="Sem permissão para criar novas ordens de serviço.")
    if is_order_concluded_state(raw_order) and not (is_admin or "conclude_os" in perms):
        conn.close()
        raise HTTPException(status_code=403, detail="Você não possui autorização para criar uma OS já concluída.")

    prev_orders = _read_workshop_orders(conn)
    cfg_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'config'").fetchone()
    enforce_dup_lock = True
    if cfg_row and cfg_row["value_json"]:
        try:
            cfg_obj = json.loads(cfg_row["value_json"])
            if isinstance(cfg_obj, dict) and cfg_obj.get("bloquearOsDuplicada") is False:
                enforce_dup_lock = False
        except Exception:
            pass
    dup_conflict = find_backend_order_duplicate_conflict(prev_orders, {**raw_order, "id": oid}, enforce_duplicate_lock=enforce_dup_lock)
    if dup_conflict:
        conn.close()
        return JSONResponse(
            status_code=409,
            content={
                "error": dup_conflict["message"],
                "code": dup_conflict["code"],
                "conflictOrder": dup_conflict["conflictOrder"],
            },
        )

    now = datetime.now(timezone.utc).isoformat()
    saved_order = {**raw_order, "id": oid, "version": 1}
    conn.execute(
        "INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at) VALUES (?, 1, ?, ?, ?)",
        (oid, json.dumps(saved_order), user["full_name"], now),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    rg = str(saved_order.get("rg") or "").strip()
    os_label = str(saved_order.get("osOrcamento") or oid)
    record_audit_log(conn, "OFICINA", "OS_CRIADA", f"OS {os_label} criada na Oficina" + (f" (RG {rg})" if rg else ""), user["full_name"], entity_rg=rg, entity_id=oid, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina",
        "create_order",
        oid,
        user["full_name"],
        summary=f"OS {os_label}" + (f" (RG {rg})" if rg else "") + f" cadastrada por {user['full_name']}",
        details={"orderId": oid, "osOrcamento": os_label, "rg": rg, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    prio_info = _build_priority_assigned_payload(None, saved_order, user)
    if prio_info:
        await ws_manager.broadcast("oficina", "priority_assigned", oid, user["full_name"], summary=prio_info[0], details=prio_info[1])
    return {"ok": True, "order": saved_order, "version": 1, "updatedAt": next_updated_at}


def _parse_oficina_attachment_time_ms(val: Any) -> float:
    raw = str(val or "").strip()
    if not raw:
        return 0.0
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).timestamp() * 1000.0
    except Exception:
        return 0.0


def _merge_live_server_attachments_into_anexos(
    conn: Any, order_id: str, incoming_anexos: Any
) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = (
        [dict(item) for item in incoming_anexos if isinstance(item, dict)]
        if isinstance(incoming_anexos, list)
        else []
    )
    rows = conn.execute(
        "SELECT slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments WHERE order_id = ?",
        (order_id,),
    ).fetchall()
    if not rows:
        return items

    by_slot: Dict[str, Dict[str, Any]] = {}
    for item in items:
        slot_key = str(item.get("slot") or "").strip().upper()
        if slot_key:
            by_slot[slot_key] = dict(item)

    for row in rows:
        slot_key = str(row["slot"] or "").strip().upper()
        if not slot_key:
            continue
        existing = by_slot.get(slot_key)
        srv_ms = _parse_oficina_attachment_time_ms(row["uploaded_at"])
        cur_ms = _parse_oficina_attachment_time_ms(existing.get("uploadedAt")) if existing else 0.0
        is_pending_local = bool(existing and existing.get("pendingSync"))
        if not existing or (not is_pending_local and srv_ms >= cur_ms):
            base = dict(existing) if existing else {}
            base.update({
                "slot": row["slot"],
                "fileName": row["file_name"] or str(base.get("fileName") or f"{order_id}_{row['slot']}.jpg"),
                "originalName": str(base.get("originalName") or row["file_name"] or f"{row['slot']}.jpg"),
                "mimeType": row["mime_type"] or str(base.get("mimeType") or "image/jpeg"),
                "size": int(row["size_bytes"] if row["size_bytes"] is not None else (base.get("size") or 0)),
                "uploadedAt": row["uploaded_at"] or str(base.get("uploadedAt") or ""),
                "pendingSync": False,
            })
            base.pop("syncError", None)
            by_slot[slot_key] = base

    return list(by_slot.values())


def _unlink_oficina_file_if_unreferenced(
    conn: Any, rel_path: str, exclude_order_id: Optional[str] = None, exclude_slot: Optional[str] = None
) -> None:
    clean_rel = str(rel_path or "").strip()
    if not clean_rel:
        return
    if exclude_order_id and exclude_slot:
        row = conn.execute(
            "SELECT COUNT(*) as cnt FROM oficina_attachments WHERE rel_path = ? AND NOT (order_id = ? AND slot = ?)",
            (clean_rel, exclude_order_id, exclude_slot),
        ).fetchone()
    elif exclude_order_id:
        row = conn.execute(
            "SELECT COUNT(*) as cnt FROM oficina_attachments WHERE rel_path = ? AND order_id != ?",
            (clean_rel, exclude_order_id),
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT COUNT(*) as cnt FROM oficina_attachments WHERE rel_path = ?",
            (clean_rel,),
        ).fetchone()
    if int(row["cnt"] if row else 0) > 0:
        return
    try:
        abs_path = _resolve_oficina_file(clean_rel)
        if abs_path.exists():
            abs_path.unlink()
    except Exception:
        pass


@app.put("/api/oficina/orders/{oid}")
async def update_oficina_order(
    oid: str,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "reopen_os"])),
):
    clean_oid = str(oid or "").strip()
    if not clean_oid:
        raise HTTPException(status_code=400, detail="ID da OS obrigatório.")
    incoming_order = payload.get("order") if isinstance(payload.get("order"), dict) else payload
    expected_version = payload.get("expectedVersion")
    if expected_version is None and isinstance(incoming_order, dict) and isinstance(incoming_order.get("version"), int):
        expected_version = incoming_order.get("version")
    force_overwrite = bool(payload.get("forceOverwrite"))

    conn = get_connection()
    existing = _load_workshop_order_row(conn, clean_oid)

    is_admin = user.get("role") == "ADMINISTRADOR"
    perms = list(user.get("permissions") or [])
    can_create_now = is_admin or "create_os" in perms or "import_os" in perms
    can_edit_now = is_admin or "edit_os" in perms
    can_conclude_now = is_admin or "conclude_os" in perms
    can_reopen_now = is_admin or "reopen_os" in perms

    if not existing and not can_create_now and not (user.get("role") == "TECNICO" and bool(incoming_order.get("stockOrigin"))):
        conn.close()
        raise HTTPException(status_code=403, detail="Sem permissão para criar novas ordens de serviço.")

    if existing and expected_version is not None and int(existing["version"]) != int(expected_version) and not force_overwrite:
        srv_order: Dict[str, Any] = {"id": existing["id"], "version": int(existing["version"] or 1)}
        try:
            srv_order = {**json.loads(existing["data_json"]), "id": existing["id"], "version": int(existing["version"] or 1)}
        except Exception:
            pass
        conn.close()
        return JSONResponse(
            status_code=409,
            content={
                "error": f"Esta OS foi alterada por {existing['updated_by'] or 'outro usuário'} enquanto você editava. Nada do que você digitou foi perdido.",
                "code": "VERSION_CONFLICT",
                "serverVersion": int(existing["version"] or 1),
                "serverOrder": srv_order,
                "updatedBy": existing["updated_by"],
                "updatedAt": existing["updated_at"],
            },
        )

    prev_parsed: Dict[str, Any] = {}
    if existing:
        try:
            prev_parsed = json.loads(existing["data_json"])
        except Exception:
            prev_parsed = {}

    is_tech_actor = str(user.get("role") or "").strip().upper() == "TECNICO"
    if existing and is_tech_actor and is_order_locked_for_technician_state(prev_parsed):
        conn.close()
        raise HTTPException(
            status_code=403,
            detail=get_technician_lock_reason_message(prev_parsed),
        )

    was_concl = is_order_concluded_state(prev_parsed) if existing else False
    is_concl = is_order_concluded_state(incoming_order)
    if not was_concl and is_concl and not can_conclude_now:
        conn.close()
        raise HTTPException(
            status_code=403,
            detail='Você não possui autorização para concluir OS. Use o botão "Terminei" para enviar para conferência.',
        )
    if was_concl and not is_concl and not can_reopen_now:
        conn.close()
        raise HTTPException(status_code=403, detail="Você não possui autorização para reabrir OS concluída.")
    if existing and not can_edit_now and not ((not was_concl and is_concl and can_conclude_now) or (was_concl and not is_concl and can_reopen_now)):
        conn.close()
        raise HTTPException(status_code=403, detail="Sem permissão para editar ordens de serviço.")

    prev_orders = _read_workshop_orders(conn)
    cfg_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'config'").fetchone()
    enforce_dup_lock = True
    if cfg_row and cfg_row["value_json"]:
        try:
            cfg_obj = json.loads(cfg_row["value_json"])
            if isinstance(cfg_obj, dict) and cfg_obj.get("bloquearOsDuplicada") is False:
                enforce_dup_lock = False
        except Exception:
            pass
    dup_conflict = find_backend_order_duplicate_conflict(prev_orders, {**incoming_order, "id": clean_oid}, enforce_duplicate_lock=enforce_dup_lock)
    if dup_conflict:
        conn.close()
        return JSONResponse(
            status_code=409,
            content={
                "error": dup_conflict["message"],
                "code": dup_conflict["code"],
                "conflictOrder": dup_conflict["conflictOrder"],
            },
        )

    now = datetime.now(timezone.utc).isoformat()
    stamp = now_br_sp()
    next_ver = int(existing["version"]) + 1 if existing else 1
    prepared_order: Dict[str, Any] = (
        sanitize_technician_order_mutation(prev_parsed if existing else None, incoming_order, user["full_name"], stamp)
        if is_tech_actor
        else dict(incoming_order)
    )
    if (
        not is_tech_actor
        and prepared_order.get("autorizadoTecnico") is None
        and str(prepared_order.get("tecnicoResponsavel") or "").strip()
        and not str(prev_parsed.get("tecnicoResponsavel") or "").strip()
    ):
        prepared_order = {
            **prepared_order,
            "autorizadoTecnico": True,
            "autorizadoPor": user["full_name"],
            "autorizadoEm": stamp,
        }
    became_waiting_troca = (
        is_order_waiting_troca_peca_approval_state(prepared_order)
        and not is_order_waiting_troca_peca_approval_state(prev_parsed)
    )
    if became_waiting_troca:
        prev_hist_t = prepared_order.get("historico") if isinstance(prepared_order.get("historico"), list) else []
        prepared_order = {
            **prepared_order,
            "historico": [
                *prev_hist_t,
                {
                    "at": stamp,
                    "action": f'Parecer "TROCA DE PEÇA" registrado por {user["full_name"]}',
                    "detail": "OS bloqueada automaticamente aguardando aprovação do ADM.",
                },
            ],
        }
    saved_order = {
        **prepared_order,
        "id": clean_oid,
        "version": next_ver,
        "anexos": _merge_live_server_attachments_into_anexos(conn, clean_oid, prepared_order.get("anexos")),
    }
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (clean_oid, next_ver, json.dumps(saved_order), user["full_name"], now),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    rg = str(saved_order.get("rg") or "").strip()
    os_label = str(saved_order.get("osOrcamento") or clean_oid)
    action_label = (
        ("OS_CONCLUIDA" if (not was_concl and is_concl) else ("OS_REABERTA" if (was_concl and not is_concl) else "OS_EDITADA"))
        if existing
        else "OS_CRIADA"
    )
    record_audit_log(
        conn,
        "OFICINA",
        action_label,
        f"OS {os_label} {'atualizada (v' + str(next_ver) + ')' if existing else 'criada'}" + (f" (RG {rg})" if rg else ""),
        user["full_name"],
        entity_rg=rg,
        entity_id=clean_oid,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "update_order", clean_oid, user["full_name"])
    prio_info = _build_priority_assigned_payload(prev_parsed, saved_order, user)
    if prio_info:
        await ws_manager.broadcast("oficina", "priority_assigned", clean_oid, user["full_name"], summary=prio_info[0], details=prio_info[1])
    return {"ok": True, "order": saved_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/orders/merge")
async def merge_oficina_orders(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "delete_os"])),
):
    target_id = str(payload.get("targetId") or "").strip()
    source_id = str(payload.get("sourceId") or "").strip()
    if not target_id:
        raise HTTPException(status_code=400, detail="Informe a OS principal (targetId) para unificação.")
    if source_id and source_id == target_id:
        raise HTTPException(status_code=400, detail="A OS principal e a OS duplicada não podem ser a mesma.")

    conn = get_connection()
    ensure_oficina_attachments_schema(conn)
    target_row = conn.execute(
        "SELECT id, version, data_json FROM workshop_orders WHERE id = ?",
        (target_id,),
    ).fetchone()
    if not target_row:
        conn.close()
        raise HTTPException(status_code=404, detail="OS principal não encontrada no servidor.")

    try:
        target_parsed = json.loads(target_row["data_json"])
    except Exception:
        target_parsed = {}

    source_row = (
        conn.execute("SELECT id, version, data_json FROM workshop_orders WHERE id = ?", (source_id,)).fetchone()
        if source_id
        else None
    )
    source_parsed: Optional[Dict[str, Any]] = None
    if source_row:
        try:
            source_parsed = json.loads(source_row["data_json"])
        except Exception:
            source_parsed = {}

    incoming_merged = dict(payload.get("mergedOrder")) if isinstance(payload.get("mergedOrder"), dict) else dict(target_parsed)
    target_rg_norm = normalize_order_rg_key(target_parsed.get("rg"))
    source_rg_norm = normalize_order_rg_key((source_parsed or {}).get("rg") or incoming_merged.get("rg"))
    if target_rg_norm and source_rg_norm and target_rg_norm != source_rg_norm:
        conn.close()
        raise HTTPException(status_code=400, detail="Não é permitido unificar chamados de RGs diferentes.")

    is_admin = user.get("role") == "ADMINISTRADOR"
    perms = list(user.get("permissions") or [])
    was_concl = is_order_concluded_state(target_parsed)
    is_concl = is_order_concluded_state(incoming_merged)
    if not was_concl and is_concl and not (is_admin or "conclude_os" in perms):
        conn.close()
        raise HTTPException(status_code=403, detail="Sem permissão para concluir a OS durante a unificação.")
    if was_concl and not is_concl and not (is_admin or "reopen_os" in perms):
        conn.close()
        raise HTTPException(status_code=403, detail="Sem permissão para reabrir OS concluída durante a unificação.")

    incoming_merged.pop("integratedSources", None)
    now = datetime.now(timezone.utc).isoformat()
    next_ver = int(target_row["version"] or 1) + 1
    final_rg = str(incoming_merged.get("rg") or target_parsed.get("rg") or (source_parsed or {}).get("rg") or "").strip()
    saved_order = {**incoming_merged, "id": target_id, "rg": final_rg, "version": next_ver}

    transferred_count = 0
    if source_id:
        target_att_rows = conn.execute(
            "SELECT id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by, rel_path FROM oficina_attachments WHERE order_id = ?",
            (target_id,),
        ).fetchall()
        target_by_slot: Dict[str, Any] = {str(r["slot"] or "").upper(): r for r in target_att_rows}
        source_atts = conn.execute(
            "SELECT id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by, rel_path FROM oficina_attachments WHERE order_id = ?",
            (source_id,),
        ).fetchall()

        for att in source_atts:
            slot_key = str(att["slot"] or "").upper()
            target_att = target_by_slot.get(slot_key)
            if not target_att:
                conn.execute(
                    "UPDATE oficina_attachments SET order_id = ?, rg = ? WHERE id = ?",
                    (target_id, final_rg or att["rg"] or "", att["id"]),
                )
                target_by_slot[slot_key] = att
                transferred_count += 1
            else:
                src_ms = _parse_oficina_attachment_time_ms(att["uploaded_at"])
                tgt_ms = _parse_oficina_attachment_time_ms(target_att["uploaded_at"])
                if src_ms > tgt_ms:
                    conn.execute("DELETE FROM oficina_attachments WHERE id = ?", (target_att["id"],))
                    if target_att["rel_path"] and target_att["rel_path"] != att["rel_path"]:
                        _unlink_oficina_file_if_unreferenced(conn, target_att["rel_path"])
                    conn.execute(
                        "UPDATE oficina_attachments SET order_id = ?, rg = ? WHERE id = ?",
                        (target_id, final_rg or att["rg"] or "", att["id"]),
                    )
                    target_by_slot[slot_key] = att
                    transferred_count += 1
                else:
                    conn.execute("DELETE FROM oficina_attachments WHERE id = ?", (att["id"],))
                    if att["rel_path"] and att["rel_path"] != target_att["rel_path"]:
                        _unlink_oficina_file_if_unreferenced(conn, att["rel_path"])
    saved_order["anexos"] = _merge_live_server_attachments_into_anexos(conn, target_id, saved_order.get("anexos"))

    conn.execute(
        "UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        (next_ver, json.dumps(saved_order), user["full_name"], now, target_id),
    )
    if source_row:
        conn.execute("DELETE FROM workshop_orders WHERE id = ?", (source_id,))

    next_updated_at = _sync_workshop_orders_mirror(conn)
    target_label = str(saved_order.get("osOrcamento") or target_id)
    source_label = str((source_parsed or {}).get("osOrcamento") or source_id or "rascunho")
    record_audit_log(
        conn,
        "OFICINA",
        "OS_UNIFICADA",
        f"Chamado duplicado ({source_label}) unificado na OS {target_label}"
        + (f" (RG {final_rg})" if final_rg else "")
        + (f" · {transferred_count} anexo(s) transferido(s)" if transferred_count > 0 else ""),
        user["full_name"],
        entity_rg=final_rg,
        entity_id=target_id,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "merge_order", target_id, user["full_name"])
    return {
        "ok": True,
        "order": saved_order,
        "removedSourceId": source_id if source_row else None,
        "transferredAttachmentsCount": transferred_count,
        "updatedAt": next_updated_at,
    }


@app.delete("/api/oficina/orders/{oid}")
async def delete_oficina_order(
    oid: str,
    user: Dict[str, Any] = Depends(require_perm("delete_os")),
):
    clean_oid = str(oid or "").strip()
    conn = get_connection()
    existing = conn.execute("SELECT id, data_json FROM workshop_orders WHERE id = ?", (clean_oid,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    prev_obj: Dict[str, Any] = {}
    try:
        prev_obj = json.loads(existing["data_json"])
    except Exception:
        pass
    conn.execute("DELETE FROM workshop_orders WHERE id = ?", (clean_oid,))
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(
        conn,
        "OFICINA",
        "OS_EXCLUIDA",
        f"OS {prev_obj.get('osOrcamento') or clean_oid} excluída da Oficina",
        user["full_name"],
        entity_rg=str(prev_obj.get("rg") or ""),
        entity_id=clean_oid,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "delete_order", clean_oid, user["full_name"])
    return {"ok": True, "updatedAt": next_updated_at}


async def _handle_tech_finish_order(
    raw_param_id: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    body = payload if isinstance(payload, dict) else {}
    incoming_ord = body.get("order") if isinstance(body.get("order"), dict) else None
    raw_body_id = str(body.get("orderId") or (incoming_ord or {}).get("id") or "").strip()[:120]
    candidate_id = str(raw_param_id or "").strip()[:120] or raw_body_id
    obs = str(body.get("obs") or "").strip()[:600]
    conn = get_connection()
    existing = (
        _load_workshop_order_row(conn, candidate_id)
        if candidate_id and not candidate_id.startswith("stock-virtual-")
        else None
    )
    if not existing and incoming_ord and incoming_ord.get("rg"):
        existing = _find_open_workshop_order_row_by_rg(conn, incoming_ord.get("rg"))

    clean_oid = (
        str(existing["id"])
        if existing
        else (candidate_id if candidate_id and not candidate_id.startswith("stock-virtual-") else f"os-tech-{int(time.time() * 1000)}")
    )
    current: Optional[Dict[str, Any]] = None
    if existing:
        try:
            current = json.loads(existing["data_json"])
        except Exception:
            current = {"id": clean_oid}
        if str(user.get("role") or "").strip().upper() == "TECNICO" and is_order_locked_for_technician_state(current):
            conn.close()
            raise HTTPException(
                status_code=403,
                detail=get_technician_lock_reason_message(current),
            )
        if incoming_ord is not None:
            for f in (
                "parecerTecnico",
                "observacoes",
                "temperaturaFinal",
                "pecasSelecionadas",
                "pecasQuantidades",
                "pecasObservacoesMapa",
                "resumoPecas",
                "pecasObservacao",
                "checklistTecnico",
                "statusChecklist",
                "checklistPdfData",
                "anexos",
            ):
                if f in incoming_ord and incoming_ord[f] is not None:
                    if f == "anexos" and not isinstance(incoming_ord[f], list):
                        continue
                    current[f] = incoming_ord[f]
    elif incoming_ord is not None:
        current = {**incoming_ord, "id": clean_oid}
    if current is None:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")

    if (
        str(user.get("role") or "").strip().upper() == "TECNICO"
        and requires_troca_peca_approval_for_technician_state(current)
    ):
        conn.close()
        raise HTTPException(
            status_code=403,
            detail='Esta OS já teve solicitação anterior de "TROCA DE PEÇA" e precisa de aprovação do ADM antes de continuar ou finalizar. Salve o parecer para solicitar aprovação administrativa.',
        )

    parecer_raw = str(current.get("parecerTecnico") or "").strip()
    if not parecer_raw:
        conn.close()
        raise HTTPException(
            status_code=400,
            detail='Obrigatório: marque ou digite o Parecer Técnico (pode ser "EM ANÁLISE") antes de salvar ou finalizar.',
        )

    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    next_ver = int(existing["version"]) + 1 if existing else 1
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    was_returned = bool(str(current.get("devolvidoAoTecnicoMotivo") or "").strip() or str(current.get("devolvidoAoTecnicoEm") or "").strip())
    is_initial_troca_peca = (
        is_parecer_troca_de_peca_state(current.get("parecerTecnico"))
        and not bool(current.get("trocaPecaPedidoInicialEnviado"))
        and str(current.get("trocaPecaAprovacaoStatus") or "").strip().upper() != "APROVADO"
    )
    parts_resumo = str(current.get("resumoPecas") or "").strip()
    finish_detail = (
        f"{'Tratativa concluída · ' if was_returned else ('Pedido inicial de peças enviado · ' if is_initial_troca_peca else '')}Aguardando conferência · Obs: {obs}"
        if obs
        else (
            "Tratativa da devolução concluída · Enviada para Aguardando Conferência"
            if was_returned
            else (
                f"Pedido inicial de peças enviado pelo técnico ({parts_resumo})"
                if is_initial_troca_peca and parts_resumo
                else ("Pedido inicial de peças enviado pelo técnico" if is_initial_troca_peca else "Enviada para Aguardando Conferência")
            )
        )
    )
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "concluidoManual": False,
        "dataConclusao": "",
        "avaliacaoAntiga": False,
        "bloqueado": False,
        "aguardandoConferenciaPor": user["full_name"],
        "aguardandoConferenciaEm": stamp,
        "aguardandoConferenciaObs": obs,
        "aguardandoConferenciaOrigem": "TECNICO",
        "conferido": False,
        "conferidoEm": "",
        "conferidoPor": "",
        "motivoParada": "",
        "motivoParadaDetalhe": "",
        "motivoParadaPecaNome": "",
        "motivoParadaEm": "",
        "motivoParadaPor": "",
        "devolvidoAoAdm": False,
        "devolvidoAoTecnicoPor": "",
        "devolvidoAoTecnicoEm": "",
        "devolvidoAoTecnicoMotivo": "",
        "solicitacaoAbertura": False,
        "solicitacaoAberturaPor": "",
        "solicitacaoAberturaEm": "",
        "solicitacaoAberturaMotivo": "",
        "solicitacaoReabertura": False,
        "solicitacaoReaberturaPor": "",
        "solicitacaoReaberturaEm": "",
        "solicitacaoReaberturaMotivo": "",
        **(
            {
                "trocaPecaPedidoInicialEnviado": True,
                "trocaPecaPedidoInicialEm": str(current.get("trocaPecaPedidoInicialEm") or stamp),
                "trocaPecaPedidoInicialPor": str(current.get("trocaPecaPedidoInicialPor") or user["full_name"]),
            }
            if is_parecer_troca_de_peca_state(current.get("parecerTecnico"))
            else {}
        ),
        "ultimoEnvioTecnicoEm": stamp,
        "ultimoEnvioTecnicoPor": user["full_name"],
        "ultimoEnvioTecnicoTipo": "PEDIDO_PECA_CONCLUIDO" if is_initial_troca_peca else "CONCLUIDA",
        "ultimoEnvioTecnicoResumo": (
            f"Pedido de peças: {parts_resumo}" if parts_resumo else "Pedido inicial de peças (Troca de Peça)"
        )
        if is_initial_troca_peca
        else (obs or parecer_raw or "Concluída pelo técnico"),
        "customTabId": "",
        "pinnedTabId": "tech_bench",
        "tecnicoResponsavel": str(current.get("tecnicoResponsavel") or "").strip() or user["full_name"],
        "avaliado": True,
        "avaliadoPor": str(current.get("avaliadoPor") or "").strip() or user["full_name"],
        "avaliadoEm": str(current.get("avaliadoEm") or "").strip() or stamp,
        "anexos": _merge_live_server_attachments_into_anexos(conn, clean_oid, current.get("anexos")),
        "historico": [
            *prev_hist,
            {
                "at": stamp,
                "action": (
                    f'Técnico enviou pedido de peças ("Troca de Peça") — {user["full_name"]}'
                    if is_initial_troca_peca
                    else f'Técnico finalizou ("Terminei") — {user["full_name"]}'
                ),
                "detail": finish_detail,
            },
        ],
    }
    rg = str(updated_order.get("rg") or "").strip()
    os_label = str(updated_order.get("osOrcamento") or clean_oid)
    summary_text = f'Técnico {user["full_name"]} finalizou a OS {os_label}' + (f" (RG {rg})" if rg else "") + " — Aguardando conferência" + (f": {obs}" if obs else "")
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (clean_oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    cur = conn.execute(
        "INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, 'CONFERENCIA', ?, ?, ?, ?, 0, ?)",
        (user["id"], user["full_name"], clean_oid, rg, summary_text, json.dumps({"orderId": clean_oid, "osOrcamento": os_label, "rg": rg, "obs": obs, "finishedAt": stamp}), now_iso),
    )
    tech_log_id = cur.lastrowid
    record_audit_log(conn, "OFICINA", "TECNICO_TERMINOU", summary_text, user["full_name"], entity_rg=rg, entity_id=clean_oid, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "conference_ready", clean_oid, user["full_name"])
    await ws_manager.broadcast(
        "technician_activity",
        "conference_ready",
        tech_log_id or clean_oid,
        user["full_name"],
        summary=summary_text,
        details={"orderId": clean_oid, "osOrcamento": os_label, "rg": rg, "actionType": "CONFERENCIA", "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/tech-finish")
async def tech_finish_oficina_order_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os"])),
):
    return await _handle_tech_finish_order("", payload, user)


@app.post("/api/oficina/orders/{oid}/tech-finish")
async def tech_finish_oficina_order(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os"])),
):
    return await _handle_tech_finish_order(oid, payload, user)


@app.post("/api/oficina/orders/{oid}/tech-undo")
async def tech_undo_oficina_order(
    oid: str,
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os"])),
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(
            status_code=403,
            detail='Após marcar "Terminei", apenas o escritório pode devolver ou reabrir a OS. Use "Solicitar Reabertura".',
        )
    clean_oid = str(oid or "").strip()
    conn = get_connection()
    existing = conn.execute("SELECT id, version, data_json FROM workshop_orders WHERE id = ?", (clean_oid,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    current = json.loads(existing["data_json"])
    if bool(current.get("concluidoManual")):
        conn.close()
        raise HTTPException(status_code=400, detail="Esta OS já foi concluída e não pode ser desfeita.")
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    next_ver = int(existing["version"]) + 1
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "concluidoManual": False,
        "aguardandoConferenciaPor": "",
        "aguardandoConferenciaEm": "",
        "aguardandoConferenciaObs": "",
        "aguardandoConferenciaOrigem": "",
        "conferido": False,
        "conferidoEm": "",
        "conferidoPor": "",
        "customTabId": "",
        "pinnedTabId": "tech_bench",
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"Envio para conferência desfeito por {user['full_name']}", "detail": "Voltou para EM CONSERTO"},
        ],
    }
    conn.execute(
        "UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        (next_ver, json.dumps(updated_order), user["full_name"], now_iso, clean_oid),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(conn, "OFICINA", "TECNICO_DESFEZ_TERMINEI", f"OS {updated_order.get('osOrcamento') or clean_oid} retornada para EM CONSERTO por {user['full_name']}", user["full_name"], entity_rg=str(updated_order.get("rg") or ""), entity_id=clean_oid, user_id=user["id"])
    conn.commit()
    conn.close()
    undo_rg = str(updated_order.get("rg") or "").strip()
    undo_os = str(updated_order.get("osOrcamento") or clean_oid)
    await ws_manager.broadcast(
        "oficina",
        "tech_undo",
        clean_oid,
        user["full_name"],
        summary=f"{user['full_name']} desfez o envio para conferência da OS {undo_os}" + (f" (RG {undo_rg})" if undo_rg else ""),
        details={"orderId": clean_oid, "osOrcamento": undo_os, "rg": undo_rg, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


def _resolve_or_seed_workshop_order_for_admin(
    conn: sqlite3.Connection,
    raw_id: str,
    payload: Optional[Dict[str, Any]],
    actor_name: str,
) -> Optional[Tuple[str, Dict[str, Any], int]]:
    body = payload if isinstance(payload, dict) else {}
    snapshot = body.get("orderSnapshot") if isinstance(body.get("orderSnapshot"), dict) else None
    candidate_id = str(raw_id or body.get("orderId") or (snapshot or {}).get("id") or "").strip()[:120]
    clean_rg = str(body.get("rg") or (snapshot or {}).get("rg") or "").strip()[:60]

    existing = (
        _load_workshop_order_row(conn, candidate_id)
        if candidate_id and not candidate_id.startswith("stock-virtual-")
        else None
    )
    if not existing and clean_rg:
        existing = _find_open_workshop_order_row_by_rg(conn, clean_rg)
    if existing:
        try:
            parsed = json.loads(existing["data_json"])
            if not isinstance(parsed, dict):
                parsed = {"id": existing["id"]}
        except Exception:
            parsed = {"id": existing["id"]}
        return str(existing["id"]), parsed, max(1, int(existing.get("version") or 1)) + 1

    if snapshot is not None:
        if candidate_id and not candidate_id.startswith("stock-virtual-"):
            new_oid = candidate_id
        elif clean_rg:
            new_oid = str(
                _build_initial_workshop_order_from_stock(
                    conn,
                    clean_rg,
                    snapshot,
                    authorized=bool(snapshot.get("autorizadoTecnico")),
                )["id"]
            )
        else:
            new_oid = f"os-adm-{int(time.time() * 1000)}-{secrets.token_hex(3)}"
        now_iso = datetime.now(timezone.utc).isoformat()
        try:
            seed_ver = max(1, int(snapshot.get("version") or 1))
        except (TypeError, ValueError):
            seed_ver = 1
        seeded: Dict[str, Any] = {
            **snapshot,
            "id": new_oid,
            "version": seed_ver,
            "createdAt": str(snapshot.get("createdAt") or now_iso),
        }
        conn.execute(
            """
            INSERT OR IGNORE INTO workshop_orders (id, version, data_json, updated_by, updated_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (new_oid, seed_ver, json.dumps(seeded), actor_name, now_iso),
        )
        reloaded = _load_workshop_order_row(conn, new_oid)
        if reloaded:
            return (
                str(reloaded["id"]),
                json.loads(reloaded["data_json"]),
                max(1, int(reloaded.get("version") or 1)) + 1,
            )
        return new_oid, seeded, 2

    return None


async def _handle_conclude_order(
    raw_oid: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(status_code=403, detail="Apenas o administrativo pode concluir a OS.")
    body = payload if isinstance(payload, dict) else {}
    conn = get_connection()
    resolved = _resolve_or_seed_workshop_order_for_admin(conn, raw_oid, body, user["full_name"])
    if not resolved:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    clean_oid, current, next_ver = resolved
    stamp = now_br_sp()
    today_br = today_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "concluidoManual": True,
        "concluidoPor": user["full_name"],
        "concluidoEm": stamp,
        "aguardandoConferenciaPor": "",
        "aguardandoConferenciaEm": "",
        "aguardandoConferenciaObs": "",
        "aguardandoConferenciaOrigem": "",
        "devolvidoAoTecnicoPor": "",
        "devolvidoAoTecnicoEm": "",
        "devolvidoAoTecnicoMotivo": "",
        "solicitacaoReabertura": False,
        "solicitacaoReaberturaPor": "",
        "solicitacaoReaberturaEm": "",
        "solicitacaoReaberturaMotivo": "",
        "dataFinalizacao": str(current.get("dataFinalizacao") or "").strip() or today_br,
        "customTabId": "",
        "pinnedTabId": "completed",
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"OS Concluída por {user['full_name']}", "detail": "Conferida e movida para Concluídas"},
        ],
    }
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (clean_oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(conn, "OFICINA", "OS_CONCLUIDA", f"OS {updated_order.get('osOrcamento') or clean_oid} concluída por {user['full_name']}", user["full_name"], entity_rg=str(updated_order.get("rg") or ""), entity_id=clean_oid, user_id=user["id"])
    conn.commit()
    conn.close()
    concl_rg = str(updated_order.get("rg") or "").strip()
    concl_os = str(updated_order.get("osOrcamento") or clean_oid)
    await ws_manager.broadcast(
        "oficina",
        "conclude_order",
        clean_oid,
        user["full_name"],
        summary=f"OS {concl_os}" + (f" (RG {concl_rg})" if concl_rg else "") + f" aprovada e concluída por {user['full_name']}",
        details={
            "orderId": clean_oid,
            "osOrcamento": concl_os,
            "rg": concl_rg,
            "targetUserId": updated_order.get("prioridadeTecnicoUserId"),
            "targetUsername": str(updated_order.get("prioridadeTecnicoUsername") or "").strip(),
            "targetName": str(updated_order.get("aguardandoConferenciaPor") or updated_order.get("prioridadeTecnicoNome") or updated_order.get("tecnicoResponsavel") or "").strip(),
            "actorId": user["id"],
            "actorUsername": user.get("username", ""),
        },
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/conclude")
async def conclude_oficina_order_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_perm("conclude_os")),
):
    return await _handle_conclude_order("", payload, user)


@app.post("/api/oficina/orders/{oid}/conclude")
async def conclude_oficina_order(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_perm("conclude_os")),
):
    return await _handle_conclude_order(oid, payload, user)


async def _handle_return_to_tech_order(
    raw_oid: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(status_code=403, detail="Apenas o administrativo pode devolver a OS ao técnico.")
    body = payload if isinstance(payload, dict) else {}
    motivo = str(body.get("motivo") or "").strip()[:500]
    if not motivo:
        raise HTTPException(status_code=400, detail="Informe o motivo para devolver a OS ao técnico.")
    conn = get_connection()
    resolved = _resolve_or_seed_workshop_order_for_admin(conn, raw_oid, body, user["full_name"])
    if not resolved:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    clean_oid, current, next_ver = resolved
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "concluidoManual": False,
        "concluidoPor": "",
        "concluidoEm": "",
        "dataFinalizacao": "",
        "dataConclusao": "",
        "autorizadoTecnico": True,
        "autorizadoPor": str(current.get("autorizadoPor") or user["full_name"]),
        "autorizadoEm": str(current.get("autorizadoEm") or stamp),
        "aguardandoConferenciaPor": "",
        "aguardandoConferenciaEm": "",
        "aguardandoConferenciaObs": "",
        "aguardandoConferenciaOrigem": "",
        "conferido": False,
        "conferidoEm": "",
        "conferidoPor": "",
        "solicitacaoReabertura": False,
        "solicitacaoReaberturaPor": "",
        "solicitacaoReaberturaEm": "",
        "solicitacaoReaberturaMotivo": "",
        "devolvidoAoTecnicoPor": user["full_name"],
        "devolvidoAoTecnicoEm": stamp,
        "devolvidoAoTecnicoMotivo": motivo,
        "customTabId": "",
        "pinnedTabId": "tech_bench",
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"Devolvida ao técnico por {user['full_name']}", "detail": f"Motivo: {motivo}"},
        ],
    }
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (clean_oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(conn, "OFICINA", "OS_DEVOLVIDA_TECNICO", f"OS {updated_order.get('osOrcamento') or clean_oid} devolvida ao técnico por {user['full_name']}: {motivo}", user["full_name"], entity_rg=str(updated_order.get("rg") or ""), entity_id=clean_oid, user_id=user["id"])
    conn.commit()
    conn.close()
    ret_rg = str(updated_order.get("rg") or "").strip()
    ret_os = str(updated_order.get("osOrcamento") or clean_oid)
    await ws_manager.broadcast(
        "oficina",
        "return_to_tech",
        clean_oid,
        user["full_name"],
        summary=f"OS {ret_os}" + (f" (RG {ret_rg})" if ret_rg else "") + f" devolvida ao técnico por {user['full_name']}: {motivo}",
        details={
            "orderId": clean_oid,
            "osOrcamento": ret_os,
            "rg": ret_rg,
            "motivo": motivo,
            "targetUserId": updated_order.get("prioridadeTecnicoUserId"),
            "targetUsername": str(updated_order.get("prioridadeTecnicoUsername") or "").strip(),
            "targetName": str(current.get("aguardandoConferenciaPor") or updated_order.get("prioridadeTecnicoNome") or updated_order.get("tecnicoResponsavel") or "").strip(),
            "actorId": user["id"],
            "actorUsername": user.get("username", ""),
        },
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/return-to-tech")
async def return_oficina_order_to_tech_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_perm("return_os_to_tech")),
):
    return await _handle_return_to_tech_order("", payload, user)


@app.post("/api/oficina/orders/{oid}/return-to-tech")
async def return_oficina_order_to_tech(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_perm("return_os_to_tech")),
):
    return await _handle_return_to_tech_order(oid, payload, user)


@app.post("/api/oficina/orders/{oid}/request-reopen")
async def request_oficina_order_reopen(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "view_oficina"])),
):
    clean_oid = str(oid or "").strip()
    motivo = str((payload or {}).get("motivo") or "").strip()[:500]
    if not motivo:
        raise HTTPException(status_code=400, detail="Informe o motivo para solicitar a reabertura da OS.")
    conn = get_connection()
    existing = _load_workshop_order_row(conn, clean_oid)
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    current = json.loads(existing["data_json"])
    if str(user.get("role") or "").strip().upper() == "TECNICO" and bool(current.get("bloqueado")):
        conn.close()
        raise HTTPException(status_code=403, detail=get_technician_lock_reason_message(current))
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    next_ver = max(1, int(existing.get("version") or 1)) + 1
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "solicitacaoReabertura": True,
        "solicitacaoReaberturaPor": user["full_name"],
        "solicitacaoReaberturaEm": stamp,
        "solicitacaoReaberturaMotivo": motivo,
        "ultimoEnvioTecnicoEm": stamp,
        "ultimoEnvioTecnicoPor": user["full_name"],
        "ultimoEnvioTecnicoTipo": "SOLICITACAO_REABERTURA",
        "ultimoEnvioTecnicoResumo": motivo,
        **({"customTabId": "", "pinnedTabId": "tech_bench"} if not is_order_concluded_state(current) else {}),
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"Solicitação de reabertura por {user['full_name']}", "detail": f"Motivo: {motivo}"},
        ],
    }
    rg = str(updated_order.get("rg") or "").strip()
    os_label = str(updated_order.get("osOrcamento") or clean_oid)
    summary_text = f"{user['full_name']} solicitou reabertura da OS {os_label}" + (f" (RG {rg})" if rg else "") + f": {motivo}"
    conn.execute(
        "UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        (next_ver, json.dumps(updated_order), user["full_name"], now_iso, clean_oid),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    cur = conn.execute(
        "INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, 'REABERTURA', ?, ?, ?, ?, 0, ?)",
        (user["id"], user["full_name"], clean_oid, rg, summary_text, json.dumps({"orderId": clean_oid, "osOrcamento": os_label, "rg": rg, "motivo": motivo, "requestedAt": stamp}), now_iso),
    )
    tech_log_id = cur.lastrowid
    record_audit_log(conn, "OFICINA", "SOLICITACAO_REABERTURA", summary_text, user["full_name"], entity_rg=rg, entity_id=clean_oid, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina",
        "reopen_requested",
        clean_oid,
        user["full_name"],
        summary=summary_text,
        details={"orderId": clean_oid, "osOrcamento": os_label, "rg": rg, "motivo": motivo, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    await ws_manager.broadcast(
        "technician_activity",
        "reopen_requested",
        tech_log_id or clean_oid,
        user["full_name"],
        summary=summary_text,
        details={"orderId": clean_oid, "osOrcamento": os_label, "rg": rg, "motivo": motivo, "actionType": "REABERTURA", "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


async def _handle_dismiss_reopen_order(
    raw_oid: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(status_code=403, detail="Apenas o administrativo pode dispensar solicitação de reabertura.")
    body = payload if isinstance(payload, dict) else {}
    motivo = str(body.get("motivo") or "").strip()[:300]
    conn = get_connection()
    resolved = _resolve_or_seed_workshop_order_for_admin(conn, raw_oid, body, user["full_name"])
    if not resolved:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    clean_oid, current, next_ver = resolved
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "solicitacaoReabertura": False,
        "solicitacaoReaberturaPor": "",
        "solicitacaoReaberturaEm": "",
        "solicitacaoReaberturaMotivo": "",
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"Solicitação de reabertura dispensada por {user['full_name']}", "detail": motivo or "OS mantida no status atual"},
        ],
    }
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (clean_oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(conn, "OFICINA", "REABERTURA_DISPENSADA", f"Solicitação de reabertura da OS {updated_order.get('osOrcamento') or clean_oid} dispensada por {user['full_name']}", user["full_name"], entity_rg=str(updated_order.get("rg") or ""), entity_id=clean_oid, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "reopen_dismissed", clean_oid, user["full_name"])
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/dismiss-reopen")
async def dismiss_oficina_order_reopen_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["return_os_to_tech", "reopen_os", "edit_os", "conclude_os", "create_os"])),
):
    return await _handle_dismiss_reopen_order("", payload, user)


@app.post("/api/oficina/orders/{oid}/dismiss-reopen")
async def dismiss_oficina_order_reopen(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["return_os_to_tech", "reopen_os", "edit_os", "conclude_os", "create_os"])),
):
    return await _handle_dismiss_reopen_order(oid, payload, user)


@app.post("/api/oficina/orders/{oid}/notes")
async def add_oficina_order_note(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "return_os_to_tech"])),
):
    clean_oid = str(oid or "").strip()
    text = str((payload or {}).get("text") or "").strip()[:600]
    if not text:
        raise HTTPException(status_code=400, detail="Digite uma mensagem antes de enviar o recado.")
    conn = get_connection()
    existing = _load_workshop_order_row(conn, clean_oid)
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    current = json.loads(existing["data_json"])
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    next_ver = max(1, int(existing.get("version") or 1)) + 1
    is_tech = str(user.get("role") or "").upper() == "TECNICO"
    side = "TECH" if is_tech else "OFFICE"
    prev_notes = current.get("recados") if isinstance(current.get("recados"), list) else []
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    new_note = {
        "id": f"note-{int(time.time() * 1000)}-{secrets.token_hex(3)}",
        "at": stamp,
        "createdAtIso": now_iso,
        "authorName": user["full_name"],
        "authorRole": user.get("role", ""),
        "side": side,
        "text": text,
    }
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "recados": [*prev_notes, new_note],
        **({"recadosLidosTecnicoEm": now_iso} if side == "TECH" else {"recadosLidosEscritorioEm": now_iso}),
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"Recado ({'Técnico' if side == 'TECH' else 'Escritório'}) por {user['full_name']}", "detail": text},
        ],
    }
    conn.execute(
        "UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        (next_ver, json.dumps(updated_order), user["full_name"], now_iso, clean_oid),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(conn, "OFICINA", "OS_RECADO", f"Recado na OS {updated_order.get('osOrcamento') or updated_order.get('rg') or clean_oid}: {text[:120]}", user["full_name"], entity_rg=str(updated_order.get("rg") or ""), entity_id=clean_oid, user_id=user["id"])
    conn.commit()
    conn.close()
    note_rg = str(updated_order.get("rg") or "").strip()
    note_os = str(updated_order.get("osOrcamento") or clean_oid)
    await ws_manager.broadcast(
        "oficina",
        "note_added",
        clean_oid,
        user["full_name"],
        summary=f"Recado de {user['full_name']} na OS {note_os}" + (f" (RG {note_rg})" if note_rg else "") + f": {text[:100]}",
        details={"orderId": clean_oid, "osOrcamento": note_os, "rg": note_rg, "side": side, "text": text, "actorId": user["id"]},
    )
    return {"ok": True, "order": updated_order, "note": new_note, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/orders/{oid}/notes/read")
async def mark_oficina_order_notes_read(
    oid: str,
    user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "edit_os"])),
):
    clean_oid = str(oid or "").strip()
    conn = get_connection()
    existing = _load_workshop_order_row(conn, clean_oid)
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    current = json.loads(existing["data_json"])
    now_iso = datetime.now(timezone.utc).isoformat()
    is_tech = str(user.get("role") or "").upper() == "TECNICO"
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        **({"recadosLidosTecnicoEm": now_iso} if is_tech else {"recadosLidosEscritorioEm": now_iso}),
    }
    conn.execute(
        "UPDATE workshop_orders SET data_json = ?, updated_at = ? WHERE id = ?",
        (json.dumps(updated_order), now_iso, clean_oid),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    conn.commit()
    conn.close()
    return {"ok": True, "order": updated_order, "updatedAt": next_updated_at}


async def _handle_authorize_order(
    raw_oid: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(
            status_code=403,
            detail="Apenas o administrativo pode autorizar ou revogar a execução de uma OS.",
        )
    body = payload if isinstance(payload, dict) else {}
    authorized = body.get("authorized") is not False
    conn = get_connection()
    resolved = _resolve_or_seed_workshop_order_for_admin(conn, raw_oid, body, user["full_name"])
    if not resolved:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    clean_oid, current, next_ver = resolved
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    raw_tech = body.get("tecnicoResponsavel")
    next_tech = raw_tech.strip()[:120] if isinstance(raw_tech, str) else str(current.get("tecnicoResponsavel") or "")
    raw_prio_day = body.get("prioridadeDiaData")
    next_prio_day = raw_prio_day.strip()[:10] if isinstance(raw_prio_day, str) else str(current.get("prioridadeDiaData") or "")
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "autorizadoTecnico": authorized,
        "autorizadoPor": user["full_name"] if authorized else "",
        "autorizadoEm": stamp if authorized else "",
        "tecnicoResponsavel": next_tech,
        **({"prioridadeDiaData": next_prio_day} if "prioridadeDiaData" in body else {}),
        **(
            {
                "solicitacaoAbertura": False,
                "solicitacaoAberturaPor": "",
                "solicitacaoAberturaEm": "",
                "solicitacaoAberturaMotivo": "",
            }
            if authorized
            else {}
        ),
        "historico": [
            *prev_hist,
            {
                "at": stamp,
                "action": (
                    f"OS autorizada para execução técnica por {user['full_name']}"
                    if authorized
                    else f"Autorização técnica revogada por {user['full_name']}"
                ),
                "detail": f"Responsável: {next_tech}" if next_tech else "Fila geral autorizada",
            },
        ],
    }
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (clean_oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    rg_label = str(updated_order.get("rg") or "").strip()
    os_label = str(updated_order.get("osOrcamento") or "").strip()
    record_audit_log(
        conn,
        "OFICINA",
        "OS_AUTORIZADA_TECNICO" if authorized else "OS_AUTORIZACAO_REVOGADA",
        f"{'OS autorizada' if authorized else 'Autorização revogada'} na OS {os_label or rg_label or clean_oid} por {user['full_name']}",
        user["full_name"],
        entity_rg=rg_label,
        entity_id=clean_oid,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina",
        "order_authorized" if authorized else "order_unauthorized",
        clean_oid,
        user["full_name"],
        summary=f"{'OS liberada para execução' if authorized else 'Liberação removida'} por {user['full_name']}: "
        + (f"OS {os_label} · " if os_label else "")
        + f"RG {rg_label or '-'}",
        details={
            "orderId": clean_oid,
            "rg": rg_label,
            "osOrcamento": os_label,
            "authorized": authorized,
            "targetName": str(updated_order.get("tecnicoResponsavel") or "").strip(),
            "actorId": user["id"],
            "actorUsername": user.get("username", ""),
        },
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/authorize")
async def authorize_oficina_order_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "return_os_to_tech"])),
):
    return await _handle_authorize_order("", payload, user)


@app.post("/api/oficina/orders/{oid}/authorize")
async def authorize_oficina_order(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "return_os_to_tech"])),
):
    return await _handle_authorize_order(oid, payload, user)


async def _handle_request_open_order(
    raw_param_id: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    body = payload if isinstance(payload, dict) else {}
    stock_eq = body.get("stockEquipment") if isinstance(body.get("stockEquipment"), dict) else None
    raw_body_id = str(body.get("orderId") or "").strip()[:120]
    candidate_id = str(raw_param_id or "").strip()[:120] or raw_body_id
    clean_rg = str(body.get("rg") or (stock_eq or {}).get("rg") or "").strip()[:60]
    motivo = str(body.get("motivo") or "").strip()[:400]
    conn = get_connection()

    existing = (
        _load_workshop_order_row(conn, candidate_id)
        if candidate_id and not candidate_id.startswith("stock-virtual-")
        else None
    )
    if not existing and clean_rg:
        existing = _find_open_workshop_order_row_by_rg(conn, clean_rg)

    if existing:
        oid = str(existing["id"])
        current = json.loads(existing["data_json"])
        next_ver = max(1, int(existing.get("version") or 1)) + 1
        if (
            is_order_authorized_for_technician_state(current)
            and not bool(current.get("bloqueado"))
            and not bool(current.get("solicitacaoAbertura"))
        ):
            conn.close()
            raise HTTPException(status_code=400, detail="Esta OS já está liberada para execução técnica.")
    elif clean_rg or stock_eq is not None:
        current = _build_initial_workshop_order_from_stock(
            conn,
            clean_rg,
            stock_eq,
            authorized=False,
            default_situation="AGUARDANDO LIBERAÇÃO ADM",
            default_status="ABERTA / ENTRADA",
        )
        oid = str(current["id"])
        next_ver = 1
    else:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada para solicitar liberação.")

    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    updated_order: Dict[str, Any] = {
        **current,
        "id": oid,
        "version": next_ver,
        "autorizadoTecnico": False if bool(current.get("bloqueado")) else bool(current.get("autorizadoTecnico") if current.get("autorizadoTecnico") is not None else False),
        "solicitacaoAbertura": True,
        "solicitacaoAberturaPor": user["full_name"],
        "solicitacaoAberturaEm": stamp,
        "solicitacaoAberturaMotivo": motivo or "Solicitação de liberação pelo técnico",
        "solicitacaoAberturaRecusadaEm": "",
        "solicitacaoAberturaRecusadaPor": "",
        "solicitacaoAberturaRecusadaMotivo": "",
        "ultimoEnvioTecnicoEm": stamp,
        "ultimoEnvioTecnicoPor": user["full_name"],
        "ultimoEnvioTecnicoTipo": "SOLICITACAO_ABERTURA",
        "ultimoEnvioTecnicoResumo": motivo or "Solicitação de liberação pelo técnico",
        "customTabId": "",
        "pinnedTabId": "tech_bench",
        "historico": [
            *prev_hist,
            {
                "at": stamp,
                "action": f"Pedido de liberação enviado por {user['full_name']}",
                "detail": motivo or "Técnico pediu liberação da OS para iniciar atendimento",
            },
        ],
    }
    rg_label = str(updated_order.get("rg") or clean_rg or "").strip()
    os_label = str(updated_order.get("osOrcamento") or "").strip()
    open_summary = (
        f"{user['full_name']} pediu liberação "
        + (f"da OS {os_label}" if os_label else "da OS")
        + (f" (RG {rg_label})" if rg_label else "")
        + (f": {motivo[:120]}" if motivo else "")
    )
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    cur = conn.execute(
        "INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, 'SOLICITACAO_LIBERACAO', ?, ?, ?, ?, 0, ?)",
        (user["id"], user["full_name"], oid, rg_label, open_summary, json.dumps({"orderId": oid, "osOrcamento": os_label, "rg": rg_label, "motivo": motivo}), now_iso),
    )
    tech_log_id = cur.lastrowid
    record_audit_log(
        conn,
        "OFICINA",
        "OS_SOLICITACAO_ABERTURA",
        open_summary,
        user["full_name"],
        entity_rg=rg_label,
        entity_id=oid,
        details={"motivo": motivo},
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina",
        "open_requested",
        oid,
        user["full_name"],
        summary=open_summary,
        details={"orderId": oid, "rg": rg_label, "osOrcamento": os_label, "motivo": motivo, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    await ws_manager.broadcast(
        "technician_activity",
        "open_requested",
        tech_log_id or oid,
        user["full_name"],
        summary=open_summary,
        details={"orderId": oid, "rg": rg_label, "osOrcamento": os_label, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/request-open")
async def request_open_oficina_order_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "edit_os"])),
):
    return await _handle_request_open_order("", payload, user)


@app.post("/api/oficina/orders/{oid}/request-open")
async def request_open_oficina_order(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "edit_os"])),
):
    return await _handle_request_open_order(oid, payload, user)


async def _handle_respond_open_request(
    raw_oid: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(
            status_code=403,
            detail="Apenas o administrativo pode aprovar ou recusar pedidos de liberação.",
        )
    body = payload if isinstance(payload, dict) else {}
    approve = bool(body.get("approve"))
    motivo = str(body.get("motivo") or "").strip()[:400]
    assign_requester = bool(body.get("assignRequester"))
    conn = get_connection()
    resolved = _resolve_or_seed_workshop_order_for_admin(conn, raw_oid, body, user["full_name"])
    if not resolved:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    clean_oid, current, next_ver = resolved
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    prev_notes = current.get("recados") if isinstance(current.get("recados"), list) else []
    requester = str(current.get("solicitacaoAberturaPor") or "").strip()
    final_reason = motivo or ("OS liberada pelo administrativo" if approve else "Pedido recusado pelo administrativo")
    office_note = {
        "id": f"note-open-{int(time.time() * 1000)}-{secrets.token_hex(3)}",
        "at": stamp,
        "createdAtIso": now_iso,
        "authorName": user["full_name"],
        "authorRole": user.get("role", ""),
        "side": "OFFICE",
        "text": f"[LIBERAÇÃO APROVADA] {final_reason}" if approve else f"[LIBERAÇÃO RECUSADA] {final_reason}",
    }
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "solicitacaoAbertura": False,
        "solicitacaoAberturaPor": "",
        "solicitacaoAberturaEm": "",
        "solicitacaoAberturaMotivo": "",
        "recados": [*prev_notes, office_note],
        "recadosLidosEscritorioEm": now_iso,
        **(
            {
                "autorizadoTecnico": True,
                "autorizadoPor": user["full_name"],
                "autorizadoEm": stamp,
                "bloqueado": False,
                "bloqueadoMotivo": "",
                "solicitacaoAberturaRecusadaEm": "",
                "solicitacaoAberturaRecusadaPor": "",
                "solicitacaoAberturaRecusadaMotivo": "",
                **({"tecnicoResponsavel": requester} if (assign_requester and requester) else {}),
            }
            if approve
            else {
                "solicitacaoAberturaRecusadaEm": stamp,
                "solicitacaoAberturaRecusadaPor": user["full_name"],
                "solicitacaoAberturaRecusadaMotivo": final_reason,
            }
        ),
        "historico": [
            *prev_hist,
            {
                "at": stamp,
                "action": (
                    f"Pedido de liberação aprovado por {user['full_name']}"
                    if approve
                    else f"Pedido de liberação recusado por {user['full_name']}"
                ),
                "detail": (
                    f"OS liberada para execução técnica{f' (solicitante: {requester})' if requester else ''}{f' — {motivo}' if motivo else ''}"
                    if approve
                    else final_reason
                ),
            },
        ],
    }
    rg_label = str(updated_order.get("rg") or "").strip()
    os_label = str(updated_order.get("osOrcamento") or "").strip()
    target_name = requester or str(updated_order.get("tecnicoResponsavel") or "").strip()
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (clean_oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(
        conn,
        "OFICINA",
        "OS_ABERTURA_APROVADA" if approve else "OS_ABERTURA_RECUSADA",
        f"Pedido de liberação {'aprovado' if approve else 'recusado'} na OS {os_label or rg_label or clean_oid} por {user['full_name']}",
        user["full_name"],
        entity_rg=rg_label,
        entity_id=clean_oid,
        details={"motivo": final_reason, "requester": requester},
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina",
        "open_approved" if approve else "open_refused",
        clean_oid,
        user["full_name"],
        summary=(
            f"{user['full_name']} aprovou e liberou {f'a OS {os_label}' if os_label else 'a OS'}{f' (RG {rg_label})' if rg_label else ''} para execução"
            if approve
            else f"{user['full_name']} recusou a liberação {f'da OS {os_label}' if os_label else 'da OS'}{f' (RG {rg_label})' if rg_label else ''}: {final_reason}"
        ),
        details={
            "orderId": clean_oid,
            "rg": rg_label,
            "osOrcamento": os_label,
            "approve": approve,
            "motivo": final_reason,
            "targetName": target_name,
            "actorId": user["id"],
            "actorUsername": user.get("username", ""),
        },
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/respond-open-request")
async def respond_oficina_open_request_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "return_os_to_tech"])),
):
    return await _handle_respond_open_request("", payload, user)


@app.post("/api/oficina/orders/{oid}/respond-open-request")
async def respond_oficina_open_request(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "return_os_to_tech"])),
):
    return await _handle_respond_open_request(oid, payload, user)


async def _handle_return_to_adm_order(
    raw_param_id: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    body = payload if isinstance(payload, dict) else {}
    stock_eq = body.get("stockEquipment") if isinstance(body.get("stockEquipment"), dict) else None
    raw_body_id = str(body.get("orderId") or "").strip()[:120]
    candidate_id = str(raw_param_id or "").strip()[:120] or raw_body_id
    clean_rg = str(body.get("rg") or (stock_eq or {}).get("rg") or "").strip()[:60]
    motivo = str(body.get("motivo") or "").strip()[:600]
    if not motivo:
        raise HTTPException(status_code=400, detail="Informe o motivo, dúvida ou problema para devolver a OS ao ADM.")

    conn = get_connection()
    existing = (
        _load_workshop_order_row(conn, candidate_id)
        if candidate_id and not candidate_id.startswith("stock-virtual-")
        else None
    )
    if not existing and clean_rg:
        existing = _find_open_workshop_order_row_by_rg(conn, clean_rg)

    if existing:
        oid = str(existing["id"])
        current = json.loads(existing["data_json"])
        next_ver = max(1, int(existing.get("version") or 1)) + 1
    elif clean_rg or stock_eq is not None:
        current = _build_initial_workshop_order_from_stock(
            conn,
            clean_rg,
            stock_eq,
            authorized=False,
            default_situation="PENDENTE",
            default_status="ABERTA / ENTRADA",
        )
        oid = str(current["id"])
        next_ver = 1
    else:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")

    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    prev_notes = current.get("recados") if isinstance(current.get("recados"), list) else []
    return_note = {
        "id": f"note-ret-{int(time.time() * 1000)}-{secrets.token_hex(3)}",
        "at": stamp,
        "createdAtIso": now_iso,
        "authorName": user["full_name"],
        "authorRole": user.get("role", ""),
        "side": "TECH",
        "text": f"[DEVOLVIDA AO ADM] {motivo}",
    }
    updated_order: Dict[str, Any] = {
        **current,
        "id": oid,
        "version": next_ver,
        "devolvidoAoAdm": True,
        "devolvidoAoAdmMotivo": motivo,
        "devolvidoAoAdmPor": user["full_name"],
        "devolvidoAoAdmEm": stamp,
        "devolvidoAoAdmResolvidoEm": "",
        "devolvidoAoAdmResolvidoPor": "",
        "devolvidoAoAdmResposta": "",
        "ultimoEnvioTecnicoEm": stamp,
        "ultimoEnvioTecnicoPor": user["full_name"],
        "ultimoEnvioTecnicoTipo": "DEVOLVIDA_ADM",
        "ultimoEnvioTecnicoResumo": motivo,
        "customTabId": "",
        "pinnedTabId": "tech_bench",
        "recados": [*prev_notes, return_note],
        "recadosLidosTecnicoEm": now_iso,
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"OS devolvida ao ADM por {user['full_name']}", "detail": motivo},
        ],
    }
    rg_label = str(updated_order.get("rg") or clean_rg or "").strip()
    os_label = str(updated_order.get("osOrcamento") or "").strip()
    return_summary = (
        f"{user['full_name']} devolveu "
        + (f"a OS {os_label}" if os_label else "a OS")
        + (f" (RG {rg_label})" if rg_label else "")
        + f" ao ADM: {motivo[:120]}"
    )
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    cur = conn.execute(
        "INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, 'DEVOLVIDA_ADM', ?, ?, ?, ?, 0, ?)",
        (user["id"], user["full_name"], oid, rg_label, return_summary, json.dumps({"orderId": oid, "osOrcamento": os_label, "rg": rg_label, "motivo": motivo}), now_iso),
    )
    tech_log_id = cur.lastrowid
    record_audit_log(
        conn,
        "OFICINA",
        "OS_DEVOLVIDA_ADM",
        return_summary,
        user["full_name"],
        entity_rg=rg_label,
        entity_id=oid,
        details={"motivo": motivo},
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina",
        "returned_to_adm",
        oid,
        user["full_name"],
        summary=return_summary,
        details={"orderId": oid, "rg": rg_label, "osOrcamento": os_label, "motivo": motivo, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    await ws_manager.broadcast(
        "technician_activity",
        "returned_to_adm",
        tech_log_id or oid,
        user["full_name"],
        summary=return_summary,
        details={"orderId": oid, "rg": rg_label, "osOrcamento": os_label, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/return-to-adm")
async def return_to_adm_oficina_order_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "edit_os"])),
):
    return await _handle_return_to_adm_order("", payload, user)


@app.post("/api/oficina/orders/{oid}/return-to-adm")
async def return_to_adm_oficina_order(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "edit_os"])),
):
    return await _handle_return_to_adm_order(oid, payload, user)


async def _handle_resolve_return_to_adm(
    raw_oid: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(
            status_code=403,
            detail="Apenas o administrativo pode responder e encerrar a devolução.",
        )
    body = payload if isinstance(payload, dict) else {}
    resposta = str(body.get("resposta") or "").strip()[:500]
    conn = get_connection()
    resolved = _resolve_or_seed_workshop_order_for_admin(conn, raw_oid, body, user["full_name"])
    if not resolved:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    clean_oid, current, next_ver = resolved
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    prev_notes = current.get("recados") if isinstance(current.get("recados"), list) else []
    prev_devolvido_por = str(current.get("devolvidoAoAdmPor") or "").strip()
    final_resposta = resposta or "Pendência analisada e liberada pelo administrativo."
    office_note = {
        "id": f"note-adm-{int(time.time() * 1000)}-{secrets.token_hex(3)}",
        "at": stamp,
        "createdAtIso": now_iso,
        "authorName": user["full_name"],
        "authorRole": user.get("role", ""),
        "side": "OFFICE",
        "text": f"[RETORNO ADM] {final_resposta}",
    }
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "devolvidoAoAdm": False,
        "devolvidoAoAdmResolvidoEm": stamp,
        "devolvidoAoAdmResolvidoPor": user["full_name"],
        "devolvidoAoAdmResposta": final_resposta,
        "recados": [*prev_notes, office_note],
        "recadosLidosEscritorioEm": now_iso,
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"Devolução respondida pelo ADM ({user['full_name']})", "detail": final_resposta},
        ],
    }
    rg_label = str(updated_order.get("rg") or "").strip()
    os_label = str(updated_order.get("osOrcamento") or "").strip()
    target_name = prev_devolvido_por or str(updated_order.get("tecnicoResponsavel") or "").strip()
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (clean_oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(
        conn,
        "OFICINA",
        "OS_DEVOLUCAO_RESOLVIDA",
        f"Devolução da OS {os_label or rg_label or clean_oid} respondida por {user['full_name']}",
        user["full_name"],
        entity_rg=rg_label,
        entity_id=clean_oid,
        details={"resposta": final_resposta},
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina",
        "return_resolved",
        clean_oid,
        user["full_name"],
        summary=f"{user['full_name']} respondeu sua devolução {f'na OS {os_label}' if os_label else ''}{f' (RG {rg_label})' if rg_label else ''}: {final_resposta[:120]}",
        details={"orderId": clean_oid, "rg": rg_label, "osOrcamento": os_label, "resposta": final_resposta, "targetName": target_name, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/resolve-return")
async def resolve_oficina_order_return_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "return_os_to_tech"])),
):
    return await _handle_resolve_return_to_adm("", payload, user)


@app.post("/api/oficina/orders/{oid}/resolve-return")
async def resolve_oficina_order_return(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "return_os_to_tech"])),
):
    return await _handle_resolve_return_to_adm(oid, payload, user)


async def _handle_part_swap_decision(
    raw_oid: str,
    payload: Dict[str, Any],
    user: Dict[str, Any],
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(
            status_code=403,
            detail="Apenas o administrativo pode aprovar ou recusar Troca de Peça.",
        )
    body = payload if isinstance(payload, dict) else {}
    approve = body.get("approve") is not False
    raw_note = str(body.get("note") or body.get("motivo") or "").strip()[:400]
    conn = get_connection()
    resolved = _resolve_or_seed_workshop_order_for_admin(conn, raw_oid, body, user["full_name"])
    if not resolved:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    clean_oid, current, next_ver = resolved
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    prev_notes = current.get("recados") if isinstance(current.get("recados"), list) else []
    final_note = (
        raw_note or "Troca de peça aprovada pelo ADM — serviço liberado para continuidade."
        if approve
        else raw_note or "Troca de peça recusada pelo ADM — revisar parecer técnico ou peças."
    )
    office_note = {
        "id": f"note-troca-{int(time.time() * 1000)}-{secrets.token_hex(3)}",
        "at": stamp,
        "createdAtIso": now_iso,
        "authorName": user["full_name"],
        "authorRole": user.get("role", ""),
        "side": "OFFICE",
        "text": f"[TROCA DE PEÇA APROVADA] {final_note}" if approve else f"[TROCA DE PEÇA RECUSADA] {final_note}",
    }
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "trocaPecaAprovacaoStatus": "APROVADO" if approve else "RECUSADO",
        **(
            {
                "trocaPecaAprovadoPor": user["full_name"],
                "trocaPecaAprovadoEm": stamp,
                "trocaPecaRecusadoPor": "",
                "trocaPecaRecusadoEm": "",
                "trocaPecaRecusadoMotivo": "",
                "autorizadoTecnico": True,
                "autorizadoPor": str(current.get("autorizadoPor") or user["full_name"]),
                "autorizadoEm": str(current.get("autorizadoEm") or stamp),
            }
            if approve
            else {
                "trocaPecaAprovadoPor": "",
                "trocaPecaAprovadoEm": "",
                "trocaPecaRecusadoPor": user["full_name"],
                "trocaPecaRecusadoEm": stamp,
                "trocaPecaRecusadoMotivo": final_note,
            }
        ),
        "recados": [*prev_notes, office_note],
        "recadosLidosEscritorioEm": now_iso,
        "historico": [
            *prev_hist,
            {
                "at": stamp,
                "action": (
                    f"Troca de Peça aprovada pelo ADM ({user['full_name']})"
                    if approve
                    else f"Troca de Peça recusada pelo ADM ({user['full_name']})"
                ),
                "detail": final_note,
            },
        ],
    }
    rg_label = str(updated_order.get("rg") or "").strip()
    os_label = str(updated_order.get("osOrcamento") or "").strip()
    target_name = str(current.get("trocaPecaAprovacaoSolicitadaPor") or "").strip() or str(updated_order.get("tecnicoResponsavel") or "").strip()
    conn.execute(
        """
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (clean_oid, next_ver, json.dumps(updated_order), user["full_name"], now_iso),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(
        conn,
        "OFICINA",
        "OS_TROCA_PECA_APROVADA" if approve else "OS_TROCA_PECA_RECUSADA",
        f"Troca de Peça {'aprovada' if approve else 'recusada'} na OS {os_label or rg_label or clean_oid} por {user['full_name']}",
        user["full_name"],
        entity_rg=rg_label,
        entity_id=clean_oid,
        details={"approve": approve, "note": final_note},
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina",
        "troca_peca_approved" if approve else "troca_peca_refused",
        clean_oid,
        user["full_name"],
        summary=(
            f"Troca de Peça aprovada por {user['full_name']} {f'na OS {os_label}' if os_label else ''}{f' (RG {rg_label})' if rg_label else ''}"
            if approve
            else f"Troca de Peça recusada por {user['full_name']} {f'na OS {os_label}' if os_label else ''}{f' (RG {rg_label})' if rg_label else ''}: {final_note}"
        ),
        details={"orderId": clean_oid, "rg": rg_label, "osOrcamento": os_label, "approve": approve, "note": final_note, "motivo": final_note, "targetName": target_name, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/approve-part-swap")
async def approve_oficina_part_swap_flat(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "return_os_to_tech"])),
):
    return await _handle_part_swap_decision("", payload, user)


@app.post("/api/oficina/orders/{oid}/approve-part-swap")
async def approve_oficina_part_swap(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os", "return_os_to_tech"])),
):
    return await _handle_part_swap_decision(oid, payload, user)


@app.post("/api/oficina/orders/batch-stage")
async def batch_update_oficina_stage(
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "conclude_os"])),
):
    body = payload if isinstance(payload, dict) else {}
    raw_ids = body.get("orderIds") if isinstance(body.get("orderIds"), list) else []
    order_ids = [str(i or "").strip() for i in raw_ids if str(i or "").strip()]
    stage_raw = str(body.get("stage") or "").strip().upper()
    stage_labels = {
        "AVALIACAO": "Avaliação",
        "REPARO": "Reparo",
        "HIGIENIZACAO": "Higienização",
        "TESTE": "Teste",
        "EMBALAGEM": "Embalagem",
    }
    if not order_ids:
        raise HTTPException(status_code=400, detail="Selecione ao menos uma OS para atualizar a etapa.")
    if stage_raw not in stage_labels:
        raise HTTPException(status_code=400, detail="Etapa operacional inválida.")

    is_tech = str(user.get("role") or "").strip().upper() == "TECNICO"
    conn = get_connection()
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    updated_orders: List[Dict[str, Any]] = []
    skipped: List[Dict[str, str]] = []
    next_updated_at = int(datetime.now(timezone.utc).timestamp() * 1000)

    for oid in order_ids:
        existing = _load_workshop_order_row(conn, oid)
        if not existing:
            skipped.append({"id": oid, "reason": "OS não encontrada"})
            continue
        current = json.loads(existing["data_json"])
        if is_tech and is_order_locked_for_technician_state(current):
            skipped.append({"id": oid, "reason": get_technician_lock_reason_message(current)})
            continue
        next_ver = max(1, int(existing.get("version") or 1)) + 1
        prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
        next_order: Dict[str, Any] = {
            **current,
            "id": oid,
            "version": next_ver,
            "etapaOperacional": stage_raw,
            **({"tecnicoResponsavel": user["full_name"]} if (is_tech and not str(current.get("tecnicoResponsavel") or "").strip()) else {}),
            "historico": [
                *prev_hist,
                {
                    "at": stamp,
                    "action": f"Etapa alterada para {stage_labels[stage_raw]} por {user['full_name']}",
                    "detail": f"Atualização em lote ({len(order_ids)} OS)" if len(order_ids) > 1 else "Atualização individual",
                },
            ],
        }
        conn.execute(
            "UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
            (next_ver, json.dumps(next_order), user["full_name"], now_iso, oid),
        )
        updated_orders.append(next_order)
        record_audit_log(
            conn,
            "OFICINA",
            "OS_ETAPA_ATUALIZADA",
            f"Etapa da OS {next_order.get('osOrcamento') or next_order.get('rg') or oid} alterada para {stage_labels[stage_raw]} por {user['full_name']}",
            user["full_name"],
            entity_rg=str(next_order.get("rg") or ""),
            entity_id=oid,
            user_id=user["id"],
        )

    if updated_orders:
        next_updated_at = _sync_workshop_orders_mirror(conn)
    conn.commit()
    conn.close()
    if updated_orders:
        await ws_manager.broadcast("oficina", "batch_stage_updated", ",".join(str(o["id"]) for o in updated_orders), user["full_name"])
    return {"ok": True, "orders": updated_orders, "skipped": skipped, "updatedAt": next_updated_at}


@app.post("/api/oficina/orders/{oid}/start-bench")
async def start_oficina_order_bench(
    oid: str,
    user: Dict[str, Any] = Depends(require_perm("edit_os")),
):
    clean_oid = str(oid or "").strip()
    conn = get_connection()
    existing = _load_workshop_order_row(conn, clean_oid)
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    current = json.loads(existing["data_json"])
    if str(user.get("role") or "").strip().upper() == "TECNICO" and is_order_locked_for_technician_state(current):
        conn.close()
        raise HTTPException(
            status_code=403,
            detail=get_technician_lock_reason_message(current),
        )
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    next_ver = int(existing["version"]) + 1
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "concluidoManual": False,
        "motivoParada": "",
        "motivoParadaDetalhe": "",
        "motivoParadaPecaNome": "",
        "customTabId": "",
        "pinnedTabId": "tech_bench",
        "conferido": False,
        "conferidoEm": "",
        "conferidoPor": "",
        "aguardandoConferenciaPor": "",
        "aguardandoConferenciaEm": "",
        "aguardandoConferenciaObs": "",
        "aguardandoConferenciaOrigem": "",
        "bancadaIniciadaEm": stamp,
        "bancadaIniciadaPor": user["full_name"],
        "tecnicoResponsavel": user["full_name"],
        "ultimoEnvioTecnicoEm": stamp,
        "ultimoEnvioTecnicoPor": user["full_name"],
        "ultimoEnvioTecnicoTipo": "INICIO_BANCADA",
        "ultimoEnvioTecnicoResumo": "Equipamento em atendimento na bancada",
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"Bancada iniciada por {user['full_name']}", "detail": "Equipamento em atendimento na bancada"},
        ],
    }
    conn.execute(
        "UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        (next_ver, json.dumps(updated_order), user["full_name"], now_iso, clean_oid),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(conn, "OFICINA", "OS_BANCADA_INICIADA", f"Bancada iniciada na OS {updated_order.get('osOrcamento') or updated_order.get('rg') or clean_oid} por {user['full_name']}", user["full_name"], entity_rg=str(updated_order.get("rg") or ""), entity_id=clean_oid, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina",
        "start_bench",
        clean_oid,
        user["full_name"],
        summary=f"{user['full_name']} iniciou bancada na OS {updated_order.get('osOrcamento') or updated_order.get('rg') or clean_oid}",
        details={"orderId": clean_oid, "rg": str(updated_order.get("rg") or ""), "actorId": user["id"]},
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at}


@app.post("/api/oficina/orders/{oid}/release-part")
async def release_oficina_order_part(
    oid: str,
    payload: Dict[str, Any] = Body(default={}),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "edit_parts", "manage_parts"])),
):
    clean_oid = str(oid or "").strip()
    body = payload or {}
    conn = get_connection()
    existing = _load_workshop_order_row(conn, clean_oid)
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="OS não encontrada.")
    current = json.loads(existing["data_json"])
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    next_ver = max(1, int(existing.get("version") or 1)) + 1
    part_name = str(body.get("partName") or "").strip() or str(current.get("motivoParadaPecaNome") or "").strip() or "Peça separada"
    note_text = str(body.get("note") or "").strip() or f"Peça chegou e está separada p/ reparo: {part_name}"
    prev_notes = current.get("recados") if isinstance(current.get("recados"), list) else []
    prev_hist = current.get("historico") if isinstance(current.get("historico"), list) else []
    new_note = {
        "id": f"note-{int(time.time() * 1000)}-{secrets.token_hex(3)}",
        "at": stamp,
        "createdAtIso": now_iso,
        "authorName": user["full_name"],
        "authorRole": user.get("role", ""),
        "side": "OFFICE",
        "text": note_text,
    }
    updated_order: Dict[str, Any] = {
        **current,
        "id": clean_oid,
        "version": next_ver,
        "concluidoManual": False,
        "motivoParada": "",
        "motivoParadaDetalhe": "",
        "motivoParadaPecaNome": "",
        "customTabId": "",
        "pinnedTabId": "tech_bench",
        "pecaLiberadaEm": stamp,
        "pecaLiberadaPor": user["full_name"],
        "pecaLiberadaNome": part_name,
        "recados": [*prev_notes, new_note],
        "recadosLidosEscritorioEm": now_iso,
        "historico": [
            *prev_hist,
            {"at": stamp, "action": f"Peça liberada por {user['full_name']}", "detail": f"{part_name} · OS destravada para reparo"},
        ],
    }
    conn.execute(
        "UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        (next_ver, json.dumps(updated_order), user["full_name"], now_iso, clean_oid),
    )
    resolved_count = 0
    if body.get("resolvePartRequests", True) is not False:
        rg_clean = str(updated_order.get("rg") or "").strip()
        cur_req = conn.execute(
            """
            UPDATE workshop_part_requests
            SET status = 'ATENDIDO', resolved_by = ?, resolved_at = ?
            WHERE status = 'PENDENTE' AND (os_id = ? OR (? <> '' AND UPPER(TRIM(rg)) = UPPER(?)))
            """,
            (user["full_name"], stamp, clean_oid, rg_clean, rg_clean),
        )
        resolved_count = int(cur_req.rowcount or 0)
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(conn, "OFICINA", "OS_PECA_LIBERADA", f'Peça "{part_name}" liberada na OS {updated_order.get("osOrcamento") or updated_order.get("rg") or clean_oid} por {user["full_name"]}', user["full_name"], entity_rg=str(updated_order.get("rg") or ""), entity_id=clean_oid, user_id=user["id"])
    conn.commit()
    conn.close()
    rel_rg = str(updated_order.get("rg") or "").strip()
    rel_os = str(updated_order.get("osOrcamento") or clean_oid)
    await ws_manager.broadcast(
        "oficina",
        "part_released",
        clean_oid,
        user["full_name"],
        summary=f'Peça "{part_name}" separada p/ OS {rel_os}' + (f" (RG {rel_rg})" if rel_rg else ""),
        details={"orderId": clean_oid, "osOrcamento": rel_os, "rg": rel_rg, "partName": part_name, "targetName": str(updated_order.get("tecnicoResponsavel") or updated_order.get("prioridadeTecnicoNome") or "").strip(), "actorId": user["id"]},
    )
    return {"ok": True, "order": updated_order, "version": next_ver, "updatedAt": next_updated_at, "resolvedRequestsCount": resolved_count}


# === ETAPA 7: PEÇAS DA OFICINA ===
def _norm_addr_seg(val: Any, prefix: str) -> str:
    raw = str(val or "").strip().upper()
    if not raw:
        return ""
    if raw.isdigit():
        return f"{prefix}{raw.zfill(2)}"
    return raw


def _build_part_address(shelf_raw: Any, rack_raw: Any, box_raw: Any, addr_raw: Any) -> Dict[str, str]:
    shelf = _norm_addr_seg(shelf_raw, "E")
    rack = _norm_addr_seg(rack_raw, "P")
    box = _norm_addr_seg(box_raw, "C")
    raw_addr = str(addr_raw or "").strip().upper()
    if not shelf and not rack and not box and raw_addr:
        segs = [s.strip() for s in raw_addr.split("-") if s.strip()]
        shelf = _norm_addr_seg(segs[0], "E") if len(segs) > 0 else ""
        rack = _norm_addr_seg(segs[1], "P") if len(segs) > 1 else ""
        box = _norm_addr_seg(segs[2], "C") if len(segs) > 2 else ""
    address_code = "-".join([s for s in (shelf, rack, box) if s]) or raw_addr
    return {"shelf": shelf, "rack_level": rack, "box": box, "address_code": address_code}


def _normalize_part_reference_type(val: Any) -> str:
    clean = re.sub(r"\s+", " ", str(val or "").strip()).upper()[:60]
    if not clean:
        return ""
    if clean == "AMBEV":
        return "AMB"
    return clean


def _get_part_reference_group(val: Any) -> str:
    clean = _normalize_part_reference_type(val)
    if not clean:
        return ""
    if clean.startswith("OAMB") or re.search(r"\bOAMB", clean):
        return "OAMB"
    if clean.startswith("AMB") or re.search(r"\bAMB", clean):
        return "AMB"
    return ""


def _map_workshop_part(r: Any) -> Dict[str, Any]:
    d = dict(r)
    photo_path = str(d.get("photo_path") or "")
    pid = int(d["id"])
    return {
        "id": pid,
        "code": str(d.get("code") or ""),
        "name": str(d.get("name") or ""),
        "compatible_models": str(d.get("compatible_models") or ""),
        "quantity": int(d.get("quantity") or 0),
        "min_stock": int(d.get("min_stock") if d.get("min_stock") is not None else 1),
        "shelf": str(d.get("shelf") or ""),
        "rack_level": str(d.get("rack_level") or ""),
        "box": str(d.get("box") or ""),
        "address_code": str(d.get("address_code") or ""),
        "origin_type": str(d.get("origin_type") or "NOVA"),
        "origin_rg": str(d.get("origin_rg") or ""),
        "reference_type": _normalize_part_reference_type(d.get("reference_type")),
        "invoice_number": str(d.get("invoice_number") or ""),
        "entry_date": str(d.get("entry_date") or ""),
        "supplier": str(d.get("supplier") or ""),
        "unit": str(d.get("unit") or "UN") or "UN",
        "to_identify": bool(d.get("to_identify")),
        "has_photo": bool(photo_path),
        "photo_url": f"/api/oficina/parts/{pid}/photo?v={urllib.parse.quote(str(d.get('updated_at') or '1'))}" if photo_path else "",
        "notes": str(d.get("notes") or ""),
        "created_by": str(d.get("created_by") or ""),
        "updated_by": str(d.get("updated_by") or ""),
        "created_at": str(d.get("created_at") or ""),
        "updated_at": str(d.get("updated_at") or ""),
    }


@app.get("/api/oficina/parts")
def list_workshop_parts(
    search: str = "",
    shelf: str = "",
    origin_type: str = "",
    reference_type: str = "",
    to_identify: str = "",
    low_stock: str = "",
    _user: Dict[str, Any] = Depends(require_any_perm(["view_parts", "view_oficina", "manage_parts"])),
):
    conn = get_connection()
    where: List[str] = []
    params: List[Any] = []
    if search.strip():
        q = f"%{search.strip()}%"
        where.append(
            "(NORM_PT(name) LIKE NORM_PT(?) OR NORM_PT(code) LIKE NORM_PT(?) OR NORM_PT(compatible_models) LIKE NORM_PT(?) OR NORM_PT(origin_rg) LIKE NORM_PT(?) OR NORM_PT(address_code) LIKE NORM_PT(?) OR NORM_PT(invoice_number) LIKE NORM_PT(?) OR NORM_PT(supplier) LIKE NORM_PT(?) OR NORM_PT(reference_type) LIKE NORM_PT(?))"
        )
        params.extend([q, q, q, q, q, q, q, q])
    if shelf.strip() and shelf.strip().upper() != "TODAS":
        where.append("UPPER(shelf) = ?")
        params.append(shelf.strip().upper())
    if origin_type.strip() and origin_type.strip().upper() != "TODAS":
        where.append("UPPER(origin_type) = ?")
        params.append(origin_type.strip().upper())
    ref_filter = reference_type.strip().upper()
    if ref_filter == "OAMB":
        where.append("UPPER(TRIM(COALESCE(reference_type, ''))) LIKE 'OAMB%'")
    elif ref_filter == "AMB":
        where.append("(UPPER(TRIM(COALESCE(reference_type, ''))) LIKE 'AMB%' AND UPPER(TRIM(COALESCE(reference_type, ''))) NOT LIKE 'OAMB%')")
    elif ref_filter == "SEM_REF":
        where.append("TRIM(COALESCE(reference_type, '')) = ''")
    if to_identify.strip() in ("1", "true"):
        where.append("to_identify = 1")
    elif to_identify.strip() in ("0", "false"):
        where.append("to_identify = 0")
    if low_stock.strip() in ("1", "true"):
        where.append("to_identify = 0 AND quantity <= min_stock")
    where_sql = f"WHERE {' AND '.join(where)}" if where else ""
    rows = conn.execute(f"SELECT * FROM workshop_parts {where_sql} ORDER BY to_identify DESC, address_code ASC, name ASC", params).fetchall()
    all_rows = conn.execute("SELECT shelf, quantity, min_stock, to_identify, reference_type FROM workshop_parts").fetchall()
    shelves = sorted({str(r["shelf"]).upper() for r in all_rows if r["shelf"]})
    total_units = sum(int(r["quantity"] or 0) for r in all_rows)
    to_identify_cnt = sum(1 for r in all_rows if r["to_identify"])
    low_cnt = sum(1 for r in all_rows if not r["to_identify"] and int(r["quantity"] or 0) <= int(r["min_stock"] or 0))
    zero_cnt = sum(1 for r in all_rows if not r["to_identify"] and int(r["quantity"] or 0) <= 0)
    amb_cnt = sum(1 for r in all_rows if _get_part_reference_group(r["reference_type"]) == "AMB")
    oamb_cnt = sum(1 for r in all_rows if _get_part_reference_group(r["reference_type"]) == "OAMB")
    pending_reqs = int(conn.execute("SELECT COUNT(*) FROM workshop_part_requests WHERE status = 'PENDENTE'").fetchone()[0])
    conn.close()
    return {
        "parts": [_map_workshop_part(r) for r in rows],
        "shelves": shelves,
        "summary": {
            "totalItems": len(all_rows),
            "totalUnits": total_units,
            "lowStockCount": low_cnt,
            "zeroStockCount": zero_cnt,
            "toIdentifyCount": to_identify_cnt,
            "pendingRequests": pending_reqs,
            "ambCount": amb_cnt,
            "oambCount": oamb_cnt,
        },
    }


@app.post("/api/oficina/parts", status_code=201)
async def create_workshop_part(
    body: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["create_parts", "manage_parts"])),
):
    to_identify = bool(body.get("to_identify"))
    name = str(body.get("name") or "").strip() or ("PEÇA A IDENTIFICAR" if to_identify else "")
    if not name:
        raise HTTPException(status_code=400, detail="Informe o nome da peça.")
    try:
        qty = int(body.get("quantity") if body.get("quantity") is not None else 0)
    except Exception:
        qty = -1
    if qty < 0:
        raise HTTPException(status_code=400, detail="A quantidade não pode ser negativa.")
    min_stock = max(0, int(body.get("min_stock") if body.get("min_stock") is not None else 1))
    origin_type = "RETIRADA" if str(body.get("origin_type") or "NOVA").strip().upper() == "RETIRADA" else "NOVA"
    origin_rg = str(body.get("origin_rg") or "").strip().upper() if origin_type == "RETIRADA" else ""
    ref_type = _normalize_part_reference_type(body.get("reference_type"))
    invoice_number = str(body.get("invoice_number") or "").strip()[:60]
    entry_date = str(body.get("entry_date") or "").strip()[:20]
    supplier = str(body.get("supplier") or "").strip()[:140]
    unit = (str(body.get("unit") or "UN").strip().upper()[:12]) or "UN"
    addr = _build_part_address(body.get("shelf"), body.get("rack_level"), body.get("box"), body.get("address_code"))
    code = str(body.get("code") or "").strip().upper()
    compat = str(body.get("compatible_models") or "").strip()
    notes = str(body.get("notes") or "").strip()
    now_iso = datetime.now(timezone.utc).isoformat()
    stamp = now_br_sp()
    conn = get_connection()
    cur = conn.execute(
        """
        INSERT INTO workshop_parts (
            code, name, compatible_models, quantity, min_stock,
            shelf, rack_level, box, address_code,
            origin_type, origin_rg, reference_type, invoice_number, entry_date, supplier, unit,
            to_identify, photo_path, notes,
            created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?)
        """,
        (
            code, name, compat, qty, min_stock,
            addr["shelf"], addr["rack_level"], addr["box"], addr["address_code"],
            origin_type, origin_rg, ref_type, invoice_number, entry_date, supplier, unit,
            1 if to_identify else 0, notes,
            user["full_name"], user["full_name"], now_iso, now_iso,
        ),
    )
    new_id = int(cur.lastrowid)
    if qty > 0:
        conn.execute(
            """
            INSERT INTO workshop_part_movements (
                part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
                invoice_number, entry_date, reference_type,
                reason, actor_name, user_id, created_at
            ) VALUES (?, 'ENTRADA', ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_id, qty, qty, origin_rg,
                invoice_number, entry_date or now_iso[:10], ref_type,
                f"Saldo inicial no cadastro{f' · NF {invoice_number}' if invoice_number else ''}{f' · {ref_type}' if ref_type else ''}",
                user["full_name"], user["id"], stamp,
            ),
        )
    record_audit_log(conn, "PECAS", "PECA_CRIADA", f"Peça cadastrada: {name} · Qtd {qty}{f' · {ref_type}' if ref_type else ''}", user["full_name"], entity_rg=origin_rg, entity_id=str(new_id), user_id=user["id"])
    created = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (new_id,)).fetchone()
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina_parts", "create", new_id, user["full_name"])
    return {"ok": True, "part": _map_workshop_part(created)}


@app.get("/api/oficina/parts/requests")
def list_workshop_part_requests(
    status: str = "",
    _user: Dict[str, Any] = Depends(require_any_perm(["view_parts", "view_oficina", "manage_parts"])),
):
    conn = get_connection()
    if status.strip() and status.strip().upper() != "TODOS":
        rows = conn.execute("SELECT * FROM workshop_part_requests WHERE status = ? ORDER BY id DESC LIMIT 200", (status.strip().upper(),)).fetchall()
    else:
        rows = conn.execute("SELECT * FROM workshop_part_requests ORDER BY CASE WHEN status = 'PENDENTE' THEN 0 ELSE 1 END, id DESC LIMIT 200").fetchall()
    conn.close()
    return {"requests": [dict(r) for r in rows]}


@app.post("/api/oficina/parts/requests", status_code=201)
async def create_workshop_part_request(
    body: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "create_parts", "manage_parts"])),
):
    conn = get_connection()
    part_id = int(body["part_id"]) if body.get("part_id") else None
    part_name = str(body.get("part_name") or "").strip()
    if not part_name and part_id:
        pr = conn.execute("SELECT name FROM workshop_parts WHERE id = ?", (part_id,)).fetchone()
        if pr:
            part_name = str(pr["name"])
    if not part_name:
        conn.close()
        raise HTTPException(status_code=400, detail="Informe a peça solicitada.")
    qty = max(1, int(body.get("quantity") or 1))
    os_id = str(body.get("os_id") or "").strip()
    os_code = str(body.get("os_code") or "").strip()
    rg = str(body.get("rg") or "").strip().upper()
    notes = str(body.get("notes") or "").strip()
    stamp = now_br_sp()
    cur = conn.execute(
        "INSERT INTO workshop_part_requests (part_id, part_name, quantity, os_id, os_code, rg, status, notes, requested_by, requested_at) VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE', ?, ?, ?)",
        (part_id, part_name, qty, os_id, os_code, rg, notes, user["full_name"], stamp),
    )
    new_id = int(cur.lastrowid)
    conn.execute(
        "INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, 'PEDIDO_PECA', ?, ?, ?, ?, 0, ?)",
        (user["id"], user["full_name"], os_id, rg, f"{user['full_name']} pediu {qty}x {part_name}" + (f" (OS {os_code})" if os_code else ""), json.dumps({"requestId": new_id, "partId": part_id, "partName": part_name, "quantity": qty, "osId": os_id, "osCode": os_code, "rg": rg, "notes": notes}), datetime.now(timezone.utc).isoformat()),
    )
    created = conn.execute("SELECT * FROM workshop_part_requests WHERE id = ?", (new_id,)).fetchone()
    conn.commit()
    conn.close()
    req_summary = f"{user['full_name']} pediu {qty}x {part_name}" + (f" (OS {os_code})" if os_code else "") + (f" · RG {rg}" if rg else "")
    await ws_manager.broadcast(
        "oficina_parts",
        "request_created",
        new_id,
        user["full_name"],
        summary=req_summary,
        details={"requestId": new_id, "partId": part_id, "partName": part_name, "quantity": qty, "osId": os_id, "osCode": os_code, "rg": rg, "notes": notes, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    return {"ok": True, "request": dict(created)}


@app.put("/api/oficina/parts/requests/{req_id}")
async def update_workshop_part_request(
    req_id: int,
    body: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_parts", "manage_parts", "edit_os"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM workshop_part_requests WHERE id = ?", (req_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Pedido de peça não encontrado.")
    status = str(body.get("status") or "ATENDIDO").strip().upper()
    if status not in ("PENDENTE", "ATENDIDO", "CANCELADO"):
        conn.close()
        raise HTTPException(status_code=400, detail="Status de pedido inválido.")
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    if status == "ATENDIDO" and bool(body.get("deduct_stock")) and existing["part_id"]:
        part = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (int(existing["part_id"]),)).fetchone()
        if part:
            cur_qty = int(part["quantity"] or 0)
            req_qty = max(1, int(existing["quantity"] or 1))
            if cur_qty - req_qty < 0:
                conn.close()
                raise HTTPException(status_code=400, detail=f"Saldo insuficiente em estoque ({cur_qty} un. disponível).")
            next_qty = cur_qty - req_qty
            conn.execute("UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?", (next_qty, user["full_name"], now_iso, int(part["id"])))
            conn.execute(
                "INSERT INTO workshop_part_movements (part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg, reason, actor_name, user_id, created_at) VALUES (?, 'SAIDA', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (int(part["id"]), -req_qty, next_qty, str(existing["os_id"] or ""), str(existing["os_code"] or ""), str(existing["rg"] or ""), f"Atendimento pedido #{req_id} ({existing['requested_by']})", user["full_name"], user["id"], stamp),
            )
    conn.execute(
        "UPDATE workshop_part_requests SET status = ?, resolved_by = ?, resolved_at = ?, notes = COALESCE(?, notes) WHERE id = ?",
        (status, user["full_name"], stamp, str(body["notes"]) if "notes" in body else None, req_id),
    )
    updated = conn.execute("SELECT * FROM workshop_part_requests WHERE id = ?", (req_id,)).fetchone()
    req_part_name = str(existing["part_name"] or "peça")
    req_qty_num = max(1, int(existing["quantity"] or 1))
    req_rg = str(existing["rg"] or "").strip()
    req_os_id = str(existing["os_id"] or "").strip()
    req_os_code = str(existing["os_code"] or "").strip()
    req_by = str(existing["requested_by"] or "").strip()

    released_order: Optional[Dict[str, Any]] = None
    if status == "ATENDIDO" and body.get("release_order", True) is not False and (req_os_id or req_rg):
        target_row = (
            conn.execute("SELECT id, version, data_json FROM workshop_orders WHERE id = ?", (req_os_id,)).fetchone()
            if req_os_id
            else None
        )
        if not target_row and req_rg:
            clean_rg_norm = re.sub(r"[^A-Za-z0-9]", "", req_rg).upper()
            for r in conn.execute("SELECT id, version, data_json FROM workshop_orders").fetchall():
                try:
                    parsed = json.loads(r["data_json"])
                    r_rg = re.sub(r"[^A-Za-z0-9]", "", str(parsed.get("rg") or "")).upper()
                    if r_rg == clean_rg_norm and not is_order_concluded_state(parsed):
                        target_row = r
                        break
                except Exception:
                    continue
        if target_row:
            cur = json.loads(target_row["data_json"])
            if not is_order_concluded_state(cur):
                next_ver = max(1, int(target_row["version"] or 1)) + 1
                prev_notes = cur.get("recados") if isinstance(cur.get("recados"), list) else []
                prev_hist = cur.get("historico") if isinstance(cur.get("historico"), list) else []
                note_obj = {
                    "id": f"note-{int(time.time() * 1000)}-{secrets.token_hex(3)}",
                    "at": stamp,
                    "createdAtIso": now_iso,
                    "authorName": user["full_name"],
                    "authorRole": user.get("role", ""),
                    "side": "OFFICE",
                    "text": f"Peça atendida e separada: {req_qty_num}x {req_part_name}. Liberada para reparo!",
                }
                released_order = {
                    **cur,
                    "id": target_row["id"],
                    "version": next_ver,
                    "concluidoManual": False,
                    "motivoParada": "",
                    "motivoParadaDetalhe": "",
                    "motivoParadaPecaNome": "",
                    "customTabId": "",
                    "pecaLiberadaEm": stamp,
                    "pecaLiberadaPor": user["full_name"],
                    "pecaLiberadaNome": req_part_name,
                    "recados": [*prev_notes, note_obj],
                    "recadosLidosEscritorioEm": now_iso,
                    "historico": [
                        *prev_hist,
                        {"at": stamp, "action": f"Peça atendida ({user['full_name']})", "detail": f"{req_qty_num}x {req_part_name} · OS destravada automaticamente"},
                    ],
                }
                conn.execute(
                    "UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
                    (next_ver, json.dumps(released_order), user["full_name"], now_iso, target_row["id"]),
                )
                _sync_workshop_orders_mirror(conn)

    conn.commit()
    conn.close()
    await ws_manager.broadcast(
        "oficina_parts",
        "request_updated",
        req_id,
        user["full_name"],
        summary=f"Pedido de {req_qty_num}x {req_part_name}" + (f" (RG {req_rg})" if req_rg else "") + f" marcado como {status} por {user['full_name']}",
        details={"requestId": req_id, "partName": req_part_name, "quantity": req_qty_num, "status": status, "rg": req_rg, "osCode": req_os_code, "requestedBy": req_by, "releasedOrderId": str(released_order.get("id")) if released_order else None, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    if released_order:
        await ws_manager.broadcast(
            "oficina",
            "part_released",
            str(released_order.get("id") or ""),
            user["full_name"],
            summary=f'Peça "{req_part_name}" separada p/ RG {req_rg or str(released_order.get("rg") or "")}',
            details={"orderId": str(released_order.get("id") or ""), "rg": req_rg, "partName": req_part_name},
        )
    return {"ok": True, "request": dict(updated), "releasedOrder": released_order}


@app.get("/api/oficina/parts/movements/recent")
def list_recent_part_movements(
    limit: int = 80,
    _user: Dict[str, Any] = Depends(require_any_perm(["view_parts", "view_oficina", "manage_parts"])),
):
    lim = min(200, max(1, limit))
    conn = get_connection()
    rows = conn.execute(
        "SELECT m.*, p.name as part_name, p.code as part_code, p.address_code FROM workshop_part_movements m LEFT JOIN workshop_parts p ON p.id = m.part_id ORDER BY m.id DESC LIMIT ?",
        (lim,),
    ).fetchall()
    conn.close()
    return {"movements": [dict(r) for r in rows]}


@app.get("/api/oficina/parts/entries")
def list_workshop_part_entries(
    search: str = "",
    reference_type: str = "",
    entry_type: str = "",
    limit: int = 80,
    _user: Dict[str, Any] = Depends(require_any_perm(["view_parts", "view_oficina", "manage_parts"])),
):
    conn = get_connection()
    lim = min(200, max(1, limit))
    where: List[str] = []
    params: List[Any] = []
    if search.strip():
        q = f"%{search.strip()}%"
        where.append(
            """(
              NORM_PT(e.invoice_number) LIKE NORM_PT(?)
              OR NORM_PT(e.supplier) LIKE NORM_PT(?)
              OR NORM_PT(e.notes) LIKE NORM_PT(?)
              OR NORM_PT(e.nfe_key) LIKE NORM_PT(?)
              OR EXISTS (
                SELECT 1 FROM workshop_part_entry_items i
                WHERE i.entry_id = e.id AND (NORM_PT(i.code) LIKE NORM_PT(?) OR NORM_PT(i.name) LIKE NORM_PT(?))
              )
            )"""
        )
        params.extend([q, q, q, q, q, q])
    ref_filter = reference_type.strip().upper()
    if ref_filter == "OAMB":
        where.append(
            """(
              UPPER(TRIM(COALESCE(e.reference_type, ''))) LIKE 'OAMB%'
              OR EXISTS (SELECT 1 FROM workshop_part_entry_items i WHERE i.entry_id = e.id AND UPPER(TRIM(COALESCE(i.reference_type, ''))) LIKE 'OAMB%')
            )"""
        )
    elif ref_filter == "AMB":
        where.append(
            """(
              (UPPER(TRIM(COALESCE(e.reference_type, ''))) LIKE 'AMB%' AND UPPER(TRIM(COALESCE(e.reference_type, ''))) NOT LIKE 'OAMB%')
              OR EXISTS (SELECT 1 FROM workshop_part_entry_items i WHERE i.entry_id = e.id AND UPPER(TRIM(COALESCE(i.reference_type, ''))) LIKE 'AMB%' AND UPPER(TRIM(COALESCE(i.reference_type, ''))) NOT LIKE 'OAMB%')
            )"""
        )
    type_filter = entry_type.strip().upper()
    if type_filter in ("XML", "MANUAL"):
        where.append("UPPER(e.entry_type) = ?")
        params.append(type_filter)
    where_sql = f"WHERE {' AND '.join(where)}" if where else ""
    entries = conn.execute(
        f"SELECT * FROM workshop_part_entries e {where_sql} ORDER BY e.entry_date DESC, e.id DESC LIMIT ?",
        [*params, lim],
    ).fetchall()
    entry_ids = [int(e["id"]) for e in entries]
    items_by_entry: Dict[int, List[Dict[str, Any]]] = {}
    if entry_ids:
        placeholders = ",".join("?" for _ in entry_ids)
        all_items = conn.execute(
            f"SELECT * FROM workshop_part_entry_items WHERE entry_id IN ({placeholders}) ORDER BY id ASC",
            entry_ids,
        ).fetchall()
        for it in all_items:
            d = dict(it)
            eid = int(d["entry_id"])
            items_by_entry.setdefault(eid, []).append(d)
    conn.close()
    result = []
    for e in entries:
        ed = dict(e)
        eid = int(ed["id"])
        ed["id"] = eid
        ed["total_items"] = int(ed.get("total_items") or 0)
        ed["total_qty"] = int(ed.get("total_qty") or 0)
        ed["items"] = items_by_entry.get(eid, [])
        result.append(ed)
    return {"entries": result}


@app.post("/api/oficina/parts/entries", status_code=201)
async def create_workshop_part_entry(
    body: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["create_parts", "manage_parts"])),
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(status_code=403, detail="Apenas o administrativo pode lançar entradas de estoque físico.")
    entry_type = "XML" if str(body.get("entry_type") or "MANUAL").strip().upper() == "XML" else "MANUAL"
    invoice_number = str(body.get("invoice_number") or "").strip()[:60]
    invoice_series = str(body.get("invoice_series") or "").strip()[:20]
    nfe_key = re.sub(r"\D", "", str(body.get("nfe_key") or ""))[:44]
    entry_date = str(body.get("entry_date") or "").strip()[:20] or datetime.now(timezone.utc).isoformat()[:10]
    supplier = str(body.get("supplier") or "").strip()[:140]
    supplier_doc = str(body.get("supplier_doc") or "").strip()[:32]
    header_ref = _normalize_part_reference_type(body.get("reference_type"))
    notes = str(body.get("notes") or "").strip()[:500]
    raw_items = body.get("items") if isinstance(body.get("items"), list) else []
    if not raw_items:
        raise HTTPException(status_code=400, detail="Adicione ao menos uma peça para registrar a entrada.")
    if len(raw_items) > 300:
        raise HTTPException(status_code=400, detail="Limite de 300 itens por entrada.")

    sanitized_items: List[Dict[str, Any]] = []
    for idx, raw in enumerate(raw_items):
        it = raw if isinstance(raw, dict) else {}
        code = str(it.get("code") or "").strip().upper()[:80]
        name = str(it.get("name") or "").strip()[:200]
        try:
            quantity = int(float(it.get("quantity") or 0))
        except Exception:
            quantity = 0
        if not name:
            raise HTTPException(status_code=400, detail=f"Item #{idx + 1}: informe a descrição/nome da peça.")
        if quantity <= 0:
            raise HTTPException(status_code=400, detail=f'Item "{name}": informe uma quantidade maior que zero.')
        unit = (str(it.get("unit") or "UN").strip().upper()[:12]) or "UN"
        try:
            unit_price = max(0.0, float(it.get("unit_price") or 0))
        except Exception:
            unit_price = 0.0
        item_ref = _normalize_part_reference_type(it.get("reference_type")) or header_ref
        try:
            part_id_val = int(it.get("part_id") or 0)
        except Exception:
            part_id_val = 0
        addr = _build_part_address(it.get("shelf"), it.get("rack_level"), it.get("box"), it.get("address_code"))
        try:
            min_stock = max(0, int(it.get("min_stock") if it.get("min_stock") is not None else 1))
        except Exception:
            min_stock = 1
        sanitized_items.append({
            "part_id": part_id_val if part_id_val > 0 else None,
            "code": code,
            "name": name,
            "unit": unit,
            "quantity": quantity,
            "unit_price": unit_price,
            "reference_type": item_ref,
            "shelf": addr["shelf"],
            "rack_level": addr["rack_level"],
            "box": addr["box"],
            "address_code": addr["address_code"],
            "min_stock": min_stock,
        })

    now_iso = datetime.now(timezone.utc).isoformat()
    stamp = now_br_sp()
    conn = get_connection()
    try:
        if nfe_key and len(nfe_key) >= 20:
            dup = conn.execute(
                "SELECT id, invoice_number, entry_date FROM workshop_part_entries WHERE nfe_key = ? LIMIT 1",
                (nfe_key,),
            ).fetchone()
            if dup:
                conn.close()
                raise HTTPException(
                    status_code=409,
                    detail=f"Este XML (NF {dup['invoice_number'] or 'S/N'} · entrada #{dup['id']} em {dup['entry_date']}) já foi importado anteriormente. Para evitar duplicidade no estoque físico, a importação foi bloqueada.",
                )

        total_qty = sum(i["quantity"] for i in sanitized_items)
        cur = conn.execute(
            """
            INSERT INTO workshop_part_entries (
                entry_type, invoice_number, invoice_series, nfe_key, entry_date,
                supplier, supplier_doc, reference_type, notes, total_items, total_qty,
                created_by, user_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                entry_type, invoice_number, invoice_series, nfe_key, entry_date,
                supplier, supplier_doc, header_ref, notes, len(sanitized_items), total_qty,
                user["full_name"], user["id"], stamp,
            ),
        )
        entry_id = int(cur.lastrowid)
        created_count = 0
        updated_count = 0

        for item in sanitized_items:
            existing_part = None
            if item["part_id"]:
                existing_part = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (item["part_id"],)).fetchone()
            if not existing_part and item["code"]:
                existing_part = conn.execute("SELECT * FROM workshop_parts WHERE UPPER(TRIM(code)) = ? LIMIT 1", (item["code"],)).fetchone()
            if not existing_part:
                existing_part = conn.execute("SELECT * FROM workshop_parts WHERE UPPER(TRIM(name)) = UPPER(TRIM(?)) LIMIT 1", (item["name"],)).fetchone()

            if existing_part:
                matched_existing = 1
                target_part_id = int(existing_part["id"])
                next_qty = int(existing_part["quantity"] or 0) + item["quantity"]
                next_code = str(existing_part["code"] or "").strip() or item["code"]
                next_ref = item["reference_type"] or _normalize_part_reference_type(existing_part["reference_type"])
                next_nf = invoice_number or str(existing_part["invoice_number"] or "")
                next_date = entry_date or str(existing_part["entry_date"] or "")
                next_supplier = supplier or str(existing_part["supplier"] or "")
                next_shelf = str(existing_part["shelf"] or "") or item["shelf"]
                next_rack = str(existing_part["rack_level"] or "") or item["rack_level"]
                next_box = str(existing_part["box"] or "") or item["box"]
                next_addr = str(existing_part["address_code"] or "") or item["address_code"]
                conn.execute(
                    """
                    UPDATE workshop_parts
                    SET code = ?, quantity = ?, reference_type = ?, invoice_number = ?, entry_date = ?,
                        supplier = ?, unit = ?, shelf = ?, rack_level = ?, box = ?, address_code = ?,
                        updated_by = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        next_code, next_qty, next_ref, next_nf, next_date,
                        next_supplier, item["unit"] or str(existing_part["unit"] or "UN"),
                        next_shelf, next_rack, next_box, next_addr,
                        user["full_name"], now_iso, target_part_id,
                    ),
                )
                updated_count += 1
            else:
                matched_existing = 0
                next_qty = item["quantity"]
                pcur = conn.execute(
                    """
                    INSERT INTO workshop_parts (
                        code, name, compatible_models, quantity, min_stock,
                        shelf, rack_level, box, address_code,
                        origin_type, origin_rg, reference_type, invoice_number, entry_date, supplier, unit,
                        to_identify, photo_path, notes,
                        created_by, updated_by, created_at, updated_at
                    ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, 'NOVA', '', ?, ?, ?, ?, ?, 0, '', ?, ?, ?, ?, ?)
                    """,
                    (
                        item["code"], item["name"], next_qty, item["min_stock"],
                        item["shelf"], item["rack_level"], item["box"], item["address_code"],
                        item["reference_type"], invoice_number, entry_date, supplier, item["unit"],
                        notes, user["full_name"], user["full_name"], now_iso, now_iso,
                    ),
                )
                target_part_id = int(pcur.lastrowid)
                created_count += 1

            conn.execute(
                """
                INSERT INTO workshop_part_entry_items (
                    entry_id, part_id, code, name, unit, quantity, unit_price,
                    reference_type, shelf, rack_level, box, address_code, matched_existing
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    entry_id, target_part_id, item["code"], item["name"], item["unit"],
                    item["quantity"], item["unit_price"], item["reference_type"],
                    item["shelf"], item["rack_level"], item["box"], item["address_code"], matched_existing,
                ),
            )

            reason_parts = [
                "Entrada XML" if entry_type == "XML" else "Entrada manual",
                f"NF {invoice_number}" if invoice_number else "",
                item["reference_type"] or "",
                supplier or "",
            ]
            reason_str = " · ".join([p for p in reason_parts if p])
            conn.execute(
                """
                INSERT INTO workshop_part_movements (
                    part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
                    invoice_number, entry_date, reference_type, entry_id,
                    reason, actor_name, user_id, created_at
                ) VALUES (?, 'ENTRADA', ?, ?, '', '', '', ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    target_part_id, item["quantity"], next_qty,
                    invoice_number, entry_date, item["reference_type"], entry_id,
                    reason_str, user["full_name"], user["id"], stamp,
                ),
            )

        record_audit_log(
            conn,
            "PECAS",
            "ENTRADA_XML" if entry_type == "XML" else "ENTRADA_MANUAL",
            f"Entrada {entry_type} #{entry_id}{f' · NF {invoice_number}' if invoice_number else ''}{f' · {header_ref}' if header_ref else ''}: {len(sanitized_items)} item(ns), +{total_qty} un. ({created_count} nova(s), {updated_count} somada(s))",
            user["full_name"],
            entity_id=str(entry_id),
            user_id=user["id"],
        )
        entry_row = dict(conn.execute("SELECT * FROM workshop_part_entries WHERE id = ?", (entry_id,)).fetchone())
        entry_items = [dict(r) for r in conn.execute("SELECT * FROM workshop_part_entry_items WHERE entry_id = ? ORDER BY id ASC", (entry_id,)).fetchall()]
        conn.commit()
    except HTTPException:
        raise
    except Exception as exc:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=500, detail=f"Erro ao registrar entrada de peças: {exc}")
    conn.close()
    await ws_manager.broadcast("oficina_parts", "entry", entry_id, user["full_name"])
    return {
        "ok": True,
        "entry": {**entry_row, "items": entry_items},
        "createdCount": created_count,
        "updatedCount": updated_count,
        "totalQty": total_qty,
    }


@app.post("/api/oficina/orders/{oid}/apply-parts")
async def apply_order_warehouse_parts(
    oid: str,
    body: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "edit_parts", "manage_parts"])),
):
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        raise HTTPException(status_code=403, detail="Apenas o administrativo pode baixar ou estornar peças do estoque físico na OS.")
    order_id = str(oid or "").strip()
    action = "reverse" if body.get("action") == "reverse" else "deduct"
    target_item_id = str(body.get("targetItemId") or "").strip()
    remove_item = bool(body.get("removeItem"))
    now_iso = datetime.now(timezone.utc).isoformat()
    stamp = now_br_sp()

    conn = get_connection()
    row = _load_workshop_order_row(conn, order_id)
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Salve a OS primeiro antes de baixar peças do estoque físico.")

    cur_order = json.loads(row["data_json"])
    existing_applied = cur_order.get("pecasEstoqueAplicadas") if isinstance(cur_order.get("pecasEstoqueAplicadas"), list) else []
    incoming_list = body.get("items") if isinstance(body.get("items"), list) else existing_applied

    normalized_list: List[Dict[str, Any]] = []
    for idx, raw_it in enumerate(incoming_list):
        it = raw_it if isinstance(raw_it, dict) else {}
        code = str(it.get("code") or "").strip().upper()
        name = str(it.get("name") or "").strip()
        if not name and not code:
            continue
        try:
            pid_val = int(it.get("partId") or 0)
        except Exception:
            pid_val = 0
        try:
            qty_val = max(1, int(float(it.get("quantity") or 1)))
        except Exception:
            qty_val = 1
        normalized_list.append({
            "id": str(it.get("id") or f"ap-{int(time.time() * 1000)}-{idx}"),
            "partId": pid_val if pid_val > 0 else None,
            "code": code,
            "name": name,
            "quantity": qty_val,
            "referenceType": _normalize_part_reference_type(it.get("referenceType")),
            "invoiceNumber": str(it.get("invoiceNumber") or "").strip(),
            "stockDeducted": bool(it.get("stockDeducted")),
            "stockDeductedAt": str(it.get("stockDeductedAt") or ""),
            "stockDeductedBy": str(it.get("stockDeductedBy") or ""),
        })

    existing_by_id = {str(ex.get("id")): ex for ex in existing_applied if isinstance(ex, dict) and ex.get("id")}
    for it in normalized_list:
        srv_ex = existing_by_id.get(it["id"])
        if srv_ex:
            it["stockDeducted"] = bool(srv_ex.get("stockDeducted"))
            it["stockDeductedAt"] = str(srv_ex.get("stockDeductedAt") or "")
            it["stockDeductedBy"] = str(srv_ex.get("stockDeductedBy") or "")
            if not it["partId"] and int(srv_ex.get("partId") or 0) > 0:
                it["partId"] = int(srv_ex["partId"])

    os_code = str(cur_order.get("osOrcamento") or cur_order.get("osReprocesso") or "")
    rg = str(cur_order.get("rg") or "").strip().upper()
    deducted_count = 0
    reversed_count = 0
    history_details: List[str] = []

    if action == "deduct":
        candidates = [
            it for it in normalized_list
            if not it["stockDeducted"]
            and (not target_item_id or it["id"] == target_item_id)
            and (it["partId"] or it["code"])
        ]
        resolved_plan: List[Tuple[Dict[str, Any], Any]] = []
        planned_by_pid: Dict[int, int] = {}
        for item in candidates:
            part_row = None
            if item["partId"]:
                part_row = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (item["partId"],)).fetchone()
            if not part_row and item["code"]:
                part_row = conn.execute("SELECT * FROM workshop_parts WHERE UPPER(TRIM(code)) = ? LIMIT 1", (item["code"],)).fetchone()
            if not part_row:
                if target_item_id:
                    conn.close()
                    raise HTTPException(status_code=404, detail=f'Peça "{item["code"] or item["name"]}" não encontrada no estoque físico.')
                continue
            pid = int(part_row["id"])
            already = planned_by_pid.get(pid, 0)
            avail = int(part_row["quantity"] or 0)
            if avail - (already + item["quantity"]) < 0:
                conn.close()
                code_lbl = f"[{item['code']}] " if item["code"] else ""
                raise HTTPException(status_code=400, detail=f"Saldo insuficiente para {code_lbl}{part_row['name']} (disponível: {avail} un., necessário: {already + item['quantity']} un.).")
            planned_by_pid[pid] = already + item["quantity"]
            resolved_plan.append((item, part_row))

        if not resolved_plan:
            conn.close()
            raise HTTPException(status_code=400, detail="Nenhuma peça vinculada ao estoque físico pendente de baixa nesta OS.")

        for item, part_row in resolved_plan:
            pid = int(part_row["id"])
            fresh = conn.execute("SELECT quantity, invoice_number, reference_type, code, name FROM workshop_parts WHERE id = ?", (pid,)).fetchone()
            next_qty = max(0, int(fresh["quantity"] or 0) - item["quantity"])
            conn.execute("UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?", (next_qty, user["full_name"], now_iso, pid))
            ref_type = item["referenceType"] or _normalize_part_reference_type(fresh["reference_type"])
            inv_num = item["invoiceNumber"] or str(fresh["invoice_number"] or "")
            conn.execute(
                """
                INSERT INTO workshop_part_movements (
                    part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
                    invoice_number, entry_date, reference_type,
                    reason, actor_name, user_id, created_at
                ) VALUES (?, 'SAIDA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    pid, -item["quantity"], next_qty, order_id, os_code, rg,
                    inv_num, now_iso[:10], ref_type,
                    f"Aplicação na OS {os_code or rg}{f' ({ref_type})' if ref_type else ''}",
                    user["full_name"], user["id"], stamp,
                ),
            )
            item["partId"] = pid
            if not item["code"] and fresh["code"]:
                item["code"] = str(fresh["code"])
            if not item["referenceType"] and ref_type:
                item["referenceType"] = ref_type
            if not item["invoiceNumber"] and inv_num:
                item["invoiceNumber"] = inv_num
            item["stockDeducted"] = True
            item["stockDeductedAt"] = stamp
            item["stockDeductedBy"] = user["full_name"]
            deducted_count += 1
            code_tag = f"[{item['code']}] " if item["code"] else ""
            history_details.append(f"-{item['quantity']}x {code_tag}{item['name']}")
    else:
        target = next((it for it in normalized_list if it["id"] == target_item_id), None)
        if not target or not target["stockDeducted"]:
            conn.close()
            raise HTTPException(status_code=400, detail="Esta peça não possui baixa ativa para estornar.")
        part_row = None
        if target["partId"]:
            part_row = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (target["partId"],)).fetchone()
        if not part_row and target["code"]:
            part_row = conn.execute("SELECT * FROM workshop_parts WHERE UPPER(TRIM(code)) = ? LIMIT 1", (target["code"],)).fetchone()
        if part_row:
            pid = int(part_row["id"])
            next_qty = int(part_row["quantity"] or 0) + target["quantity"]
            conn.execute("UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?", (next_qty, user["full_name"], now_iso, pid))
            conn.execute(
                """
                INSERT INTO workshop_part_movements (
                    part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
                    invoice_number, entry_date, reference_type,
                    reason, actor_name, user_id, created_at
                ) VALUES (?, 'ENTRADA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    pid, target["quantity"], next_qty, order_id, os_code, rg,
                    target["invoiceNumber"] or str(part_row["invoice_number"] or ""),
                    now_iso[:10],
                    target["referenceType"] or _normalize_part_reference_type(part_row["reference_type"]),
                    f"Estorno de baixa da OS {os_code or rg}",
                    user["full_name"], user["id"], stamp,
                ),
            )
        target["stockDeducted"] = False
        target["stockDeductedAt"] = ""
        target["stockDeductedBy"] = ""
        reversed_count = 1
        tcode_tag = f"[{target['code']}] " if target["code"] else ""
        history_details.append(f"+{target['quantity']}x {tcode_tag}{target['name']} (estorno)")

    final_applied = [it for it in normalized_list if it["id"] != target_item_id] if (action == "reverse" and remove_item) else normalized_list
    prev_hist = cur_order.get("historico") if isinstance(cur_order.get("historico"), list) else []
    next_ver = max(1, int(row.get("version") or 1)) + 1
    updated_order = {
        **cur_order,
        "id": order_id,
        "version": next_ver,
        "pecasEstoqueAplicadas": final_applied,
        "historico": [
            *prev_hist,
            {
                "at": stamp,
                "action": f"Baixa de peças do estoque ({user['full_name']})" if action == "deduct" else f"Estorno de peça ao estoque ({user['full_name']})",
                "detail": " · ".join(history_details),
            },
        ],
    }
    conn.execute(
        "UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        (next_ver, json.dumps(updated_order), user["full_name"], now_iso, order_id),
    )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    record_audit_log(
        conn,
        "OFICINA",
        "OS_BAIXA_PECAS" if action == "deduct" else "OS_ESTORNO_PECA",
        f"OS {os_code or rg or order_id}: {' · '.join(history_details)}",
        user["full_name"],
        entity_rg=rg,
        entity_id=order_id,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina_parts", "apply_parts", order_id, user["full_name"])
    await ws_manager.broadcast("oficina", "update", order_id, user["full_name"])
    return {
        "ok": True,
        "order": updated_order,
        "version": next_ver,
        "updatedAt": next_updated_at,
        "deductedCount": deducted_count,
        "reversedCount": reversed_count,
    }


@app.post("/api/oficina/parts/shelf-count")
async def shelf_count_workshop_parts(
    body: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_parts", "manage_parts"])),
):
    items = body.get("items") if isinstance(body.get("items"), list) else []
    if not items:
        raise HTTPException(status_code=400, detail="Informe os itens da contagem.")
    shelf = str(body.get("shelf") or "TODAS").upper()
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    adjusted = 0
    for item in items:
        pid = int(item.get("part_id") or 0)
        counted = int(item.get("counted_qty") if item.get("counted_qty") is not None else -1)
        if counted < 0:
            conn.close()
            raise HTTPException(status_code=400, detail="Quantidade contada não pode ser negativa.")
        row = conn.execute("SELECT id, name, quantity, shelf FROM workshop_parts WHERE id = ?", (pid,)).fetchone()
        if not row:
            continue
        delta = counted - int(row["quantity"] or 0)
        if delta != 0:
            conn.execute("UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?", (counted, user["full_name"], now_iso, pid))
            extra = f": {item.get('notes')}" if item.get("notes") else ""
            conn.execute(
                "INSERT INTO workshop_part_movements (part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg, reason, actor_name, user_id, created_at) VALUES (?, 'AJUSTE', ?, ?, '', '', '', ?, ?, ?, ?)",
                (pid, delta, counted, f"Contagem estante {shelf}{extra}", user["full_name"], user["id"], stamp),
            )
            adjusted += 1
    record_audit_log(conn, "PECAS", "CONTAGEM_ESTANTE", f"Contagem estante {shelf}: {len(items)} conferida(s), {adjusted} ajustada(s)", user["full_name"], entity_id=shelf, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina_parts", "shelf_count", shelf, user["full_name"])
    return {"ok": True, "checked": len(items), "adjusted": adjusted}


@app.put("/api/oficina/parts/{part_id}")
async def update_workshop_part(
    part_id: int,
    body: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_parts", "manage_parts"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (part_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Peça não encontrada.")
    to_identify = bool(body["to_identify"]) if "to_identify" in body else bool(existing["to_identify"])
    name = str(body["name"]).strip() if "name" in body else str(existing["name"])
    if not name:
        conn.close()
        raise HTTPException(status_code=400, detail="Nome da peça é obrigatório.")
    next_qty = int(body["quantity"]) if "quantity" in body else int(existing["quantity"] or 0)
    if next_qty < 0:
        conn.close()
        raise HTTPException(status_code=400, detail="A quantidade não pode ser negativa.")
    next_min = max(0, int(body["min_stock"])) if "min_stock" in body else int(existing["min_stock"] or 0)
    origin_type = ("RETIRADA" if str(body["origin_type"]).strip().upper() == "RETIRADA" else "NOVA") if "origin_type" in body else str(existing["origin_type"] or "NOVA")
    origin_rg = str(body.get("origin_rg", existing["origin_rg"]) or "").strip().upper() if origin_type == "RETIRADA" else ""
    ref_type = _normalize_part_reference_type(body["reference_type"]) if "reference_type" in body else _normalize_part_reference_type(existing["reference_type"])
    invoice_number = str(body["invoice_number"]).strip()[:60] if "invoice_number" in body else str(existing["invoice_number"] or "")
    entry_date = str(body["entry_date"]).strip()[:20] if "entry_date" in body else str(existing["entry_date"] or "")
    supplier = str(body["supplier"]).strip()[:140] if "supplier" in body else str(existing["supplier"] or "")
    unit = ((str(body["unit"]).strip().upper()[:12]) or "UN") if "unit" in body else (str(existing["unit"] or "UN") or "UN")
    addr = _build_part_address(
        body["shelf"] if "shelf" in body else existing["shelf"],
        body["rack_level"] if "rack_level" in body else existing["rack_level"],
        body["box"] if "box" in body else existing["box"],
        body["address_code"] if "address_code" in body else existing["address_code"],
    )
    now_iso = datetime.now(timezone.utc).isoformat()
    stamp = now_br_sp()
    prev_qty = int(existing["quantity"] or 0)
    conn.execute(
        """
        UPDATE workshop_parts
        SET code = ?, name = ?, compatible_models = ?, quantity = ?, min_stock = ?,
            shelf = ?, rack_level = ?, box = ?, address_code = ?,
            origin_type = ?, origin_rg = ?, reference_type = ?, invoice_number = ?, entry_date = ?, supplier = ?, unit = ?,
            to_identify = ?, notes = ?,
            updated_by = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            str(body["code"]).strip().upper() if "code" in body else str(existing["code"] or ""),
            name,
            str(body["compatible_models"]).strip() if "compatible_models" in body else str(existing["compatible_models"] or ""),
            next_qty,
            next_min,
            addr["shelf"],
            addr["rack_level"],
            addr["box"],
            addr["address_code"],
            origin_type,
            origin_rg,
            ref_type,
            invoice_number,
            entry_date,
            supplier,
            unit,
            1 if to_identify else 0,
            str(body["notes"]).strip() if "notes" in body else str(existing["notes"] or ""),
            user["full_name"],
            now_iso,
            part_id,
        ),
    )
    if next_qty != prev_qty:
        conn.execute(
            "INSERT INTO workshop_part_movements (part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg, invoice_number, entry_date, reference_type, reason, actor_name, user_id, created_at) VALUES (?, 'AJUSTE', ?, ?, '', '', ?, ?, ?, ?, 'Ajuste manual na ficha da peça', ?, ?, ?)",
            (part_id, next_qty - prev_qty, next_qty, origin_rg, invoice_number, entry_date, ref_type, user["full_name"], user["id"], stamp),
        )
    updated = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (part_id,)).fetchone()
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina_parts", "update", part_id, user["full_name"])
    return {"ok": True, "part": _map_workshop_part(updated)}


@app.delete("/api/oficina/parts/{part_id}")
async def delete_workshop_part(
    part_id: int,
    user: Dict[str, Any] = Depends(require_any_perm(["delete_parts", "manage_parts"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (part_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Peça não encontrada.")
    conn.execute("DELETE FROM workshop_parts WHERE id = ?", (part_id,))
    record_audit_log(conn, "PECAS", "PECA_EXCLUIDA", f"Peça removida: {existing['name']}", user["full_name"], entity_id=str(part_id), user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina_parts", "delete", part_id, user["full_name"])
    return {"ok": True}


@app.post("/api/oficina/parts/{part_id}/photo")
async def upload_workshop_part_photo(
    part_id: int,
    request: Request,
    file: Optional[UploadFile] = File(None),
    user: Dict[str, Any] = Depends(require_any_perm(["create_parts", "edit_parts", "manage_parts"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (part_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Peça não encontrada.")
    data: Optional[bytes] = None
    raw_name = "foto.jpg"
    raw_mime = ""
    if file is not None:
        data = await file.read()
        raw_name = Path(file.filename or "foto.jpg").name
        raw_mime = str(file.content_type or "").lower()
    else:
        try:
            body = await request.json()
            durl = str(body.get("dataUrl") or "")
            m = re.match(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", durl)
            if m:
                raw_mime = m.group(1).lower()
                mime_ext = ".png" if "png" in raw_mime else (".webp" if "webp" in raw_mime else ".jpg")
                raw_name = f"foto{mime_ext}"
                data = base64.b64decode(m.group(2))
        except Exception:
            data = None
    if not data:
        conn.close()
        raise HTTPException(status_code=400, detail="Envie uma imagem válida.")
    try:
        _fmt, ext, _cmime = inspect_and_validate_upload(data, raw_name, raw_mime, {"jpg", "png", "webp"})
    except ValueError as exc:
        conn.close()
        raise HTTPException(status_code=400, detail=str(exc))
    parts_dir = Path(get_oficina_images_directory()) / "parts"
    parts_dir.mkdir(parents=True, exist_ok=True)
    fname = f"part_{part_id}_{int(datetime.now(timezone.utc).timestamp() * 1000)}{ext}"
    (parts_dir / fname).write_bytes(data)
    rel_path = f"parts/{fname}"
    now_iso = datetime.now(timezone.utc).isoformat()
    conn.execute("UPDATE workshop_parts SET photo_path = ?, updated_by = ?, updated_at = ? WHERE id = ?", (rel_path, user["full_name"], now_iso, part_id))
    updated = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (part_id,)).fetchone()
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina_parts", "photo", part_id, user["full_name"])
    return {"ok": True, "part": _map_workshop_part(updated)}


@app.get("/api/oficina/parts/{part_id}/photo")
def get_workshop_part_photo(
    part_id: int,
    _user: Dict[str, Any] = Depends(require_any_perm(["view_parts", "view_oficina", "manage_parts"])),
):
    conn = get_connection()
    row = conn.execute("SELECT photo_path FROM workshop_parts WHERE id = ?", (part_id,)).fetchone()
    conn.close()
    if not row or not row["photo_path"]:
        raise HTTPException(status_code=404, detail="Foto não encontrada.")
    root = Path(get_oficina_images_directory()).resolve()
    target = (root / str(row["photo_path"])).resolve()
    if root not in target.parents or not target.exists():
        raise HTTPException(status_code=404, detail="Arquivo de foto não encontrado.")
    return FileResponse(str(target))


@app.post("/api/oficina/parts/{part_id}/move")
async def move_workshop_part(
    part_id: int,
    body: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_parts", "manage_parts", "edit_os"])),
):
    move_type = str(body.get("movement_type") or "").strip().upper()
    if move_type not in ("ENTRADA", "SAIDA", "AJUSTE"):
        raise HTTPException(status_code=400, detail="Tipo de movimentação inválido.")
    raw_qty = int(body.get("quantity") if body.get("quantity") is not None else -1)
    if (move_type != "AJUSTE" and raw_qty <= 0) or (move_type == "AJUSTE" and raw_qty < 0):
        raise HTTPException(status_code=400, detail="Quantidade inválida.")
    conn = get_connection()
    existing = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (part_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Peça não encontrada.")
    cur_qty = int(existing["quantity"] or 0)
    if move_type == "ENTRADA":
        delta = raw_qty
        next_qty = cur_qty + raw_qty
    elif move_type == "SAIDA":
        delta = -raw_qty
        next_qty = cur_qty - raw_qty
    else:
        next_qty = raw_qty
        delta = raw_qty - cur_qty
    if next_qty < 0:
        conn.close()
        raise HTTPException(status_code=400, detail=f"Estoque não pode ficar negativo (saldo atual: {cur_qty}, saída solicitada: {raw_qty}).")
    os_id = str(body.get("os_id") or "").strip()
    os_code = str(body.get("os_code") or "").strip()
    rg = str(body.get("rg") or "").strip().upper()
    invoice_number = str(body.get("invoice_number") or "").strip()[:60]
    entry_date = str(body.get("entry_date") or "").strip()[:20]
    ref_type = _normalize_part_reference_type(body.get("reference_type")) or _normalize_part_reference_type(existing["reference_type"])
    reason = str(body.get("reason") or "").strip()
    actor_name = str(body.get("actor_name") or "").strip() or user["full_name"]
    stamp = now_br_sp()
    now_iso = datetime.now(timezone.utc).isoformat()
    if move_type == "ENTRADA" and (invoice_number or entry_date or ref_type):
        conn.execute(
            "UPDATE workshop_parts SET quantity = ?, invoice_number = COALESCE(NULLIF(?, ''), invoice_number), entry_date = COALESCE(NULLIF(?, ''), entry_date), reference_type = COALESCE(NULLIF(?, ''), reference_type), updated_by = ?, updated_at = ? WHERE id = ?",
            (next_qty, invoice_number, entry_date, ref_type, user["full_name"], now_iso, part_id),
        )
    else:
        conn.execute("UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?", (next_qty, user["full_name"], now_iso, part_id))
    conn.execute(
        "INSERT INTO workshop_part_movements (part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg, invoice_number, entry_date, reference_type, reason, actor_name, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (part_id, move_type, delta, next_qty, os_id, os_code, rg, invoice_number, entry_date or now_iso[:10], ref_type, reason, actor_name, user["id"], stamp),
    )
    record_audit_log(conn, "PECAS", f"PECA_{move_type}", f"{move_type} de {abs(delta)}x {existing['name']} (saldo {next_qty}) · {actor_name}", user["full_name"], entity_rg=rg, entity_id=str(part_id), user_id=user["id"])
    updated = conn.execute("SELECT * FROM workshop_parts WHERE id = ?", (part_id,)).fetchone()
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina_parts", "move", part_id, user["full_name"])
    return {"ok": True, "part": _map_workshop_part(updated)}


@app.get("/api/oficina/parts/{part_id}/movements")
def list_workshop_part_movements(
    part_id: int,
    _user: Dict[str, Any] = Depends(require_any_perm(["view_parts", "view_oficina", "manage_parts"])),
):
    conn = get_connection()
    rows = conn.execute("SELECT * FROM workshop_part_movements WHERE part_id = ? ORDER BY id DESC LIMIT 100", (part_id,)).fetchall()
    conn.close()
    return {"movements": [dict(r) for r in rows]}


@app.get("/api/oficina/state")
def get_oficina_state(_user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "view_stock"]))):
    conn = get_connection()
    rows = conn.execute("SELECT key, value_json FROM oficina_state").fetchall()
    data_map = {r["key"]: r["value_json"] for r in rows}

    def safe_load(raw: Optional[str], fallback: Any) -> Any:
        if not raw:
            return fallback
        try:
            return json.loads(raw)
        except Exception:
            return fallback

    initialized = bool(safe_load(data_map.get("initialized"), False))
    updated_at = int(safe_load(data_map.get("updatedAt"), 0) or 0)
    orders = safe_load(data_map.get("orders"), [])
    parts = safe_load(data_map.get("parts"), [])
    config = safe_load(data_map.get("config"), None)

    table_orders = _read_workshop_orders(conn)
    if table_orders:
        orders = table_orders
        initialized = True

    if not initialized:
        paths = ensure_tec_directories()
        for candidate in (Path(paths["root"]) / "oficina-db.json", Path("data") / "oficina-db.json"):
            if candidate.exists():
                try:
                    raw_legacy = json.loads(candidate.read_text(encoding="utf-8"))
                    if isinstance(raw_legacy, dict):
                        initialized = bool(raw_legacy.get("initialized", True))
                        updated_at = int(raw_legacy.get("updatedAt") or int(datetime.now(timezone.utc).timestamp() * 1000))
                        orders = raw_legacy.get("orders") if isinstance(raw_legacy.get("orders"), list) else []
                        parts = raw_legacy.get("parts") if isinstance(raw_legacy.get("parts"), list) else []
                        config = raw_legacy.get("config") if isinstance(raw_legacy.get("config"), dict) else None
                        now = datetime.now(timezone.utc).isoformat()
                        for k, v in (
                            ("initialized", initialized),
                            ("updatedAt", updated_at),
                            ("orders", orders),
                            ("parts", parts),
                            ("config", config),
                        ):
                            conn.execute(
                                """
                                INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
                                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                                """,
                                (k, json.dumps(v), now),
                            )
                        conn.commit()
                        break
                except Exception:
                    pass

    maint_rows = conn.execute(
        """
        SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao, os, data_estoque, tag_comment, rua, patrimonio, voltagem, sta, updated_at
        FROM equipments
        WHERE is_active = 1
          AND (NORM_PT(condicao) LIKE '%manutencao%' OR NORM_PT(status) LIKE '%manutencao%')
        ORDER BY updated_at DESC, rg ASC
        """
    ).fetchall()
    cdds = [r[0] for r in conn.execute("SELECT DISTINCT TRIM(cdd) FROM equipments WHERE is_active = 1 AND TRIM(cdd) != ''").fetchall()]
    marcas = [r[0] for r in conn.execute("SELECT DISTINCT TRIM(logomarca) FROM equipments WHERE is_active = 1 AND TRIM(logomarca) != ''").fetchall()]
    modelos = [r[0] for r in conn.execute("SELECT DISTINCT TRIM(modelo) FROM equipments WHERE is_active = 1 AND TRIM(modelo) != ''").fetchall()]
    ensure_oficina_attachments_schema(conn)
    server_att_list: list = []
    try:
        server_att_list = [dict(r) for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments ORDER BY uploaded_at DESC").fetchall()]
    except Exception:
        try:
            server_att_list = [
                {
                    "order_id": r["order_id"],
                    "slot": r["slot"],
                    "file_name": r["file_name"],
                    "mime_type": r["mime_type"],
                    "size_bytes": r["size_bytes"],
                    "uploaded_at": r["uploaded_at"],
                    "rg": "",
                    "uploaded_by": "Sistema",
                }
                for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments ORDER BY uploaded_at DESC").fetchall()
            ]
        except Exception:
            server_att_list = []
    stock_att_list: list = []
    try:
        stock_att_list = [
            dict(r)
            for r in conn.execute(
                "SELECT id, equipment_rg, category, original_name, mime_type, size_bytes, uploaded_by, created_at FROM attachments ORDER BY created_at DESC LIMIT 1000"
            ).fetchall()
        ]
    except Exception:
        stock_att_list = []
    conn.close()

    return {
        "initialized": initialized,
        "updatedAt": updated_at,
        "orders": orders,
        "parts": parts,
        "config": config,
        "stockMaintenanceEquipments": [dict(r) for r in maint_rows],
        "stockCatalogHints": {"cdds": cdds, "marcas": marcas, "modelos": modelos},
        "serverAttachmentList": server_att_list,
        "stockAttachmentList": stock_att_list,
    }


@app.put("/api/oficina/state")
async def save_oficina_state(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(
        require_any_perm([
            "create_os", "edit_os", "conclude_os", "reopen_os", "delete_os",
            "import_os", "manage_parts", "create_parts", "edit_parts", "delete_parts", "manage_settings",
        ])
    ),
):
    orders = payload.get("orders")
    parts = payload.get("parts")
    if not isinstance(orders, list) or not isinstance(parts, list):
        raise HTTPException(status_code=400, detail="Payload inválido para estado da Oficina.")
    now = datetime.now(timezone.utc).isoformat()
    next_updated_at = int(datetime.now(timezone.utc).timestamp() * 1000)
    conn = get_connection()
    prev_orders = _read_workshop_orders(conn)
    state_rows = {
        r["key"]: r["value_json"]
        for r in conn.execute("SELECT key, value_json FROM oficina_state WHERE key IN ('parts', 'config')").fetchall()
    }
    try:
        prev_parts = json.loads(state_rows["parts"]) if "parts" in state_rows else []
    except Exception:
        prev_parts = []
    try:
        prev_config = json.loads(state_rows["config"]) if "config" in state_rows else None
    except Exception:
        prev_config = None
    allow_empty = bool(payload.get("allowEmptyOverwrite"))
    allow_replace = bool(payload.get("allowReplaceAll"))

    try:
        effective_orders, effective_parts, effective_config = authorize_and_prepare_oficina_state(
            role=user["role"],
            permissions=list(user.get("permissions") or []),
            prev_orders=prev_orders,
            next_orders=orders,
            prev_parts=prev_parts if isinstance(prev_parts, list) else [],
            next_parts=parts,
            prev_config=prev_config if isinstance(prev_config, dict) else None,
            next_config=payload.get("config") if isinstance(payload.get("config"), dict) else None,
            allow_empty_overwrite=allow_empty,
            allow_replace_all=allow_replace,
        )
    except PermissionError as exc:
        conn.close()
        raise HTTPException(status_code=403, detail=str(exc))

    prev_map = {str(o.get("id") or ""): o for o in prev_orders if isinstance(o, dict) and o.get("id")}
    next_map = {str(o.get("id") or ""): o for o in effective_orders if isinstance(o, dict) and o.get("id")}
    is_explicit_replace = allow_replace or allow_empty
    can_delete_os = user["role"] == "ADMINISTRADOR" or "delete_os" in user["permissions"]

    if is_explicit_replace and prev_orders and any(oid not in next_map for oid in prev_map):
        try:
            create_sync_snapshot_backup(conn, user["full_name"], "Backup automático pré-substituição de OS da Oficina")
        except Exception:
            pass

    normalized_out: List[Dict[str, Any]] = []
    for oid, next_o in next_map.items():
        prev_o = prev_map.get(oid)
        ex_row = conn.execute("SELECT version FROM workshop_orders WHERE id = ?", (oid,)).fetchone()
        changed = (
            prev_o is None
            or json.dumps({k: v for k, v in prev_o.items() if k != "version"}, sort_keys=True)
            != json.dumps({k: v for k, v in next_o.items() if k != "version"}, sort_keys=True)
        )
        next_ver = (int(ex_row["version"]) + (1 if changed else 0)) if ex_row else max(1, int(next_o.get("version") or 1))
        with_ver = {**next_o, "id": oid, "version": next_ver}
        normalized_out.append(with_ver)
        if not ex_row or changed:
            conn.execute(
                """
                INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  version = excluded.version,
                  data_json = excluded.data_json,
                  updated_by = excluded.updated_by,
                  updated_at = excluded.updated_at
                """,
                (oid, next_ver, json.dumps(with_ver), user["full_name"], now),
            )
    for oid, prev_o in prev_map.items():
        if oid not in next_map:
            if is_explicit_replace and can_delete_os:
                conn.execute("DELETE FROM workshop_orders WHERE id = ?", (oid,))
            else:
                normalized_out.append(prev_o)

    for k, v in (
        ("initialized", True),
        ("updatedAt", next_updated_at),
        ("orders", normalized_out),
        ("parts", effective_parts),
        ("config", effective_config),
    ):
        conn.execute(
            """
            INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (k, json.dumps(v), now),
        )
    record_audit_log(conn, "OFICINA", "OFICINA_STATE", f"Estado da Oficina salvo ({len(normalized_out)} OS)", user["full_name"], user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "update", "state", user["full_name"])
    for oid, next_o in next_map.items():
        prio_info = _build_priority_assigned_payload(prev_map.get(oid), {**next_o, "id": oid}, user)
        if prio_info:
            await ws_manager.broadcast("oficina", "priority_assigned", oid, user["full_name"], summary=prio_info[0], details=prio_info[1])
    return {"ok": True, "updatedAt": next_updated_at}


@app.post("/api/oficina/sync-stock-condition")
async def sync_stock_condition_from_oficina(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "conclude_os", "manage_scrap"])),
):
    clean_rg = str(payload.get("rg") or "").strip()
    condicao = str(payload.get("condicao") or "").strip()
    status = str(payload.get("status") or "").strip()
    obs = str(payload.get("obs") or "").strip()
    if not clean_rg or not condicao:
        raise HTTPException(status_code=400, detail="Informe RG e nova condição para atualizar o Estoque.")
    conn = get_connection()
    eq = conn.execute("SELECT rg, condicao, status FROM equipments WHERE rg = ? AND is_active = 1", (clean_rg,)).fetchone()
    if not eq:
        conn.close()
        raise HTTPException(status_code=404, detail=f"Equipamento RG {clean_rg} não encontrado no estoque ativo.")
    now = datetime.now(timezone.utc).isoformat()
    next_status = status or eq["status"]
    conn.execute(
        "UPDATE equipments SET condicao = ?, status = ?, updated_at = ?, updated_by = ? WHERE rg = ?",
        (condicao, next_status, now, user["full_name"], clean_rg),
    )
    sync_equipment_catalogs(conn)
    conn.execute(
        """
        INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at)
        VALUES (?, 'OFICINA_RETORNO', ?, ?, ?, ?)
        """,
        (
            clean_rg,
            f'Oficina atualizou condição para "{condicao}"' + (f" · {obs}" if obs else ""),
            json.dumps({"previousCondicao": eq["condicao"], "condicao": condicao, "previousStatus": eq["status"], "status": next_status}),
            user["full_name"],
            now,
        ),
    )
    record_audit_log(conn, "OFICINA", "SINCRONIZAR_ESTOQUE", f'Condição atualizada no Estoque para "{condicao}" via Oficina', user["full_name"], entity_rg=clean_rg, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "update", clean_rg, user["full_name"])
    return {"ok": True, "rg": clean_rg, "condicao": condicao, "status": next_status}


@app.post("/api/oficina/order/update-os-number")
async def update_oficina_order_os_number(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os"])),
):
    clean_order_id = str(payload.get("orderId") or "").strip()
    clean_old_os = str(payload.get("oldOs") or "").strip()
    clean_new_os = str(payload.get("newOs") or "").strip()
    clean_rg = str(payload.get("rg") or "").strip()

    if not clean_order_id or not clean_new_os:
        raise HTTPException(status_code=400, detail="Informe orderId e o novo número de OS.")

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    rows = conn.execute(
        "SELECT id, slot, file_name, rel_path, mime_type FROM oficina_attachments WHERE order_id = ?",
        (clean_order_id,),
    ).fetchall()

    renamed_count = 0
    rename_errors: List[str] = []
    safe_os = re.sub(r"[^a-zA-Z0-9_-]", "", clean_new_os) or "OS"
    for r in rows:
        moved_file = False
        try:
            ext = Path(r["file_name"]).suffix or ".jpg"
            new_file_name = f"{safe_os}_{r['slot']}{ext}"
            new_rel_path = f"{_sanitize_oficina_part(clean_order_id)}_{_sanitize_oficina_part(r['slot'])}_{new_file_name}"
            old_abs = _resolve_oficina_file(r["rel_path"])
            new_abs = _resolve_oficina_file(new_rel_path)
            moved_file = rename_file_without_overwrite(old_abs, new_abs)
            conn.execute(
                "UPDATE oficina_attachments SET file_name = ?, rel_path = ? WHERE id = ?",
                (new_file_name, new_rel_path, r["id"]),
            )
            renamed_count += 1
        except Exception as exc:
            if moved_file:
                try:
                    rename_file_without_overwrite(new_abs, old_abs)
                except OSError as rollback_error:
                    rename_errors.append(
                        f"{r['file_name']}: {exc}; também não foi possível restaurar o nome anterior: {rollback_error}"
                    )
                    continue
            rename_errors.append(f"{r['file_name']}: {exc}")

    if clean_rg:
        eq = conn.execute("SELECT id, rg, os FROM equipments WHERE rg = ? AND is_active = 1", (clean_rg,)).fetchone()
        if eq:
            conn.execute(
                "UPDATE equipments SET os = ?, updated_at = ?, updated_by = ? WHERE rg = ?",
                (clean_new_os, now, user["full_name"], clean_rg),
            )
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at) VALUES (?, 'OFICINA_NUMERO_OS', ?, ?, ?, ?)",
                (
                    clean_rg,
                    f'OS alterada de "{clean_old_os or "-"}" para "{clean_new_os}" na Oficina',
                    json.dumps({"previousOs": clean_old_os, "newOs": clean_new_os, "orderId": clean_order_id}),
                    user["full_name"],
                    now,
                ),
            )

    record_audit_log(
        conn,
        "OFICINA",
        "ALTERACAO_NUMERO_OS",
        f'Número da OS alterado de "{clean_old_os or "-"}" para "{clean_new_os}" ({renamed_count} anexo(s) renomeados; {len(rename_errors)} falha(s))',
        user["full_name"],
        entity_rg=clean_rg or None,
        entity_id=clean_order_id,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "update", clean_order_id, user["full_name"])
    return {
        "ok": not rename_errors,
        "orderId": clean_order_id,
        "newOs": clean_new_os,
        "renamedCount": renamed_count,
        "errors": rename_errors,
    }


@app.post("/api/oficina/sync-technician-parecer")
async def sync_technician_parecer(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os"])),
):
    clean_rg = str(payload.get("rg") or "").strip()
    clean_order_id = str(payload.get("orderId") or "").strip()
    clean_parecer = str(payload.get("parecerTecnico") or "").strip()
    clean_situacao = str(payload.get("situacao") or "").strip()
    clean_obs = str(payload.get("observacoes") or "").strip()
    temp_final = str(payload.get("temperaturaFinal") or "").strip()

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()

    if clean_rg:
        eq = conn.execute("SELECT id, rg, tag_comment FROM equipments WHERE rg = ? AND is_active = 1", (clean_rg,)).fetchone()
        if eq:
            comment = f"[Oficina: {clean_parecer or clean_situacao}]" + (f" {clean_obs}" if clean_obs else "")
            conn.execute(
                "UPDATE equipments SET tag_comment = ?, updated_at = ?, updated_by = ? WHERE rg = ?",
                (comment, now, user["full_name"], clean_rg),
            )
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at) VALUES (?, 'OFICINA_PARECER', ?, ?, ?, ?)",
                (
                    clean_rg,
                    f'Parecer Técnico da Oficina: {clean_parecer or "-"} ({clean_situacao or "-"})' + (f" · Obs: {clean_obs}" if clean_obs else ""),
                    json.dumps({"parecerTecnico": clean_parecer, "situacao": clean_situacao, "observacoes": clean_obs, "temperaturaFinal": temp_final, "orderId": clean_order_id}),
                    user["full_name"],
                    now,
                ),
            )

    record_audit_log(
        conn,
        "OFICINA",
        "PARECER_TECNICO",
        f'Parecer registrado por {user["full_name"]}: "{clean_parecer or "-"}" ({clean_situacao or "-"})' + (f" no RG {clean_rg}" if clean_rg else ""),
        user["full_name"],
        entity_rg=clean_rg or None,
        entity_id=clean_order_id,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    if clean_rg:
        await ws_manager.broadcast("equipments", "update", clean_rg, user["full_name"])
    await ws_manager.broadcast("oficina", "update", clean_order_id, user["full_name"])
    return {"ok": True}


@app.post("/api/oficina/technician-presence")
async def notify_technician_presence(
    request: Request,
    user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "edit_os", "create_os"])),
):
    conn = get_connection()
    now_dt = datetime.now(timezone.utc)
    now = now_dt.isoformat()
    user_name = user.get("full_name") or user.get("username") or "Técnico"
    summary = f"{user_name} acessou a Área do Técnico"
    recent = conn.execute(
        "SELECT id, created_at FROM technician_activity_logs WHERE user_id = ? AND action_type = 'ENTRADA' ORDER BY id DESC LIMIT 1",
        (user["id"],),
    ).fetchone()
    logged_id = recent["id"] if recent else 0
    is_dup = False
    if recent and recent["created_at"]:
        try:
            prev_dt = datetime.fromisoformat(str(recent["created_at"]).replace("Z", "+00:00"))
            is_dup = (now_dt - prev_dt).total_seconds() < 30
        except Exception:
            is_dup = False
    if not is_dup:
        cur = conn.execute(
            "INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, 'ENTRADA', '', '', ?, ?, 0, ?)",
            (user["id"], user_name, summary, json.dumps({"role": user.get("role"), "userAgent": str(request.headers.get("user-agent", ""))[:120]}), now),
        )
        logged_id = int(cur.lastrowid or 0)
        record_audit_log(conn, "OFICINA", "ACESSO_TECNICO", summary, user_name, user_id=user["id"])
        conn.commit()
    conn.close()
    if not is_dup:
        await ws_manager.broadcast(
            "technician_activity",
            "entry",
            logged_id,
            user_name,
            summary=summary,
            details={"actionType": "ENTRADA", "userName": user_name, "actorId": user["id"], "actorUsername": user.get("username", "")},
        )
    return {"ok": True, "id": logged_id}


@app.post("/api/oficina/technician-update")
async def technician_update_order(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os"])),
):
    clean_order_id = str(payload.get("orderId") or "").strip()
    clean_rg = str(payload.get("rg") or "").strip()
    patch = payload.get("patch") if isinstance(payload.get("patch"), dict) else {}
    summary_text = str(payload.get("summary") or "").strip()
    if not clean_order_id and not clean_rg:
        raise HTTPException(status_code=400, detail="Informe orderId ou rg da OS.")

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    orders: List[Dict[str, Any]] = _read_workshop_orders(conn)
    if not orders:
        ord_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'orders'").fetchone()
        if ord_row:
            try:
                parsed = json.loads(ord_row["value_json"])
                if isinstance(parsed, list):
                    orders = [dict(x) for x in parsed if isinstance(x, dict)]
            except Exception:
                orders = []

    target_norm = normalize_rg_for_lookup(clean_rg)
    idx = -1
    if clean_order_id:
        for i, o in enumerate(orders):
            if str(o.get("id") or "") == clean_order_id:
                idx = i
                break
    if idx < 0 and target_norm:
        for i, o in enumerate(orders):
            if normalize_rg_for_lookup(str(o.get("rg") or "")) != target_norm:
                continue
            if isinstance(o.get("concluidoManual"), bool):
                if not o.get("concluidoManual"):
                    idx = i
                    break
            elif "CONCLU" not in str(o.get("statusOS") or "").upper() and not o.get("dataConclusao"):
                idx = i
                break

    prev_order_snapshot: Optional[Dict[str, Any]] = dict(orders[idx]) if idx >= 0 else None

    if idx >= 0:
        if str(user.get("role") or "").strip().upper() == "TECNICO" and is_order_locked_for_technician_state(orders[idx]):
            conn.close()
            raise HTTPException(
                status_code=403,
                detail=get_technician_lock_reason_message(orders[idx]),
            )
        updated_order = dict(orders[idx])
    else:
        eq = conn.execute("SELECT * FROM equipments WHERE rg = ? AND is_active = 1", (clean_rg,)).fetchone() if clean_rg else None
        today_br = today_br_sp()
        updated_order = {
            "id": clean_order_id or f"os-tech-{int(datetime.now(timezone.utc).timestamp() * 1000)}",
            "createdAt": now,
            "osOrcamento": str(patch.get("osOrcamento") or ""),
            "osReprocesso": "",
            "situacaoAtual": "PENDENTE",
            "tipoManutencao": "REPROCESSO",
            "cdd": str(patch.get("cdd") or (eq["cdd"] if eq else "") or ""),
            "marca": str(patch.get("marca") or (eq["logomarca"] if eq else "") or ""),
            "rg": clean_rg or (eq["rg"] if eq else ""),
            "modelo": str(patch.get("modelo") or (eq["modelo"] if eq else "") or ""),
            "referenciaAmbev": str(patch.get("referenciaAmbev") or (eq["etiqueta"] if eq else "") or ""),
            "stockOrigin": bool(patch.get("stockOrigin")),
            "dataEntradaEstoque": str(eq["data_estoque"] if eq else ""),
            "dataAvaliacao": today_br,
            "dataFinalizacao": "",
            "dataPrevisao": "",
            "previsaoEntrega": "",
            "dataConclusao": "",
            "statusOS": "PENDENTE",
            "valor": 0,
            "tecnico": user["full_name"],
            "tecnicoResponsavel": user["full_name"],
            "recapOrcado": "",
            "statusChecklist": "PENDENTE",
            "encerradoColdOrcamento": False,
            "encerradoColdReprocesso": False,
            "concluidoManual": False,
            "checklistTecnico": [],
            "parecerTecnico": "",
            "observacoes": "",
            "pecasSelecionadas": [],
            "resumoPecas": "",
            "pecasObservacao": "",
            "temperaturaFinal": "",
            "anexos": [],
            "historico": [],
        }

    allowed_tech_fields = (
        "parecerTecnico", "pecasSelecionadas", "pecasQuantidades", "pecasObservacoesMapa",
        "resumoPecas", "pecasObservacao", "observacoes", "temperaturaFinal",
        "checklistTecnico", "statusChecklist", "checklistPdfData", "anexos",
        "tecnicoResponsavel", "etapaOperacional", "motivoParada", "motivoParadaDetalhe",
        "motivoParadaPecaNome", "motivoParadaEm", "motivoParadaPor",
        "situacaoAtual", "statusOS",
        "avaliado", "avaliadoPor", "avaliadoEm",
        "avaliadoPorPerfil", "avaliadoResumo",
        "auditadoPor", "auditadoEm", "auditadoPorPerfil", "auditadoResumo",
        "enviadoMetalfrio", "enviadoMetalfrioEm", "enviadoMetalfrioPor",
        "lastTouchedBy", "lastTouchedAt", "lastTouchedSummary",
    )
    valid_stages = {"", "AVALIACAO", "REPARO", "HIGIENIZACAO", "TESTE", "EMBALAGEM"}
    valid_pause_reasons = {"", "PECA", "TECNICO", "METALFRIO", "OUTRO"}
    allowed_tech_situations = {
        "AGUARDANDO AVALIACAO",
        "AGUARDANDO PECA",
        "PARADA",
        "EM CONSERTO",
        "EM ANALISE",
        "PENDENTE",
        "EM ABERTO",
    }
    can_evaluate = str(user.get("role") or "").strip().upper() == "TECNICO"
    for k in allowed_tech_fields:
        if k in patch:
            if k == "anexos" and not isinstance(patch[k], list):
                continue
            if k == "etapaOperacional":
                st_norm = str(patch[k] or "").strip().upper()
                if st_norm not in valid_stages:
                    continue
                updated_order[k] = st_norm
                continue
            if k == "motivoParada":
                pause_norm = str(patch[k] or "").strip().upper()
                if pause_norm not in valid_pause_reasons:
                    continue
                updated_order[k] = pause_norm
                continue
            if k in ("situacaoAtual", "statusOS") and can_evaluate:
                if normalize_workshop_text(patch[k]) not in allowed_tech_situations:
                    continue
            updated_order[k] = patch[k]
    if not isinstance(updated_order.get("anexos"), list):
        updated_order["anexos"] = []

    is_pause_update = bool(str(patch.get("motivoParada") or "").strip())
    is_part_request_update = bool(payload.get("partRequestUpdate"))
    if can_evaluate and not is_pause_update and not is_part_request_update and not str(updated_order.get("parecerTecnico") or "").strip():
        conn.close()
        raise HTTPException(
            status_code=400,
            detail='Obrigatório: marque ou digite o Parecer Técnico (pode ser "EM ANÁLISE") antes de salvar.',
        )
    prev_return_motivo = str(updated_order.get("devolvidoAoTecnicoMotivo") or "").strip()
    was_returned = bool(
        prev_return_motivo
        or str(updated_order.get("devolvidoAoTecnicoEm") or "").strip()
        or str(updated_order.get("devolvidoAoTecnicoPor") or "").strip()
    )
    stamp_br = now_br_sp()
    if can_evaluate and patch.get("avaliado") is not False and (not is_part_request_update or bool(str(updated_order.get("parecerTecnico") or "").strip())):
        updated_order["avaliado"] = True
        updated_order["avaliadoPor"] = str(patch.get("avaliadoPor") or user["full_name"])
        updated_order["avaliadoEm"] = str(patch.get("avaliadoEm") or now)
        updated_order["avaliadoPorPerfil"] = "TECNICO"
        updated_order["avaliadoResumo"] = str(patch.get("avaliadoResumo") or summary_text or updated_order.get("lastTouchedSummary") or "")
        updated_order["tecnicoResponsavel"] = str(patch.get("tecnicoResponsavel") or updated_order.get("tecnicoResponsavel") or user["full_name"])
        updated_order["tecnico"] = str(updated_order.get("tecnico") or updated_order.get("tecnicoResponsavel") or user["full_name"])
        updated_order["lastTouchedBy"] = str(patch.get("lastTouchedBy") or user["full_name"])
        updated_order["lastTouchedAt"] = str(patch.get("lastTouchedAt") or now)
        if summary_text:
            updated_order["lastTouchedSummary"] = summary_text
        if was_returned and not is_pause_update and not is_part_request_update:
            updated_order["devolvidoAoTecnicoPor"] = ""
            updated_order["devolvidoAoTecnicoEm"] = ""
            updated_order["devolvidoAoTecnicoMotivo"] = ""
            updated_order["aguardandoConferenciaOrigem"] = "TECNICO"
            updated_order["aguardandoConferenciaPor"] = user["full_name"]
            updated_order["aguardandoConferenciaEm"] = stamp_br
            updated_order["aguardandoConferenciaObs"] = (
                f"Tratativa enviada pelo técnico (Devolução: {prev_return_motivo})"
                if prev_return_motivo
                else "Tratativa de devolução enviada pelo técnico"
            )
            updated_order["conferido"] = False
            updated_order["conferidoEm"] = ""
            updated_order["conferidoPor"] = ""
            updated_order["customTabId"] = ""
            updated_order["pinnedTabId"] = "tech_bench"
        updated_order["solicitacaoReabertura"] = False
        updated_order["solicitacaoReaberturaPor"] = ""
        updated_order["solicitacaoReaberturaEm"] = ""
        updated_order["solicitacaoReaberturaMotivo"] = ""
    elif can_evaluate and is_part_request_update:
        updated_order["lastTouchedBy"] = str(patch.get("lastTouchedBy") or user["full_name"])
        updated_order["lastTouchedAt"] = str(patch.get("lastTouchedAt") or now)
        if summary_text:
            updated_order["lastTouchedSummary"] = summary_text
    elif not can_evaluate:
        existing = orders[idx] if idx >= 0 else {}
        updated_order["avaliado"] = bool(existing.get("avaliado"))
        updated_order["avaliadoPor"] = str(existing.get("avaliadoPor") or "")
        updated_order["avaliadoEm"] = str(existing.get("avaliadoEm") or "")
        updated_order["avaliadoPorPerfil"] = str(existing.get("avaliadoPorPerfil") or "")
        updated_order["avaliadoResumo"] = str(existing.get("avaliadoResumo") or "")
        updated_order["auditadoPor"] = str(patch.get("auditadoPor") or user["full_name"])
        updated_order["auditadoEm"] = str(patch.get("auditadoEm") or now)
        updated_order["auditadoPorPerfil"] = str(user.get("role") or "")
        updated_order["auditadoResumo"] = str(patch.get("auditadoResumo") or summary_text or "Auditoria / Revisão")
        if "concluidoManual" in patch:
            updated_order["concluidoManual"] = bool(patch.get("concluidoManual"))
        if "concluidoEm" in patch:
            updated_order["concluidoEm"] = str(patch.get("concluidoEm") or "")
        if "concluidoPor" in patch:
            updated_order["concluidoPor"] = str(patch.get("concluidoPor") or "")
        if "dataFinalizacao" in patch:
            updated_order["dataFinalizacao"] = str(patch.get("dataFinalizacao") or "")
        if "pinnedTabId" in patch:
            updated_order["pinnedTabId"] = str(patch.get("pinnedTabId") or "")
        if "customTabId" in patch:
            updated_order["customTabId"] = str(patch.get("customTabId") or "")

    if can_evaluate:
        updated_order = sanitize_technician_order_mutation(prev_order_snapshot, updated_order, user["full_name"], stamp_br)
    became_waiting_troca = (
        is_order_waiting_troca_peca_approval_state(updated_order)
        and not is_order_waiting_troca_peca_approval_state(prev_order_snapshot or {})
    )
    if can_evaluate:
        is_initial_part_save = (
            is_parecer_troca_de_peca_state(updated_order.get("parecerTecnico"))
            and not is_order_waiting_troca_peca_approval_state(updated_order)
            and str(updated_order.get("trocaPecaAprovacaoStatus") or "").strip().upper() != "APROVADO"
        )
        parts_resumo = str(updated_order.get("resumoPecas") or "").strip()
        pause_label = str(
            updated_order.get("motivoParadaPecaNome")
            or updated_order.get("motivoParadaDetalhe")
            or updated_order.get("motivoParada")
            or ""
        ).strip()
        send_type = "ATUALIZACAO"
        send_summary = str(
            updated_order.get("avaliadoResumo")
            or summary_text
            or updated_order.get("parecerTecnico")
            or "Atualização técnica"
        ).strip()
        if became_waiting_troca:
            send_type = "APROVACAO_TROCA_PECA"
            send_summary = f"2ª troca de peça: {parts_resumo}" if parts_resumo else "Solicitação de aprovação para 2ª troca de peça"
        elif was_returned and not is_pause_update and not is_part_request_update:
            send_type = "TRATATIVA"
            send_summary = f"Tratativa: {prev_return_motivo}" if prev_return_motivo else "Tratativa enviada pelo técnico"
        elif is_pause_update:
            send_type = "PAUSADA"
            send_summary = f"Pausada: {pause_label}" if pause_label else "OS pausada pelo técnico"
        elif is_initial_part_save or is_part_request_update:
            send_type = "PEDIDO_PECA"
            send_summary = f"Pedido de peças: {parts_resumo}" if parts_resumo else "Pedido inicial de peças (Troca de Peça)"
        updated_order["customTabId"] = ""
        updated_order["pinnedTabId"] = "tech_bench"
        updated_order["ultimoEnvioTecnicoEm"] = stamp_br
        updated_order["ultimoEnvioTecnicoPor"] = user["full_name"]
        updated_order["ultimoEnvioTecnicoTipo"] = send_type
        updated_order["ultimoEnvioTecnicoResumo"] = send_summary

    hist_entry = payload.get("historyEntry")
    if isinstance(hist_entry, dict):
        prev_hist = updated_order.get("historico") if isinstance(updated_order.get("historico"), list) else []
        updated_order["historico"] = [hist_entry, *prev_hist][:80]
    elif can_evaluate and was_returned:
        prev_hist = updated_order.get("historico") if isinstance(updated_order.get("historico"), list) else []
        updated_order["historico"] = [
            {
                "at": stamp_br,
                "action": f"Tratativa de devolução salva por {user['full_name']}",
                "detail": f"Motivo tratado: {prev_return_motivo}" if prev_return_motivo else "Devolução tratada pelo técnico",
            },
            *prev_hist,
        ][:80]
    if became_waiting_troca:
        prev_hist = updated_order.get("historico") if isinstance(updated_order.get("historico"), list) else []
        updated_order["historico"] = [
            {
                "at": stamp_br,
                "action": f'2ª solicitação de "TROCA DE PEÇA" registrada por {user["full_name"]}',
                "detail": "OS bloqueada automaticamente aguardando aprovação do ADM.",
            },
            *prev_hist,
        ][:80]

    final_order_id = str(updated_order.get("id") or clean_order_id)
    ex_order_row = conn.execute("SELECT version FROM workshop_orders WHERE id = ?", (final_order_id,)).fetchone()
    next_version = int(ex_order_row["version"]) + 1 if ex_order_row else max(1, int(updated_order.get("version") or 1))
    updated_order["id"] = final_order_id
    updated_order["version"] = next_version
    updated_order["anexos"] = _merge_live_server_attachments_into_anexos(conn, final_order_id, updated_order.get("anexos"))

    if idx >= 0:
        orders[idx] = updated_order
    else:
        orders.insert(0, updated_order)

    ex_count_row = conn.execute("SELECT COUNT(*) as c FROM workshop_orders").fetchone()
    if int(ex_count_row["c"] if ex_count_row else 0) == 0 and orders:
        for ord_item in orders:
            oid_val = str(ord_item.get("id") or "").strip()
            if not oid_val:
                continue
            ver_val = max(1, int(ord_item.get("version") or 1))
            conn.execute(
                """
                INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  version = excluded.version,
                  data_json = excluded.data_json,
                  updated_by = excluded.updated_by,
                  updated_at = excluded.updated_at
                """,
                (oid_val, ver_val, json.dumps({**ord_item, "id": oid_val, "version": ver_val}), user["full_name"], now),
            )
    else:
        conn.execute(
            """
            INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              version = excluded.version,
              data_json = excluded.data_json,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at
            """,
            (final_order_id, next_version, json.dumps(updated_order), user["full_name"], now),
        )
    next_updated_at = _sync_workshop_orders_mirror(conn)
    final_rg = str(updated_order.get("rg") or clean_rg).strip()
    clean_parecer = str(updated_order.get("parecerTecnico") or "").strip()
    clean_obs = str(updated_order.get("observacoes") or "").strip()
    clean_situacao = str(updated_order.get("situacaoAtual") or updated_order.get("statusOS") or "").strip()
    clean_parts = str(updated_order.get("resumoPecas") or "").strip()
    checklist_status = str(updated_order.get("statusChecklist") or "").upper()
    checklist_done = checklist_status in ("CHECKLIST FEITO", "OK")
    act_summary = summary_text or (
        f"{user['full_name']} atualizou RG {final_rg or '-'}"
        + (f" · {clean_parecer}" if clean_parecer else "")
        + (f" · Peças: {clean_parts}" if clean_parts else "")
        + (" · CHECKLIST FEITO" if checklist_done else "")
    )

    if final_rg:
        eq_row = conn.execute("SELECT id, rg, tag_comment FROM equipments WHERE rg = ? AND is_active = 1", (final_rg,)).fetchone()
        if eq_row:
            prev_tag = str(eq_row["tag_comment"] or "").strip()
            oficina_part = f"[Oficina: {clean_parecer or clean_situacao}]" + (f" Peças: {clean_parts}." if clean_parts else "") + (f" {clean_obs}" if clean_obs else "")
            cleaned_prev = re.sub(r"[\s|·-]+$", "", re.sub(r"\[Oficina:[^\]]*\].*$", "", prev_tag)).strip()
            comment = f"{cleaned_prev} | {oficina_part}" if cleaned_prev else oficina_part
            conn.execute("UPDATE equipments SET tag_comment = ?, updated_at = ?, updated_by = ? WHERE rg = ?", (comment, now, user["full_name"], final_rg))
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at) VALUES (?, 'OFICINA_PARECER', ?, ?, ?, ?)",
                (final_rg, act_summary, json.dumps({"parecerTecnico": clean_parecer, "resumoPecas": clean_parts, "statusChecklist": updated_order.get("statusChecklist"), "orderId": final_order_id}), user["full_name"], now),
            )

    conn.execute(
        "INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, 'ATUALIZACAO', ?, ?, ?, ?, 0, ?)",
        (
            user["id"],
            user["full_name"],
            final_order_id,
            final_rg,
            act_summary,
            json.dumps({
                "parecerTecnico": clean_parecer,
                "pecasSelecionadas": updated_order.get("pecasSelecionadas") or [],
                "resumoPecas": clean_parts,
                "statusChecklist": updated_order.get("statusChecklist") or "PENDENTE",
                "temperaturaFinal": updated_order.get("temperaturaFinal") or "",
            }),
            now,
        ),
    )
    record_audit_log(conn, "OFICINA", "ATUALIZACAO_TECNICO", act_summary, user["full_name"], entity_rg=final_rg or None, entity_id=final_order_id, user_id=user["id"])
    conn.commit()
    conn.close()

    if final_rg:
        await ws_manager.broadcast("equipments", "update", final_rg, user["full_name"])
    await ws_manager.broadcast("oficina", "update", final_order_id, user["full_name"])
    await ws_manager.broadcast(
        "technician_activity",
        "update",
        final_order_id,
        user["full_name"],
        summary=act_summary,
        details={"orderId": final_order_id, "rg": final_rg, "osOrcamento": str(updated_order.get("osOrcamento") or "").strip(), "actionType": "ATUALIZACAO", "checklistDone": checklist_done, "actorId": user["id"], "actorUsername": user.get("username", "")},
    )
    if became_waiting_troca:
        os_label_t = str(updated_order.get("osOrcamento") or final_order_id)
        troca_summary = f"OS {os_label_t}{f' (RG {final_rg})' if final_rg else ''} marcou TROCA DE PEÇA e aguarda aprovação do ADM"
        await ws_manager.broadcast(
            "oficina",
            "troca_peca_pending",
            final_order_id,
            user["full_name"],
            summary=troca_summary,
            details={"orderId": final_order_id, "rg": final_rg, "osOrcamento": os_label_t, "actorId": user["id"], "actorUsername": user.get("username", "")},
        )
    return {"ok": True, "updatedAt": next_updated_at, "order": updated_order}


_SQL_NORM_RG_COL = "REPLACE(REPLACE(REPLACE(REPLACE(UPPER(TRIM(rg)), '-', ''), '.', ''), ' ', ''), '/', '')"
_SQL_NORM_EQUIP_RG_COL = "REPLACE(REPLACE(REPLACE(REPLACE(UPPER(TRIM(equipment_rg)), '-', ''), '.', ''), ' ', ''), '/', '')"


def _norm_rg_compact(val: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(val or "").strip().upper())


@app.get("/api/oficina/attachments/list")
def list_oficina_attachments(
    orderId: str = "",
    rg: str = "",
    _user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "view_stock", "edit_os"])),
):
    conn = get_connection()
    ensure_oficina_attachments_schema(conn)
    rows: list = []
    clean_oid = orderId.strip()
    rg_norm = _norm_rg_compact(rg)
    try:
        if clean_oid and rg_norm:
            rows = [dict(r) for r in conn.execute(f"SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? OR (TRIM(rg) != '' AND {_SQL_NORM_RG_COL} = ?) ORDER BY uploaded_at DESC", (clean_oid, rg_norm)).fetchall()]
        elif clean_oid:
            rows = [dict(r) for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? ORDER BY uploaded_at DESC", (clean_oid,)).fetchall()]
        elif rg_norm:
            rows = [dict(r) for r in conn.execute(f"SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE TRIM(rg) != '' AND {_SQL_NORM_RG_COL} = ? ORDER BY uploaded_at DESC", (rg_norm,)).fetchall()]
        else:
            rows = [dict(r) for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments ORDER BY uploaded_at DESC LIMIT 5000").fetchall()]
    except Exception:
        try:
            if clean_oid:
                raw_rows = conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments WHERE order_id = ? ORDER BY uploaded_at DESC", (clean_oid,)).fetchall()
            elif rg_norm:
                raw_rows = []
            else:
                raw_rows = conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments ORDER BY uploaded_at DESC LIMIT 5000").fetchall()
            rows = [{**dict(r), "rg": "", "uploaded_by": "Sistema"} for r in raw_rows]
        except Exception:
            rows = []

    stock_atts: list = []
    try:
        if rg_norm:
            stock_atts = [dict(r) for r in conn.execute(f"SELECT id, equipment_rg, category, original_name, mime_type, size_bytes, uploaded_by, created_at FROM attachments WHERE {_SQL_NORM_EQUIP_RG_COL} = ? ORDER BY created_at DESC", (rg_norm,)).fetchall()]
        else:
            stock_atts = [dict(r) for r in conn.execute("SELECT id, equipment_rg, category, original_name, mime_type, size_bytes, uploaded_by, created_at FROM attachments ORDER BY created_at DESC LIMIT 5000").fetchall()]
    except Exception:
        stock_atts = []

    conn.close()
    return {"attachments": rows, "stockAttachments": stock_atts}


@app.get("/api/oficina/images-folder")
def get_oficina_images_folder_info(
    _user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "manage_settings", "manage_backups", "manage_attachments"]))
):
    try:
        return inspect_oficina_images_directory()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.put("/api/oficina/images-folder")
async def update_oficina_images_folder(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["manage_settings", "manage_backups", "manage_attachments"])),
):
    directory = str(payload.get("directory") or "").strip()
    mode = "use_existing" if str(payload.get("mode") or "") == "use_existing" else "migrate"
    try:
        result = set_oficina_images_directory(directory, mode=mode)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    conn = get_connection()
    record_audit_log(
        conn,
        "OFICINA",
        "PASTA_IMAGENS_OFICINA",
        f"Pasta de imagens da oficina alterada ({mode}): {result['directory']} ({result['copiedFiles']} copiadas, {result['skippedFiles']} mantidas)",
        user["full_name"],
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("settings", "oficina-images-folder", result["directory"], user["full_name"])
    return {"ok": True, **result}


@app.post("/api/oficina/images-folder/reindex")
def reindex_oficina_images_folder(
    user: Dict[str, Any] = Depends(require_any_perm(["manage_settings", "manage_backups", "manage_attachments", "edit_os"])),
):
    images_dir = Path(get_oficina_images_directory()).resolve()
    disk_files: Dict[str, str] = {}
    if images_dir.exists():
        for item in images_dir.rglob("*"):
            if item.is_file():
                disk_files[item.name.lower()] = item.relative_to(images_dir).as_posix()

    conn = get_connection()
    rows = conn.execute("SELECT id, order_id, slot, file_name, rel_path FROM oficina_attachments").fetchall()
    found = 0
    recovered = 0
    missing = 0
    for row in rows:
        try:
            abs_path = _resolve_oficina_file(row["rel_path"])
            exists = abs_path.is_file()
        except Exception:
            exists = False
        if exists:
            found += 1
            continue
        prefix = f"{_sanitize_oficina_part(row['order_id'])}_{_sanitize_oficina_part(row['slot'])}_".lower()
        match_rel = disk_files.get(Path(row["rel_path"]).name.lower()) or disk_files.get(str(row["file_name"] or "").lower())
        if not match_rel:
            for fname_lower, rel in disk_files.items():
                if fname_lower.startswith(prefix):
                    match_rel = rel
                    break
        if match_rel:
            conn.execute("UPDATE oficina_attachments SET rel_path = ? WHERE id = ?", (match_rel, row["id"]))
            recovered += 1
        else:
            missing += 1
    conn.commit()
    conn.close()
    return {"ok": True, "directory": str(images_dir), "total": len(rows), "found": found, "recovered": recovered, "missing": missing}


@app.get("/api/oficina/attachments/{order_id}/{slot}/raw")
def get_oficina_attachment_raw(
    order_id: str,
    slot: str,
    download: str = "0",
    rg: str = "",
    _user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "view_stock", "edit_os"])),
):
    clean_slot = slot.strip()
    if clean_slot not in VALID_OFICINA_SLOTS:
        raise HTTPException(status_code=400, detail="Slot de anexo da oficina inválido.")
    conn = get_connection()
    rg_norm = _norm_rg_compact(rg)
    row = conn.execute(
        "SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at FROM oficina_attachments WHERE order_id = ? AND slot = ?",
        (order_id.strip(), clean_slot),
    ).fetchone()
    if not row and rg_norm:
        row = conn.execute(
            f"SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at FROM oficina_attachments WHERE TRIM(rg) != '' AND {_SQL_NORM_RG_COL} = ? AND slot = ? ORDER BY uploaded_at DESC LIMIT 1",
            (rg_norm, clean_slot),
        ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Anexo da oficina não encontrado.")
    abs_path = _resolve_oficina_file(row["rel_path"])
    if not abs_path.exists():
        raise HTTPException(status_code=404, detail="Arquivo físico do anexo não encontrado.")
    content_type, force_attachment = get_safe_serving_meta(row["mime_type"], row["file_name"])
    disp = "attachment" if (download == "1" or force_attachment) else "inline"
    safe_header_name = urllib.parse.quote(Path(row["file_name"]).name)
    headers = {
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": f'{disp}; filename="{safe_header_name}"',
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        "Pragma": "no-cache",
        "Expires": "0",
    }
    if row["uploaded_at"]:
        headers["X-Attachment-Uploaded-At"] = str(row["uploaded_at"])
    return FileResponse(str(abs_path), media_type=content_type, headers=headers)


def _prepare_oficina_attachments_temp_files(
    order_id: str,
    requested_slot: str = "",
    rg: str = "",
    os_label: str = "",
    alternate_order_ids: Optional[List[str]] = None,
) -> Tuple[Path, Dict[str, Path]]:
    """
    Copia os anexos validados de uma OS para uma pasta temporária limpa
    (%TEMP%/TEC_Anexos_OS/OS_<label>) sem alterar ou mover os arquivos originais.
    Reaproveita arquivos já copiados quando tamanho e mtime são idênticos.
    """
    import tempfile

    clean_slot = str(requested_slot or "").strip()
    if clean_slot and clean_slot not in VALID_OFICINA_SLOTS:
        raise HTTPException(status_code=400, detail="Slot de anexo da oficina inválido.")

    clean_rg = str(rg or "").strip()
    rg_norm = _norm_rg_compact(clean_rg)
    os_label_raw = str(os_label or clean_rg or order_id or "OS").strip()
    safe_folder_label = re.sub(r"[^a-zA-Z0-9_-]", "_", os_label_raw)[:60] or "OS"
    alt_ids = (
        [str(v).strip() for v in alternate_order_ids if str(v or "").strip()]
        if isinstance(alternate_order_ids, list)
        else []
    )
    all_order_ids = list(dict.fromkeys([oid for oid in [str(order_id or "").strip(), *alt_ids] if oid]))

    conn = get_connection()
    collected: List[sqlite3.Row] = []
    for oid in all_order_ids:
        rows = conn.execute(
            "SELECT order_id, slot, file_name, rel_path, uploaded_at FROM oficina_attachments WHERE order_id = ? ORDER BY uploaded_at DESC",
            (oid,),
        ).fetchall()
        collected.extend(rows)
    if rg_norm:
        rg_rows = conn.execute(
            f"SELECT order_id, slot, file_name, rel_path, uploaded_at FROM oficina_attachments WHERE TRIM(rg) != '' AND {_SQL_NORM_RG_COL} = ? ORDER BY uploaded_at DESC",
            (rg_norm,),
        ).fetchall()
        collected.extend(rg_rows)
    conn.close()

    by_slot: Dict[str, sqlite3.Row] = {}
    for r in collected:
        slot_key = str(r["slot"] or "")
        if slot_key and slot_key not in by_slot:
            by_slot[slot_key] = r

    export_dir = Path(tempfile.gettempdir()) / "TEC_Anexos_OS" / f"OS_{safe_folder_label}"
    export_dir.mkdir(parents=True, exist_ok=True)

    target_slots = (
        {clean_slot: by_slot[clean_slot]}
        if clean_slot and clean_slot in by_slot
        else by_slot
    )

    copied_by_slot: Dict[str, Path] = {}
    kept_names: Set[str] = set()
    for slot_key, r in target_slots.items():
        try:
            src_abs = _resolve_oficina_file(r["rel_path"])
            if not src_abs.exists():
                continue
            raw_name = Path(str(r["file_name"] or f"{safe_folder_label}_{slot_key}.jpg")).name
            clean_name = re.sub(r"[^a-zA-Z0-9._-]", "_", raw_name) or f"{slot_key}.jpg"
            dest_abs = export_dir / clean_name
            kept_names.add(clean_name.lower())

            needs_copy = True
            if dest_abs.exists():
                try:
                    src_st = src_abs.stat()
                    dst_st = dest_abs.stat()
                    if src_st.st_size == dst_st.st_size and int(src_st.st_mtime) == int(dst_st.st_mtime):
                        needs_copy = False
                except OSError:
                    needs_copy = True

            if needs_copy:
                shutil.copy2(str(src_abs), str(dest_abs))
            copied_by_slot[slot_key] = dest_abs
        except Exception:
            continue

    if not clean_slot:
        for existing in export_dir.iterdir():
            try:
                if existing.is_file() and existing.name.lower() not in kept_names:
                    existing.unlink()
            except OSError:
                pass

    return export_dir, copied_by_slot


def _prepare_native_drag_files_for_desktop(
    order_id: str,
    slot: str = "",
    rg: str = "",
    os_label: str = "",
    alternate_order_ids: Optional[List[str]] = None,
) -> List[Path]:
    clean_slot = str(slot or "").strip()
    _export_dir, copied_by_slot = _prepare_oficina_attachments_temp_files(
        order_id=order_id,
        requested_slot=clean_slot,
        rg=rg,
        os_label=os_label,
        alternate_order_ids=alternate_order_ids,
    )
    if clean_slot:
        fp = copied_by_slot.get(clean_slot)
        return [fp] if fp and fp.exists() else []
    return [p for p in copied_by_slot.values() if p.exists()]


@app.post("/api/oficina/attachments/{order_id}/open-in-explorer")
def open_oficina_attachments_in_explorer(
    order_id: str,
    request: Request,
    payload: Dict[str, Any] = Body(default={}),
    _user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "view_stock", "edit_os"])),
):
    client_host = (request.client.host if request.client else "").strip()
    forwarded_for = (request.headers.get("x-forwarded-for") or "").strip()
    is_loopback = (not forwarded_for) and client_host in ("127.0.0.1", "::1", "localhost", "::ffff:127.0.0.1")

    if os.name != "nt" or not is_loopback:
        return {
            "ok": False,
            "supported": False,
            "message": "Abrir pasta no Windows está disponível no programa instalado localmente no PC.",
        }

    requested_slot = str(payload.get("slot") or "").strip()
    rg = str(payload.get("rg") or "").strip()
    os_label_raw = str(payload.get("osLabel") or rg or order_id or "OS").strip()
    raw_alts = payload.get("alternateOrderIds") or []
    alt_ids = [str(v).strip() for v in raw_alts if str(v or "").strip()] if isinstance(raw_alts, list) else []

    export_dir, copied_by_slot = _prepare_oficina_attachments_temp_files(
        order_id=order_id,
        requested_slot="",
        rg=rg,
        os_label=os_label_raw,
        alternate_order_ids=alt_ids,
    )

    if not copied_by_slot:
        raise HTTPException(status_code=404, detail="Nenhum arquivo físico encontrado para esta OS.")

    selected_target = copied_by_slot.get(requested_slot) if requested_slot else None
    try:
        if selected_target is not None:
            subprocess.Popen(["explorer.exe", f"/select,{str(selected_target)}"])
        else:
            subprocess.Popen(["explorer.exe", str(export_dir)])
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Falha ao abrir pasta no Windows Explorer: {exc}") from exc

    return {"ok": True, "supported": True, "count": len(copied_by_slot), "folderPath": str(export_dir)}


@app.get("/api/oficina/attachments/{order_id}/{slot}")
def get_oficina_attachment(
    order_id: str,
    slot: str,
    rg: str = "",
    _user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "view_stock", "edit_os"])),
):
    clean_slot = slot.strip()
    if clean_slot not in VALID_OFICINA_SLOTS:
        raise HTTPException(status_code=400, detail="Slot de anexo da oficina inválido.")
    conn = get_connection()
    rg_norm = _norm_rg_compact(rg)
    row = conn.execute(
        "SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? AND slot = ?",
        (order_id.strip(), clean_slot),
    ).fetchone()
    if not row and rg_norm:
        row = conn.execute(
            f"SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE TRIM(rg) != '' AND {_SQL_NORM_RG_COL} = ? AND slot = ? ORDER BY uploaded_at DESC LIMIT 1",
            (rg_norm, clean_slot),
        ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Anexo da oficina não encontrado.")
    abs_path = _resolve_oficina_file(row["rel_path"])
    if not abs_path.exists():
        raise HTTPException(status_code=404, detail="Arquivo físico do anexo não encontrado.")
    raw = abs_path.read_bytes()
    b64 = base64.b64encode(raw).decode("ascii")
    mime, _force = get_safe_serving_meta(row["mime_type"], row["file_name"])
    return {
        "ok": True,
        "orderId": row["order_id"],
        "slot": row["slot"],
        "fileName": row["file_name"],
        "mimeType": mime,
        "uploadedAt": row["uploaded_at"],
        "rg": row["rg"] or "",
        "uploadedBy": row["uploaded_by"] or "Sistema",
        "dataUrl": f"data:{mime};base64,{b64}",
    }


def _save_oficina_attachment_to_disk(
    order_id: str,
    slot: str,
    raw: bytes,
    file_name: str,
    mime_type: str,
    rg: str,
    actor_name: str,
    actor_user_id: Optional[int] = None,
    actor_role: str = "",
) -> Dict[str, Any]:
    clean_slot = slot.strip()
    if clean_slot not in VALID_OFICINA_SLOTS:
        raise HTTPException(status_code=400, detail=f"Slot de anexo inválido ({clean_slot}).")
    if len(raw) > 25 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Anexo excede o limite máximo de 25 MB.")
    try:
        _fmt, canonical_ext, canonical_mime = inspect_and_validate_upload(
            raw, file_name, mime_type, OFICINA_UPLOAD_FORMATS
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    base_stem = _sanitize_oficina_part(Path(file_name or "").stem) or f"{order_id}_{clean_slot}"
    safe_name = f"{base_stem}{canonical_ext}"
    stored_rel = f"{_sanitize_oficina_part(order_id)}_{_sanitize_oficina_part(clean_slot)}_{safe_name}"
    conn = get_connection()
    if str(actor_role or "").strip().upper() == "TECNICO":
        ord_row = conn.execute("SELECT data_json FROM workshop_orders WHERE id = ?", (order_id.strip(),)).fetchone()
        if ord_row and ord_row["data_json"]:
            try:
                parsed_att_ord = json.loads(ord_row["data_json"])
                if is_order_locked_for_technician_state(parsed_att_ord):
                    conn.close()
                    raise HTTPException(
                        status_code=403,
                        detail=get_technician_lock_reason_message(parsed_att_ord),
                    )
            except HTTPException:
                raise
            except Exception:
                pass
    prev_row = conn.execute(
        "SELECT rel_path FROM oficina_attachments WHERE order_id = ? AND slot = ?",
        (order_id.strip(), clean_slot),
    ).fetchone()
    abs_path = _resolve_oficina_file(stored_rel)
    abs_path.write_bytes(raw)
    if prev_row and prev_row["rel_path"] and prev_row["rel_path"] != stored_rel:
        _unlink_oficina_file_if_unreferenced(conn, prev_row["rel_path"], order_id.strip(), clean_slot)
    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        """
        INSERT INTO oficina_attachments (order_id, slot, file_name, mime_type, size_bytes, rel_path, uploaded_at, rg, uploaded_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(order_id, slot) DO UPDATE SET
          file_name = excluded.file_name,
          mime_type = excluded.mime_type,
          size_bytes = excluded.size_bytes,
          rel_path = excluded.rel_path,
          uploaded_at = excluded.uploaded_at,
          rg = excluded.rg,
          uploaded_by = excluded.uploaded_by
        """,
        (order_id.strip(), clean_slot, safe_name, canonical_mime, len(raw), stored_rel, now, rg, actor_name, now),
    )
    record_audit_log(conn, "OFICINA", "ANEXO_OFICINA", f"Anexo salvo na Oficina ({clean_slot}): {safe_name}", actor_name, entity_rg=rg, entity_id=order_id, user_id=actor_user_id)
    tech_act_summary = ""
    if actor_role == "TECNICO":
        tech_act_summary = f"{actor_name} enviou anexo ({clean_slot})" + (f" no RG {rg}" if rg else "") + f": {safe_name}"
        conn.execute(
            "INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, 'ANEXO', ?, ?, ?, ?, 0, ?)",
            (actor_user_id, actor_name, order_id.strip(), rg, tech_act_summary, json.dumps({"slot": clean_slot, "fileName": safe_name}), now),
        )
    conn.commit()
    conn.close()
    return {"ok": True, "orderId": order_id, "slot": clean_slot, "fileName": safe_name, "mimeType": canonical_mime, "size": len(raw), "uploadedAt": now, "rg": rg, "uploadedBy": actor_name, "_techActSummary": tech_act_summary}


@app.post("/api/oficina/attachments/{order_id}/{slot}/upload")
async def upload_oficina_attachment_multipart(
    order_id: str,
    slot: str,
    rg: str = Form(""),
    file: UploadFile = File(...),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "manage_attachments", "edit_stock"])),
):
    raw = await file.read()
    res = _save_oficina_attachment_to_disk(
        order_id.strip(),
        slot.strip(),
        raw,
        file.filename or "",
        file.content_type or "application/octet-stream",
        rg.strip(),
        user["full_name"],
        actor_user_id=user["id"],
        actor_role=user.get("role", ""),
    )
    tech_sum = res.pop("_techActSummary", "")
    if tech_sum:
        await ws_manager.broadcast("technician_activity", "attachment", order_id.strip(), user["full_name"], summary=tech_sum, details={"orderId": order_id.strip(), "rg": rg.strip(), "slot": slot.strip(), "actionType": "ANEXO"})
    await ws_manager.broadcast("oficina", "attachment", order_id.strip(), user["full_name"])
    return res


@app.put("/api/oficina/attachments/{order_id}/{slot}")
async def put_oficina_attachment(
    order_id: str,
    slot: str,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "manage_attachments", "edit_stock"])),
):
    data_url = str(payload.get("dataUrl") or "")
    if not order_id.strip() or not slot.strip() or not data_url:
        raise HTTPException(status_code=400, detail="Dados do anexo da oficina incompletos.")
    b64_part = data_url.split(",", 1)[1] if "," in data_url else data_url
    try:
        raw = base64.b64decode(b64_part)
    except Exception:
        raise HTTPException(status_code=400, detail="Conteúdo base64 do anexo inválido.")
    res = _save_oficina_attachment_to_disk(
        order_id.strip(),
        slot.strip(),
        raw,
        str(payload.get("fileName") or ""),
        str(payload.get("mimeType") or "application/octet-stream"),
        str(payload.get("rg") or "").strip(),
        user["full_name"],
        actor_user_id=user["id"],
        actor_role=user.get("role", ""),
    )
    tech_sum = res.pop("_techActSummary", "")
    if tech_sum:
        await ws_manager.broadcast("technician_activity", "attachment", order_id.strip(), user["full_name"], summary=tech_sum, details={"orderId": order_id.strip(), "rg": str(payload.get("rg") or "").strip(), "slot": slot.strip(), "actionType": "ANEXO"})
    await ws_manager.broadcast("oficina", "attachment", order_id.strip(), user["full_name"])
    return res


@app.delete("/api/oficina/attachments/order/{order_id}")
async def delete_oficina_order_attachments(
    order_id: str,
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "delete_os", "manage_attachments", "edit_stock"])),
):
    conn = get_connection()
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        ord_row = conn.execute("SELECT data_json FROM workshop_orders WHERE id = ?", (order_id.strip(),)).fetchone()
        if ord_row and ord_row["data_json"]:
            try:
                parsed_att_ord2 = json.loads(ord_row["data_json"])
                if is_order_locked_for_technician_state(parsed_att_ord2):
                    conn.close()
                    raise HTTPException(
                        status_code=403,
                        detail=get_technician_lock_reason_message(parsed_att_ord2),
                    )
            except HTTPException:
                raise
            except Exception:
                pass
    rows = conn.execute("SELECT rel_path FROM oficina_attachments WHERE order_id = ?", (order_id.strip(),)).fetchall()
    conn.execute("DELETE FROM oficina_attachments WHERE order_id = ?", (order_id.strip(),))
    for r in rows:
        _unlink_oficina_file_if_unreferenced(conn, r["rel_path"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "attachment-delete", order_id.strip(), user["full_name"])
    return {"ok": True}


@app.delete("/api/oficina/attachments/{order_id}/{slot}")
async def delete_oficina_attachment(
    order_id: str,
    slot: str,
    rg: str = "",
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "delete_os", "manage_attachments", "edit_stock"])),
):
    conn = get_connection()
    # Nunca buscar ou excluir por RG solto para não apagar fotos históricas de outras OS do mesmo equipamento.
    row = conn.execute(
        "SELECT order_id, rel_path FROM oficina_attachments WHERE order_id = ? AND slot = ?",
        (order_id.strip(), slot.strip()),
    ).fetchone()
    if str(user.get("role") or "").strip().upper() == "TECNICO":
        target_oid = str(row["order_id"] if row else order_id).strip()
        ord_row = conn.execute("SELECT data_json FROM workshop_orders WHERE id = ?", (target_oid,)).fetchone() if target_oid else None
        if ord_row and ord_row["data_json"]:
            try:
                parsed_att_ord3 = json.loads(ord_row["data_json"])
                if is_order_locked_for_technician_state(parsed_att_ord3):
                    conn.close()
                    raise HTTPException(
                        status_code=403,
                        detail=get_technician_lock_reason_message(parsed_att_ord3),
                    )
            except HTTPException:
                raise
            except Exception:
                pass
    if row:
        conn.execute("DELETE FROM oficina_attachments WHERE order_id = ? AND slot = ?", (row["order_id"], slot.strip()))
        _unlink_oficina_file_if_unreferenced(conn, row["rel_path"])
        conn.commit()
        conn.close()
        await ws_manager.broadcast("oficina", "attachment-delete", row["order_id"], user["full_name"])
    else:
        conn.close()
    return {"ok": True}


# ============================================================
# ROTAS & LOGÍSTICA (Programação Diária Ambev + Cadastro PDV)
# ============================================================

_ROUTE_READ_PERMS = ["view_rotas"]
_ROUTE_WRITE_PERMS = ["edit_rotas", "create_rotas"]
_ROUTE_CREATE_PERMS = ["create_rotas"]
_ROUTE_EDIT_PERMS = ["edit_rotas"]
_ROUTE_DELETE_PERMS = ["delete_rotas"]
_ROUTE_IMPORT_PERMS = ["import_rotas"]


def _clean_route_text(val: Any, max_len: int = 250) -> str:
    return str(val if val is not None else "").strip()[:max_len]


def _normalize_route_date_iso(val: Any) -> str:
    raw = str(val if val is not None else "").strip()
    if not raw:
        return ""
    if re.match(r"^\d{4}-\d{2}-\d{2}$", raw):
        return raw
    m = re.match(r"^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$", raw)
    if m:
        d = m.group(1).zfill(2)
        mo = m.group(2).zfill(2)
        y = f"20{m.group(3)}" if len(m.group(3)) == 2 else m.group(3)
        return f"{y}-{mo}-{d}"
    return raw[:20]


def _normalize_pdv_code(val: Any) -> str:
    return str(val if val is not None else "").strip().upper()[:60]


def _normalize_route_contract(val: Any) -> str:
    s = str(val if val is not None else "").strip().upper()
    if "LABASQ" in s:
        return "LABASQUE"
    return "AMBEV"


def _upsert_pdv_from_route(conn, data: Dict[str, Any], actor_name: str, overwrite_empty: bool = False) -> None:
    cod = _normalize_pdv_code(data.get("cod_pdv"))
    if not cod or cod in ("N/A", "-", "0"):
        return
    now = datetime.now(timezone.utc).isoformat()
    existing = conn.execute("SELECT * FROM logistics_pdvs WHERE cod_pdv = ?", (cod,)).fetchone()
    existing_keys = set(existing.keys()) if existing else set()

    def pick(key: str, max_len: int = 250) -> str:
        clean = _clean_route_text(data.get(key), max_len)
        if overwrite_empty:
            return clean
        prev = existing[key] if existing and key in existing_keys and existing[key] else ""
        return clean or str(prev)

    def pick_opt_text(key: str, max_len: int = 300) -> str:
        if key not in data or data.get(key) is None:
            return str(existing[key]) if existing and key in existing_keys and existing[key] else ""
        clean = _clean_route_text(data.get(key), max_len)
        if overwrite_empty:
            return clean
        prev = existing[key] if existing and key in existing_keys and existing[key] else ""
        return clean or str(prev)

    def pick_coord(key: str):
        if key not in data:
            if existing and key in existing_keys and existing[key] is not None:
                try:
                    return float(existing[key])
                except (TypeError, ValueError):
                    return None
            return None
        val = data.get(key)
        if val is None or str(val).strip() == "":
            return None
        try:
            num = float(val)
            return num if math.isfinite(num) else None
        except (TypeError, ValueError):
            return None

    conn.execute(
        """
        INSERT INTO logistics_pdvs (
          cod_pdv, cliente, cidade_bairro, setor, canal, solicitante, endereco, observacoes,
          lat, lng, place_id, formatted_address, updated_by, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cod_pdv) DO UPDATE SET
          cliente = excluded.cliente,
          cidade_bairro = excluded.cidade_bairro,
          setor = excluded.setor,
          canal = excluded.canal,
          solicitante = excluded.solicitante,
          endereco = excluded.endereco,
          observacoes = excluded.observacoes,
          lat = excluded.lat,
          lng = excluded.lng,
          place_id = excluded.place_id,
          formatted_address = excluded.formatted_address,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (
            cod,
            pick("cliente"),
            pick("cidade_bairro"),
            pick("setor"),
            pick("canal"),
            pick("solicitante"),
            pick("endereco"),
            pick("observacoes"),
            pick_coord("lat"),
            pick_coord("lng"),
            pick_opt_text("place_id", 180),
            pick_opt_text("formatted_address", 300),
            actor_name,
            now,
        ),
    )


@app.get("/api/routes/pdvs")
def list_logistics_pdvs(
    q: str = "",
    _user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_READ_PERMS)),
):
    conn = get_connection()
    clean_q = q.strip().lower()
    if clean_q:
        like = f"%{clean_q}%"
        rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT * FROM logistics_pdvs
                WHERE LOWER(cod_pdv) LIKE ? OR LOWER(cliente) LIKE ? OR LOWER(cidade_bairro) LIKE ? OR LOWER(setor) LIKE ? OR LOWER(solicitante) LIKE ?
                ORDER BY updated_at DESC, cod_pdv ASC
                LIMIT 2000
                """,
                (like, like, like, like, like),
            ).fetchall()
        ]
    else:
        rows = [dict(r) for r in conn.execute("SELECT * FROM logistics_pdvs ORDER BY updated_at DESC, cod_pdv ASC LIMIT 2000").fetchall()]
    conn.close()
    return {"pdvs": rows}


@app.get("/api/routes/pdvs/{cod_pdv}")
def get_logistics_pdv(
    cod_pdv: str,
    _user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_READ_PERMS)),
):
    cod = _normalize_pdv_code(cod_pdv)
    if not cod:
        raise HTTPException(status_code=400, detail="Código do PDV inválido.")
    conn = get_connection()
    row = conn.execute("SELECT * FROM logistics_pdvs WHERE cod_pdv = ?", (cod,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="PDV não encontrado.")
    return {"pdv": dict(row)}


@app.put("/api/routes/pdvs/{cod_pdv}")
async def upsert_logistics_pdv(
    cod_pdv: str,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_WRITE_PERMS)),
):
    cod = _normalize_pdv_code(cod_pdv or payload.get("cod_pdv"))
    if not cod:
        raise HTTPException(status_code=400, detail="Informe o código do PDV.")
    conn = get_connection()
    _upsert_pdv_from_route(conn, {**payload, "cod_pdv": cod}, user["full_name"], overwrite_empty=True)
    saved = conn.execute("SELECT * FROM logistics_pdvs WHERE cod_pdv = ?", (cod,)).fetchone()
    record_audit_log(
        conn,
        "ROTAS",
        "SALVAR_PDV",
        f"PDV {cod} ({_clean_route_text(payload.get('cliente'), 120)}) atualizado no cadastro de rotas.",
        user["full_name"],
        entity_id=cod,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "pdv-save", cod, user["full_name"])
    return {"ok": True, "pdv": dict(saved) if saved else None}


@app.delete("/api/routes/pdvs/{cod_pdv}")
async def delete_logistics_pdv(
    cod_pdv: str,
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_DELETE_PERMS)),
):
    cod = _normalize_pdv_code(cod_pdv)
    if not cod:
        raise HTTPException(status_code=400, detail="Código do PDV inválido.")
    conn = get_connection()
    conn.execute("DELETE FROM logistics_pdvs WHERE cod_pdv = ?", (cod,))
    record_audit_log(conn, "ROTAS", "EXCLUIR_PDV", f"PDV {cod} removido do cadastro de rotas.", user["full_name"], entity_id=cod, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "pdv-delete", cod, user["full_name"])
    return {"ok": True}


_FIXED_ROUTE_PRODUCT_DESCRIPTIONS = {
    "128807": "CHOPEIRA F. BALCÃO",
}


def _learn_logistics_product(conn, raw_prod: str, raw_desc: str, actor: str, now: str) -> None:
    prod = (raw_prod or "").strip()
    desc_input = (raw_desc or "").strip()
    if not prod or prod in ("*", "-"):
        return
    fixed_desc = _FIXED_ROUTE_PRODUCT_DESCRIPTIONS.get(prod)
    final_desc = fixed_desc if fixed_desc is not None else desc_input
    if not final_desc or final_desc == "*":
        return
    if fixed_desc is not None:
        conn.execute(
            "DELETE FROM logistics_products WHERE prod_code = ? AND descricao != ?",
            (prod, fixed_desc),
        )
    conn.execute(
        """
        INSERT INTO logistics_products (prod_code, descricao, usage_count, updated_by, updated_at)
        VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(prod_code, descricao) DO UPDATE SET
          usage_count = logistics_products.usage_count + 1,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (prod, final_desc, actor, now),
    )


@app.get("/api/routes/products")
def list_logistics_products(user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_READ_PERMS))):
    conn = get_connection()
    rows = [
        dict(r)
        for r in conn.execute(
            "SELECT prod_code, descricao, usage_count, updated_by, updated_at FROM logistics_products ORDER BY prod_code ASC, usage_count DESC, descricao ASC LIMIT 5000"
        ).fetchall()
    ]
    conn.close()
    return {"products": rows}


@app.put("/api/routes/products/{prod_code}")
async def upsert_logistics_product(
    prod_code: str,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_WRITE_PERMS)),
):
    code = _clean_route_text(prod_code, 120)
    raw_desc = _clean_route_text(payload.get("descricao"), 250)
    if not code or code in ("*", "-"):
        raise HTTPException(status_code=400, detail="Código do produto inválido.")
    desc = _FIXED_ROUTE_PRODUCT_DESCRIPTIONS.get(code, raw_desc)
    if not desc:
        raise HTTPException(status_code=400, detail="Descrição do produto obrigatória.")
    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    if code in _FIXED_ROUTE_PRODUCT_DESCRIPTIONS:
        conn.execute(
            "DELETE FROM logistics_products WHERE prod_code = ? AND descricao != ?",
            (code, desc),
        )
    conn.execute(
        """
        INSERT INTO logistics_products (prod_code, descricao, usage_count, updated_by, updated_at)
        VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(prod_code, descricao) DO UPDATE SET
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (code, desc, user["full_name"], now),
    )
    saved = conn.execute(
        "SELECT * FROM logistics_products WHERE prod_code = ? AND descricao = ?",
        (code, desc),
    ).fetchone()
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "product-save", code, user["full_name"])
    return {"ok": True, "product": dict(saved) if saved else None}


@app.get("/api/routes")
def list_logistics_routes(
    date: str = "",
    month: str = "",
    year: str = "",
    status: str = "",
    mov: str = "",
    solicitante: str = "",
    contrato: str = "",
    q: str = "",
    _user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_READ_PERMS)),
):
    clauses: list = []
    params: list = []
    clean_date = _normalize_route_date_iso(date)
    clean_year = year.strip()
    clean_month = month.strip()

    if clean_date:
        clauses.append("previsao = ?")
        params.append(clean_date)
    elif clean_year and clean_month:
        clauses.append("previsao LIKE ?")
        params.append(f"{clean_year.zfill(4)}-{clean_month.zfill(2)}-%")
    elif clean_year:
        clauses.append("previsao LIKE ?")
        params.append(f"{clean_year.zfill(4)}-%")

    if status.strip():
        clauses.append("UPPER(TRIM(status)) = UPPER(TRIM(?))")
        params.append(status.strip())
    if mov.strip():
        clauses.append("UPPER(TRIM(mov)) = ?")
        params.append(mov.strip().upper())
    if solicitante.strip():
        clauses.append("UPPER(TRIM(solicitante)) = UPPER(TRIM(?))")
        params.append(solicitante.strip())
    if contrato.strip():
        target_c = _normalize_route_contract(contrato)
        if target_c == "LABASQUE":
            clauses.append("UPPER(TRIM(COALESCE(contrato, 'AMBEV'))) = 'LABASQUE'")
        else:
            clauses.append("UPPER(TRIM(COALESCE(contrato, 'AMBEV'))) != 'LABASQUE'")
    if q.strip():
        like = f"%{q.strip().lower()}%"
        clauses.append(
            "(LOWER(num_chamado) LIKE ? OR LOWER(cliente) LIKE ? OR LOWER(cod_pdv) LIKE ? OR LOWER(cidade_bairro) LIKE ? OR LOWER(prod) LIKE ? OR LOWER(descricao) LIKE ? OR LOWER(rg) LIKE ? OR LOWER(solicitante) LIKE ? OR LOWER(setor) LIKE ? OR LOWER(obs_plus) LIKE ? OR LOWER(nf) LIKE ? OR LOWER(contrato) LIKE ?)"
        )
        params.extend([like] * 12)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    conn = get_connection()
    rows = []
    for r in conn.execute(f"SELECT * FROM logistics_routes {where_sql} ORDER BY sort_order ASC, id ASC LIMIT 10000", tuple(params)).fetchall():
        d = dict(r)
        d["contrato"] = _normalize_route_contract(d.get("contrato"))
        rows.append(d)
    conn.close()
    return {"routes": rows}


@app.post("/api/routes/import")
async def import_logistics_routes(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_IMPORT_PERMS)),
):
    items = payload.get("routes") if isinstance(payload.get("routes"), list) else []
    mode = "replace" if payload.get("mode") == "replace" else "append"
    if not items:
        raise HTTPException(status_code=400, detail="Nenhum chamado encontrado para importar.")
    if len(items) > 15000:
        raise HTTPException(status_code=400, detail="Limite de 15.000 registros por importação excedido.")

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    inserted = 0
    skipped = 0
    existing_keys = set()

    if mode == "append":
        for r in conn.execute("SELECT previsao, num_chamado, cod_pdv, prod, rg FROM logistics_routes").fetchall():
            existing_keys.add(f"{r['previsao']}|{str(r['num_chamado']).strip().upper()}|{str(r['cod_pdv']).strip().upper()}|{str(r['prod']).strip().upper()}|{str(r['rg']).strip().upper()}")
    else:
        existing_count_row = conn.execute("SELECT COUNT(*) AS c FROM logistics_routes").fetchone()
        if existing_count_row and int(existing_count_row["c"] or 0) > 0:
            try:
                create_sync_snapshot_backup(conn, actor, "Backup automático pré-substituição de Rotas")
            except Exception:
                pass
        conn.execute("DELETE FROM logistics_routes")

    max_row = conn.execute("SELECT COALESCE(MAX(sort_order), 0) AS m FROM logistics_routes").fetchone()
    next_sort = int(max_row["m"] if max_row else 0) + 1

    for raw in items:
        if not isinstance(raw, dict):
            continue
        previsao = _normalize_route_date_iso(raw.get("previsao"))
        num_chamado = _clean_route_text(raw.get("num_chamado"), 80)
        canal = _clean_route_text(raw.get("canal"), 60)
        mov = _clean_route_text(raw.get("mov") or "", 20).upper()
        cliente = _clean_route_text(raw.get("cliente"), 180)
        cod_pdv = _normalize_pdv_code(raw.get("cod_pdv"))
        setor = _clean_route_text(raw.get("setor"), 60)
        prod = _clean_route_text(raw.get("prod"), 120)
        descricao = _clean_route_text(raw.get("descricao"), 250)
        cidade_bairro = _clean_route_text(raw.get("cidade_bairro"), 180)
        rg = _clean_route_text(raw.get("rg"), 80)
        obs_plus = _clean_route_text(raw.get("obs_plus"), 400)
        nf = _clean_route_text(raw.get("nf"), 80)
        abertura = _normalize_route_date_iso(raw.get("abertura"))
        solicitante = _clean_route_text(raw.get("solicitante"), 120)
        data_venc = _normalize_route_date_iso(raw.get("data_venc"))
        status = _clean_route_text(raw.get("status") or "AGENDADO", 60).upper()
        contrato = _normalize_route_contract(raw.get("contrato"))
        raw_nok = raw.get("is_nok")
        is_nok = 1 if (raw_nok in (1, True) or str(raw_nok or "").strip().upper() == "NOK") else 0

        if not cliente and not num_chamado and not cod_pdv and not previsao:
            skipped += 1
            continue
        key = f"{previsao}|{num_chamado.upper()}|{cod_pdv}|{prod.upper()}|{rg.upper()}"
        if mode == "append" and key in existing_keys:
            skipped += 1
            continue
        existing_keys.add(key)

        conn.execute(
            """
            INSERT INTO logistics_routes (
              previsao, num_chamado, canal, mov, cliente, cod_pdv, setor, prod, descricao,
              cidade_bairro, rg, obs_plus, nf, abertura, solicitante, data_venc, status,
              contrato, is_nok, sort_order, created_by, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                previsao, num_chamado, canal, mov, cliente, cod_pdv, setor, prod, descricao,
                cidade_bairro, rg, obs_plus, nf, abertura, solicitante, data_venc, status,
                contrato, is_nok, next_sort, actor, actor, now, now,
            ),
        )
        next_sort += 1
        inserted += 1
        if cod_pdv:
            _upsert_pdv_from_route(
                conn,
                {"cod_pdv": cod_pdv, "cliente": cliente, "cidade_bairro": cidade_bairro, "setor": setor, "canal": canal, "solicitante": solicitante},
                actor,
                overwrite_empty=False,
            )
        if prod and descricao and prod not in ("*", "-") and descricao != "*":
            _learn_logistics_product(conn, prod, descricao, actor, now)

    record_audit_log(conn, "ROTAS", "IMPORTAR_ROTAS", f"Importação de rotas ({mode}): {inserted} inseridos, {skipped} ignorados.", actor, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "import", None, actor)
    return {"ok": True, "inserted": inserted, "skipped": skipped}


@app.post("/api/routes")
async def create_logistics_route(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_CREATE_PERMS)),
):
    previsao = _normalize_route_date_iso(payload.get("previsao"))
    num_chamado = _clean_route_text(payload.get("num_chamado"), 80)
    canal = _clean_route_text(payload.get("canal"), 60)
    mov = _clean_route_text(payload.get("mov"), 20).upper()
    cliente = _clean_route_text(payload.get("cliente"), 180)
    cod_pdv = _normalize_pdv_code(payload.get("cod_pdv"))
    setor = _clean_route_text(payload.get("setor"), 60)
    prod = _clean_route_text(payload.get("prod"), 120)
    descricao = _clean_route_text(payload.get("descricao"), 250)
    cidade_bairro = _clean_route_text(payload.get("cidade_bairro"), 180)
    rg = _clean_route_text(payload.get("rg"), 80)
    obs_plus = _clean_route_text(payload.get("obs_plus"), 400)
    nf = _clean_route_text(payload.get("nf"), 80)
    abertura = _normalize_route_date_iso(payload.get("abertura"))
    solicitante = _clean_route_text(payload.get("solicitante"), 120)
    data_venc = _normalize_route_date_iso(payload.get("data_venc"))
    status = _clean_route_text(payload.get("status") or "AGENDADO", 60).upper()
    contrato = _normalize_route_contract(payload.get("contrato"))
    is_nok = 1 if payload.get("is_nok") in (True, 1, "1", "SIM", "NOK") else 0

    if not previsao and not cliente and not num_chamado and not cod_pdv:
        raise HTTPException(status_code=400, detail="Informe ao menos a previsão, cliente, cód. PDV ou nº do chamado.")

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    max_row = conn.execute("SELECT COALESCE(MAX(sort_order), 0) AS m FROM logistics_routes").fetchone()
    next_sort = int(max_row["m"] if max_row else 0) + 1
    cur = conn.execute(
        """
        INSERT INTO logistics_routes (
          previsao, num_chamado, canal, mov, cliente, cod_pdv, setor, prod, descricao,
          cidade_bairro, rg, obs_plus, nf, abertura, solicitante, data_venc, status,
          contrato, is_nok, sort_order, created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            previsao, num_chamado, canal, mov, cliente, cod_pdv, setor, prod, descricao,
            cidade_bairro, rg, obs_plus, nf, abertura, solicitante, data_venc, status,
            contrato, is_nok, next_sort, actor, actor, now, now,
        ),
    )
    new_id = cur.lastrowid
    if cod_pdv and payload.get("savePdv") is not False:
        _upsert_pdv_from_route(
            conn,
            {"cod_pdv": cod_pdv, "cliente": cliente, "cidade_bairro": cidade_bairro, "setor": setor, "canal": canal, "solicitante": solicitante},
            actor,
            overwrite_empty=False,
        )
    if prod and descricao and prod not in ("*", "-") and descricao != "*":
        _learn_logistics_product(conn, prod, descricao, actor, now)
    created = conn.execute("SELECT * FROM logistics_routes WHERE id = ?", (new_id,)).fetchone()
    record_audit_log(
        conn,
        "ROTAS",
        "CRIAR_ROTA",
        f"Chamado {num_chamado or 'S/N'} ({cliente or cod_pdv}) agendado para {previsao or '-'}.",
        actor,
        entity_rg=rg,
        entity_id=str(new_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "create", new_id, actor)
    return {"ok": True, "route": dict(created) if created else None}


@app.put("/api/routes/reorder")
async def reorder_logistics_routes(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_WRITE_PERMS)),
):
    raw_ids = payload.get("orderedIds") if isinstance(payload.get("orderedIds"), list) else []
    if not raw_ids or len(raw_ids) > 10000:
        raise HTTPException(status_code=400, detail="Lista de ordenação inválida.")
    clean_ids: List[int] = []
    seen = set()
    for val in raw_ids:
        try:
            n = int(val)
        except (TypeError, ValueError):
            continue
        if n > 0 and n not in seen:
            seen.add(n)
            clean_ids.append(n)
    if not clean_ids:
        raise HTTPException(status_code=400, detail="Nenhum ID válido para reordenar.")
    conn = get_connection()
    for idx, rid in enumerate(clean_ids):
        conn.execute("UPDATE logistics_routes SET sort_order = ? WHERE id = ?", (idx + 1, rid))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "reorder", None, user["full_name"])
    return {"ok": True, "count": len(clean_ids)}


@app.put("/api/routes/bulk")
async def bulk_update_logistics_routes(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_WRITE_PERMS)),
):
    raw_ids = payload.get("ids") if isinstance(payload.get("ids"), list) else []
    if not raw_ids or len(raw_ids) > 5000:
        raise HTTPException(status_code=400, detail="Selecione ao menos um chamado válido para atualização em massa.")
    clean_ids: List[int] = []
    seen = set()
    for val in raw_ids:
        try:
            n = int(val)
        except (TypeError, ValueError):
            continue
        if n > 0 and n not in seen:
            seen.add(n)
            clean_ids.append(n)
    if not clean_ids:
        raise HTTPException(status_code=400, detail="Nenhum ID válido selecionado.")

    has_previsao = payload.get("previsao") is not None and str(payload.get("previsao")).strip() != ""
    has_status = payload.get("status") is not None and str(payload.get("status")).strip() != ""
    has_contrato = payload.get("contrato") is not None and str(payload.get("contrato")).strip() != ""
    has_nok = "is_nok" in payload and payload.get("is_nok") is not None

    if not has_previsao and not has_status and not has_contrato and not has_nok:
        raise HTTPException(status_code=400, detail="Informe a nova data, status, contrato ou marcação NOK para aplicar em massa.")

    set_clauses: List[str] = []
    base_params: List[Any] = []
    summary_parts: List[str] = []

    if has_previsao:
        next_prev = _normalize_route_date_iso(payload.get("previsao"))
        if not next_prev:
            raise HTTPException(status_code=400, detail="Data de previsão inválida.")
        set_clauses.append("previsao = ?")
        base_params.append(next_prev)
        summary_parts.append(f"Previsão → {next_prev}")
    if has_status:
        next_status = _clean_route_text(payload.get("status"), 60).upper()
        set_clauses.append("status = ?")
        base_params.append(next_status)
        summary_parts.append(f"Status → {next_status}")
    if has_contrato:
        next_contrato = _normalize_route_contract(payload.get("contrato"))
        set_clauses.append("contrato = ?")
        base_params.append(next_contrato)
        summary_parts.append(f"Contrato → {next_contrato}")
    if has_nok:
        next_nok = 1 if payload.get("is_nok") in (True, 1, "1", "SIM", "NOK") else 0
        set_clauses.append("is_nok = ?")
        base_params.append(next_nok)
        summary_parts.append("NOK marcado" if next_nok else "NOK removido")

    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    set_clauses.extend(["updated_by = ?", "updated_at = ?"])
    base_params.extend([actor, now])

    conn = get_connection()
    sql = f"UPDATE logistics_routes SET {', '.join(set_clauses)} WHERE id = ?"
    updated = 0
    for rid in clean_ids:
        cur = conn.execute(sql, (*base_params, rid))
        updated += cur.rowcount

    record_audit_log(
        conn,
        "ROTAS",
        "ATUALIZACAO_EM_MASSA",
        f"{updated} chamado(s) atualizado(s) em massa ({' · '.join(summary_parts)}).",
        actor,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "bulk_update", None, actor)
    return {"ok": True, "updated": updated}


@app.get("/api/routes/daily-notes")
async def list_logistics_daily_notes(
    user: Dict[str, Any] = Depends(require_any_perm([*_ROUTE_READ_PERMS, "report_rotas", "export_reports"])),
):
    conn = get_connection()
    rows = conn.execute(
        "SELECT route_date, motorista, ajudante, veiculo, hora_saida, observacao_geral FROM logistics_daily_notes ORDER BY route_date DESC"
    ).fetchall()
    conn.close()
    return {"notes": [dict(r) for r in rows]}


@app.get("/api/routes/daily-note")
async def get_logistics_daily_note(
    date: str = Query(""),
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_READ_PERMS)),
):
    route_date = _normalize_route_date_iso(date)
    if not route_date:
        raise HTTPException(status_code=400, detail="Informe uma data válida (YYYY-MM-DD).")
    conn = get_connection()
    row = conn.execute("SELECT * FROM logistics_daily_notes WHERE route_date = ?", (route_date,)).fetchone()
    conn.close()
    if row:
        return {"note": dict(row)}
    return {
        "note": {
            "route_date": route_date,
            "motorista": "",
            "ajudante": "",
            "veiculo": "",
            "hora_saida": "",
            "observacao_geral": "",
            "updated_by": "",
            "updated_at": "",
        }
    }


@app.put("/api/routes/daily-note")
async def save_logistics_daily_note(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_EDIT_PERMS)),
):
    route_date = _normalize_route_date_iso(payload.get("route_date"))
    if not route_date:
        raise HTTPException(status_code=400, detail="Informe uma data válida para salvar as observações do dia.")
    motorista = _clean_route_text(payload.get("motorista"), 140)
    ajudante = _clean_route_text(payload.get("ajudante"), 140)
    veiculo = _clean_route_text(payload.get("veiculo"), 80)
    hora_saida = _clean_route_text(payload.get("hora_saida"), 30)
    observacao_geral = str(payload.get("observacao_geral") or "").strip()[:4000]
    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]

    conn = get_connection()
    conn.execute(
        """
        INSERT INTO logistics_daily_notes (
          route_date, motorista, ajudante, veiculo, hora_saida, observacao_geral, updated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(route_date) DO UPDATE SET
          motorista = excluded.motorista,
          ajudante = excluded.ajudante,
          veiculo = excluded.veiculo,
          hora_saida = excluded.hora_saida,
          observacao_geral = excluded.observacao_geral,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        """,
        (route_date, motorista, ajudante, veiculo, hora_saida, observacao_geral, actor, now),
    )
    saved = conn.execute("SELECT * FROM logistics_daily_notes WHERE route_date = ?", (route_date,)).fetchone()
    record_audit_log(
        conn,
        "ROTAS",
        "OBSERVACAO_DIA",
        f"Observação geral / despacho da rota do dia {route_date} atualizado.",
        actor,
        entity_id=route_date,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "daily_note", route_date, actor)
    return {"ok": True, "note": dict(saved) if saved else None}


@app.put("/api/routes/{route_id}")
async def update_logistics_route(
    route_id: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_WRITE_PERMS)),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM logistics_routes WHERE id = ?", (route_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Chamado de rota não encontrado.")

    previsao = _normalize_route_date_iso(payload["previsao"]) if "previsao" in payload else existing["previsao"]
    num_chamado = _clean_route_text(payload["num_chamado"], 80) if "num_chamado" in payload else existing["num_chamado"]
    canal = _clean_route_text(payload["canal"], 60) if "canal" in payload else existing["canal"]
    mov = _clean_route_text(payload["mov"], 20).upper() if "mov" in payload else existing["mov"]
    cliente = _clean_route_text(payload["cliente"], 180) if "cliente" in payload else existing["cliente"]
    cod_pdv = _normalize_pdv_code(payload["cod_pdv"]) if "cod_pdv" in payload else existing["cod_pdv"]
    setor = _clean_route_text(payload["setor"], 60) if "setor" in payload else existing["setor"]
    prod = _clean_route_text(payload["prod"], 120) if "prod" in payload else existing["prod"]
    descricao = _clean_route_text(payload["descricao"], 250) if "descricao" in payload else existing["descricao"]
    cidade_bairro = _clean_route_text(payload["cidade_bairro"], 180) if "cidade_bairro" in payload else existing["cidade_bairro"]
    rg = _clean_route_text(payload["rg"], 80) if "rg" in payload else existing["rg"]
    obs_plus = _clean_route_text(payload["obs_plus"], 400) if "obs_plus" in payload else existing["obs_plus"]
    nf = _clean_route_text(payload["nf"], 80) if "nf" in payload else existing["nf"]
    abertura = _normalize_route_date_iso(payload["abertura"]) if "abertura" in payload else existing["abertura"]
    solicitante = _clean_route_text(payload["solicitante"], 120) if "solicitante" in payload else existing["solicitante"]
    data_venc = _normalize_route_date_iso(payload["data_venc"]) if "data_venc" in payload else existing["data_venc"]
    status = _clean_route_text(payload["status"] or "AGENDADO", 60).upper() if "status" in payload else existing["status"]
    contrato = _normalize_route_contract(payload["contrato"]) if "contrato" in payload else _normalize_route_contract(existing["contrato"] if "contrato" in existing.keys() else "AMBEV")
    is_nok = (
        (1 if payload["is_nok"] in (True, 1, "1", "SIM", "NOK") else 0)
        if "is_nok" in payload
        else int(existing["is_nok"] or 0)
    )

    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    conn.execute(
        """
        UPDATE logistics_routes SET
          previsao = ?, num_chamado = ?, canal = ?, mov = ?, cliente = ?, cod_pdv = ?,
          setor = ?, prod = ?, descricao = ?, cidade_bairro = ?, rg = ?, obs_plus = ?,
          nf = ?, abertura = ?, solicitante = ?, data_venc = ?, status = ?, contrato = ?, is_nok = ?,
          updated_by = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            previsao, num_chamado, canal, mov, cliente, cod_pdv,
            setor, prod, descricao, cidade_bairro, rg, obs_plus,
            nf, abertura, solicitante, data_venc, status, contrato, is_nok,
            actor, now, route_id,
        ),
    )
    if cod_pdv and payload.get("savePdv") is not False:
        _upsert_pdv_from_route(
            conn,
            {"cod_pdv": cod_pdv, "cliente": cliente, "cidade_bairro": cidade_bairro, "setor": setor, "canal": canal, "solicitante": solicitante},
            actor,
            overwrite_empty=False,
        )
    if prod and descricao and prod not in ("*", "-") and descricao != "*":
        _learn_logistics_product(conn, prod, descricao, actor, now)
    updated = conn.execute("SELECT * FROM logistics_routes WHERE id = ?", (route_id,)).fetchone()
    record_audit_log(
        conn,
        "ROTAS",
        "EDITAR_ROTA",
        f"Chamado {num_chamado or route_id} ({cliente}) atualizado — status: {status}{' [NOK]' if is_nok else ''}.",
        actor,
        entity_rg=rg,
        entity_id=str(route_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "update", route_id, actor)
    return {"ok": True, "route": dict(updated) if updated else None}


@app.delete("/api/routes/{route_id}")
async def delete_logistics_route(
    route_id: int,
    user: Dict[str, Any] = Depends(require_any_perm(_ROUTE_DELETE_PERMS)),
):
    conn = get_connection()
    existing = conn.execute("SELECT num_chamado, cliente, rg FROM logistics_routes WHERE id = ?", (route_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Chamado de rota não encontrado.")
    conn.execute("DELETE FROM logistics_routes WHERE id = ?", (route_id,))
    record_audit_log(
        conn,
        "ROTAS",
        "EXCLUIR_ROTA",
        f"Chamado {existing['num_chamado'] or route_id} ({existing['cliente']}) excluído da rota.",
        user["full_name"],
        entity_rg=existing["rg"],
        entity_id=str(route_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("routes", "delete", route_id, user["full_name"])
    return {"ok": True}


_MURAL_KINDS = {"TAREFA", "MENSAGEM", "LEMBRETE"}
_MURAL_PRIORITIES = {"NORMAL", "ATENCAO", "URGENTE"}


def _norm_mural_kind(val: Any) -> str:
    s = str(val or "TAREFA").strip().upper()
    return s if s in _MURAL_KINDS else "TAREFA"


def _norm_mural_priority(val: Any) -> str:
    s = str(val or "NORMAL").strip().upper()
    return s if s in _MURAL_PRIORITIES else "NORMAL"


def _norm_mural_date(val: Any) -> str:
    s = str(val or "").strip()
    return s if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s) else ""


def _norm_mural_recipient_scope(val: Any) -> str:
    s = str(val or "ALL").strip().upper()
    return "USER" if s in ("USER", "DIRECT") else "ALL"


def _parse_int_array_json(raw: Any) -> List[int]:
    items = raw
    if isinstance(raw, str):
        raw = raw.strip()
        if not raw:
            return []
        try:
            items = json.loads(raw)
        except Exception:
            return []
    if not isinstance(items, list):
        return []
    seen = set()
    out: List[int] = []
    for v in items:
        try:
            n = int(v)
        except Exception:
            continue
        if n > 0 and n not in seen:
            seen.add(n)
            out.append(n)
    return out


def _parse_str_array_json(raw: Any) -> List[str]:
    items = raw
    if isinstance(raw, str):
        raw = raw.strip()
        if not raw:
            return []
        try:
            items = json.loads(raw)
        except Exception:
            return []
    if not isinstance(items, list):
        return []
    return [str(v).strip() for v in items if str(v or "").strip()]


def _serialize_mural_post(row: Any) -> Optional[Dict[str, Any]]:
    if not row:
        return None
    d = dict(row)
    scope = _norm_mural_recipient_scope(d.get("recipient_scope"))
    d["recipient_scope"] = scope
    d["recipient_ids"] = _parse_int_array_json(d.get("recipient_ids_json")) if scope == "USER" else []
    d["recipient_names"] = _parse_str_array_json(d.get("recipient_names_json")) if scope == "USER" else []
    return d


def _can_user_access_mural_post(row: Any, user_id: int) -> bool:
    scope = _norm_mural_recipient_scope(row["recipient_scope"] if "recipient_scope" in row.keys() else "ALL")
    if scope == "ALL":
        return True
    if row["author_id"] == user_id:
        return True
    ids = _parse_int_array_json(row["recipient_ids_json"] if "recipient_ids_json" in row.keys() else "[]")
    return user_id in ids


def _resolve_mural_recipients(conn: Any, raw_ids: Any) -> tuple[List[int], List[str]]:
    candidate_ids = _parse_int_array_json(raw_ids)
    if not candidate_ids:
        return [], []
    placeholders = ", ".join("?" for _ in candidate_ids)
    rows = conn.execute(
        f"SELECT id, full_name FROM users WHERE is_active = 1 AND id IN ({placeholders}) ORDER BY full_name ASC",
        tuple(candidate_ids),
    ).fetchall()
    return [int(r["id"]) for r in rows], [str(r["full_name"] or "") for r in rows]


def _norm_route_status_key(status: Any) -> str:
    s = str(status or "").strip().upper()
    if s in ("CONCLUIDO", "CONCLUÍDO", "FINALIZADO"):
        return "CONCLUÍDO"
    if s in ("CANCELADO", "CANCELADA"):
        return "CANCELADO"
    if "AUTORIZ" in s or s in ("N AUTORIZ.", "Ñ AUTORIZ.", "NAO AUTORIZADO"):
        return "Ñ AUTORIZ."
    if "FECHADO" in s:
        return "PDV FECHADO"
    if "REAGEND" in s:
        return "REAGENDADO"
    if "ANDAMENTO" in s:
        return "EM ANDAMENTO"
    if "ROTA" in s:
        return "EM ROTA"
    if "AGEND" in s:
        return "AGENDADO"
    return s or "AGENDADO"


@app.get("/api/mural/recipients")
def list_mural_recipients(_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    rows = conn.execute("SELECT id, full_name, role FROM users WHERE is_active = 1 ORDER BY full_name ASC").fetchall()
    conn.close()
    return {"users": [dict(r) for r in rows]}


@app.get("/api/mural/route-summary")
def get_mural_route_summary(
    date: str = "",
    _user: Dict[str, Any] = Depends(require_perm("view_rotas")),
):
    target_date = _norm_mural_date(date) or datetime.now().strftime("%Y-%m-%d")
    conn = get_connection()
    rows = conn.execute(
        """
        SELECT id, cod_pdv, cliente, cidade_bairro, mov, rg, status, contrato, is_nok, canal, solicitante, num_chamado
        FROM logistics_routes
        WHERE previsao = ?
        ORDER BY sort_order ASC, id ASC
        LIMIT 250
        """,
        (target_date,),
    ).fetchall()
    note_row = conn.execute("SELECT * FROM logistics_daily_notes WHERE route_date = ?", (target_date,)).fetchone()

    concluidos = 0
    em_rota = 0
    agendados = 0
    ocorrencias = 0
    nok_count = 0
    labasque_count = 0
    posicoes = 0
    retiradas = 0
    pdv_set = set()

    for r in rows:
        st = _norm_route_status_key(r["status"])
        is_nok = int(r["is_nok"] or 0) == 1
        if is_nok:
            nok_count += 1
        if _normalize_route_contract(r["contrato"]) == "LABASQUE":
            labasque_count += 1
        if st == "CONCLUÍDO":
            concluidos += 1
        elif is_nok or st in ("PDV FECHADO", "Ñ AUTORIZ.", "REAGENDADO", "CANCELADO"):
            ocorrencias += 1
        elif st in ("EM ROTA", "EM ANDAMENTO"):
            em_rota += 1
        else:
            agendados += 1

        mov = str(r["mov"] or "").strip().upper()
        if mov.startswith("P"):
            posicoes += 1
        elif mov.startswith("R"):
            retiradas += 1

        pdv_key = str(r["cod_pdv"] or "").strip().upper() or str(r["cliente"] or "").strip().upper()
        if pdv_key:
            pdv_set.add(pdv_key)

    next_row = conn.execute(
        """
        SELECT previsao AS date, COUNT(*) AS count
        FROM logistics_routes
        WHERE previsao > ? AND previsao != ''
        GROUP BY previsao
        ORDER BY previsao ASC
        LIMIT 1
        """,
        (target_date,),
    ).fetchone()
    prev_row = conn.execute(
        """
        SELECT previsao AS date, COUNT(*) AS count
        FROM logistics_routes
        WHERE previsao < ? AND previsao != ''
        GROUP BY previsao
        ORDER BY previsao DESC
        LIMIT 1
        """,
        (target_date,),
    ).fetchone()
    conn.close()

    return {
        "date": target_date,
        "dailyNote": dict(note_row) if note_row else None,
        "stats": {
            "total": len(rows),
            "pdvCount": len(pdv_set),
            "concluidos": concluidos,
            "emRota": em_rota,
            "agendados": agendados,
            "ocorrencias": ocorrencias,
            "nokCount": nok_count,
            "labasqueCount": labasque_count,
            "posicoes": posicoes,
            "retiradas": retiradas,
        },
        "stops": [
            {
                "id": int(r["id"]),
                "cod_pdv": str(r["cod_pdv"] or ""),
                "cliente": str(r["cliente"] or ""),
                "cidade_bairro": str(r["cidade_bairro"] or ""),
                "mov": str(r["mov"] or ""),
                "rg": str(r["rg"] or ""),
                "status": str(r["status"] or "Agendado"),
                "contrato": _normalize_route_contract(r["contrato"]),
                "is_nok": int(r["is_nok"] or 0),
                "canal": str(r["canal"] or ""),
                "solicitante": str(r["solicitante"] or ""),
                "num_chamado": str(r["num_chamado"] or ""),
            }
            for r in rows[:80]
        ],
        "nextScheduled": {"date": str(next_row["date"]), "count": int(next_row["count"])} if next_row else None,
        "prevScheduled": {"date": str(prev_row["date"]), "count": int(prev_row["count"])} if prev_row else None,
    }


@app.get("/api/labasque-stock")
async def list_labasque_stock(
    search: str = Query(""),
    data_inicio: str = Query(""),
    data_fim: str = Query(""),
    user: Dict[str, Any] = Depends(require_perm("view_stock")),
):
    clauses: List[str] = []
    params: List[Any] = []
    d_ini = _normalize_route_date_iso(data_inicio)
    d_fim = _normalize_route_date_iso(data_fim)
    if d_ini:
        clauses.append("data_recolha >= ?")
        params.append(d_ini)
    if d_fim:
        clauses.append("data_recolha <= ?")
        params.append(d_fim)
    s = search.strip()
    if s:
        like = f"%{s}%"
        clauses.append("(rg LIKE ? OR patrimonio LIKE ? OR local_recolha LIKE ? OR observacoes LIKE ?)")
        params.extend([like, like, like, like])
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    conn = get_connection()
    rows = conn.execute(
        f"SELECT * FROM labasque_stock_items {where_sql} ORDER BY data_recolha DESC, id DESC LIMIT 3000",
        params,
    ).fetchall()
    conn.close()
    return {"items": [dict(r) for r in rows]}


@app.post("/api/labasque-stock")
async def create_labasque_stock(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["create_stock", "edit_stock"])),
):
    rg = _clean_route_text(payload.get("rg"), 80).upper()
    patrimonio = _clean_route_text(payload.get("patrimonio"), 80).upper()
    data_recolha = _normalize_route_date_iso(payload.get("data_recolha"))
    local_recolha = _clean_route_text(payload.get("local_recolha"), 180)
    observacoes = _clean_route_text(payload.get("observacoes"), 1000)
    if not rg and not patrimonio:
        raise HTTPException(status_code=400, detail="Informe ao menos o RG ou o Patrimônio do equipamento Labasque.")
    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    conn = get_connection()
    cur = conn.execute(
        """
        INSERT INTO labasque_stock_items (
            rg, patrimonio, data_recolha, local_recolha, observacoes,
            created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (rg, patrimonio, data_recolha, local_recolha, observacoes, actor, actor, now, now),
    )
    created_id = int(cur.lastrowid)
    item = dict(conn.execute("SELECT * FROM labasque_stock_items WHERE id = ?", (created_id,)).fetchone())
    record_audit_log(
        conn,
        "LABASQUE_ESTOQUE",
        "CRIAR",
        f"Equipamento Labasque adicionado: RG {rg or '—'} · Pat. {patrimonio or '—'}",
        actor,
        target_id=rg or patrimonio or str(created_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("labasque_stock", "create", str(created_id), actor)
    return {"ok": True, "item": item}


@app.put("/api/labasque-stock/{item_id}")
async def update_labasque_stock(
    item_id: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["create_stock", "edit_stock"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM labasque_stock_items WHERE id = ?", (item_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Registro Labasque não encontrado.")
    rg = _clean_route_text(payload.get("rg") if "rg" in payload else existing["rg"], 80).upper()
    patrimonio = _clean_route_text(
        payload.get("patrimonio") if "patrimonio" in payload else existing["patrimonio"], 80
    ).upper()
    data_recolha = (
        _normalize_route_date_iso(payload.get("data_recolha"))
        if "data_recolha" in payload
        else str(existing["data_recolha"] or "")
    )
    local_recolha = _clean_route_text(
        payload.get("local_recolha") if "local_recolha" in payload else existing["local_recolha"], 180
    )
    observacoes = _clean_route_text(
        payload.get("observacoes") if "observacoes" in payload else existing["observacoes"], 1000
    )
    if not rg and not patrimonio:
        conn.close()
        raise HTTPException(status_code=400, detail="Informe ao menos o RG ou o Patrimônio.")
    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    conn.execute(
        """
        UPDATE labasque_stock_items
        SET rg = ?, patrimonio = ?, data_recolha = ?, local_recolha = ?, observacoes = ?,
            updated_by = ?, updated_at = ?
        WHERE id = ?
        """,
        (rg, patrimonio, data_recolha, local_recolha, observacoes, actor, now, item_id),
    )
    item = dict(conn.execute("SELECT * FROM labasque_stock_items WHERE id = ?", (item_id,)).fetchone())
    record_audit_log(
        conn,
        "LABASQUE_ESTOQUE",
        "EDITAR",
        f"Equipamento Labasque atualizado: RG {rg or '—'} · Pat. {patrimonio or '—'}",
        actor,
        target_id=rg or patrimonio or str(item_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("labasque_stock", "update", str(item_id), actor)
    return {"ok": True, "item": item}


@app.delete("/api/labasque-stock/{item_id}")
async def delete_labasque_stock(
    item_id: int,
    user: Dict[str, Any] = Depends(require_any_perm(["delete_stock", "edit_stock"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM labasque_stock_items WHERE id = ?", (item_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Registro Labasque não encontrado.")
    actor = user["full_name"]
    conn.execute("DELETE FROM labasque_stock_items WHERE id = ?", (item_id,))
    record_audit_log(
        conn,
        "LABASQUE_ESTOQUE",
        "EXCLUIR",
        f"Registro Labasque excluído: RG {existing['rg'] or '—'} · Pat. {existing['patrimonio'] or '—'}",
        actor,
        target_id=str(existing["rg"] or existing["patrimonio"] or item_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("labasque_stock", "delete", str(item_id), actor)
    return {"ok": True}


@app.get("/api/mural")
def list_mural_posts(user: Dict[str, Any] = Depends(require_any_perm(["view_mural", "create_mural", "edit_mural"]))):
    conn = get_connection()
    rows = conn.execute(
        """
        SELECT * FROM mural_posts
        ORDER BY
          is_done ASC,
          needs_attention DESC,
          CASE priority WHEN 'URGENTE' THEN 0 WHEN 'ATENCAO' THEN 1 ELSE 2 END ASC,
          id DESC
        LIMIT 300
        """
    ).fetchall()
    conn.close()
    user_id = int(user["id"])
    posts = [_serialize_mural_post(r) for r in rows if _can_user_access_mural_post(r, user_id)][:200]
    return {"posts": posts}


@app.post("/api/mural", status_code=201)
async def create_mural_post(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_perm("create_mural")),
):
    kind = _norm_mural_kind(payload.get("kind"))
    priority = _norm_mural_priority(payload.get("priority"))
    title = str(payload.get("title") or "").strip()[:140]
    content = str(payload.get("content") or "").strip()[:1000]
    emoji = (str(payload.get("emoji") or "📌").strip() or "📌")[:16]
    due_date = _norm_mural_date(payload.get("due_date"))
    needs_attention = 1 if payload.get("needs_attention") in (True, 1, "1") else 0
    recipient_scope = _norm_mural_recipient_scope(payload.get("recipient_scope"))

    if not title and not content:
        raise HTTPException(status_code=400, detail="Escreva um título ou uma mensagem para publicar no mural.")

    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    conn = get_connection()
    recipient_ids: List[int] = []
    recipient_names: List[str] = []
    if recipient_scope == "USER":
        recipient_ids, recipient_names = _resolve_mural_recipients(conn, payload.get("recipient_ids"))
        if not recipient_ids:
            conn.close()
            raise HTTPException(
                status_code=400,
                detail="Selecione ao menos um usuário destinatário ou escolha 'Todos'.",
            )

    cur = conn.execute(
        """
        INSERT INTO mural_posts (
          kind, title, content, emoji, priority, needs_attention, is_done, due_date,
          recipient_scope, recipient_ids_json, recipient_names_json,
          author_id, author_name, author_role, completed_by, completed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, '', NULL, ?, ?)
        """,
        (
            kind,
            title,
            content,
            emoji,
            priority,
            needs_attention,
            due_date,
            recipient_scope,
            json.dumps(recipient_ids),
            json.dumps(recipient_names, ensure_ascii=False),
            user["id"],
            actor,
            user["role"],
            now,
            now,
        ),
    )
    post_id = cur.lastrowid
    created = conn.execute("SELECT * FROM mural_posts WHERE id = ?", (post_id,)).fetchone()
    dest_summary = f" → {', '.join(recipient_names)}" if recipient_scope == "USER" else " (Todos)"
    record_audit_log(
        conn,
        "MURAL",
        "CRIAR_POST",
        f"[{kind}{dest_summary}] {title or content[:60]}",
        actor,
        entity_id=str(post_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("mural", "create", post_id, actor)
    return {"ok": True, "post": _serialize_mural_post(created)}


@app.put("/api/mural/{post_id}")
async def update_mural_post(
    post_id: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_mural", "create_mural"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM mural_posts WHERE id = ?", (post_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Publicação não encontrada no mural.")

    if not _can_user_access_mural_post(existing, int(user["id"])):
        conn.close()
        raise HTTPException(status_code=403, detail="Você não tem permissão para acessar esta mensagem privada.")

    is_privileged = user["role"] == "ADMINISTRADOR" or "edit_mural" in user["permissions"]
    is_owner = existing["author_id"] == user["id"]
    editing_content = any(
        k in payload
        for k in (
            "title",
            "content",
            "kind",
            "emoji",
            "priority",
            "needs_attention",
            "due_date",
            "recipient_scope",
            "recipient_ids",
        )
    )
    if editing_content and not is_owner and not is_privileged:
        conn.close()
        raise HTTPException(
            status_code=403,
            detail="Somente o autor ou quem possui permissão de editar mural pode alterar esta publicação.",
        )

    kind = _norm_mural_kind(payload["kind"]) if "kind" in payload else str(existing["kind"] or "TAREFA")
    priority = _norm_mural_priority(payload["priority"]) if "priority" in payload else str(existing["priority"] or "NORMAL")
    title = str(payload["title"] or "").strip()[:140] if "title" in payload else str(existing["title"] or "")
    content = str(payload["content"] or "").strip()[:1000] if "content" in payload else str(existing["content"] or "")
    emoji = (str(payload["emoji"] or "📌").strip() or "📌")[:16] if "emoji" in payload else str(existing["emoji"] or "📌")
    due_date = _norm_mural_date(payload["due_date"]) if "due_date" in payload else str(existing["due_date"] or "")
    needs_attention = (
        (1 if payload["needs_attention"] in (True, 1, "1") else 0)
        if "needs_attention" in payload
        else int(existing["needs_attention"] or 0)
    )

    recipient_scope = (
        _norm_mural_recipient_scope(payload["recipient_scope"])
        if "recipient_scope" in payload
        else _norm_mural_recipient_scope(existing["recipient_scope"])
    )
    recipient_ids_json = str(existing["recipient_ids_json"] or "[]")
    recipient_names_json = str(existing["recipient_names_json"] or "[]")
    if recipient_scope == "ALL":
        recipient_ids_json = "[]"
        recipient_names_json = "[]"
    elif "recipient_ids" in payload or "recipient_scope" in payload:
        r_ids, r_names = _resolve_mural_recipients(
            conn,
            payload["recipient_ids"] if "recipient_ids" in payload else existing["recipient_ids_json"],
        )
        if not r_ids:
            conn.close()
            raise HTTPException(
                status_code=400,
                detail="Selecione ao menos um usuário destinatário ou escolha 'Todos'.",
            )
        recipient_ids_json = json.dumps(r_ids)
        recipient_names_json = json.dumps(r_names, ensure_ascii=False)

    if not title and not content:
        conn.close()
        raise HTTPException(status_code=400, detail="A publicação precisa ter título ou conteúdo.")

    now = datetime.now(timezone.utc).isoformat()
    actor = user["full_name"]
    is_done = int(existing["is_done"] or 0)
    completed_by = str(existing["completed_by"] or "")
    completed_at = existing["completed_at"]

    if "is_done" in payload:
        is_done = 1 if payload["is_done"] in (True, 1, "1") else 0
        if is_done == 1:
            completed_by = actor
            completed_at = now
        else:
            completed_by = ""
            completed_at = None

    conn.execute(
        """
        UPDATE mural_posts SET
          kind = ?, title = ?, content = ?, emoji = ?, priority = ?, needs_attention = ?,
          is_done = ?, due_date = ?, recipient_scope = ?, recipient_ids_json = ?, recipient_names_json = ?,
          completed_by = ?, completed_at = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            kind,
            title,
            content,
            emoji,
            priority,
            needs_attention,
            is_done,
            due_date,
            recipient_scope,
            recipient_ids_json,
            recipient_names_json,
            completed_by,
            completed_at,
            now,
            post_id,
        ),
    )
    updated = conn.execute("SELECT * FROM mural_posts WHERE id = ?", (post_id,)).fetchone()
    conn.commit()
    conn.close()
    await ws_manager.broadcast("mural", "update", post_id, actor)
    return {"ok": True, "post": _serialize_mural_post(updated)}


@app.delete("/api/mural/{post_id}")
async def delete_mural_post(
    post_id: int,
    user: Dict[str, Any] = Depends(require_any_perm(["delete_mural", "create_mural"])),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM mural_posts WHERE id = ?", (post_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Publicação não encontrada no mural.")

    if not _can_user_access_mural_post(existing, int(user["id"])):
        conn.close()
        raise HTTPException(status_code=403, detail="Você não tem permissão para excluir esta mensagem.")

    is_privileged = user["role"] == "ADMINISTRADOR" or "delete_mural" in user["permissions"]
    is_owner = existing["author_id"] == user["id"]
    if not is_owner and not is_privileged:
        conn.close()
        raise HTTPException(
            status_code=403,
            detail="Somente o autor ou quem possui permissão de excluir mural pode remover esta publicação.",
        )

    conn.execute("DELETE FROM mural_posts WHERE id = ?", (post_id,))
    record_audit_log(
        conn,
        "MURAL",
        "EXCLUIR_POST",
        f"Publicação removida do mural: {str(existing['title'] or existing['content'] or post_id)[:60]}",
        user["full_name"],
        entity_id=str(post_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("mural", "delete", post_id, user["full_name"])
    return {"ok": True}


# ============================================================================
# ADMIN-ONLY MODULE: DIÁRIAS, CARGA/DESCARGA, ADIANTAMENTOS & ANOTAÇÕES
# Strictly gated to ADMINISTRADOR role via Depends(require_admin) on every route
# ============================================================================
ALLOWED_DIARIA_TYPES = {"DIARIA", "CARGA_DESCARGA", "ADIANTAMENTO"}


def _normalize_diaria_amount(raw: Any) -> Optional[float]:
    if isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        if val != val or val < 0 or val > 10000000:
            return None
        return round(val, 2)
    s = re.sub(r"\s+", "", str(raw or "").strip())
    if not s:
        return None
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    try:
        val = float(s)
    except ValueError:
        return None
    if val != val or val < 0 or val > 10000000:
        return None
    return round(val, 2)


def _get_admin_diarias_config(conn: sqlite3.Connection) -> Dict[str, float]:
    row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'admin_diarias_config'").fetchone()
    if not row:
        return {"defaultDailyRate": 0.0, "defaultCargoRate": 0.0}
    try:
        parsed = json.loads(row["value_json"])
        return {
            "defaultDailyRate": _normalize_diaria_amount(parsed.get("defaultDailyRate")) or 0.0,
            "defaultCargoRate": _normalize_diaria_amount(parsed.get("defaultCargoRate")) or 0.0,
        }
    except Exception:
        return {"defaultDailyRate": 0.0, "defaultCargoRate": 0.0}


@app.get("/api/admin/diarias")
async def get_admin_diarias(_user: Dict[str, Any] = Depends(require_perm("view_diarias"))):
    conn = get_connection()
    config = _get_admin_diarias_config(conn)
    entries = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM admin_diarias_entries ORDER BY entry_date DESC, id DESC LIMIT 2000"
        ).fetchall()
    ]
    notes = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM admin_diarias_notes ORDER BY is_pinned DESC, updated_at DESC, id DESC LIMIT 300"
        ).fetchall()
    ]
    people = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM admin_diarias_people ORDER BY is_active DESC, full_name COLLATE NOCASE ASC"
        ).fetchall()
    ]
    name_set: Set[str] = set()
    for p in people:
        fn = str(p.get("full_name") or "").strip()
        if fn:
            name_set.add(fn)
    for r in conn.execute(
        "SELECT DISTINCT person_name FROM admin_diarias_entries WHERE TRIM(person_name) != '' ORDER BY person_name ASC"
    ).fetchall():
        name_set.add(str(r["person_name"]).strip())

    for r in conn.execute(
        "SELECT motorista, ajudante FROM logistics_daily_notes WHERE TRIM(motorista) != '' OR TRIM(ajudante) != ''"
    ).fetchall():
        for raw_field in (r["motorista"], r["ajudante"]):
            cleaned = str(raw_field or "").strip()
            if cleaned:
                for part in re.split(r"[,/;&]+", cleaned):
                    p = part.strip()
                    if len(p) >= 2:
                        name_set.add(p)

    conn.close()
    suggested_names = sorted(name_set, key=lambda x: x.lower())
    return {
        "config": config,
        "entries": entries,
        "notes": notes,
        "people": people,
        "suggestedNames": suggested_names,
    }


@app.post("/api/admin/diarias/people", status_code=201)
async def create_admin_diaria_person(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_perm("create_diarias")),
):
    full_name = str(payload.get("full_name") or "").strip()[:120]
    role_label = str(payload.get("role_label") or "Motorista / Ajudante").strip()[:60] or "Motorista / Ajudante"
    phone = str(payload.get("phone") or "").strip()[:40]
    pix_key = str(payload.get("pix_key") or "").strip()[:120]
    notes = str(payload.get("notes") or "").strip()[:400]
    if not full_name:
        raise HTTPException(status_code=400, detail="Informe o nome da pessoa.")

    conn = get_connection()
    dup = conn.execute(
        "SELECT id FROM admin_diarias_people WHERE LOWER(TRIM(full_name)) = LOWER(?)",
        (full_name,),
    ).fetchone()
    if dup:
        conn.close()
        raise HTTPException(status_code=409, detail=f'Já existe um cadastro com o nome "{full_name}".')

    now = datetime.now(timezone.utc).isoformat()
    cur = conn.execute(
        """
        INSERT INTO admin_diarias_people (full_name, role_label, phone, pix_key, notes, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?)
        """,
        (full_name, role_label, phone, pix_key, notes, now, now),
    )
    pid = cur.lastrowid
    person = dict(conn.execute("SELECT * FROM admin_diarias_people WHERE id = ?", (pid,)).fetchone())
    record_audit_log(
        conn,
        "ADMIN_DIARIAS",
        "CRIAR_PESSOA",
        f"Pessoa cadastrada: {full_name} ({role_label})",
        user.get("full_name") or user.get("username") or "Administrador",
        entity_id=str(pid),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    return {"ok": True, "person": person}


@app.put("/api/admin/diarias/people/{person_id}")
async def update_admin_diaria_person(
    person_id: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_perm("edit_diarias")),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM admin_diarias_people WHERE id = ?", (person_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Cadastro de pessoa não encontrado.")

    full_name = str(payload.get("full_name") or "").strip()[:120] if "full_name" in payload else str(existing["full_name"])
    role_label = (
        (str(payload.get("role_label") or "").strip()[:60] or "Motorista / Ajudante")
        if "role_label" in payload
        else str(existing["role_label"])
    )
    phone = str(payload.get("phone") or "").strip()[:40] if "phone" in payload else str(existing["phone"])
    pix_key = str(payload.get("pix_key") or "").strip()[:120] if "pix_key" in payload else str(existing["pix_key"])
    notes = str(payload.get("notes") or "").strip()[:400] if "notes" in payload else str(existing["notes"])
    is_active = (1 if payload.get("is_active") else 0) if "is_active" in payload else int(existing["is_active"])
    if not full_name:
        conn.close()
        raise HTTPException(status_code=400, detail="Informe o nome da pessoa.")

    dup = conn.execute(
        "SELECT id FROM admin_diarias_people WHERE LOWER(TRIM(full_name)) = LOWER(?) AND id != ?",
        (full_name, person_id),
    ).fetchone()
    if dup:
        conn.close()
        raise HTTPException(status_code=409, detail=f'Já existe outro cadastro com o nome "{full_name}".')

    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        """
        UPDATE admin_diarias_people
        SET full_name = ?, role_label = ?, phone = ?, pix_key = ?, notes = ?, is_active = ?, updated_at = ?
        WHERE id = ?
        """,
        (full_name, role_label, phone, pix_key, notes, is_active, now, person_id),
    )
    if full_name != str(existing["full_name"]):
        conn.execute(
            "UPDATE admin_diarias_entries SET person_name = ? WHERE LOWER(TRIM(person_name)) = LOWER(?)",
            (full_name, str(existing["full_name"])),
        )
        conn.execute(
            "UPDATE admin_diarias_notes SET person_name = ? WHERE LOWER(TRIM(person_name)) = LOWER(?)",
            (full_name, str(existing["full_name"])),
        )
    person = dict(conn.execute("SELECT * FROM admin_diarias_people WHERE id = ?", (person_id,)).fetchone())
    record_audit_log(
        conn,
        "ADMIN_DIARIAS",
        "ATUALIZAR_PESSOA",
        f"Cadastro atualizado: {full_name} ({role_label})",
        user.get("full_name") or user.get("username") or "Administrador",
        entity_id=str(person_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    return {"ok": True, "person": person}


@app.delete("/api/admin/diarias/people/{person_id}")
async def delete_admin_diaria_person(
    person_id: int,
    user: Dict[str, Any] = Depends(require_perm("delete_diarias")),
):
    conn = get_connection()
    existing = conn.execute("SELECT id, full_name FROM admin_diarias_people WHERE id = ?", (person_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Cadastro de pessoa não encontrado.")
    conn.execute("DELETE FROM admin_diarias_people WHERE id = ?", (person_id,))
    record_audit_log(
        conn,
        "ADMIN_DIARIAS",
        "EXCLUIR_PESSOA",
        f"Removido do cadastro de pessoal: {existing['full_name']} (lançamentos mantidos)",
        user.get("full_name") or user.get("username") or "Administrador",
        entity_id=str(person_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    return {"ok": True}


@app.put("/api/admin/diarias/config")
async def update_admin_diarias_config(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_perm("edit_diarias")),
):
    default_daily = _normalize_diaria_amount(payload.get("defaultDailyRate"))
    raw_cargo = payload.get("defaultCargoRate")
    default_cargo = 0.0 if raw_cargo in (None, "") else _normalize_diaria_amount(raw_cargo)
    if default_daily is None or default_cargo is None:
        raise HTTPException(status_code=400, detail="Informe valores numéricos válidos para as tarifas padrão.")

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    config = {"defaultDailyRate": default_daily, "defaultCargoRate": default_cargo}
    conn.execute(
        """
        INSERT INTO app_settings (key, value_json, updated_at)
        VALUES ('admin_diarias_config', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (json.dumps(config), now),
    )
    record_audit_log(
        conn,
        "ADMIN_DIARIAS",
        "ATUALIZAR_CONFIG",
        f"Valor padrão da diária atualizado para R$ {default_daily:.2f}",
        user["full_name"],
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    return {"ok": True, "config": config}


@app.post("/api/admin/diarias/entries", status_code=201)
async def create_admin_diaria_entry(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_perm("create_diarias")),
):
    raw_names: List[str] = []
    if isinstance(payload.get("person_names"), list):
        for n in payload["person_names"]:
            c = str(n or "").strip()[:120]
            if c:
                raw_names.append(c)
    single_name = str(payload.get("person_name") or "").strip()[:120]
    if single_name:
        raw_names.append(single_name)

    unique_names: List[str] = []
    seen_low: Set[str] = set()
    for n in raw_names:
        low = n.lower()
        if low not in seen_low:
            seen_low.add(low)
            unique_names.append(n)

    entry_date = str(payload.get("entry_date") or "").strip()[:10]
    entry_type = str(payload.get("entry_type") or "DIARIA").strip().upper()
    amount = _normalize_diaria_amount(payload.get("amount"))
    notes = str(payload.get("notes") or "").strip()[:500]
    is_settled = 1 if payload.get("is_settled") else 0

    if not unique_names:
        raise HTTPException(status_code=400, detail="Informe ao menos um motorista ou ajudante.")
    if len(unique_names) > 30:
        raise HTTPException(status_code=400, detail="Limite de 30 pessoas por lançamento em lote.")
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", entry_date):
        raise HTTPException(status_code=400, detail="Informe uma data válida (AAAA-MM-DD).")
    if entry_type not in ALLOWED_DIARIA_TYPES:
        raise HTTPException(status_code=400, detail="Tipo de lançamento inválido.")
    if amount is None or amount <= 0:
        raise HTTPException(status_code=400, detail="Informe um valor maior que zero.")

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    actor = user.get("full_name") or user.get("username") or "Administrador"
    created_list: List[Dict[str, Any]] = []
    for name in unique_names:
        ex_p = conn.execute(
            "SELECT full_name FROM admin_diarias_people WHERE LOWER(TRIM(full_name)) = LOWER(?)",
            (name,),
        ).fetchone()
        canonical_name = str(ex_p["full_name"]) if ex_p else name
        if not ex_p:
            conn.execute(
                """
                INSERT OR IGNORE INTO admin_diarias_people (full_name, role_label, phone, pix_key, notes, is_active, created_at, updated_at)
                VALUES (?, 'Motorista / Ajudante', '', '', '', 1, ?, ?)
                """,
                (canonical_name, now, now),
            )
        cur = conn.execute(
            """
            INSERT INTO admin_diarias_entries (
              person_name, entry_date, entry_type, amount, notes, is_settled, settled_at, created_by, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (canonical_name, entry_date, entry_type, amount, notes, is_settled, now if is_settled else None, actor, actor, now, now),
        )
        eid = cur.lastrowid
        created = dict(conn.execute("SELECT * FROM admin_diarias_entries WHERE id = ?", (eid,)).fetchone())
        created_list.append(created)
        record_audit_log(
            conn,
            "ADMIN_DIARIAS",
            "CRIAR_LANCAMENTO",
            f"{entry_type} · {canonical_name} · {entry_date} · R$ {amount:.2f}",
            actor,
            entity_id=str(eid),
            user_id=user["id"],
        )
    conn.commit()
    conn.close()
    return {"ok": True, "entry": created_list[0], "entries": created_list, "count": len(created_list)}


@app.put("/api/admin/diarias/entries/{entry_id}")
async def update_admin_diaria_entry(
    entry_id: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_perm("edit_diarias")),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM admin_diarias_entries WHERE id = ?", (entry_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Lançamento não encontrado.")

    person_name = (
        str(payload.get("person_name") or "").strip()[:120]
        if "person_name" in payload
        else str(existing["person_name"])
    )
    entry_date = (
        str(payload.get("entry_date") or "").strip()[:10]
        if "entry_date" in payload
        else str(existing["entry_date"])
    )
    entry_type = (
        str(payload.get("entry_type") or "").strip().upper()
        if "entry_type" in payload
        else str(existing["entry_type"])
    )
    amount = (
        _normalize_diaria_amount(payload.get("amount"))
        if "amount" in payload
        else float(existing["amount"])
    )
    notes = (
        str(payload.get("notes") or "").strip()[:500]
        if "notes" in payload
        else str(existing["notes"])
    )
    is_settled = (
        (1 if payload.get("is_settled") else 0)
        if "is_settled" in payload
        else int(existing["is_settled"])
    )

    if not person_name:
        conn.close()
        raise HTTPException(status_code=400, detail="Informe o nome.")
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", entry_date):
        conn.close()
        raise HTTPException(status_code=400, detail="Informe uma data válida.")
    if entry_type not in ALLOWED_DIARIA_TYPES:
        conn.close()
        raise HTTPException(status_code=400, detail="Tipo de lançamento inválido.")
    if amount is None or amount <= 0:
        conn.close()
        raise HTTPException(status_code=400, detail="Informe um valor maior que zero.")

    now = datetime.now(timezone.utc).isoformat()
    actor = user.get("full_name") or user.get("username") or "Administrador"
    settled_at = (existing["settled_at"] or now) if is_settled == 1 else None

    conn.execute(
        """
        UPDATE admin_diarias_entries
        SET person_name = ?, entry_date = ?, entry_type = ?, amount = ?, notes = ?, is_settled = ?, settled_at = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
        """,
        (person_name, entry_date, entry_type, amount, notes, is_settled, settled_at, actor, now, entry_id),
    )
    updated = dict(conn.execute("SELECT * FROM admin_diarias_entries WHERE id = ?", (entry_id,)).fetchone())
    record_audit_log(
        conn,
        "ADMIN_DIARIAS",
        "ATUALIZAR_LANCAMENTO",
        f"Atualizado {entry_type} · {person_name} · R$ {amount:.2f} ({'Acertado' if is_settled else 'Aberto'})",
        actor,
        entity_id=str(entry_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    return {"ok": True, "entry": updated}


@app.post("/api/admin/diarias/entries/settle")
async def settle_admin_diaria_entries(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_perm("edit_diarias")),
):
    raw_ids = payload.get("ids")
    ids: List[int] = []
    if isinstance(raw_ids, list):
        seen: Set[int] = set()
        for v in raw_ids:
            try:
                n = int(v)
                if n > 0 and n not in seen:
                    seen.add(n)
                    ids.append(n)
            except (TypeError, ValueError):
                continue
    if not ids:
        raise HTTPException(status_code=400, detail="Nenhum lançamento informado para acerto.")

    settled = 1 if payload.get("is_settled") is not False else 0
    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    actor = user.get("full_name") or user.get("username") or "Administrador"
    placeholders = ", ".join(["?"] * len(ids))
    conn.execute(
        f"""
        UPDATE admin_diarias_entries
        SET is_settled = ?, settled_at = ?, updated_by = ?, updated_at = ?
        WHERE id IN ({placeholders})
        """,
        [settled, now if settled else None, actor, now, *ids],
    )
    record_audit_log(
        conn,
        "ADMIN_DIARIAS",
        "ACERTAR_LOTE" if settled else "REABRIR_LOTE",
        f"{len(ids)} lançamento(s) marcado(s) como {'Acertado/Pago' if settled else 'Em Aberto'}",
        actor,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    return {"ok": True, "count": len(ids), "is_settled": settled}


@app.delete("/api/admin/diarias/entries/{entry_id}")
async def delete_admin_diaria_entry(
    entry_id: int,
    user: Dict[str, Any] = Depends(require_perm("delete_diarias")),
):
    conn = get_connection()
    existing = conn.execute(
        "SELECT person_name, entry_type, amount FROM admin_diarias_entries WHERE id = ?",
        (entry_id,),
    ).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Lançamento não encontrado.")
    conn.execute("DELETE FROM admin_diarias_entries WHERE id = ?", (entry_id,))
    record_audit_log(
        conn,
        "ADMIN_DIARIAS",
        "EXCLUIR_LANCAMENTO",
        f"Removido {existing['entry_type']} de {existing['person_name']} (R$ {float(existing['amount']):.2f})",
        user["full_name"],
        entity_id=str(entry_id),
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    return {"ok": True}


@app.post("/api/admin/diarias/notes", status_code=201)
async def create_admin_diaria_note(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_perm("create_diarias")),
):
    person_name = str(payload.get("person_name") or "").strip()[:120]
    title = str(payload.get("title") or "").strip()[:140]
    content = str(payload.get("content") or "").strip()[:4000]
    is_pinned = 1 if payload.get("is_pinned") else 0
    if not title and not content:
        raise HTTPException(status_code=400, detail="Escreva um título ou texto para a anotação.")

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    actor = user.get("full_name") or user.get("username") or "Administrador"
    cur = conn.execute(
        """
        INSERT INTO admin_diarias_notes (person_name, title, content, is_pinned, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (person_name, title, content, is_pinned, actor, now, now),
    )
    nid = cur.lastrowid
    note = dict(conn.execute("SELECT * FROM admin_diarias_notes WHERE id = ?", (nid,)).fetchone())
    conn.commit()
    conn.close()
    return {"ok": True, "note": note}


@app.put("/api/admin/diarias/notes/{note_id}")
async def update_admin_diaria_note(
    note_id: int,
    payload: Dict[str, Any],
    _user: Dict[str, Any] = Depends(require_perm("edit_diarias")),
):
    conn = get_connection()
    existing = conn.execute("SELECT * FROM admin_diarias_notes WHERE id = ?", (note_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Anotação não encontrada.")

    person_name = (
        str(payload.get("person_name") or "").strip()[:120]
        if "person_name" in payload
        else str(existing["person_name"] or "")
    )
    title = str(payload.get("title") or "").strip()[:140] if "title" in payload else str(existing["title"])
    content = str(payload.get("content") or "").strip()[:4000] if "content" in payload else str(existing["content"])
    is_pinned = (1 if payload.get("is_pinned") else 0) if "is_pinned" in payload else int(existing["is_pinned"])
    if not title and not content:
        conn.close()
        raise HTTPException(status_code=400, detail="A anotação não pode ficar vazia.")

    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        "UPDATE admin_diarias_notes SET person_name = ?, title = ?, content = ?, is_pinned = ?, updated_at = ? WHERE id = ?",
        (person_name, title, content, is_pinned, now, note_id),
    )
    note = dict(conn.execute("SELECT * FROM admin_diarias_notes WHERE id = ?", (note_id,)).fetchone())
    conn.commit()
    conn.close()
    return {"ok": True, "note": note}


@app.delete("/api/admin/diarias/notes/{note_id}")
async def delete_admin_diaria_note(
    note_id: int,
    _user: Dict[str, Any] = Depends(require_perm("delete_diarias")),
):
    conn = get_connection()
    existing = conn.execute("SELECT id FROM admin_diarias_notes WHERE id = ?", (note_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Anotação não encontrada.")
    conn.execute("DELETE FROM admin_diarias_notes WHERE id = ?", (note_id,))
    conn.commit()
    conn.close()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Central de Manuais Oficiais (PDFs individuais, Manual Completo e pacote ZIP)
# ---------------------------------------------------------------------------
OFFICIAL_MANUALS_CATALOG: List[Dict[str, Any]] = [
    {
        "code": "00",
        "fileName": "00_Manual_Completo_Sistema_Refrimaxx.pdf",
        "title": "Manual Oficial Completo do Sistema Refrimaxx",
        "shortName": "Manual Completo (10 Módulos)",
        "category": "Fundamentos",
        "audience": "Toda a equipe (Escritório, Oficina, Logística, Campo e Gestão)",
        "pages": 36,
        "summary": "Livro mestre unificado reunindo todos os 10 módulos operacionais, técnicos e administrativos em um único PDF A4 paginado.",
        "keywords": "completo livro geral todos modulos guia mestre refrimaxx",
        "kind": "master",
    },
    {
        "code": "ZIP",
        "fileName": "Manuais_Completos_Refrimaxx.zip",
        "title": "Pacote Completo de Manuais (11 PDFs em ZIP)",
        "shortName": "Pacote ZIP (Todos os PDFs)",
        "category": "Fundamentos",
        "audience": "Administradores, Supervisores e Distribuição Interna",
        "pages": 86,
        "summary": "Arquivo compactado contendo o Manual Completo unificado + todos os 10 manuais individuais separados por setor.",
        "keywords": "zip pacote baixar todos arquivo completo offline",
        "kind": "zip",
    },
    {
        "code": "01",
        "fileName": "01_Manual_Visao_Geral_Inicio_e_Perfis.pdf",
        "title": "Visão Geral do Sistema, Tela Inicial e Perfis de Acesso",
        "shortName": "Visão Geral, Início e Perfis",
        "category": "Fundamentos",
        "audience": "Todos os colaboradores",
        "pages": 6,
        "summary": "Arquitetura integrada pelo RG, Home Hub, Mural de Recados, Busca Global, Notificações, Matriz de Perfis e Regras de Segurança.",
        "keywords": "inicio home hub mural recados busca global notificacoes perfis permissoes login senha tema",
        "kind": "module",
    },
    {
        "code": "02",
        "fileName": "02_Manual_Painel_de_Estoque_e_Labasque.pdf",
        "title": "Painel de Estoque Principal e Estoque Labasque",
        "shortName": "Painel de Estoque e Labasque",
        "category": "Estoque & Controle",
        "audience": "Administradores, Supervisores e Operadores de Estoque",
        "pages": 5,
        "summary": "Cadastro por RG, filtros combinados, marcações visuais (Observação, Retrabalho, Contingência), edição em lote, etiquetas e segregação Labasque.",
        "keywords": "estoque labasque rg cadastro filtros observacao retrabalho contingencia lote etiquetas fotos",
        "kind": "module",
    },
    {
        "code": "03",
        "fileName": "03_Manual_Oficina_Escritorio_e_OS.pdf",
        "title": "Oficina Mecânica: Painel do Escritório e Gestão de OS",
        "shortName": "Oficina — Escritório e OS",
        "category": "Oficina & Peças",
        "audience": "Administradores, Supervisores e Operadores da Oficina",
        "pages": 6,
        "summary": 'Esteira 1 a 4, Quadro Kanban, Barra "Depende do escritório agora", Conferência Rápida, Recados, Anti-Duplicidade/Fusão de RG, Metalfrio, Cold e KPIs.',
        "keywords": "oficina os kanban tabela conferencia rapida recados duplicidade fusao metalfrio cold checklist kpi sla bola comigo",
        "kind": "module",
    },
    {
        "code": "04",
        "fileName": "04_Manual_Painel_do_Tecnico_Celular.pdf",
        "title": "Guia Prático do Técnico de Oficina (Uso no Celular)",
        "shortName": "Painel do Técnico (Celular)",
        "category": "Oficina & Peças",
        "audience": "Técnicos de Oficina e Encarregados de Bancada",
        "pages": 6,
        "summary": "As 3 filas no celular, Aviso Verde de Peça Separada, Leitor QR/RG, botão Iniciar Bancada, Barra de Prontidão, 7 fotos padronizadas, pedido de peças e paradas.",
        "keywords": "tecnico celular mobile bancada filas prontidao 7 fotos parecer qr pecas parada terminei desfazer",
        "kind": "module",
    },
    {
        "code": "05",
        "fileName": "05_Manual_Estoque_de_Pecas_Oficina.pdf",
        "title": "Almoxarifado e Estoque de Peças da Oficina",
        "shortName": "Estoque de Peças da Oficina",
        "category": "Oficina & Peças",
        "audience": "Almoxarifes, Operadores de Oficina e Supervisores",
        "pages": 5,
        "summary": "Endereçamento físico Estante-Prateleira-Caixa, estoque mínimo, peças novas vs retiradas (RG origem), aba A Identificar, pedidos com destravamento automático e inventário.",
        "keywords": "pecas almoxarifado prateleira estante caixa minimo retiradas rg origem identificar pedidos inventario contagem",
        "kind": "module",
    },
    {
        "code": "06",
        "fileName": "06_Manual_Rotas_Logistica_e_PDVs.pdf",
        "title": "Gestão de Rotas, Logística e Cadastro de PDVs",
        "shortName": "Rotas, Logística e PDVs",
        "category": "Logística & Campo",
        "audience": "Equipe de Logística, Roteirizadores e Supervisores",
        "pages": 5,
        "summary": "Rotas AMBEV e LABASQUE nos CDDs Brasília e Gama, Positivação (P) e Recolha (R), canais ON/OFF, 8 status oficiais, cadastro de PDVs e impressão separada PNG/PDF.",
        "keywords": "rotas logistica pdv ambev labasque cdd brasilia gama positivacao recolha canal on off impressao png pdf",
        "kind": "module",
    },
    {
        "code": "07",
        "fileName": "07_Manual_Importacao_LogSmart_Inventario_Scanner_e_Saidas.pdf",
        "title": "Importação Log Smart, Scanner/OCR, Inventário Físico e Saídas",
        "shortName": "Log Smart, Scanner, Inventário e Saídas",
        "category": "Estoque & Controle",
        "audience": "Administradores, Supervisores e Operadores de Estoque",
        "pages": 4,
        "summary": "Conciliação Log Smart com campos protegidos, leitura de código de barras/QR/OCR pela câmera, contagem cíclica de inventário e Histórico de Saídas.",
        "keywords": "log smart importar conciliacao scanner camera ocr qr codigo barras inventario fisico divergencias saidas",
        "kind": "module",
    },
    {
        "code": "08",
        "fileName": "08_Manual_NF_Retorno_Sucatas_e_Coleta_Metalfrio.pdf",
        "title": "Gestão Fiscal: NF de Retorno, Sucatas e Coleta Metalfrio",
        "shortName": "NF Retorno, Sucatas e Metalfrio",
        "category": "Fiscal & Gestão",
        "audience": "Equipe Fiscal, Logística Reversa e Supervisores",
        "pages": 4,
        "summary": "Importação em lote de XML/ZIP de NF-e, vínculo fiscal em massa, classificação de sucatas/retidos, etapas Metalfrio e Manifesto PDF com assinatura do motorista.",
        "keywords": "nf retorno fiscal xml zip armazenagem vinculo sucatas retidos coleta metalfrio manifesto romaneio motorista",
        "kind": "module",
    },
    {
        "code": "09",
        "fileName": "09_Manual_Auditoria_Campo_e_Diarias.pdf",
        "title": "Auditoria de Campo e Controle de Diárias & Adiantamentos",
        "shortName": "Auditoria de Campo e Diárias",
        "category": "Logística & Campo",
        "audience": "Auditores de Campo, Administrativo/Financeiro e Supervisores",
        "pages": 4,
        "summary": "Formulário configurável de vistorias em PDVs com fotos e PDF/Excel + gestão de diárias (+), carga/descarga (+), adiantamentos (-), acertos e recibos.",
        "keywords": "auditoria campo pdv vistoria formulario fotos diarias adiantamentos vales carga descarga acerto financeiro",
        "kind": "module",
    },
    {
        "code": "10",
        "fileName": "10_Manual_Relatorios_Configuracoes_Backup_e_Acesso_Remoto.pdf",
        "title": "Relatórios, Configurações, Backups, Acesso Remoto e FAQ",
        "shortName": "Relatórios, Config., Backup e Remoto",
        "category": "Fiscal & Gestão",
        "audience": "Administradores do Sistema e Gestores",
        "pages": 5,
        "summary": "Central de Relatórios PDF/Excel, usuários e senhas, 9 catálogos personalizáveis, backups automáticos/manuais anti-perda, Túnel Remoto seguro e FAQ geral.",
        "keywords": "relatorios configuracoes usuarios senhas catalogos backup restauracao acesso remoto tunel cloudflare qr faq",
        "kind": "module",
    },
]

ALLOWED_MANUAL_FILES = {m["fileName"]: m for m in OFFICIAL_MANUALS_CATALOG}


def _resolve_manual_file(file_name: str) -> Optional[Path]:
    if file_name not in ALLOWED_MANUAL_FILES:
        return None
    base = get_bundled_resource_dir()
    for candidate in (
        base / "public" / "manuais" / file_name,
        base / "dist" / "manuais" / file_name,
        Path.cwd() / "public" / "manuais" / file_name,
        Path.cwd() / "dist" / "manuais" / file_name,
    ):
        if candidate.is_file():
            return candidate
    return None


@app.get("/api/manuals")
async def list_official_manuals(_user: Dict[str, Any] = Depends(get_current_user)):
    enriched = []
    for entry in OFFICIAL_MANUALS_CATALOG:
        fp = _resolve_manual_file(entry["fileName"])
        size_bytes = 0
        updated_at = None
        if fp is not None:
            try:
                st = fp.stat()
                size_bytes = int(st.st_size)
                updated_at = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat()
            except OSError:
                pass
        enriched.append(
            {
                **entry,
                "available": bool(fp is not None and size_bytes > 0),
                "sizeBytes": size_bytes,
                "updatedAt": updated_at,
            }
        )
    return {
        "ok": True,
        "master": next((e for e in enriched if e["kind"] == "master"), None),
        "zip": next((e for e in enriched if e["kind"] == "zip"), None),
        "modules": [e for e in enriched if e["kind"] == "module"],
    }


@app.get("/api/manuals/file/{file_name}")
async def serve_official_manual_file(
    file_name: str,
    download: Optional[str] = None,
    _user: Dict[str, Any] = Depends(get_current_user),
):
    safe_name = Path(file_name).name
    if safe_name not in ALLOWED_MANUAL_FILES:
        raise HTTPException(status_code=404, detail="Manual não encontrado.")
    fp = _resolve_manual_file(safe_name)
    if fp is None:
        raise HTTPException(status_code=404, detail="Arquivo do manual não disponível no servidor.")
    is_zip = safe_name.lower().endswith(".zip")
    force_download = (download or "").lower() in ("1", "true") or is_zip
    media_type = "application/zip" if is_zip else "application/pdf"
    disposition = "attachment" if force_download else "inline"
    return FileResponse(
        path=str(fp),
        media_type=media_type,
        headers={
            "Content-Disposition": f'{disposition}; filename="{safe_name}"',
            "Cache-Control": "private, max-age=300",
        },
    )


@app.api_route("/api/{full_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
async def api_not_found_fallback(full_path: str):
    return JSONResponse(
        status_code=404,
        content={"error": "Rota da API não encontrada.", "detail": f"Rota da API não encontrada: /api/{full_path}"},
    )


# Serve Vite production bundle
dist_dir = get_bundled_resource_dir() / "dist"
if dist_dir.exists():
    app.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="static")


def open_browser_later():
    threading.Timer(1.5, lambda: webbrowser.open(f"http://localhost:{PORT}")).start()


def _write_system_log(level: str, message: str, details: str = "") -> None:
    try:
        paths = ensure_tec_directories()
        log_path = Path(paths["logs"]) / f"tec-{date.today().isoformat()}.log"
        line = f"[{datetime.now(timezone.utc).isoformat()}] [{level}] {message}"
        if details:
            line += f" {details}"
        with log_path.open("a", encoding="utf-8") as log_file:
            log_file.write(line + "\n")
    except OSError as exc:
        if sys.stderr is not None:
            print(f"[{level}] {message}; falha ao gravar log: {exc}", file=sys.stderr)


def _backup_scheduler_loop() -> None:
    while True:
        conn = None
        try:
            conn = get_connection()
            row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'backup_config'").fetchone()
            if row:
                config = json.loads(row["value_json"])
                now = datetime.now()
                today = now.date().isoformat()
                if config.get("autoDailyEnabled") and config.get("lastAutoBackupDate") != today:
                    target_time = datetime.strptime(str(config.get("autoHour", "23:00")), "%H:%M").time()
                    if now.time() >= target_time:
                        create_full_backup(conn, "AUTOMATICO", "Agendador Diário", "Backup automático diário")
                        config["lastAutoBackupDate"] = today
                        conn.execute(
                            "UPDATE app_settings SET value_json = ?, updated_at = ? WHERE key = 'backup_config'",
                            (json.dumps(config), datetime.now(timezone.utc).isoformat()),
                        )
                        conn.commit()
        except Exception as exc:
            _write_system_log("ERROR", "Falha no agendador de backup automático", str(exc))
        finally:
            if conn is not None:
                conn.close()
        time.sleep(60)


def _write_active_port() -> None:
    try:
        paths = ensure_tec_directories()
        port_file = Path(paths["configuracoes"]) / "server_port.txt"
        temporary = port_file.with_suffix(".txt.tmp")
        temporary.write_text(str(PORT), encoding="utf-8")
        temporary.replace(port_file)
    except OSError as exc:
        _write_system_log("WARN", "Não foi possível registrar a porta do servidor", str(exc))


def _ensure_stdio_streams() -> None:
    for name in ("stdout", "stderr"):
        if getattr(sys, name, None) is None:
            setattr(sys, name, open(os.devnull, "w", encoding="utf-8"))


def _start_https_parallel_thread():
    https_cfg = _get_https_config()
    if not https_cfg["enabled"] or https_cfg["port"] == PORT:
        return
    try:
        cert = ensure_local_https_certificate(False)
        if cert.get("exists"):
            def _run_ssl():
                uvicorn.run(
                    app,
                    host="0.0.0.0",
                    port=https_cfg["port"],
                    ssl_keyfile=cert["keyPath"],
                    ssl_certfile=cert["certPath"],
                    log_level="warning",
                )
            threading.Thread(target=_run_ssl, daemon=True).start()
    except Exception:
        pass


def _check_local_server_health(port: int, timeout: float = 0.8) -> bool:
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{int(port)}/api/system/health")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status == 200:
                body = json.loads(resp.read().decode("utf-8", errors="ignore") or "{}")
                return bool(body.get("ok"))
    except Exception:
        pass
    return False


def _find_running_local_server_port(preferred_port: Optional[int] = None) -> Optional[int]:
    candidates: List[int] = []
    if preferred_port and 1024 <= preferred_port <= 65535:
        candidates.append(int(preferred_port))
    try:
        paths = ensure_tec_directories()
        port_file = Path(paths["configuracoes"]) / "server_port.txt"
        if port_file.exists():
            saved = int(port_file.read_text(encoding="utf-8").strip())
            if 1024 <= saved <= 65535 and saved not in candidates:
                candidates.append(saved)
    except Exception:
        pass
    cfg_port = _get_configured_port()
    if cfg_port not in candidates:
        candidates.append(cfg_port)
    for p in AVAILABLE_PORTS:
        if p not in candidates:
            candidates.append(p)
    for p in candidates:
        if _check_local_server_health(p, timeout=0.45):
            return p
    return None


def _wait_for_local_server(port: int, timeout_sec: float = 12.0) -> bool:
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        if _check_local_server_health(port, timeout=0.6):
            return True
        time.sleep(0.15)
    return False


def _resolve_desktop_icon_path() -> Optional[Path]:
    candidates = [
        get_app_base_dir() / "refrimaxx.ico",
        get_bundled_resource_dir() / "windows_scripts" / "refrimaxx.ico",
        get_bundled_resource_dir() / "refrimaxx.ico",
        Path(__file__).resolve().parent.parent / "windows_scripts" / "refrimaxx.ico",
    ]
    for c in candidates:
        if c.exists():
            return c
    return None


def _open_desktop_window_for_port(target_port: int) -> bool:
    try:
        from desktop_shell import launch_desktop_window
    except Exception as exc:
        _write_system_log("WARN", "Módulo desktop_shell indisponível.", str(exc))
        return False

    paths = ensure_tec_directories()
    storage_dir = Path(paths["root"]) / "webview_profile"
    return launch_desktop_window(
        port=target_port,
        prepare_files_fn=_prepare_native_drag_files_for_desktop,
        title="REFRIMAXX GERENCIADOR",
        icon_path=_resolve_desktop_icon_path(),
        storage_path=storage_dir,
        on_log=_write_system_log,
    )


if __name__ == "__main__":
    _ensure_stdio_streams()
    cli_parser = argparse.ArgumentParser(add_help=False)
    cli_parser.add_argument("--port", type=int, default=None)
    cli_parser.add_argument("--window-only", action="store_true")
    cli_parser.add_argument("--browser", action="store_true")
    cli_parser.add_argument("--server-only", action="store_true")
    cli_args, _ = cli_parser.parse_known_args()

    headless_server = cli_args.server_only or os.environ.get("TEC_NO_BROWSER") == "1"
    force_browser = cli_args.browser or os.environ.get("TEC_USE_BROWSER") == "1"

    # Modo janela-apenas OU reaproveitamento automático se o servidor já estiver ativo no PC
    if cli_args.window_only or (not headless_server and not force_browser):
        existing_port = _find_running_local_server_port(cli_args.port)
        if existing_port is not None:
            if not _open_desktop_window_for_port(existing_port):
                webbrowser.open(f"http://127.0.0.1:{existing_port}")
            sys.exit(0)
        if cli_args.window_only:
            # Se --window-only foi pedido mas o servidor ainda não subiu, cai para inicialização completa abaixo
            pass

    if force_browser:
        existing_port = _find_running_local_server_port(cli_args.port)
        if existing_port is not None:
            webbrowser.open(f"http://127.0.0.1:{existing_port}")
            sys.exit(0)

    atexit.register(_stop_remote_tunnel)
    _write_active_port()
    threading.Thread(target=_backup_scheduler_loop, name="backup-scheduler", daemon=True).start()
    _start_https_parallel_thread()
    if _get_remote_tunnel_config().get("autoStart"):
        threading.Thread(target=lambda: _start_remote_tunnel(PORT), daemon=True).start()

    if headless_server:
        uvicorn.run(app, host="0.0.0.0", port=PORT)
    elif force_browser:
        open_browser_later()
        uvicorn.run(app, host="0.0.0.0", port=PORT)
    else:
        # Sobe o servidor web completo (rede local + navegador + app) em thread dedicada
        # e abre a janela desktop nativa do programa (com fallback automático para navegador).
        server_config = uvicorn.Config(app, host="0.0.0.0", port=PORT, log_level="warning")
        server = uvicorn.Server(server_config)
        server_thread = threading.Thread(target=server.run, name="tec-uvicorn-server", daemon=True)
        server_thread.start()

        _wait_for_local_server(PORT, timeout_sec=12.0)

        opened_desktop = _open_desktop_window_for_port(PORT)
        if opened_desktop:
            server.should_exit = True
            server_thread.join(timeout=3.0)
        else:
            webbrowser.open(f"http://127.0.0.1:{PORT}")
            server_thread.join()
