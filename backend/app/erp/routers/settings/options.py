# app/routers/options.py
from decimal import Decimal
from fastapi import APIRouter, Depends
from pydantic import BaseModel, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.db_errors import handle_db_error

router = APIRouter(prefix="/options", tags=["options"])

# ---- Keys: single source of truth, same order as the form sections ----
# Bill Printing: billHeader, specialMessage, autoPrint, printQRcode
# Billing Options: autoApplyGst, autoApplyDiscount, overridePrice,
#   stockAlerts, showCurrencyNotes, recordImei
# Appearance: fontSize, menuPosition, backupHistory, cashHistory, screenTime
#
# SPLIT, 2026-12-08 — two tables, one request, one transaction:
#   Store-level (12 keys): one value per store, every user sees the same.
#     Table `options`, PK (storenumber, optionname).
#     Includes backupHistory / cashHistory — deleting old bills affects the
#     whole store, so they stay store-level.
#   User-level (3 keys): one value per user, same store, users can differ.
#     Table `user_options`, PK (user_id, optionname).
#     user_id comes from the session via get_tenant_db, never from payload.
#   GET "" / PUT "" keep their old shape — {options: all 15 keys} — so the
#   frontend does NOT change. PUT "" writes both tables inside ONE
#   eng.begin(): both commit together or both roll back. No partial success.
_STORE_KEYS = [
    "billHeader", "specialMessage", "autoPrint", "printQRcode",
    "autoApplyGst", "autoApplyDiscount", "overridePrice",
    "stockAlerts", "showCurrencyNotes", "recordImei",
    "backupHistory", "cashHistory",
]
_USER_KEYS = ["fontSize", "menuPosition", "screenTime"]
_KEYS = _STORE_KEYS + _USER_KEYS

# Defaults = the 15 rows already in the old system. Used when a store
# has no row yet for a key, so GET always returns a complete dict.
# Values are DB strings; None = disabled.
_STORE_DEFAULTS: dict[str, str | None] = {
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
    "backupHistory": "10",
    "cashHistory": None,
}
_USER_DEFAULTS: dict[str, str | None] = {
    "fontSize": "1.1",
    "menuPosition": "0",
    "screenTime": None,
}
_DEFAULTS: dict[str, str | None] = {**_STORE_DEFAULTS, **_USER_DEFAULTS}


# One-time table, run in the TENANT DB (Demo / store DB):
#   CREATE TABLE public.user_options (
#       user_id    integer NOT NULL,
#       optionname varchar(100) NOT NULL,
#       value      text,
#       CONSTRAINT user_options_pkey PRIMARY KEY (user_id, optionname)
#   );
# `options` table: no change at all.


class OptionsIn(BaseModel):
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
    # No storenumber / user_id field — both come from the session via
    # get_tenant_db, same as accounts.py. A storenumber in the payload
    # would be client input and must never decide where rows land.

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


def _store_to_db_values(data: OptionsIn) -> dict[str, str | None]:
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
        "backupHistory": str(data.backupHistory) if data.backupHistory is not None else None,
        "cashHistory": str(data.cashHistory) if data.cashHistory is not None else None,
    }


def _user_to_db_values(data: OptionsIn) -> dict[str, str | None]:
    return {
        "fontSize": str(data.fontSize),
        "menuPosition": str(data.menuPosition),
        "screenTime": str(data.screenTime) if data.screenTime is not None else None,
    }


def _row_to_dict(rows, keys, defaults) -> dict:
    # rows: (optionname, value). Fill missing keys from defaults so
    # the frontend always gets every key, even for a fresh store.
    # Column names, not r[0] / r[1] — same rule as accounts.py / sync.py.
    found = {dict(r._mapping)["optionname"]: dict(r._mapping)["value"] for r in rows}
    return {k: found.get(k, defaults[k]) for k in keys}


def _merged_options(store_rows, user_rows) -> dict:
    # Merge the two tables into the old 15-key dict the frontend expects.
    # Migration fallback: a user key with no user_options row yet falls back
    # to the old store row in `options`, so nobody's appearance resets.
    # The first user PUT writes it into user_options and the old store row
    # is never read again for that user.
    store = _row_to_dict(store_rows, _STORE_KEYS, _STORE_DEFAULTS)
    user_found = {dict(r._mapping)["optionname"]: dict(r._mapping)["value"] for r in user_rows}
    store_found = {dict(r._mapping)["optionname"]: dict(r._mapping)["value"] for r in store_rows}
    user = {
        k: user_found.get(k, store_found.get(k, _USER_DEFAULTS[k]))
        for k in _USER_KEYS
    }
    return {**store, **user}


@router.get("")
def get_options(db=Depends(get_tenant_db)):
    eng, user_id, storenumber,_ = db
    try:
        with eng.connect() as conn:
            store_rows = conn.execute(
                text("SELECT optionname, value FROM store_options WHERE storenumber = :sn"),
                {"sn": storenumber},
            ).fetchall()
            user_rows = conn.execute(
                text("SELECT optionname, value FROM user_options WHERE user_id = :uid"),
                {"uid": user_id},
            ).fetchall()
            return {"options": _merged_options(store_rows, user_rows)}
    except SQLAlchemyError as e:
        handle_db_error(e)


@router.put("")
def update_options(data: OptionsIn, db=Depends(get_tenant_db)):
    eng, user_id, storenumber,_ = db
    store_values = _store_to_db_values(data)
    user_values = _user_to_db_values(data)
    try:
        # ONE transaction, both tables. If any upsert fails, eng.begin()
        # rolls back the whole block — store rows and user rows together.
        # No partial success: the frontend's single PUT either saves
        # everything or saves nothing.
        with eng.begin() as conn:
            # One upsert per key. ON CONFLICT covers both a fresh store
            # (insert) and an existing store (update).
            for key in _STORE_KEYS:
                conn.execute(
                    text("""
                        INSERT INTO store_options (storenumber, optionname, value)
                        VALUES (:sn, :key, :value)
                        ON CONFLICT (storenumber, optionname)
                        DO UPDATE SET value = EXCLUDED.value
                    """),
                    {"sn": storenumber, "key": key, "value": store_values[key]},
                )
            for key in _USER_KEYS:
                conn.execute(
                    text("""
                        INSERT INTO user_options (user_id, optionname, value)
                        VALUES (:uid, :key, :value)
                        ON CONFLICT (user_id, optionname)
                        DO UPDATE SET value = EXCLUDED.value
                    """),
                    {"uid": user_id, "key": key, "value": user_values[key]},
                )
            store_rows = conn.execute(
                text("SELECT optionname, value FROM store_options WHERE storenumber = :sn"),
                {"sn": storenumber},
            ).fetchall()
            user_rows = conn.execute(
                text("SELECT optionname, value FROM user_options WHERE user_id = :uid"),
                {"uid": user_id},
            ).fetchall()
            return {"options": _merged_options(store_rows, user_rows)}
    except SQLAlchemyError as e:
        handle_db_error(e)