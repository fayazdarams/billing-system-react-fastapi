# app/routers/settings.py
# Settings live in the TENANT DB (Demo / store DB), not billing_auth.
# Same style as accounts.py: Pydantic in -> raw SQL -> engine.begin() -> HTTPException.
#
# Table:
#   CREATE TABLE public.options (
#       storenumber integer NOT NULL,
#       optionname varchar(100) NOT NULL,
#       value text,
#       CONSTRAINT options_pkey PRIMARY KEY (storenumber, optionname)
#   );
#
# Design (decided 2026-12-06):
#   One row per setting, key/value. No mutations table for settings:
#   settings is a single form, not a list that other screens sync via delta.
#   GET returns the full dict, PUT upserts all 15 keys in one transaction.
#
#   Empty = disabled (Problem 2):
#     backupHistory / cashHistory / screenTime store NULL when disabled.
#     No separate deleteBackupHistory / deleteCashHistory / screenSaver keys.
#     Checkbox ON  <=> value IS NOT NULL. Checkbox OFF => save NULL.
#     Frontend sends None for disabled, int for enabled.
#   Checkboxes store "1" / "0" in DB, bool in the API.
#   menuPosition: 0 = Left, 1 = Right. fontSize: 0.7 - 1.25.
from decimal import Decimal
from fastapi import APIRouter, Depends
from pydantic import BaseModel, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.db_errors import handle_db_error

router = APIRouter(prefix="/settings", tags=["settings"])

# ---- Keys: single source of truth, same order as the form sections ----
# Bill Printing: billHeader, specialMessage, autoPrint, printQRcode
# Billing Options: autoApplyGst, autoApplyDiscount, overridePrice,
#   stockAlerts, showCurrencyNotes, recordImei
# Appearance: fontSize, menuPosition, backupHistory, cashHistory, screenTime
_KEYS = [
    "billHeader", "specialMessage", "autoPrint", "printQRcode",
    "autoApplyGst", "autoApplyDiscount", "overridePrice",
    "stockAlerts", "showCurrencyNotes", "recordImei",
    "fontSize", "menuPosition",
    "backupHistory", "cashHistory", "screenTime",
]

# Defaults = the 15 rows already in the old system. Used when a store
# has no row yet for a key, so GET always returns a complete dict.
# Values are DB strings; None = disabled.
_DEFAULTS: dict[str, str | None] = {
    "billHeader": "INVOICE BILL",
    "specialMessage": "Happy shopping with us\nHope you return back soon!",
    "autoPrint": "1",
    "printQRcode": "1",
    "autoApplyGst": "1",
    "autoApplyDiscount": "1",
    "overridePrice": "1",
    "stockAlerts": "1",
    "showCurrencyNotes": "0",
    "recordImei": "1",
    "fontSize": "1.1",
    "menuPosition": "0",
    "backupHistory": "10",
    "cashHistory": None,
    "screenTime": None,
}


