# app/routers/feedback.py
# Feedback — ERP users -> developer. Lives in billing_auth, NOT in the tenant DB.
# Same shape as contact_info.py end to end:
#   imports -> router -> schemas -> endpoints
#   endpoint: user_id = Depends(get_current_user_id),
#   billing_engine.begin(), HTTPException(status, "message") — positional.
# Why billing_auth: feedback is about the ERP itself, not one store's business
# data. One central table lets the developer read every store's feedback
# with one query. In tenant DBs it would be scattered, one DB per store.
# storenumber / username come from the session via the auth row —
# never from the payload, same rule as every other endpoint.
# Register in main.py the same way as contact_info.py:
#   from app.routers import feedback
#   app.include_router(feedback.router)
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_current_user_id
from app.db_errors import handle_db_error
from app.database import auth_eng

router = APIRouter(prefix="/feedback", tags=["feedback"])

_CATEGORIES = ("bug", "suggestion", "question")



# ---- Schemas - mirrors frontend FeedbackForm ----
class FeedbackIn(BaseModel):
    category: str
    message: str

    @field_validator("category", mode="before")
    @classmethod
    def _trim_category(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("category")
    @classmethod
    def _category(cls, v: str):
        if v not in _CATEGORIES:
            raise ValueError("Please select Bug, Suggestion or Question")
        return v

    @field_validator("message", mode="before")
    @classmethod
    def _trim_message(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("message")
    @classmethod
    def _message(cls, v: str):
        if not v:
            raise ValueError("Please enter your feedback")
        if len(v) > 2000:
            raise ValueError("Feedback must be at most 2000 characters")
        return v


@router.post("")
def create_feedback(data: FeedbackIn, user_id: int = Depends(get_current_user_id)):
    try:
        with auth_eng.begin() as conn:
            row = conn.execute(
                text("SELECT storenumber, username FROM auth WHERE id = :id"),
                {"id": user_id},
            ).first()
            if row is None:
                raise HTTPException(401, "Session expired")
            # Column names, not row[0] / row[1] — same rule as accounts.py / contact_info.py.
            d = dict(row._mapping)
            conn.execute(
                text(
                    "INSERT INTO feedback (storenumber, username, category, message) "
                    "VALUES (:sn, :username, :category, :message)"
                ),
                {
                    "sn": d["storenumber"],
                    "username": d["username"],
                    "category": data.category,
                    "message": data.message,
                },
            )
            return {"message": "Feedback sent. Thank you."}
    except SQLAlchemyError as e:
        handle_db_error(e)
