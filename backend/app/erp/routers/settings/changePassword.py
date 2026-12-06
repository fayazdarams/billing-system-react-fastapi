# app/routers/change_password.py
# Change Password — user is INSIDE the app (session cookie already proves identity).
# Different from Forgot Password: forgot = outside, PIN proves identity, no old password.
# Change = old password must be checked, then new + confirm (confirm checked on frontend).
#
# Same shape as accounts.py, end to end:
#   imports -> router -> schemas -> endpoint
#   endpoint: db=Depends(get_tenant_db), eng, user_id = db, eng.begin(), handle_db_error
#   HTTPException(status, "message") — positional, like accounts.py.
#
# Two differences from accounts.py, both forced by where the data lives:
#   1. accounts.py does `eng, _ = db` — it throws user_id away.
#      This endpoint NEEDS user_id (whose password to change), so it unpacks
#      it: `_, user_id = db`. Same Depends, same tuple, no new dependency.
#   2. Password + session rows live in billing_auth, NOT in the tenant DB,
#      so the UPDATE/DELETE run on the billing_auth engine — the same engine
#      auth.py already uses for login/register. The tenant engine is not used
#      here at all. Check the two import lines marked CHECK against auth.py /
#      security.py and rename only those if yours differ.
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator, model_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.db_errors import handle_db_error
# CHECK: billing_auth engine — same object auth.py uses for login/register.
from app.database import engine as billing_engine  # CHECK against auth.py
# CHECK: bcrypt helpers — same ones auth.py uses on register/login.
from app.services.security import hash_password, check_password  # CHECK against auth.py / security.py

router = APIRouter(prefix="/auth", tags=["auth"])


# ---- Schemas - mirrors frontend ChangePasswordForm ----
class ChangePasswordIn(BaseModel):
    oldPassword: str
    newPassword: str

    @field_validator("oldPassword")
    @classmethod
    def _old(cls, v: str):
        if not v:
            raise ValueError("Please enter Old Password")
        return v

    @field_validator("newPassword")
    @classmethod
    def _new(cls, v: str):
        if not v:
            raise ValueError("Please enter New Password")
        # Same minimum as registration. No max-length check — a max would leak policy.
        if len(v) < 8:
            raise ValueError("New Password must be at least 8 characters")
        return v

    @model_validator(mode="after")
    def _new_differs_from_old(self):
        if self.newPassword == self.oldPassword:
            raise ValueError("New Password must be different from Old Password")
        return self


@router.post("/change-password")
def change_password(data: ChangePasswordIn, db=Depends(get_tenant_db)):
    _, user_id = db  # get_tenant_db returns (engine, user_id); accounts.py discards user_id as _
    try:
        with billing_engine.begin() as conn:
            row = conn.execute(
                text("SELECT password_hash FROM auth WHERE id = :id"),
                {"id": user_id},
            ).first()
            if row is None:
                raise HTTPException(401, "Session expired")
            if not check_password(data.oldPassword, row[0]):
                raise HTTPException(400, "Old Password is incorrect")
            conn.execute(
                text("UPDATE auth SET password_hash = :h WHERE id = :id"),
                {"h": hash_password(data.newPassword), "id": user_id},
            )
            # Option B (decided earlier): change password deletes ALL sessions, user logs out.
            conn.execute(
                text("DELETE FROM session WHERE user_id = :id"),
                {"id": user_id},
            )
            return {"ok": True}
    except SQLAlchemyError as e:
        handle_db_error(e)
