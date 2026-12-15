import hashlib
import hmac
import json
import os
import secrets
from typing import Any, List

ALL_PERMISSIONS: List[str] = [
    "view_stock",
    "create_stock",
    "edit_stock",
    "batch_edit",
    "delete_stock",
    "import_logsmart",
    "approve_import",
    "manage_attachments",
    "view_nf_retorno",
    "create_nf_retorno",
    "edit_nf_retorno",
    "delete_nf_retorno",
    "import_nf_retorno",
    "manage_fiscal",
    "manage_scrap",
    "run_inventory",
    "approve_inventory",
    "record_exit",
    "view_oficina",
    "create_os",
    "edit_os",
    "conclude_os",
    "return_os_to_tech",
    "reopen_os",
    "delete_os",
    "import_os",
    "view_parts",
    "create_parts",
    "edit_parts",
    "delete_parts",
    "manage_parts",
    "view_rotas",
    "create_rotas",
    "edit_rotas",
    "delete_rotas",
    "import_rotas",
    "view_mural",
    "create_mural",
    "edit_mural",
    "delete_mural",
    "view_diarias",
    "create_diarias",
    "edit_diarias",
    "delete_diarias",
    "view_audit",
    "create_audit",
    "edit_audit",
    "delete_audit",
    "export_reports",
    "print_reports",
    "report_stock",
    "report_oficina",
    "report_rotas",
    "report_nf_retorno",
    "report_exits",
    "report_audit",
    "manage_backups",
    "manage_settings",
    "manage_users",
    "reset_user_passwords",
    "system_update",
]

ROLE_DEFAULT_PERMISSIONS = {
    "ADMINISTRADOR": list(ALL_PERMISSIONS),
    "SUPERVISOR": [
        "view_stock",
        "create_stock",
        "edit_stock",
        "batch_edit",
        "delete_stock",
        "import_logsmart",
        "approve_import",
        "manage_attachments",
        "view_nf_retorno",
        "create_nf_retorno",
        "edit_nf_retorno",
        "delete_nf_retorno",
        "import_nf_retorno",
        "manage_fiscal",
        "manage_scrap",
        "run_inventory",
        "approve_inventory",
        "record_exit",
        "view_oficina",
        "create_os",
        "edit_os",
        "conclude_os",
        "return_os_to_tech",
        "reopen_os",
        "delete_os",
        "import_os",
        "view_parts",
        "create_parts",
        "edit_parts",
        "delete_parts",
        "manage_parts",
        "view_rotas",
        "create_rotas",
        "edit_rotas",
        "delete_rotas",
        "import_rotas",
        "view_mural",
        "create_mural",
        "edit_mural",
        "delete_mural",
        "view_audit",
        "create_audit",
        "edit_audit",
        "export_reports",
        "print_reports",
        "report_stock",
        "report_oficina",
        "report_rotas",
        "report_nf_retorno",
        "report_exits",
        "report_audit",
        "reset_user_passwords",
    ],
    "OPERADOR": [
        "view_stock",
        "create_stock",
        "edit_stock",
        "manage_attachments",
        "view_nf_retorno",
        "create_nf_retorno",
        "edit_nf_retorno",
        "import_nf_retorno",
        "manage_fiscal",
        "manage_scrap",
        "run_inventory",
        "view_rotas",
        "create_rotas",
        "edit_rotas",
        "import_rotas",
        "view_mural",
        "create_mural",
        "export_reports",
        "print_reports",
        "report_stock",
        "report_rotas",
        "report_nf_retorno",
    ],
    "TECNICO": [
        "view_oficina",
        "edit_os",
        "manage_attachments",
        "view_parts",
    ],
    "CONSULTA": [
        "view_stock",
        "view_oficina",
        "view_parts",
        "view_rotas",
        "view_nf_retorno",
        "view_mural",
        "export_reports",
        "print_reports",
        "report_stock",
        "report_oficina",
        "report_rotas",
        "report_nf_retorno",
    ],
    "AUDITOR": ["view_audit", "create_audit", "edit_audit", "report_audit"],
}


def auditor_may_access_path(path: str) -> bool:
    return (
        path in ("/api/auth/me", "/api/auth/session", "/api/auth/change-password", "/api/auth/logout")
        or path.startswith("/api/audit/")
        or path.startswith("/api/preferences/")
    )


def may_join_sync(role: str) -> bool:
    return bool(role)


DEFAULT_ACCOUNT_PASSWORDS = {
    "admin": "tec1234",
    "supervisor": "sup1234",
    "operador": "op1234",
    "consulta": "con1234",
}
_KNOWN_FACTORY_PASSWORDS = set(DEFAULT_ACCOUNT_PASSWORDS.values())


def is_known_factory_password(password: str) -> bool:
    return str(password or "") in _KNOWN_FACTORY_PASSWORDS


def is_user_using_default_password(username: str, password_hash: str, must_change_password: Any = 0) -> bool:
    if bool(must_change_password):
        return True
    default_pw = DEFAULT_ACCOUNT_PASSWORDS.get(str(username or "").strip().lower())
    if not default_pw or not password_hash:
        return False
    try:
        return verify_password(default_pw, password_hash)
    except Exception:
        return False


def hash_password(password: str) -> str:
    salt = os.urandom(16).hex()
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64)
    return f"{salt}:{dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    parts = stored_hash.split(":")
    if len(parts) != 2:
        return False
    salt, hex_key = parts
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64)
    return hmac.compare_digest(dk.hex(), hex_key)


def generate_token() -> str:
    return secrets.token_hex(32)


def resolve_permissions(role: str, permissions_json: str | None) -> List[str]:
    if role == "ADMINISTRADOR":
        return list(ALL_PERMISSIONS)
    base = ROLE_DEFAULT_PERMISSIONS.get(role, ROLE_DEFAULT_PERMISSIONS["CONSULTA"])
    if not permissions_json:
        return list(base)
    try:
        parsed = json.loads(permissions_json)
        if isinstance(parsed, list):
            return list(dict.fromkeys([p for p in parsed if p in ALL_PERMISSIONS]))
    except Exception:
        pass
    return list(base)
