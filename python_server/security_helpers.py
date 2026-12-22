import json
import os
import re
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

VALID_OFICINA_SLOTS: Set[str] = {
    "CHECKLIST",
    "EQUIP",
    "RG",
    "EQUIP_PRONTO",
    "OUTROS_1",
    "OUTROS_2",
    "OUTROS_3",
}

OFICINA_UPLOAD_FORMATS: Set[str] = {"jpg", "png", "webp", "gif", "pdf"}
STOCK_UPLOAD_FORMATS: Set[str] = {"jpg", "png", "pdf", "xml"}
SEGREGATED_UPLOAD_FORMATS: Set[str] = {"jpg", "png", "webp", "pdf", "xml", "xlsx", "csv", "docx", "txt"}

EXT_TO_FORMAT: Dict[str, str] = {
    ".jpg": "jpg",
    ".jpeg": "jpg",
    ".png": "png",
    ".webp": "webp",
    ".gif": "gif",
    ".pdf": "pdf",
    ".xml": "xml",
    ".xlsx": "xlsx",
    ".docx": "docx",
    ".csv": "csv",
    ".txt": "txt",
}

FORMAT_META: Dict[str, Tuple[str, str, Set[str]]] = {
    "jpg": (".jpg", "image/jpeg", {"image/jpeg", "image/jpg", "image/pjpeg"}),
    "png": (".png", "image/png", {"image/png", "image/x-png"}),
    "webp": (".webp", "image/webp", {"image/webp"}),
    "gif": (".gif", "image/gif", {"image/gif"}),
    "pdf": (".pdf", "application/pdf", {"application/pdf", "application/x-pdf"}),
    "xml": (".xml", "application/xml", {"application/xml", "text/xml"}),
    "xlsx": (
        ".xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        {
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/zip",
            "application/x-zip-compressed",
        },
    ),
    "docx": (
        ".docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        {
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/zip",
            "application/x-zip-compressed",
        },
    ),
    "csv": (".csv", "text/csv", {"text/csv", "application/csv", "text/plain", "application/vnd.ms-excel"}),
    "txt": (".txt", "text/plain", {"text/plain"}),
}

BLOCKED_EXTENSIONS: Set[str] = {
    ".html", ".htm", ".xhtml", ".svg", ".svgz",
    ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx",
    ".exe", ".dll", ".bat", ".cmd", ".ps1", ".vbs", ".vbe", ".wsf",
    ".sh", ".bash", ".msi", ".com", ".scr", ".pif", ".jar",
    ".php", ".phtml", ".asp", ".aspx", ".jsp", ".py", ".rb", ".pl", ".cgi", ".hta",
}

BLOCKED_MIMES: Set[str] = {
    "text/html",
    "application/xhtml+xml",
    "image/svg+xml",
    "application/javascript",
    "text/javascript",
    "application/ecmascript",
    "text/ecmascript",
    "application/x-javascript",
    "application/x-msdownload",
    "application/x-dosexec",
    "application/x-executable",
    "application/x-sh",
    "application/x-csh",
    "application/x-bat",
    "application/x-httpd-php",
    "text/x-php",
}

SAFE_SERVE_MIMES: Set[str] = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "application/pdf",
}

GENERAL_SETTINGS_KEYS: Set[str] = {
    "company",
    "theme",
    "inventory_rules",
    "alerts_config",
    "stock_columns_config",
    "current_version",
}

_UNSAFE_WIN_BATCH_RE = re.compile(r'[\r\n\x00"&|<>^%!`;$]')


