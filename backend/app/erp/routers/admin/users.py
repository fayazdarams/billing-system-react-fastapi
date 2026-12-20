from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text, bindparam
from sqlalchemy.exc import SQLAlchemyError
import re
from app.database import auth_eng
from app.services.security import hash_password
from app.services.tenant import get_tenant_db,seed_default_keys
from app.db_errors import handle_db_error

router = APIRouter(prefix="/admin", tags=["admin"])

class UserCreateIn(BaseModel):
    username: str = Field(min_length=5, max_length=10)
    password: str = Field(max_length=8)
    mobile: str | None = Field(default=None, max_length=10)
    whatsapp: str | None = Field(default=None, max_length=10)
    email: str | None = None

    @field_validator("username")
    @classmethod
    def username_must_have_no_spaces(cls, v: str):
        if not re.fullmatch(r"[A-Za-z0-9._-]+", v):
            raise ValueError("Username cannot contain spaces. Use letters, numbers, . _ - only.")
        return v

class UserEditIn(BaseModel):
    mobile: str | None = None
    whatsapp: str | None = None
    email: str | None = None

class PermissionIn(BaseModel):
    module_id: str
    permission_code: str

class UserPermissionsIn(BaseModel):
    permissions: list[PermissionIn]

class UserActiveIn(BaseModel):
    is_active: bool

def require_admin(is_store_admin: bool):
    if not is_store_admin:
        raise HTTPException(403, "Only store admin can do this")

def delete_sessions(user_ids: list[int]) -> int:
    if not user_ids:
        return 0
    with auth_eng.begin() as conn:
        result = conn.execute(
            text("DELETE FROM session WHERE user_id IN :ids")
            .bindparams(bindparam("ids", expanding=True)),
            {"ids": user_ids},
        )
        return result.rowcount

def user_or_404(conn, userid: int, storenumber: int):
    row = conn.execute(
        text("""
            SELECT userid, username, mobile, whatsapp, email,
                   is_store_admin, is_active
            FROM users
            WHERE userid = :userid AND store_number = :storenumber
        """),
        {"userid": userid, "storenumber": storenumber},
    ).mappings().first()
    if not row:
        raise HTTPException(404, "User not found")
    return dict(row)

@router.get("/users")
def list_users(db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)

    with auth_eng.connect() as conn:
        users = [dict(r) for r in conn.execute(
            text("""
                SELECT userid, username, mobile, whatsapp, email,
                       is_store_admin, is_active
                FROM users
                WHERE store_number = :storenumber
                ORDER BY is_store_admin DESC, lower(username)
            """),
            {"storenumber": storenumber},
        ).mappings().all()]
    return users

@router.post("/users")
def create_user(data: UserCreateIn, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)
    try:
        with auth_eng.begin() as conn:
            row = conn.execute(
                text("""
                    INSERT INTO users
                        (username, password_hash, mobile, whatsapp, email,
                         store_number, is_store_admin, is_active)
                    VALUES
                        (:username, :password_hash, :mobile, :whatsapp, :email,
                         :storenumber, false, true)
                    RETURNING userid, username, mobile, whatsapp, email,
                              is_store_admin, is_active
                """),
                {"username": data.username,
                 "password_hash": hash_password(data.password),
                 "mobile": data.mobile, "whatsapp": data.whatsapp,
                 "email": data.email, "storenumber": storenumber},
            ).mappings().first()
    except SQLAlchemyError as e:
          handle_db_error(e)
   
       # 3. Auth committed above. Now seed default keys in tenant DB.
       # Must be outside auth transaction: get_tenant_engine does its own
       # auth lookup for this userid, row must be visible/committed first.
    seed_default_keys(row["userid"])
    return dict(row)

@router.put("/users/{userid}")
def update_user(userid: int, data: UserEditIn, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)
    with auth_eng.begin() as conn:
        user_or_404(conn, userid, storenumber)
        row = conn.execute(
            text("""
                UPDATE users
                SET mobile = :mobile, whatsapp = :whatsapp, email = :email
                WHERE userid = :userid AND store_number = :storenumber
                RETURNING userid, username, mobile, whatsapp, email,
                          is_store_admin, is_active
            """),
            {"userid": userid, "storenumber": storenumber,
             "mobile": data.mobile, "whatsapp": data.whatsapp,
             "email": data.email},
        ).mappings().first()
    return dict(row)

@router.get("/users/{userid}/permissions")
def get_user_permissions(userid: int, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)

    with auth_eng.connect() as conn:
        user_or_404(conn, userid, storenumber)

    with eng.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT module_id, permission_code
                FROM user_permissions
                WHERE user_id = :userid
                ORDER BY module_id, permission_code
            """),
            {"userid": userid},
        ).mappings().all()
    return [dict(r) for r in rows]

@router.put("/users/{userid}/permissions")
def put_user_permissions(userid: int, data: UserPermissionsIn, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)

    with auth_eng.connect() as conn:
        target = user_or_404(conn, userid, storenumber)
    if target["is_store_admin"]:
        raise HTTPException(400, "Store admin has all permissions")

    permissions = sorted({(p.module_id, p.permission_code) for p in data.permissions})

    with eng.begin() as conn:
        for module_id, permission_code in permissions:
            found = conn.execute(
                text("""
                    SELECT 1 FROM module_permissions
                    WHERE module_id = :module_id
                      AND permission_code = :permission_code
                """),
                {"module_id": module_id, "permission_code": permission_code},
            ).first()
            if not found:
                raise HTTPException(400, f"Invalid permission: {module_id}/{permission_code}")

        conn.execute(
            text("DELETE FROM user_permissions WHERE user_id = :userid"),
            {"userid": userid},
        )
        for module_id, permission_code in permissions:
            conn.execute(
                text("""
                    INSERT INTO user_permissions (user_id, module_id, permission_code)
                    VALUES (:userid, :module_id, :permission_code)
                """),
                {"userid": userid, "module_id": module_id,
                 "permission_code": permission_code},
            )

    logged_out = delete_sessions([userid]) if userid != user_id else 0
    return {"ok": True, "logged_out": logged_out}

@router.put("/users/{userid}/active")
def put_user_active(userid: int, data: UserActiveIn, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)

    if userid == user_id:
        raise HTTPException(400, "You cannot deactivate yourself")

    with auth_eng.begin() as conn:
        target = user_or_404(conn, userid, storenumber)
        if target["is_store_admin"]:
            raise HTTPException(400, "Store admin cannot be deactivated")
        conn.execute(
            text("""
                UPDATE users SET is_active = :is_active
                WHERE userid = :userid AND store_number = :storenumber
            """),
            {"userid": userid, "storenumber": storenumber,
             "is_active": data.is_active},
        )

    if not data.is_active:
        delete_sessions([userid])
    return {"ok": True, "is_active": data.is_active}