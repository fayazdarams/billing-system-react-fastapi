import os
import uuid
from pathlib import Path

UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", "uploads")).resolve()
UPLOAD_URL_PREFIX = os.environ.get("UPLOAD_URL_PREFIX", "/uploads")

ALLOWED_EXTS = {".png", ".jpg", ".jpeg", ".webp"}

def _safe_path(key: str) -> Path:
    path = (UPLOAD_DIR / key).resolve()
    if UPLOAD_DIR not in path.parents:
        raise ValueError(f"Invalid file key: {key}")
    return path

def save_display_message_file(storenumber: int, data: bytes, ext: str) -> str:
    ext = ext.lower()
    if ext not in ALLOWED_EXTS:
        raise ValueError(f"File type not allowed: {ext}")
    key = f"{storenumber}/adv/{uuid.uuid4().hex}{ext}"
    path = _safe_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return key

def delete_file(key: str | None) -> None:
    if not key:
        return
    _safe_path(key).unlink(missing_ok=True)

def file_url(key: str | None) -> str | None:
    if not key:
        return None
    return f"{UPLOAD_URL_PREFIX}/{key}"