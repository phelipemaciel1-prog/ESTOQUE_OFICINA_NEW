import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Dict


def get_app_base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


def get_bundled_resource_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(getattr(sys, "_MEIPASS"))
    return Path(__file__).resolve().parent.parent


def get_default_root() -> Path:
    env_dir = os.environ.get("TEC_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).resolve()

    base_dir = get_app_base_dir()
    local_tec = (base_dir / "TEC").resolve()
    if os.name == "nt":
        win_default = Path("C:\\TEC_Dados")
        local_db = local_tec / "banco_de_dados" / "tec_estoque.db"
        if win_default.exists() or not local_db.exists():
            return win_default.resolve()
    return local_tec


def get_configured_root() -> Path:
    env_dir = os.environ.get("TEC_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).resolve()

    base_dir = get_app_base_dir()
    for marker in (base_dir / "tec_paths.json", Path("C:\\TEC_Dados\\tec_paths.json")):
        if marker.exists():
            try:
                data = json.loads(marker.read_text(encoding="utf-8"))
                if isinstance(data.get("root"), str) and data["root"].strip():
                    return Path(data["root"].strip()).resolve()
            except Exception:
                pass
    return get_default_root()


def get_tec_paths(custom_root: str | None = None) -> Dict[str, str]:
    root = Path(custom_root).resolve() if custom_root else get_configured_root()
    return {
        "root": str(root),
        "servidor": str(root / "servidor"),
        "banco_de_dados": str(root / "banco_de_dados"),
        "planilhas": str(root / "planilhas"),
        "planilhas_importadas": str(root / "planilhas" / "importadas"),
        "planilhas_historico": str(root / "planilhas" / "historico"),
        "inventarios": str(root / "inventarios"),
        "documentos": str(root / "documentos"),
        "fotografias": str(root / "fotografias"),
        "relatorios": str(root / "relatorios"),
        "backups": str(root / "backups"),
        "configuracoes": str(root / "configuracoes"),
        "logs": str(root / "logs"),
        "oficina_anexos": str(root / "oficina_anexos"),
        "certs": str(root / "certs"),
        "updates": str(root / "updates"),
    }


def ensure_tec_directories(custom_root: str | None = None) -> Dict[str, str]:
    paths = get_tec_paths(custom_root)
    for p in paths.values():
        Path(p).mkdir(parents=True, exist_ok=True)
    return paths


def save_configured_root(root: str) -> None:
    marker = get_app_base_dir() / "tec_paths.json"
    marker.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            prefix=".tec_paths-",
            suffix=".tmp",
            dir=marker.parent,
            delete=False,
        ) as temporary:
            temporary_path = Path(temporary.name)
            json.dump({"root": str(Path(root).resolve())}, temporary, indent=2)
        os.replace(temporary_path, marker)
    finally:
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()


def _is_within_directory(base_dir: str, candidate: str) -> bool:
    base = os.path.normcase(os.path.abspath(base_dir))
    target = os.path.normcase(os.path.abspath(candidate))
    try:
        return os.path.commonpath((base, target)) == base
    except ValueError:
        return False


def _validate_backup_directory(directory: str, paths: Dict[str, str]) -> str:
    if not os.path.isabs(directory):
        raise ValueError("Informe um caminho absoluto para a pasta de backup.")
    resolved = os.path.realpath(os.path.abspath(directory))
    if os.path.dirname(resolved) == resolved:
        raise ValueError("Escolha uma pasta específica, não a raiz de uma unidade.")
    is_in_data_root = _is_within_directory(paths["root"], resolved)
    is_in_default_backup = _is_within_directory(paths["backups"], resolved)
    contains_data_root = _is_within_directory(resolved, paths["root"])
    if (is_in_data_root and not is_in_default_backup) or contains_data_root:
        raise ValueError(
            "Escolha a pasta padrão de backups ou uma pasta fora de C:\\TEC_Dados "
            "para evitar incluir backups dentro dos próprios arquivos."
        )
    return resolved


def get_backup_directory() -> str:
    paths = ensure_tec_directories()
    location_file = Path(paths["root"]) / "backup_location.txt"
    if not location_file.exists():
        return paths["backups"]
    contents = location_file.read_bytes()
    try:
        configured = contents.decode("utf-8").strip()
    except UnicodeDecodeError:
        configured = contents.decode("mbcs" if os.name == "nt" else "cp1252").strip()
    if not configured:
        raise ValueError("O caminho configurado para backups está vazio.")
    return _validate_backup_directory(configured, paths)


def set_backup_directory(directory: str) -> str:
    paths = ensure_tec_directories()
    if not directory.strip():
        raise ValueError("Informe a pasta onde os backups serão salvos.")
    resolved = _validate_backup_directory(directory.strip(), paths)
    target = Path(resolved)
    target.mkdir(parents=True, exist_ok=True)
    try:
        with tempfile.NamedTemporaryFile(prefix=".tec-backup-write-test-", dir=target, delete=True):
            pass
    except OSError as exc:
        raise ValueError(
            "Não foi possível gravar na pasta selecionada. Verifique o caminho e as permissões do servidor."
        ) from exc
    location_file = Path(paths["root"]) / "backup_location.txt"
    temporary = location_file.with_suffix(".txt.tmp")
    temporary.write_text(resolved, encoding="utf-8")
    temporary.replace(location_file)
    return resolved


def _validate_oficina_images_directory(directory: str, paths: Dict[str, str]) -> str:
    if not os.path.isabs(directory):
        raise ValueError("Informe um caminho absoluto para a pasta de imagens da oficina (ex.: D:\\Fotos_Oficina).")
    resolved = os.path.realpath(os.path.abspath(directory))
    if os.path.dirname(resolved) == resolved:
        raise ValueError("Escolha uma pasta específica, não a raiz de uma unidade.")
    is_default = _is_within_directory(paths["oficina_anexos"], resolved)
    contains_data_root = _is_within_directory(resolved, paths["root"])
    is_inside_backups = _is_within_directory(paths["backups"], resolved)
    if contains_data_root or is_inside_backups:
        raise ValueError("A pasta de imagens não pode conter a pasta principal de dados nem ficar dentro da pasta de backups.")
    app_base = Path(get_app_base_dir()).resolve()
    for pub_name in ("dist", "public"):
        pub_dir = str((app_base / pub_name).resolve())
        if _is_within_directory(pub_dir, resolved) or _is_within_directory(resolved, pub_dir):
            raise ValueError("A pasta de imagens da oficina deve permanecer fora da pasta pública da aplicação.")
    is_in_data_root = _is_within_directory(paths["root"], resolved)
    if is_in_data_root and not is_default:
        raise ValueError("Use a pasta padrão (oficina_anexos) ou uma pasta fora de C:\\TEC_Dados.")
    return resolved


def _count_directory_files(directory: str) -> tuple[int, int]:
    root = Path(directory)
    if not root.exists():
        return 0, 0
    count = 0
    total_bytes = 0
    for item in root.rglob("*"):
        if item.is_file():
            count += 1
            try:
                total_bytes += item.stat().st_size
            except OSError:
                pass
    return count, total_bytes


def get_oficina_images_directory() -> str:
    paths = ensure_tec_directories()
    location_file = Path(paths["root"]) / "oficina_images_location.txt"
    if not location_file.exists():
        Path(paths["oficina_anexos"]).mkdir(parents=True, exist_ok=True)
        return paths["oficina_anexos"]
    contents = location_file.read_bytes()
    try:
        configured = contents.decode("utf-8").strip()
    except UnicodeDecodeError:
        configured = contents.decode("mbcs" if os.name == "nt" else "cp1252").strip()
    if not configured:
        Path(paths["oficina_anexos"]).mkdir(parents=True, exist_ok=True)
        return paths["oficina_anexos"]
    validated = _validate_oficina_images_directory(configured, paths)
    Path(validated).mkdir(parents=True, exist_ok=True)
    return validated


def inspect_oficina_images_directory() -> Dict[str, object]:
    paths = ensure_tec_directories()
    directory = get_oficina_images_directory()
    is_default = Path(directory).resolve() == Path(paths["oficina_anexos"]).resolve()
    file_count, total_bytes = _count_directory_files(directory)
    return {
        "directory": directory,
        "defaultDirectory": paths["oficina_anexos"],
        "isDefault": is_default,
        "fileCount": file_count,
        "totalBytes": total_bytes,
    }


def set_oficina_images_directory(directory: str, mode: str = "migrate") -> Dict[str, object]:
    import shutil

    paths = ensure_tec_directories()
    trimmed = str(directory or "").strip()
    if not trimmed:
        raise ValueError("Informe o caminho da nova pasta de imagens da oficina.")
    if mode not in ("migrate", "use_existing"):
        raise ValueError("Modo inválido. Use 'migrate' ou 'use_existing'.")
    target_input = paths["oficina_anexos"] if trimmed.upper() == "DEFAULT" else trimmed
    resolved = _validate_oficina_images_directory(target_input, paths)
    previous_directory = get_oficina_images_directory()

    if Path(resolved).resolve() != Path(previous_directory).resolve():
        if _is_within_directory(previous_directory, resolved) or _is_within_directory(resolved, previous_directory):
            raise ValueError("A nova pasta de imagens não pode ficar dentro da pasta atual nem conter a pasta atual.")

    target = Path(resolved)
    target.mkdir(parents=True, exist_ok=True)
    try:
        with tempfile.NamedTemporaryFile(prefix=".tec-oficina-write-test-", dir=target, delete=True):
            pass
    except OSError as exc:
        raise ValueError("Não foi possível gravar na pasta selecionada. Verifique o caminho e as permissões.") from exc

    copied_files = 0
    skipped_files = 0
    prev_path = Path(previous_directory)
    if mode == "migrate" and target.resolve() != prev_path.resolve() and prev_path.exists():
        for src in prev_path.rglob("*"):
            if not src.is_file() or src.name.startswith(".tec-oficina-write-test-"):
                continue
            rel = src.relative_to(prev_path)
            dst = target / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            src_size = src.stat().st_size
            if dst.exists() and dst.stat().st_size == src_size:
                skipped_files += 1
                continue
            shutil.copy2(src, dst)
            if dst.stat().st_size != src_size:
                raise ValueError(f"Falha ao validar a cópia do arquivo {src.name}. Nenhum arquivo original foi apagado.")
            copied_files += 1

    location_file = Path(paths["root"]) / "oficina_images_location.txt"
    temporary = location_file.with_suffix(".txt.tmp")
    temporary.write_text(resolved, encoding="utf-8")
    temporary.replace(location_file)

    file_count, total_bytes = _count_directory_files(resolved)
    return {
        "directory": resolved,
        "previousDirectory": previous_directory,
        "mode": mode,
        "copiedFiles": copied_files,
        "skippedFiles": skipped_files,
        "fileCount": file_count,
        "totalBytes": total_bytes,
    }


def resolve_safe_subpath(base_dir: str, rel_path: str) -> Path:
    clean_rel = str(rel_path or "").lstrip("/\\")
    base = Path(base_dir).resolve()
    target = (base / clean_rel).resolve()
    if target != base and base not in target.parents:
        raise ValueError("Caminho de arquivo inválido.")
    return target


def rename_file_without_overwrite(old_path: Path, new_path: Path) -> bool:
    source = old_path.resolve()
    target = new_path.resolve()
    if source == target:
        return False
    if not source.is_file():
        raise FileNotFoundError(f"Arquivo vinculado não encontrado: {source.name}.")
    if target.exists():
        raise FileExistsError(f"Já existe um arquivo chamado {target.name}.")
    source.rename(target)
    return True
