# app/routers/key_configuration.py
# Key Configuration — keyboard shortcuts / hotkeys, USER-specific (not store-specific).
# Two users in the same store can have different shortcuts. Backend filters and
# saves by user_id from the session, never by storenumber — same rule as the
# other Settings routers.
#
# WHERE THE TABLE LIVES — corrected:
#   key_configuration is in the TENANT DB (Demo / store DB), NOT billing_auth.
#   Same as options.py: `eng, user_id, storenumber = db`, all queries run on `eng`.
#   billing_auth is NOT used here at all — no billing_engine import, no auth-table
#   existence check (the tenant DB has no auth table to check against).
#   user_id still comes from the session (get_tenant_db), so one user's save
#   never touches another user's rows in the same store.
#
# Table (existing — the two extra columns are kept for compatibility but the
# logic below uses only key -> functionality; see the note at the bottom):
#   CREATE TABLE public.key_configuration (
#       user_id integer NOT NULL,
#       key varchar(100) NOT NULL,
#       keycode integer NOT NULL,
#       functionality varchar(100) NOT NULL,
#       functionalitycode integer NOT NULL,
#       CONSTRAINT key_configuration_pkey PRIMARY KEY (user_id, key)
#   );
#
# Register in main.py the same way as settings.py:
#   from app.routers import key_configuration
#   app.include_router(key_configuration.router)
from fastapi import APIRouter, Depends
from pydantic import BaseModel, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.db_errors import handle_db_error

# Tenant-DB settings, like options.py — NOT /auth (that prefix is for billing_auth).
router = APIRouter(prefix="/key_configuration", tags=["key_configuration"])

# Default shortcuts for a user who has never configured any.
# Same set as the existing data, minus the Test1 test rows. Order = key order.
_DEFAULTS: list[dict[str, str]] = [
    {"key": "Alt + A", "functionality": "Account"},
    {"key": "Alt + G", "functionality": "Settings"},
    {"key": "Alt + I", "functionality": "Item"},
    {"key": "Alt + L", "functionality": "Account Ledger"},
    {"key": "Alt + M", "functionality": "Item Ledger"},
    {"key": "Alt + P", "functionality": "Purchase"},
    {"key": "Alt + R", "functionality": "Receipt"},
    {"key": "Alt + S", "functionality": "Sales"},
    {"key": "Alt + T", "functionality": "Transactions"},
    {"key": "Alt + Y", "functionality": "Payment"},
]

# The only functionalities a shortcut may open. Frontend offers exactly these,
# so a typo can never produce a dead shortcut. Keep in sync with the menu.
_FUNCTIONALITIES = {d["functionality"] for d in _DEFAULTS}


def _keycode(key: str) -> int:
    # "Alt + A" -> 65. The letter after the last "+" is the key; its code is
    # what the browser reports in e.keyCode. Derived, never edited by the user.
    letter = key.rsplit("+", 1)[-1].strip().upper()
    return ord(letter) if len(letter) == 1 and letter.isalpha() else 0


class KeyRowIn(BaseModel):
    key: str
    functionality: str

    @field_validator("key", mode="before")
    @classmethod
    def _trim_key(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("key")
    @classmethod
    def _key(cls, v: str):
        if not v:
            raise ValueError("Please enter Key")
        if _keycode(v) == 0:
            raise ValueError(f"Key must end with a letter, e.g. Alt + A (got {v})")
        return v

    @field_validator("functionality", mode="before")
    @classmethod
    def _trim_fn(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("functionality")
    @classmethod
    def _fn(cls, v: str):
        if v not in _FUNCTIONALITIES:
            raise ValueError(f"Unknown functionality: {v}")
        return v


class KeyConfigurationIn(BaseModel):
    rows: list[KeyRowIn]

    @field_validator("rows")
    @classmethod
    def _no_duplicate_functionality(cls, rows: list[KeyRowIn]):
        # One key -> one functionality, and one functionality -> one key.
        # The PK already guards duplicate keys; this guards the swap invariant:
        # after a swap, no two keys may open the same form.
        seen = [r.functionality for r in rows]
        if len(set(seen)) != len(seen):
            raise ValueError("Two keys cannot open the same functionality")
        return rows


@router.get("")
def get_key_configuration(db=Depends(get_tenant_db)):
    eng, user_id, _storenumber = db  # get_tenant_db returns (engine, user_id, storenumber)
    try:
        with eng.connect() as conn:
            rows = conn.execute(
                text("SELECT key, functionality FROM key_configuration WHERE user_id = :id ORDER BY key"),
                {"id": user_id},
            ).fetchall()
            if not rows:
                # Fresh user — show defaults. Not inserted until the user presses Save.
                return {"rows": _DEFAULTS}
            return {"rows": [{"key": r[0], "functionality": r[1]} for r in rows]}
    except SQLAlchemyError as e:
        handle_db_error(e)


@router.put("")
def update_key_configuration(data: KeyConfigurationIn, db=Depends(get_tenant_db)):
    eng, user_id, _storenumber = db  # same 3-tuple as GET — NOT `_, user_id = db`
    try:
        with eng.begin() as conn:  # tenant engine, NOT billing_engine
            # Replace the user's whole set in one transaction: DELETE + INSERT.
            # Upsert-per-row would leave stale rows behind if the user ever
            # removed a shortcut; replace keeps the saved set exactly the form's set.
            # No auth-table check here: the tenant DB has no auth table.
            conn.execute(
                text("DELETE FROM key_configuration WHERE user_id = :id"),
                {"id": user_id},
            )
            for r in data.rows:
                code = _keycode(r.key)
                conn.execute(
                    text(
                        "INSERT INTO key_configuration "
                        "(user_id, key, keycode, functionality, functionalitycode) "
                        "VALUES (:id, :key, :code, :fn, :code)"
                    ),
                    {"id": user_id, "key": r.key, "code": code, "fn": r.functionality},
                )
            return {"rows": [{"key": r.key, "functionality": r.functionality} for r in data.rows]}
    except SQLAlchemyError as e:
        handle_db_error(e)