def _has_dangerous_executable_magic(raw: bytes) -> bool:
    if len(raw) < 2:
        return False
    if raw[:2] == b"MZ":
        return True
    if raw[:4] == b"\x7fELF":
        return True
    if raw[:4] in (b"\xfe\xed\xfa\xce", b"\xfe\xed\xfa\xcf", b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe"):
        return True
    if raw[:2] == b"#!":
        return True
    return False


def _has_active_web_markup(raw: bytes, allow_xml_root: bool) -> bool:
    sample = raw[:8192].decode("utf-8", errors="ignore").replace("\x00", "").lower()
    compact = " ".join(sample.split())
    bad_tokens = (
        "<!doctype html",
        "<html",
        "<script",
        "<svg",
        "<iframe",
        "<object",
        "<embed",
        "<?php",
        'xmlns="http://www.w3.org/1999/xhtml"',
        "xmlns='http://www.w3.org/1999/xhtml'",
        'xmlns="http://www.w3.org/2000/svg"',
        "xmlns='http://www.w3.org/2000/svg'",
    )
    if any(tok in compact for tok in bad_tokens):
        return True
    if allow_xml_root and "<?xml-stylesheet" in compact:
        return True
    return False


def detect_binary_magic_format(raw: bytes) -> Optional[str]:
    if len(raw) >= 3 and raw[:3] == b"\xff\xd8\xff":
        return "jpg"
    if len(raw) >= 8 and raw[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if len(raw) >= 6 and raw[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "webp"
    if len(raw) >= 5 and raw[:32].decode("latin-1", errors="ignore").lstrip().startswith("%PDF-"):
        return "pdf"
    return None


def _looks_like_safe_xml(raw: bytes) -> bool:
    if len(raw) < 4 or _has_dangerous_executable_magic(raw) or b"\x00" in raw:
        return False
    if _has_active_web_markup(raw, True):
        return False
    text = raw[:2048].decode("utf-8", errors="ignore").lstrip("\ufeff \t\r\n")
    if not text.startswith("<"):
        return False
    return text.startswith("<?xml") or bool(re.match(r"^<[a-zA-Z_][\w:.-]*", text))


def inspect_and_validate_upload(
    raw: bytes,
    original_name: str,
    declared_mime: str,
    allowed_formats: Set[str],
) -> Tuple[str, str, str]:
    if not raw:
        raise ValueError("Arquivo vazio ou inválido.")
    base_name = Path(str(original_name or "").replace("\\", "/")).name.strip()
    ext = Path(base_name).suffix.lower()
    if not ext or ext in BLOCKED_EXTENSIONS:
        raise ValueError(f"Extensão de arquivo não permitida ({base_name or 'sem extensão'}).")

    expected_format = EXT_TO_FORMAT.get(ext)
    if not expected_format or expected_format not in allowed_formats:
        raise ValueError(f"Formato não autorizado ({ext}).")

    clean_mime = str(declared_mime or "").split(";")[0].strip().lower()
    if clean_mime in BLOCKED_MIMES:
        raise ValueError(f"Tipo MIME bloqueado por segurança ({clean_mime}).")

    canonical_ext, canonical_mime, accepted_mimes = FORMAT_META[expected_format]
    if clean_mime and clean_mime != "application/octet-stream" and clean_mime not in accepted_mimes:
        raise ValueError(f"MIME inválido ({clean_mime}) para arquivo {ext}.")

    if _has_dangerous_executable_magic(raw):
        raise ValueError("Conteúdo executável ou script bloqueado por segurança.")

    if expected_format in ("jpg", "png", "webp", "gif", "pdf"):
        detected = detect_binary_magic_format(raw)
        if detected != expected_format:
            raise ValueError(f"Conteúdo real do arquivo não corresponde ao formato declarado ({ext}).")
        return detected, canonical_ext, canonical_mime

    if expected_format == "xml":
        if not _looks_like_safe_xml(raw):
            raise ValueError("Arquivo XML inválido ou com tags HTML/SVG/script bloqueadas.")
        return "xml", ".xml", "application/xml"

    if expected_format in ("xlsx", "docx"):
        if len(raw) < 4 or raw[:2] != b"PK" or raw[2:4] not in (b"\x03\x04", b"\x05\x06"):
            raise ValueError(f"Conteúdo inválido para documento {ext}.")
        return expected_format, canonical_ext, canonical_mime

    if b"\x00" in raw or _has_active_web_markup(raw, False):
        raise ValueError(f"Conteúdo textual bloqueado por segurança ({ext}).")
    return expected_format, canonical_ext, canonical_mime


def get_safe_serving_meta(mime_type: Optional[str], file_name: Optional[str]) -> Tuple[str, bool]:
    ext = Path(str(file_name or "")).suffix.lower()
    clean_mime = str(mime_type or "").split(";")[0].strip().lower()
    if ext == ".xml" or clean_mime in ("application/xml", "text/xml"):
        return "application/xml", True
    if clean_mime in SAFE_SERVE_MIMES and ext not in BLOCKED_EXTENSIONS:
        return clean_mime, False
    fmt = EXT_TO_FORMAT.get(ext)
    if fmt and FORMAT_META[fmt][1] in SAFE_SERVE_MIMES:
        return FORMAT_META[fmt][1], False
    return "application/octet-stream", True


def filter_allowed_settings_for_user(
    rows: Iterable[Any],
    role: str,
    permissions: List[str],
) -> Dict[str, Any]:
    def has_perm(perm: str) -> bool:
        return role == "ADMINISTRADOR" or perm in permissions

    can_backup = has_perm("manage_backups") or has_perm("manage_settings")
    can_diarias = has_perm("view_diarias") or has_perm("manage_settings")
    settings: Dict[str, Any] = {}
    for r in rows:
        k = str(r["key"] or "").strip()
        allowed = (
            k in GENERAL_SETTINGS_KEYS
            or (k == "backup_config" and can_backup)
            or (k == "admin_diarias_config" and can_diarias)
        )
        if not allowed:
            continue
        try:
            settings[k] = json.loads(r["value_json"])
        except Exception:
            settings[k] = {}
    return settings


def assert_safe_windows_batch_path(raw_path: str, label: str) -> str:
    cleaned = str(raw_path or "").strip()
    if not cleaned or _UNSAFE_WIN_BATCH_RE.search(cleaned):
        raise ValueError(f"Caminho inválido para geração do script ({label}).")
    return cleaned


def sanitize_update_filename(raw_name: str, fallback: str = "update.zip") -> str:
    base = re.sub(r"[^a-zA-Z0-9._-]", "_", Path(str(raw_name or "").replace("\\", "/")).name).lstrip(".")
    if not base or base in (".", ".."):
        return fallback
    return base


def normalize_order_rg_key(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value or "").strip().upper())


def normalize_os_number_key(value: Any) -> str:
    return re.sub(r"\s+", "", str(value or "").strip()).upper()


def _strip_accents_upper(value: Any) -> str:
    import unicodedata
    s = unicodedata.normalize("NFD", str(value or ""))
    return "".join(ch for ch in s if unicodedata.category(ch) != "Mn").upper()


def is_order_concluded_state(order: Dict[str, Any]) -> bool:
    if isinstance(order.get("concluidoManual"), bool):
        return bool(order.get("concluidoManual"))
    status_os = _strip_accents_upper(order.get("statusOS"))
    situacao_atual = _strip_accents_upper(order.get("situacaoAtual"))
    situacao_legacy = _strip_accents_upper(order.get("situacao"))
    if "CONCLU" in status_os or "CONCLU" in situacao_atual or "CONCLU" in situacao_legacy:
        return True
    return bool(str(order.get("dataFinalizacao") or "").strip()) or bool(
        str(order.get("dataConclusao") or "").strip()
    )


_is_order_concluded = is_order_concluded_state


def normalize_workshop_text(val: Any) -> str:
    return _strip_accents_upper(val).strip()


def is_parecer_troca_de_peca_state(parecer: Any) -> bool:
    norm = normalize_workshop_text(parecer)
    return norm == "TROCA DE PECA" or "TROCA DE PECA" in norm


def is_order_waiting_troca_peca_approval_state(order: Dict[str, Any]) -> bool:
    return normalize_workshop_text(order.get("trocaPecaAprovacaoStatus")) == "AGUARDANDO_ADM"


def requires_troca_peca_approval_for_technician_state(order: Dict[str, Any]) -> bool:
    if not is_parecer_troca_de_peca_state(order.get("parecerTecnico")):
        return False
    status = normalize_workshop_text(order.get("trocaPecaAprovacaoStatus"))
    if status == "APROVADO":
        return False
    if status in ("AGUARDANDO_ADM", "RECUSADO"):
        return True
    if bool(order.get("trocaPecaPedidoInicialEnviado")):
        return True
    if bool(str(order.get("osReprocesso") or "").strip()):
        return True
    return False


def is_order_authorized_for_technician_state(order: Dict[str, Any]) -> bool:
    if order.get("autorizadoTecnico") is True:
        return True
    if order.get("autorizadoTecnico") is False:
        return False
    return bool(
        str(order.get("tecnicoResponsavel") or "").strip()
        or str(order.get("bancadaIniciadaPor") or "").strip()
        or order.get("prioridadeTecnicoUserId") is not None
        or str(order.get("prioridadeTecnicoUsername") or "").strip()
        or str(order.get("prioridadeTecnicoNome") or "").strip()
    )


def is_order_locked_for_technician_state(order: Dict[str, Any]) -> bool:
    if is_order_concluded_state(order):
        return True
    if bool(order.get("bloqueado")):
        return True
    if bool(order.get("conferido")):
        return True
    if is_order_waiting_troca_peca_approval_state(order):
        return True
    if not is_order_authorized_for_technician_state(order):
        return True
    returned_to_tech_active = bool(str(order.get("devolvidoAoTecnicoEm") or "").strip()) and not bool(
        str(order.get("aguardandoConferenciaEm") or "").strip()
    )
    if returned_to_tech_active:
        return False
    status_os = normalize_workshop_text(order.get("statusOS"))
    situacao_atual = normalize_workshop_text(order.get("situacaoAtual"))
    situacao_legacy = normalize_workshop_text(order.get("situacao"))
    return (
        "CONFERENCIA" in status_os
        or "CONFERENCIA" in situacao_atual
        or "CONFERENCIA" in situacao_legacy
        or bool(str(order.get("aguardandoConferenciaEm") or "").strip())
    )


def get_technician_lock_reason_message(order: Dict[str, Any]) -> str:
    if bool(order.get("bloqueado")):
        reason = str(order.get("bloqueadoMotivo") or "").strip()
        if reason:
            return f"OS bloqueada pela Oficina ({reason}). Alterações pelo técnico estão desabilitadas."
        return "OS bloqueada pela Oficina. Alterações pelo técnico estão desabilitadas."
    if is_order_waiting_troca_peca_approval_state(order):
        return 'OS bloqueada aguardando aprovação do ADM para a 2ª solicitação de "TROCA DE PEÇA". Aguarde a liberação administrativa para continuar o serviço.'
    returned_to_tech_active = bool(str(order.get("devolvidoAoTecnicoEm") or "").strip()) and not bool(
        str(order.get("aguardandoConferenciaEm") or "").strip()
    )
    status_os = normalize_workshop_text(order.get("statusOS"))
    situacao_atual = normalize_workshop_text(order.get("situacaoAtual"))
    situacao_legacy = normalize_workshop_text(order.get("situacao"))
    is_concl_or_conf = (
        is_order_concluded_state(order)
        or bool(order.get("conferido"))
        or bool(str(order.get("aguardandoConferenciaEm") or "").strip())
        or (
            not returned_to_tech_active
            and (
                "CONFERENCIA" in status_os
                or "CONFERENCIA" in situacao_atual
                or "CONFERENCIA" in situacao_legacy
            )
        )
    )
    if is_concl_or_conf:
        return 'OS bloqueada para edição pelo técnico após "Terminei", "Conferido" ou "Concluída". Use "Solicitar Reabertura" para pedir devolução ao escritório.'
    if not is_order_authorized_for_technician_state(order):
        return 'OS disponível apenas para consulta. Ela ainda não foi autorizada pelo administrativo — clique em "Solicitar abertura" para pedir liberação.'
    return "OS bloqueada para edição pelo técnico."


def sanitize_technician_order_mutation(
    prev_order: Optional[Dict[str, Any]],
    next_order: Dict[str, Any],
    actor_name: str,
    stamp: str,
) -> Dict[str, Any]:
    prev = prev_order or {}
    result: Dict[str, Any] = {
        **next_order,
        "autorizadoTecnico": prev.get("autorizadoTecnico"),
        "autorizadoPor": prev.get("autorizadoPor"),
        "autorizadoEm": prev.get("autorizadoEm"),
        "bloqueado": prev.get("bloqueado"),
        "bloqueadoMotivo": prev.get("bloqueadoMotivo"),
        "bloqueadoPor": prev.get("bloqueadoPor"),
        "bloqueadoEm": prev.get("bloqueadoEm"),
        "trocaPecaAprovadoPor": prev.get("trocaPecaAprovadoPor"),
        "trocaPecaAprovadoEm": prev.get("trocaPecaAprovadoEm"),
        "trocaPecaRecusadoPor": prev.get("trocaPecaRecusadoPor"),
        "trocaPecaRecusadoEm": prev.get("trocaPecaRecusadoEm"),
        "trocaPecaRecusadoMotivo": prev.get("trocaPecaRecusadoMotivo"),
        "trocaPecaPedidoInicialEnviado": bool(prev.get("trocaPecaPedidoInicialEnviado")),
        "trocaPecaPedidoInicialEm": str(prev.get("trocaPecaPedidoInicialEm") or ""),
        "trocaPecaPedidoInicialPor": str(prev.get("trocaPecaPedidoInicialPor") or ""),
    }
    prev_approval = normalize_workshop_text(prev.get("trocaPecaAprovacaoStatus"))
    already_completed_initial = (
        prev_approval in ("AGUARDANDO_ADM", "RECUSADO")
        or bool(prev.get("trocaPecaPedidoInicialEnviado"))
        or bool(str(prev.get("osReprocesso") or result.get("osReprocesso") or "").strip())
    )
    if is_parecer_troca_de_peca_state(result.get("parecerTecnico")):
        if prev_approval == "APROVADO":
            result["trocaPecaAprovacaoStatus"] = "APROVADO"
        elif already_completed_initial:
            result["trocaPecaAprovacaoStatus"] = "AGUARDANDO_ADM"
            result["trocaPecaAprovacaoSolicitadaEm"] = (
                stamp if prev_approval == "RECUSADO" else str(prev.get("trocaPecaAprovacaoSolicitadaEm") or stamp)
            )
            result["trocaPecaAprovacaoSolicitadaPor"] = (
                actor_name if prev_approval == "RECUSADO" else str(prev.get("trocaPecaAprovacaoSolicitadaPor") or actor_name)
            )
            if prev_approval == "RECUSADO":
                result["trocaPecaRecusadoPor"] = ""
                result["trocaPecaRecusadoEm"] = ""
                result["trocaPecaRecusadoMotivo"] = ""
        else:
            # 1ª vez marcando TROCA DE PEÇA = pedido inicial de peças (sem trava de aprovação ADM)
            result["trocaPecaAprovacaoStatus"] = ""
            result["trocaPecaPedidoInicialEm"] = str(prev.get("trocaPecaPedidoInicialEm") or stamp)
            result["trocaPecaPedidoInicialPor"] = str(prev.get("trocaPecaPedidoInicialPor") or actor_name)
    elif prev_approval in ("APROVADO", "AGUARDANDO_ADM", "RECUSADO"):
        result["trocaPecaAprovacaoStatus"] = prev.get("trocaPecaAprovacaoStatus")
    return result


def find_backend_order_duplicate_conflict(
    existing_orders: List[Dict[str, Any]],
    incoming_order: Dict[str, Any],
    enforce_duplicate_lock: bool = True,
) -> Optional[Dict[str, Any]]:
    if not enforce_duplicate_lock:
        return None
    incoming_id = str(incoming_order.get("id") or "").strip()
    incoming_orc = normalize_os_number_key(incoming_order.get("osOrcamento"))
    incoming_rep = normalize_os_number_key(incoming_order.get("osReprocesso"))
    incoming_rg = normalize_order_rg_key(incoming_order.get("rg"))
    incoming_open = not is_order_concluded_state(incoming_order)

    for existing in existing_orders:
        if not isinstance(existing, dict):
            continue
        existing_id = str(existing.get("id") or "").strip()
        if incoming_id and existing_id == incoming_id:
            continue

        if incoming_orc and normalize_os_number_key(existing.get("osOrcamento")) == incoming_orc:
            return {
                "code": "DUPLICATE_OS_ORCAMENTO",
                "message": f'Já existe uma OS Orçamento "{str(incoming_order.get("osOrcamento") or "").strip()}" cadastrada (RG: {str(existing.get("rg") or "-")}). Unifique ou abra o chamado existente.',
                "conflictOrder": existing,
            }

        if incoming_rep and normalize_os_number_key(existing.get("osReprocesso")) == incoming_rep:
            return {
                "code": "DUPLICATE_OS_REPROCESSO",
                "message": f'Já existe uma OS Reprocesso "{str(incoming_order.get("osReprocesso") or "").strip()}" cadastrada (RG: {str(existing.get("rg") or "-")}).',
                "conflictOrder": existing,
            }

        if incoming_open and incoming_rg and not is_order_concluded_state(existing) and normalize_order_rg_key(existing.get("rg")) == incoming_rg:
            return {
                "code": "DUPLICATE_OPEN_RG",
                "message": f'O RG "{str(incoming_order.get("rg") or "").strip()}" já possui um chamado em aberto (OS Orç: {str(existing.get("osOrcamento") or "-")}, Situação: {str(existing.get("situacaoAtual") or existing.get("statusOS") or "EM ABERTO")}). Abra ou unifique o chamado existente.',
                "conflictOrder": existing,
            }
    return None


def _norm_order(order: Dict[str, Any]) -> str:
    return json.dumps({k: v for k, v in order.items() if k != "version"}, sort_keys=True)


def authorize_and_prepare_oficina_state(
    role: str,
    permissions: List[str],
    prev_orders: List[Dict[str, Any]],
    next_orders: List[Dict[str, Any]],
    prev_parts: List[str],
    next_parts: List[str],
    prev_config: Optional[Dict[str, Any]],
    next_config: Optional[Dict[str, Any]],
    allow_empty_overwrite: bool = False,
    allow_replace_all: bool = False,
) -> Tuple[List[Dict[str, Any]], List[str], Optional[Dict[str, Any]]]:
    def has_perm(p: str) -> bool:
        return role == "ADMINISTRADOR" or p in permissions

    can_create_os = has_perm("create_os") or has_perm("import_os")
    can_edit_os = has_perm("edit_os")
    can_conclude_os = has_perm("conclude_os")
    can_reopen_os = has_perm("reopen_os")
    can_delete_os = has_perm("delete_os")
    can_create_parts = has_perm("manage_parts") or has_perm("create_parts")
    can_edit_parts = has_perm("manage_parts") or has_perm("edit_parts")
    can_delete_parts = has_perm("manage_parts") or has_perm("delete_parts")
    can_manage_settings = has_perm("manage_settings")
    can_update_parts_stock = (
        can_create_parts or can_edit_parts or can_delete_parts
        or can_create_os or can_edit_os or can_conclude_os or can_manage_settings
    )

    is_explicit_replace = bool(allow_replace_all or allow_empty_overwrite)

    if len(next_orders) == 0 and len(prev_orders) > 0 and is_explicit_replace and not can_delete_os:
        raise PermissionError("Sem permissão para excluir ordens de serviço em lote.")

    if allow_replace_all and not can_delete_os:
        raise PermissionError("Sem permissão para substituir a base de ordens de serviço.")

    base_incoming = (
        list(prev_orders)
        if (len(next_orders) == 0 and len(prev_orders) > 0 and not is_explicit_replace)
        else list(next_orders)
    )
    prev_map = {str(o.get("id") or ""): o for o in prev_orders if isinstance(o, dict) and o.get("id")}
    next_map = {str(o.get("id") or ""): o for o in base_incoming if isinstance(o, dict) and o.get("id")}

    orders_changed = False
    for oid, next_o in next_map.items():
        prev_o = prev_map.get(oid)
        if prev_o is None:
            if not can_create_os:
                raise PermissionError("Sem permissão para criar novas ordens de serviço.")
            if _is_order_concluded(next_o) and not can_conclude_os:
                raise PermissionError("Sem permissão para concluir ordem de serviço.")
            orders_changed = True
            continue
        if _norm_order(prev_o) != _norm_order(next_o):
            if role == "TECNICO" and is_order_locked_for_technician_state(prev_o):
                raise PermissionError(get_technician_lock_reason_message(prev_o))
            was_concl = _is_order_concluded(prev_o)
            is_concl = _is_order_concluded(next_o)
            if not was_concl and is_concl and not can_conclude_os:
                raise PermissionError("Sem permissão para concluir ordem de serviço.")
            if was_concl and not is_concl and not can_reopen_os:
                raise PermissionError("Sem permissão para reabrir ordem de serviço concluída.")
            if not can_edit_os and not ((not was_concl and is_concl and can_conclude_os) or (was_concl and not is_concl and can_reopen_os)):
                raise PermissionError("Sem permissão para editar ordens de serviço.")
            orders_changed = True

    effective_orders = list(base_incoming)
    for oid, prev_o in prev_map.items():
        if oid and oid not in next_map:
            if is_explicit_replace:
                if not can_delete_os:
                    raise PermissionError("Sem permissão para excluir ordens de serviço.")
                orders_changed = True
            else:
                effective_orders.append(prev_o)

    prev_part_set = set(prev_parts)
    next_part_set = set(next_parts)
    added_parts = [p for p in next_parts if p not in prev_part_set]
    removed_parts = [p for p in prev_parts if p not in next_part_set]
    parts_changed = json.dumps(prev_parts) != json.dumps(next_parts)

    if added_parts and not can_create_parts:
        raise PermissionError("Sem permissão para adicionar peças ao catálogo global.")
    if removed_parts and not can_delete_parts:
        raise PermissionError("Sem permissão para remover peças do catálogo global.")
    if parts_changed and not added_parts and not removed_parts and not can_edit_parts:
        raise PermissionError("Sem permissão para alterar o catálogo global de peças.")

    prev_cfg = dict(prev_config) if isinstance(prev_config, dict) else None
    next_cfg = dict(next_config) if isinstance(next_config, dict) else None
    effective_config = prev_cfg

    if can_manage_settings:
        effective_config = next_cfg
    elif next_cfg is not None:
        merged_cfg = dict(prev_cfg) if prev_cfg is not None else dict(next_cfg)
        parts_stock_changed = json.dumps((prev_cfg or {}).get("partsStock"), sort_keys=True) != json.dumps(next_cfg.get("partsStock"), sort_keys=True)
        if parts_stock_changed:
            if not can_update_parts_stock:
                raise PermissionError("Sem permissão para alterar o estoque de peças.")
            merged_cfg["partsStock"] = next_cfg.get("partsStock")

        prev_no_stock = {k: v for k, v in (prev_cfg or {}).items() if k != "partsStock"}
        next_no_stock = {k: v for k, v in next_cfg.items() if k != "partsStock"}
        if prev_cfg is not None:
            changed_protected = [
                k for k in next_no_stock
                if k in prev_no_stock and json.dumps(prev_no_stock[k], sort_keys=True) != json.dumps(next_no_stock[k], sort_keys=True)
            ]
            if changed_protected and not orders_changed and not parts_changed and not parts_stock_changed:
                raise PermissionError("Sem permissão para alterar regras e configurações da Oficina.")
            effective_config = merged_cfg
        else:
            effective_config = {"partsStock": next_cfg["partsStock"]} if "partsStock" in next_cfg else None

    return effective_orders, next_parts, effective_config
