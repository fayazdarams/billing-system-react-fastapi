# app/routers/contact_info.py
# Contact-Info — the store's own contact details: storename, mobile, whatsapp, email.
# Lives in billing_auth.auth (same table as register/login), NOT in the tenant DB.
# Same shape as change_password.py end to end:
#   imports -> router -> schemas -> endpoints
#   endpoint: user_id = Depends(get_current_user_id) (needs user_id),
#   billing_engine.begin(), HTTPException(status, "message") — positional.
# No sessions are touched here — changing contact info does NOT log the user out.
# Register in main.py the same way as change_password.py:
#   from app.routers import contact_info
#   app.include_router(contact_info.router)
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_current_user_id
from app.db_errors import handle_db_error
from app.database import auth_eng

router = APIRouter(prefix="/auth", tags=["auth"])

_DIGITS_10 = "Must be 10 digits"


# ---- Schemas - mirrors frontend ContactInfoForm ----
class ContactInfoIn(BaseModel):
    storename: str
    mobile: str
    whatsapp: str
    email: str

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
        # Frontend already strips non-digits; backend strips again — never trust the client.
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
        return v.strip() if isinstance(v, str) else v

    @field_validator("email")
    @classmethod
    def _email(cls, v: str):
        # Deliberately simple — same shape as the frontend check. No EmailStr
        # dependency (it needs email-validator installed).
        if not v:
            raise ValueError("Please enter Email Address")
        if "@" not in v or "." not in v.split("@")[-1]:
            raise ValueError("Please enter a valid Email Address")
        return v


@router.get("/contact-info")
def get_contact_info(user_id: int = Depends(get_current_user_id)):
    try:
        with auth_eng.connect() as conn:
            row = conn.execute(
                text("SELECT storename, mobile, whatsapp, email FROM auth WHERE id = :id"),
                {"id": user_id},
            ).first()
            if row is None:
                raise HTTPException(401, "Session expired")
            # Column names, not row[0]..row[3] — same rule as accounts.py / sync.py / changePassword.py.
            d = dict(row._mapping)
            return {
                "storename": d["storename"] or "",
                "mobile": d["mobile"] or "",
                "whatsapp": d["whatsapp"] or "",
                "email": d["email"] or "",
            }
    except SQLAlchemyError as e:
        handle_db_error(e)


@router.put("/contact-info")
def update_contact_info(data: ContactInfoIn, user_id: int = Depends(get_current_user_id)):
    try:
        with auth_eng.begin() as conn:
            row = conn.execute(
                text("SELECT id FROM auth WHERE id = :id"),
                {"id": user_id},
            ).first()
            if row is None:
                raise HTTPException(401, "Session expired")
            conn.execute(
                text(
                    "UPDATE auth SET storename = :storename, mobile = :mobile, "
                    "whatsapp = :whatsapp, email = :email WHERE id = :id"
                ),
                {
                    "storename": data.storename,
                    "mobile": data.mobile,
                    "whatsapp": data.whatsapp,
                    "email": data.email,
                    "id": user_id,
                },
            )
            return {
                "storename": data.storename,
                "mobile": data.mobile,
                "whatsapp": data.whatsapp,
                "email": data.email,
            }
    except SQLAlchemyError as e:
        handle_db_error(e)