# ---- Schemas - mirrors frontend SettingsForm ----
class SettingsIn(BaseModel):
    billHeader: str
    specialMessage: str
    autoPrint: bool = True
    printQRcode: bool = True
    autoApplyGst: bool = True
    autoApplyDiscount: bool = True
    overridePrice: bool = True
    stockAlerts: bool = True
    showCurrencyNotes: bool = False
    recordImei: bool = True
    fontSize: Decimal = Decimal("1.1")
    menuPosition: int = 0
    backupHistory: int | None = 10
    cashHistory: int | None = None
    screenTime: int | None = None
    storenumber: int = 1

    @field_validator("billHeader", "specialMessage", mode="before")
    @classmethod
    def _trim(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("billHeader")
    @classmethod
    def _bill_header(cls, v: str):
        if not v:
            raise ValueError("Please enter Bill Header")
        return v

    @field_validator("specialMessage")
    @classmethod
    def _special_message(cls, v: str):
        if not v:
            raise ValueError("Please enter Special Message")
        return v

    @field_validator("fontSize")
    @classmethod
    def _font_size(cls, v: Decimal):
        if v < Decimal("0.7") or v > Decimal("1.25"):
            raise ValueError("Font Size must be between 0.7 and 1.25")
        return v

    @field_validator("menuPosition")
    @classmethod
    def _menu_position(cls, v: int):
        if v not in (0, 1):
            raise ValueError("Menu Position must be 0 (Left) or 1 (Right)")
        return v

    @field_validator("backupHistory", "cashHistory")
    @classmethod
    def _history_days(cls, v: int | None):
        # None = disabled, not an error. Only validate when enabled.
        if v is None:
            return None
        if v < 1 or v > 30:
            raise ValueError("Must be between 1 and 30 days")
        return v

    @field_validator("screenTime")
    @classmethod
    def _screen_time(cls, v: int | None):
        if v is None:
            return None
        if v < 1 or v > 300:
            raise ValueError("Screen Timer must be between 1 and 300 mins")
        return v


def _to_db_values(data: SettingsIn) -> dict[str, str | None]:
    # API types -> DB strings. Bool -> "1"/"0", None stays None.
    return {
        "billHeader": data.billHeader,
        "specialMessage": data.specialMessage,
        "autoPrint": "1" if data.autoPrint else "0",
        "printQRcode": "1" if data.printQRcode else "0",
        "autoApplyGst": "1" if data.autoApplyGst else "0",
        "autoApplyDiscount": "1" if data.autoApplyDiscount else "0",
        "overridePrice": "1" if data.overridePrice else "0",
        "stockAlerts": "1" if data.stockAlerts else "0",
        "showCurrencyNotes": "1" if data.showCurrencyNotes else "0",
        "recordImei": "1" if data.recordImei else "0",
        "fontSize": str(data.fontSize),
        "menuPosition": str(data.menuPosition),
        "backupHistory": str(data.backupHistory) if data.backupHistory is not None else None,
        "cashHistory": str(data.cashHistory) if data.cashHistory is not None else None,
        "screenTime": str(data.screenTime) if data.screenTime is not None else None,
    }


def _row_to_dict(rows) -> dict:
    # rows: (optionname, value). Fill missing keys from _DEFAULTS so
    # the frontend always gets all 15 keys, even for a fresh store.
    found = {r[0]: r[1] for r in rows}
    return {k: found.get(k, _DEFAULTS[k]) for k in _KEYS}


@router.get("")
def get_settings(storenumber: int = 1, db=Depends(get_tenant_db)):
    eng, _ = db
    try:
        with eng.connect() as conn:
            rows = conn.execute(
                text("SELECT optionname, value FROM options WHERE storenumber = :sn"),
                {"sn": storenumber},
            ).fetchall()
            return {"storenumber": storenumber, "options": _row_to_dict(rows)}
    except SQLAlchemyError as e:
        handle_db_error(e)


@router.put("")
def update_settings(data: SettingsIn, db=Depends(get_tenant_db)):
    eng, _ = db
    values = _to_db_values(data)
    try:
        with eng.begin() as conn:
            # One transaction, one upsert per key. ON CONFLICT covers
            # both a fresh store (insert) and an existing store (update).
            for key in _KEYS:
                conn.execute(
                    text("""
                        INSERT INTO options (storenumber, optionname, value)
                        VALUES (:sn, :key, :value)
                        ON CONFLICT (storenumber, optionname)
                        DO UPDATE SET value = EXCLUDED.value
                    """),
                    {"sn": data.storenumber, "key": key, "value": values[key]},
                )
            rows = conn.execute(
                text("SELECT optionname, value FROM options WHERE storenumber = :sn"),
                {"sn": data.storenumber},
            ).fetchall()
            return {"storenumber": data.storenumber, "options": _row_to_dict(rows)}
    except SQLAlchemyError as e:
        handle_db_error(e)
