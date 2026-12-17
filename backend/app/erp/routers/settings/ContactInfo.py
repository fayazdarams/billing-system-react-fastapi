# app/routers/contact_info.py
# Contact-Info — storename lives in stores, contact lives in users.
# Admin: update both stores + users. Non-admin: update users only.
# Lives in billing_auth (stores/users), NOT in the tenant DB.
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_current_user_id
from app.db_errors import handle_db_error
from app.database import auth_eng

router = APIRouter(prefix="/contact-info", tags=["/contact-info"])

_DIGITS_10 = "Must be 10 digits"

# ---- Schemas - mirrors frontend ContactInfoForm ----
class ContactInfoIn(BaseModel):
    storename: str
    mobile: str
    whatsapp: str
    email: str | None = None

    @field_validator("storename", mode="before")
    @classmethod
    def _trim_store(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("storename")
    @classmethod
    def _store(cls, v: str):
        if not v:
            raise ValueError("Please enter Store Name")
        if len(v) > 100:
            raise ValueError("Store Name must be at most 100 characters")
        return v

    @field_validator("mobile", "whatsapp", mode="before")
    @classmethod
    def _digits_only(cls, v):
        return "".join(ch for ch in str(v or "") if ch.isdigit())

    @field_validator("mobile")
    @classmethod
    def _mobile(cls, v: str):
        if not v:
            raise ValueError("Please enter Mobile Number")
        if len(v) != 10:
            raise ValueError(f"Mobile Number {_DIGITS_10}")
        return v

    @field_validator("whatsapp")
    @classmethod
    def _whatsapp(cls, v: str):
        if not v:
            raise ValueError("Please enter WhatsApp Number")
        if len(v) != 10:
            raise ValueError(f"WhatsApp Number {_DIGITS_10}")
        return v

    @field_validator("email", mode="before")
    @classmethod
    def _trim_email(cls, v):
            if v is None:
                return None
            if isinstance(v, str):
                v = v.strip()
                return v or None   # "" -> None
            return v

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None):
        if v is None:
            return None
        if "@" not in v or "." not in v.split("@")[-1]:
            raise ValueError("Please enter a valid Email Address")
        return v

@router.get("")
def get_contact_info(user_id: int = Depends(get_current_user_id)):
    try:
        with auth_eng.connect() as conn:
            row = conn.execute(
                text("""
                    SELECT st.storename, u.mobile, u.whatsapp, u.email
                    FROM users u
                    JOIN stores st ON st.storenumber = u.store_number
                    WHERE u.userid = :id
                """),
                {"id": user_id},
            ).first()
            if row is None:
                raise HTTPException(401, "User not found")
            d = dict(row._mapping)
            return {
                "storename": d["storename"] or "",
                "mobile": d["mobile"] or "",
                "whatsapp": d["whatsapp"] or "",
                "email": d["email"] or "",
            }
    except SQLAlchemyError as e:
        handle_db_error(e)

@router.put("")
def update_contact_info(data: ContactInfoIn, user_id: int = Depends(get_current_user_id)):
    try:
        with auth_eng.begin() as conn:
            row = conn.execute(
                text("""
                    SELECT st.storenumber, u.is_store_admin, st.storename
                    FROM users u
                    JOIN stores st ON st.storenumber = u.store_number
                    WHERE u.userid = :id
                """),
                {"id": user_id},
            ).first()
            if row is None:
                raise HTTPException(401, "User not found")

            d = dict(row._mapping)
            storenumber = d["storenumber"]
            is_admin = d["is_store_admin"]
            storename = d["storename"]

            # Always: update users contact
            conn.execute(
                text("""
                    UPDATE users
                    SET mobile = :mobile, whatsapp = :whatsapp, email = :email
                    WHERE userid = :id
                """),
                {
                    "mobile": data.mobile,
                    "whatsapp": data.whatsapp,
                    "email": data.email,
                    "id": user_id,
                },
            )

            # Admin only: also update stores, including storename
            if is_admin:
                conn.execute(
                    text("""
                        UPDATE stores
                        SET storename = :storename, mobile = :mobile,
                            whatsapp = :whatsapp, email = :email
                        WHERE storenumber = :storenumber
                    """),
                    {
                        "storename": data.storename,
                        "mobile": data.mobile,
                        "whatsapp": data.whatsapp,
                        "email": data.email,
                        "storenumber": storenumber,
                    },
                )
                storename = data.storename

            return {
                "storename": storename or "",
                "mobile": data.mobile,
                "whatsapp": data.whatsapp,
                "email": data.email,
            }
    except SQLAlchemyError as e:
        handle_db_error(e)