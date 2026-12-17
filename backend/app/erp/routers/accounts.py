# app/routers/accounts.py
# Accounts live in the TENANT DB (Demo / store DB), not billing_auth.
# Same style as auth.py: Pydantic in -> raw SQL -> engine.begin() -> HTTPException.
#
# Deletion rule (decided 2026-11-22):
#   DELETE is a REAL delete: DELETE FROM accounts WHERE id = ...
#   BUT every insert / update / delete also writes one row to mutations:
#     (entity='accounts', entity_key=<account id>, action='insert'|'update'|'delete')
#   The mutations table is the audit + the delta-feed for the frontend cache.
#   No is_deleted column, no soft-delete filter anywhere.
import re
from decimal import Decimal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.db_errors import handle_db_error

router = APIRouter(prefix="/accounts", tags=["accounts"])

# ---- Verhoeff (Aadhaar checksum) - same tables as frontend validation.ts ----
_VERHOEFF_D = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
    [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
    [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
    [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
    [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
    [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
]
_VERHOEFF_P = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
    [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
    [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
    [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
    [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
]

def _is_valid_aadhar(v: str) -> bool:
    c = 0
    for i, ch in enumerate(reversed(v)):
        c = _VERHOEFF_D[c][_VERHOEFF_P[i % 8][int(ch)]]
    return c == 0


# ---- Schemas - mirrors frontend validation.ts + AccountForm ----
class AccountIn(BaseModel):
    name: str
    address: str
    mobile: str
    whatsapp: str
    email: str | None = None
    aadhar: str | None = None
    gstin: str | None = None
    pan: str | None = None
    openingBalance: Decimal = Decimal("0")
    openingBalanceType: str = "Dr"
    
    @field_validator("name", "address", mode="before")
    @classmethod
    def _trim(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("name")
    @classmethod
    def _name(cls, v: str):
        if not v:
            raise ValueError("Please enter Name")
        return v

    @field_validator("address")
    @classmethod
    def _address(cls, v: str):
        if not v:
            raise ValueError("Please enter Address")
        return v

    @field_validator("mobile", "whatsapp")
    @classmethod
    def _phone(cls, v: str):
        if not re.fullmatch(r"[0-9]{10}", v or ""):
            raise ValueError("Must be 10 digits")
        return v

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None):
        if not v:
            return None
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v):
            raise ValueError("Please enter a valid Email")
        return v

    @field_validator("aadhar")
    @classmethod
    def _aadhar(cls, v: str | None):
        if not v:
            return None
        if not re.fullmatch(r"[0-9]{12}", v):
            raise ValueError("Aadhar must be 12 digits")
        if v[0] in ("0", "1"):
            raise ValueError("Aadhar cannot start with 0 or 1")
        if not _is_valid_aadhar(v):
            raise ValueError("Please enter a valid Aadhar (checksum failed)")
        return v

    @field_validator("gstin")
    @classmethod
    def _gst(cls, v: str | None):
        if not v:
            return None
        v = v.upper()
        if not re.fullmatch(r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9][Z][0-9]", v):
            raise ValueError("GSTIN must be 15 characters")
        return v

    @field_validator("pan")
    @classmethod
    def _pan(cls, v: str | None):
        if not v:
            return None
        v = v.upper()
        if not re.fullmatch(r"[A-Z]{5}[0-9]{4}[A-Z]", v):
            raise ValueError("PAN must be 10 characters")
        return v

    @field_validator("openingBalance")
    @classmethod
    def _opening(cls, v: Decimal):
        if v < 0:
            raise ValueError("Opening Balance cannot be negative")
        return v

    @field_validator("openingBalanceType")
    @classmethod
    def _type(cls, v: str):
        if v not in ("Dr", "Cr"):
            raise ValueError("Type must be Cr or Dr")
        return v

# ---- Columns: _COLS_LIST is the single source of truth, _COLS is derived ----
_COLS_LIST = ["id", "name", "address", "mobile", "whatsapp", "email", "aadhar", "gstin", "pan", "opening_balance", "opening_balance_type"]
_COLS = ", ".join(_COLS_LIST)

def _row_to_dict(r) -> dict:
    # Row -> dict by column name, like sync.py does with dict(r._mapping)
    d = dict(r._mapping) if hasattr(r, "_mapping") else r

    return {
        "id": d["id"], "name": d["name"], "address": d["address"],
        "mobile": d["mobile"], "whatsapp": d["whatsapp"],
        "email": d["email"], "aadhar": d["aadhar"],
        "gstin": d["gstin"], "pan": d["pan"],
        "openingBalance": str(d["opening_balance"]),
        "openingBalanceType": d["opening_balance_type"],
    }

@router.post("", status_code=201)
def create_account(data: AccountIn, db=Depends(get_tenant_db)):
    eng, _, storenumber,_ = db
    try:
        with eng.begin() as conn:
            row = conn.execute(
                text(f"""
                    INSERT INTO accounts
                    (storenumber, name, address, mobile, whatsapp, email, aadhar, gstin, pan,
                     opening_balance, opening_balance_type)
                    VALUES (:storenumber, :name, :address, :mobile, :whatsapp, :email, :aadhar, :gstin, :pan,
                            :opening_balance, :opening_balance_type)
                    RETURNING {_COLS}
                """),
                {
                    "storenumber": storenumber, "name": data.name, "address": data.address,
                    "mobile": data.mobile, "whatsapp": data.whatsapp, "email": data.email,
                    "aadhar": data.aadhar, "gstin": data.gstin, "pan": data.pan,
                    "opening_balance": data.openingBalance, "opening_balance_type": data.openingBalanceType,
                },
            ).first()
            return _row_to_dict(row)
    except SQLAlchemyError as e:
        handle_db_error(e)

# id not specified : Get all accounts
# id specified : Get specified account

@router.get("")
def list_accounts(
    account_id: int | None = None,  
    db=Depends(get_tenant_db),
):
    eng, _, storenumber,_ = db
    try:
        with eng.connect() as conn:
            conditions = ["storenumber = :sn"]
            params: dict = {"sn": storenumber}

            if account_id is not None:
                conditions.append("id = :id")
                params["id"] = account_id

            where_sql = "WHERE " + " AND ".join(conditions)

            rows = conn.execute(
                text(f"SELECT {_COLS} FROM accounts {where_sql} ORDER BY id"),
                params,
            ).fetchall()

            return {"accounts": [_row_to_dict(r) for r in rows]}
    except SQLAlchemyError as e:
        handle_db_error(e)

@router.put("/{account_id}")
def update_account(account_id: int, data: AccountIn, db=Depends(get_tenant_db)):
    eng, _, storenumber,_ = db
    try:
        with eng.begin() as conn:
            row = conn.execute(
                text(f"""
                    UPDATE accounts SET
                      name=:name, address=:address, mobile=:mobile, whatsapp=:whatsapp,
                      email=:email, aadhar=:aadhar, gstin=:gstin, pan=:pan,
                      opening_balance=:opening_balance, opening_balance_type=:opening_balance_type,
                      updated_at=now()
                    WHERE id=:id AND storenumber=:storenumber
                    RETURNING {_COLS}
                """),
                {
                    "id": account_id, "storenumber": storenumber, "name": data.name,
                    "address": data.address, "mobile": data.mobile, "whatsapp": data.whatsapp,
                    "email": data.email, "aadhar": data.aadhar, "gstin": data.gstin, "pan": data.pan,
                    "opening_balance": data.openingBalance, "opening_balance_type": data.openingBalanceType,
                },
            ).first()
            if not row:
                raise HTTPException(404, "Account not found")
            return _row_to_dict(row)
    except SQLAlchemyError as e:
        handle_db_error(e)

@router.delete("/{account_id}")
def delete_account(account_id: int, db=Depends(get_tenant_db)):
    eng, _, storenumber,_ = db
    try:
        with eng.begin() as conn:
            deleted = conn.execute(
                text("DELETE FROM accounts WHERE id=:id AND storenumber=:sn"),
                {"id": account_id, "sn": storenumber},
            )
            if deleted.rowcount == 0:
                raise HTTPException(404, "Account not found")
    except SQLAlchemyError as e:
        handle_db_error(e)
    return {"message": "Account deleted"}

