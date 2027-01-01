# app/routers/display_messages.py
# Display messages live in TENANT DB. Standalone (special occasion) rows
# carry own valid_from/valid_to. Linked rows (source_type/source_id set)
# store NO dates: effective dates are fetched from the promotion table.
# message_file stores relative key only, e.g. 1015/msg/uuid.png
from datetime import date
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.services.storage import save_display_message_file, delete_file, file_url
from app.db_errors import handle_db_error

router = APIRouter(prefix="/display-messages", tags=["display-messages"])

_PROMO_TABLES = {
    "item": "promotion_items",
    "group": "promotion_groups",
    "receipt": "promotion_receipts",
}
_MAX_FILE_BYTES = 5 * 1024 * 1024

# Effective dates + description + status, single source of truth.
# List, playlist and cleanup all build on this.
_BASE_SQL = """
WITH msgs AS (
    SELECT dm.*,
        CASE dm.source_type
            WHEN 'item'    THEN pi.valid_from
            WHEN 'group'   THEN pg.valid_from
            WHEN 'receipt' THEN pr.valid_from
            ELSE dm.valid_from
        END AS effective_from,
        CASE dm.source_type
            WHEN 'item'    THEN pi.valid_to
            WHEN 'group'   THEN pg.valid_to
            WHEN 'receipt' THEN pr.valid_to
            ELSE dm.valid_to
        END AS effective_to,
        COALESCE(pi.description, pg.description, pr.description)
            AS promotion_description
    FROM display_messages dm
    LEFT JOIN promotion_items    pi ON dm.source_type='item'    AND pi.id=dm.source_id
    LEFT JOIN promotion_groups   pg ON dm.source_type='group'   AND pg.id=dm.source_id
    LEFT JOIN promotion_receipts pr ON dm.source_type='receipt' AND pr.id=dm.source_id
    WHERE dm.storenumber = :sn
)
SELECT *,
    CASE
        WHEN effective_from IS NULL THEN 'broken'
        WHEN effective_from > CURRENT_DATE THEN 'upcoming'
        WHEN effective_to IS NOT NULL AND effective_to < CURRENT_DATE THEN 'expired'
        ELSE 'active'
    END AS status
FROM msgs
"""

def _row_to_dict(r) -> dict:
    d = dict(r._mapping) if hasattr(r, "_mapping") else r
    def iso(v):
        return v.isoformat() if v else None
    return {
        "id": d["id"],
        "messageText": d["message_text"],
        "messageFile": d["message_file"],
        "fileUrl": file_url(d["message_file"]),
        "sourceType": d["source_type"],
        "sourceId": d["source_id"],
        "promotionDescription": d.get("promotion_description"),
        "validFrom": iso(d["valid_from"]),
        "validTo": iso(d["valid_to"]),
        "effectiveFrom": iso(d.get("effective_from")),
        "effectiveTo": iso(d.get("effective_to")),
        "status": d.get("status"),
        "showOnCashier": d["show_on_cashier"],
        "showOnCustomer": d["show_on_customer"],
    }

def _parse_date(v: str | None, label: str) -> date | None:
    if not v:
        return None
    try:
        return date.fromisoformat(v)
    except ValueError:
        raise HTTPException(422, f"{label} is not a valid date")

def _validate_source(conn, source_type, source_id, valid_from, valid_to):
    """Returns (valid_from, valid_to) to store. Linked: both None."""
    if source_type is None:
        if source_id is not None:
            raise HTTPException(422, "Promotion number given without promotion type")
        if valid_from is None:
            raise HTTPException(422, "Please enter Valid From")
        if valid_to is not None and valid_to < valid_from:
            raise HTTPException(422, "Valid To cannot be before Valid From")
        return valid_from, valid_to
    if source_type not in _PROMO_TABLES:
        raise HTTPException(422, "Invalid promotion type")
    if source_id is None:
        raise HTTPException(422, "Please enter Promotion Number")
    found = conn.execute(
        text(f"SELECT id FROM {_PROMO_TABLES[source_type]} WHERE id=:id"),
        {"id": source_id},
    ).first()
    if not found:
        raise HTTPException(404, f"{source_type.capitalize()} promotion #{source_id} not found")
    return None, None

def _read_image(file: UploadFile) -> tuple[bytes, str]:
    data = file.file.read(_MAX_FILE_BYTES + 1)
    if len(data) > _MAX_FILE_BYTES:
        raise HTTPException(422, "Image must be 5 MB or smaller")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return data, ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return data, ".jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return data, ".webp"
    raise HTTPException(422, "Only PNG, JPG or WebP images are allowed")

