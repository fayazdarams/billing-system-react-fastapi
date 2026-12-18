from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text, bindparam
from sqlalchemy.exc import IntegrityError
import re

from app.database import auth_eng
from app.services.security import hash_password
from app.services.tenant import get_tenant_db

router = APIRouter(prefix="/admin", tags=["admin"])


class UserCreateIn(BaseModel):
    username: str = Field(min_length=5, max_length=10)
    password: str = Field(max_length=8)
    confirmPassword: str = Field(max_length=8)
    storeName: str
    mobile: str = Field(max_length=10)
    whatsapp: str = Field(max_length=10)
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

class UserRolesIn(BaseModel):
    roleids: list[int]

class UserActiveIn(BaseModel):
    is_active: bool

def require_admin(is_store_admin: bool):
    if not is_store_admin:
        raise HTTPException(403, "Only store admin can do this")

def delete_sessions(user_ids: list[int]):
    if not user_ids:
        return
    with auth_eng.begin() as conn:
        conn.execute(
            text("DELETE FROM session WHERE user_id IN :ids")
            .bindparams(bindparam("ids", expanding=True)),
            {"ids": user_ids},
        )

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

    with eng.connect() as conn:
        rows = conn.execute(
            text("SELECT user_id, role_id FROM user_roles ORDER BY role_id")
        ).mappings().all()

    roles_by_user: dict[int, list[int]] = {}
    for r in rows:
        roles_by_user.setdefault(r["user_id"], []).append(r["role_id"])

    for u in users:
        u["roleids"] = roles_by_user.get(u["userid"], [])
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
    except IntegrityError:
        raise HTTPException(409, "Username already exists")
    result = dict(row)
    result["roleids"] = []
    return result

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

@router.put("/users/{userid}/roles")
def put_user_roles(userid: int, data: UserRolesIn, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)

    with auth_eng.connect() as conn:
        user_or_404(conn, userid, storenumber)

    roleids = sorted(set(data.roleids))
    with eng.begin() as conn:
        if roleids:
            found = conn.execute(
                text("""
                    SELECT COUNT(*) FROM roles
                    WHERE roleid IN :ids AND storenumber = :storenumber
                """).bindparams(bindparam("ids", expanding=True)),
                {"ids": roleids, "storenumber": storenumber},
            ).scalar()
            if found != len(roleids):
                raise HTTPException(400, "Invalid role")
        conn.execute(
            text("DELETE FROM user_roles WHERE user_id = :userid"),
            {"userid": userid},
        )
        for roleid in roleids:
            conn.execute(
                text("""
                    INSERT INTO user_roles (user_id, role_id)
                    VALUES (:userid, :roleid)
                """),
                {"userid": userid, "roleid": roleid},
            )

    # commit done above, now force re-login with new roles
    if userid != user_id:
        delete_sessions([userid])
    return {"ok": True, "roleids": roleids}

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