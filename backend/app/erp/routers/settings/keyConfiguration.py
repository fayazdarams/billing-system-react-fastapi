from fastapi import APIRouter, Depends
from pydantic import BaseModel, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.db_errors import handle_db_error

router = APIRouter(prefix="/key_configuration", tags=["key_configuration"])

def _keycode(key: str) -> int:
    letter = key.rsplit("+", 1)[-1].strip().upper()
    return ord(letter) if len(letter) == 1 and letter.isalpha() else 0

class KeyRowIn(BaseModel):
    key: str
    module_id: str  # no functionality — column doesn't exist anymore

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

    @field_validator("module_id", mode="before")
    @classmethod
    def _trim_module(cls, v):
        return v.strip() if isinstance(v, str) else v

class KeyConfigurationIn(BaseModel):
    rows: list[KeyRowIn]

    @field_validator("rows")
    @classmethod
    def _no_duplicates(cls, rows: list[KeyRowIn]):
        keys = [r.key for r in rows]
        if len(set(keys)) != len(keys):
            raise ValueError("Two functionalities cannot use the same key")
        mods = [r.module_id for r in rows]
        if len(set(mods)) != len(mods):
            raise ValueError("Two keys cannot open the same functionality")
        return rows

@router.put("")
def update_key_configuration(data: KeyConfigurationIn, db=Depends(get_tenant_db)):
    eng, user_id, _storenumber = db
    try:
        with eng.begin() as conn:
            if data.rows:
                ids = [r.module_id for r in data.rows]
                # Only the modules in this save. Keys for invisible / new /
                # not-yet-visible modules are untouched.
                conn.execute(
                    text(
                        "DELETE FROM key_configuration "
                        "WHERE user_id = :id AND module_id = ANY(:ids)"
                    ),
                    {"id": user_id, "ids": ids},
                )
                params = [
                    {"id": user_id, "module_id": r.module_id, "key": r.key}
                    for r in data.rows
                ]
                conn.execute(
                    text(
                        "INSERT INTO key_configuration (user_id, module_id, key) "
                        "VALUES (:id, :module_id, :key)"
                    ),
                    params,
                )
            return {"rows": [{"key": r.key, "module_id": r.module_id} for r in data.rows]}
    except SQLAlchemyError as e:
        handle_db_error(e)