def _cleanup_expired(eng, storenumber):
    """Delete messages expired more than a month ago, rows + files."""
    try:
        with eng.begin() as conn:
            rows = conn.execute(
                text(_BASE_SQL + " WHERE effective_to < CURRENT_DATE - INTERVAL '1 month'"),
                {"sn": storenumber},
            ).fetchall()
            keys = [dict(r._mapping)["message_file"] for r in rows]
            if rows:
                conn.execute(
                    text("DELETE FROM display_messages WHERE id = ANY(:ids)"),
                    {"ids": [dict(r._mapping)["id"] for r in rows]},
                )
        for k in keys:
            delete_file(k)
    except SQLAlchemyError as e:
        handle_db_error(e)

def _fetch_one(conn, msg_id, storenumber):
    return conn.execute(
        text(_BASE_SQL + " WHERE id=:id"),
        {"sn": storenumber, "id": msg_id},
    ).first()

# ---- Promotion lookup for linking: description + dates, shown disabled ----
@router.get("/promotion/{source_type}/{source_id}")
def lookup_promotion(source_type: str, source_id: int, db=Depends(get_tenant_db)):
    eng, _, storenumber, _ = db
    if source_type not in _PROMO_TABLES:
        raise HTTPException(422, "Invalid promotion type")
    try:
        with eng.connect() as conn:
            row = conn.execute(
                text(f"SELECT id, description, valid_from, valid_to "
                     f"FROM {_PROMO_TABLES[source_type]} WHERE id=:id"),
                {"id": source_id},
            ).first()
            if not row:
                raise HTTPException(404, f"{source_type.capitalize()} promotion #{source_id} not found")
            d = dict(row._mapping)
            return {
                "sourceType": source_type, "sourceId": d["id"],
                "description": d["description"],
                "validFrom": d["valid_from"].isoformat(),
                "validTo": d["valid_to"].isoformat() if d["valid_to"] else None,
            }
    except SQLAlchemyError as e:
        handle_db_error(e)

# ---- Admin list: all messages with effective dates and status ----
@router.get("")
def list_messages(db=Depends(get_tenant_db)):
    eng, _, storenumber, _ = db
    _cleanup_expired(eng, storenumber)
    try:
        with eng.connect() as conn:
            rows = conn.execute(
                text(_BASE_SQL + " ORDER BY effective_from DESC NULLS LAST, id DESC"),
                {"sn": storenumber},
            ).fetchall()
            return {"messages": [_row_to_dict(r) for r in rows]}
    except SQLAlchemyError as e:
        handle_db_error(e)

# ---- Playlist for saver / customer screen ----
@router.get("/active")
def active_messages(screen: str = "cashier", db=Depends(get_tenant_db)):
    eng, _, storenumber, _ = db
    if screen not in ("cashier", "customer"):
        raise HTTPException(422, "Screen must be cashier or customer")
    _cleanup_expired(eng, storenumber)
    col = "show_on_cashier" if screen == "cashier" else "show_on_customer"
    try:
        with eng.connect() as conn:
            rows = conn.execute(
                text(_BASE_SQL + f"""
                    WHERE status='active' AND {col}
                    ORDER BY effective_from DESC, id
                """),
                {"sn": storenumber},
            ).fetchall()
            return {"messages": [_row_to_dict(r) for r in rows]}
    except SQLAlchemyError as e:
        handle_db_error(e)

