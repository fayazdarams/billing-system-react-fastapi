from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator, model_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_current_user_id
from app.db_errors import handle_db_error
# billing_auth engine — same object auth.py uses for login/register.
from app.database import engine as billing_engine
# bcrypt helpers — same ones auth.py uses on register/login.
from app.services.security import hash_password, check_password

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
def change_password(data: ChangePasswordIn, user_id: int = Depends(get_current_user_id)):
    try:
        with billing_engine.begin() as conn:
            row = conn.execute(
                text("SELECT password_hash FROM auth WHERE id = :id"),
                {"id": user_id},
            ).first()
            if row is None:
                raise HTTPException(401, "Session expired")
            # Column name, not row[0] — same rule as accounts.py / sync.py.
            if not check_password(data.oldPassword, dict(row._mapping)["password_hash"]):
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