@router.post("", status_code=201)
def create_message(
    message_text: str | None = Form(None),
    source_type: str | None = Form(None),
    source_id: int | None = Form(None),
    valid_from: str | None = Form(None),
    valid_to: str | None = Form(None),
    show_on_cashier: bool = Form(True),
    show_on_customer: bool = Form(False),
    file: UploadFile | None = File(None),
    db=Depends(get_tenant_db),
):
    eng, _, storenumber, _ = db
    message_text = (message_text or "").strip() or None
    if bool(message_text) == bool(file and file.filename):
        raise HTTPException(422, "Enter message text or upload an image, one of the two")
    if not show_on_cashier and not show_on_customer:
        raise HTTPException(422, "Select Cashier, Customer, or both")
    vf = _parse_date(valid_from, "Valid From")
    vt = _parse_date(valid_to, "Valid To")

    new_key = None
    try:
        with eng.begin() as conn:
            vf, vt = _validate_source(conn, source_type, source_id, vf, vt)
            if file and file.filename:
                data, ext = _read_image(file)
                new_key = save_display_message_file(storenumber, data, ext)
            row = conn.execute(
                text("""
                    INSERT INTO display_messages
                    (storenumber, message_text, message_file, source_type, source_id,
                     valid_from, valid_to, show_on_cashier, show_on_customer)
                    VALUES (:sn, :text, :file, :stype, :sid, :vf, :vt, :cashier, :customer)
                    RETURNING id
                """),
                {"sn": storenumber, "text": message_text, "file": new_key,
                 "stype": source_type, "sid": source_id, "vf": vf, "vt": vt,
                 "cashier": show_on_cashier, "customer": show_on_customer},
            ).first()
            return _row_to_dict(_fetch_one(conn, dict(row._mapping)["id"], storenumber))
    except HTTPException:
        delete_file(new_key)
        raise
    except SQLAlchemyError as e:
        delete_file(new_key)
        if "msg_one_per_promotion" in str(e):
            raise HTTPException(409, "This promotion already has a display message. Edit that one.")
        handle_db_error(e)

@router.put("/{msg_id}")
def update_message(
    msg_id: int,
    message_text: str | None = Form(None),
    source_type: str | None = Form(None),
    source_id: int | None = Form(None),
    valid_from: str | None = Form(None),
    valid_to: str | None = Form(None),
    show_on_cashier: bool = Form(True),
    show_on_customer: bool = Form(False),
    file: UploadFile | None = File(None),
    db=Depends(get_tenant_db),
):
    eng, _, storenumber, _ = db
    message_text = (message_text or "").strip() or None
    if not show_on_cashier and not show_on_customer:
        raise HTTPException(422, "Select Cashier, Customer, or both")
    vf = _parse_date(valid_from, "Valid From")
    vt = _parse_date(valid_to, "Valid To")

    new_key, old_key = None, None
    try:
        with eng.begin() as conn:
            existing = conn.execute(
                text("SELECT message_text, message_file FROM display_messages "
                     "WHERE id=:id AND storenumber=:sn"),
                {"id": msg_id, "sn": storenumber},
            ).first()
            if not existing:
                raise HTTPException(404, "Message not found")
            ex = dict(existing._mapping)
            old_key = ex["message_file"]

            vf, vt = _validate_source(conn, source_type, source_id, vf, vt)

            if file and file.filename:          # replace with new image
                data, ext = _read_image(file)
                new_key = save_display_message_file(storenumber, data, ext)
                final_text, final_file = None, new_key
            elif message_text:                  # switch to / edit text
                final_text, final_file = message_text, None
            else:                               # keep existing content as-is
                final_text, final_file = ex["message_text"], ex["message_file"]

            conn.execute(
                text("""
                    UPDATE display_messages SET
                      message_text=:text, message_file=:file,
                      source_type=:stype, source_id=:sid,
                      valid_from=:vf, valid_to=:vt,
                      show_on_cashier=:cashier, show_on_customer=:customer,
                      updated_at=now()
                    WHERE id=:id AND storenumber=:sn
                """),
                {"id": msg_id, "sn": storenumber, "text": final_text, "file": final_file,
                 "stype": source_type, "sid": source_id, "vf": vf, "vt": vt,
                 "cashier": show_on_cashier, "customer": show_on_customer},
            )
            result = _row_to_dict(_fetch_one(conn, msg_id, storenumber))
        if old_key and old_key != final_file:
            delete_file(old_key)
        return result
    except HTTPException:
        delete_file(new_key)
        raise
    except SQLAlchemyError as e:
        delete_file(new_key)
        if "msg_one_per_promotion" in str(e):
            raise HTTPException(409, "This promotion already has a display message. Edit that one.")
        handle_db_error(e)

@router.delete("/{msg_id}")
def delete_message(msg_id: int, db=Depends(get_tenant_db)):
    eng, _, storenumber, _ = db
    try:
        with eng.begin() as conn:
            row = conn.execute(
                text("DELETE FROM display_messages WHERE id=:id AND storenumber=:sn "
                     "RETURNING message_file"),
                {"id": msg_id, "sn": storenumber},
            ).first()
            if not row:
                raise HTTPException(404, "Message not found")
            key = dict(row._mapping)["message_file"]
        delete_file(key)
    except SQLAlchemyError as e:
        handle_db_error(e)
    return {"message": "Message deleted"}