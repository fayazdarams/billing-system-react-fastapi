from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import text, bindparam
from sqlalchemy.exc import IntegrityError
from app.services.tenant import get_tenant_db
from app.database import auth_eng
from app.services.tenant import get_tenant_db

router = APIRouter(prefix="/admin", tags=["admin"])

class RoleIn(BaseModel):
    name: str
    description: str | None = None

    @field_validator("name")
    @classmethod
    def name_not_empty(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Role name is required")
        return v

class PermissionIn(BaseModel):
    module_id: str
    permission_code: str

class PermissionsIn(BaseModel):
    permissions: list[PermissionIn]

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

def role_or_404(conn, roleid: int, storenumber: int):
    row = conn.execute(
        text("""
            SELECT roleid, name, description
            FROM roles
            WHERE roleid = :roleid AND storenumber = :storenumber
        """),
        {"roleid": roleid, "storenumber": storenumber},
    ).mappings().first()
    if not row:
        raise HTTPException(404, "Role not found")
    return dict(row)

@router.get("/roles")
def list_roles(db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)
    with eng.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT r.roleid, r.name, r.description,
                       COUNT(DISTINCT ur.user_id) AS user_count,
                       COUNT(DISTINCT rp.module_id || ':' || rp.permission_code)
                           AS permission_count
                FROM roles r
                LEFT JOIN user_roles ur ON ur.role_id = r.roleid
                LEFT JOIN role_permissions rp ON rp.role_id = r.roleid
                WHERE r.storenumber = :storenumber
                GROUP BY r.roleid, r.name, r.description
                ORDER BY lower(r.name)
            """),
            {"storenumber": storenumber},
        ).mappings().all()
    return [dict(r) for r in rows]

@router.post("/roles")
def create_role(data: RoleIn, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)
    try:
        with eng.begin() as conn:
            row = conn.execute(
                text("""
                    INSERT INTO roles (storenumber, name, description)
                    VALUES (:storenumber, :name, :description)
                    RETURNING roleid, name, description
                """),
                {"storenumber": storenumber, "name": data.name,
                 "description": data.description},
            ).mappings().first()
    except IntegrityError:
        raise HTTPException(409, "Role with this name already exists")
    return dict(row)

@router.put("/roles/{roleid}")
def update_role(roleid: int, data: RoleIn, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)
    try:
        with eng.begin() as conn:
            role_or_404(conn, roleid, storenumber)
            row = conn.execute(
                text("""
                    UPDATE roles
                    SET name = :name, description = :description
                    WHERE roleid = :roleid AND storenumber = :storenumber
                    RETURNING roleid, name, description
                """),
                {"roleid": roleid, "storenumber": storenumber,
                 "name": data.name, "description": data.description},
            ).mappings().first()
    except IntegrityError:
        raise HTTPException(409, "Role with this name already exists")
    return dict(row)

@router.delete("/roles/{roleid}")
def delete_role(roleid: int, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)
    with eng.begin() as conn:
        role_or_404(conn, roleid, storenumber)
        count = conn.execute(
            text("SELECT COUNT(*) FROM user_roles WHERE role_id = :roleid"),
            {"roleid": roleid},
        ).scalar()
        if count > 0:
            raise HTTPException(
                409,
                f"Role is assigned to {count} user(s). Revoke it first.",
            )
        conn.execute(
            text("DELETE FROM roles WHERE roleid = :roleid"),
            {"roleid": roleid},
        )
    return {"ok": True}

@router.get("/roles/{roleid}/permissions")
def get_permissions(roleid: int, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)
    with eng.connect() as conn:
        role_or_404(conn, roleid, storenumber)
        rows = conn.execute(
            text("""
                SELECT module_id, permission_code
                FROM role_permissions
                WHERE role_id = :roleid
                ORDER BY module_id, permission_code
            """),
            {"roleid": roleid},
        ).mappings().all()
    return [dict(r) for r in rows]

@router.put("/roles/{roleid}/permissions")
@router.put("/roles/{roleid}/permissions")
def put_permissions(roleid: int, data: PermissionsIn, db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)

    perms = {(p.module_id, p.permission_code) for p in data.permissions}

    try:
        with eng.begin() as conn:
            role_or_404(conn, roleid, storenumber)

            affected = [
                r[0] for r in conn.execute(
                    text("""
                        SELECT user_id FROM user_roles
                        WHERE role_id = :roleid AND user_id <> :user_id
                    """),
                    {"roleid": roleid, "user_id": user_id},
                ).all()
            ]

            conn.execute(
                text("DELETE FROM role_permissions WHERE role_id = :roleid"),
                {"roleid": roleid},
            )
            for module_id, permission_code in perms:
                conn.execute(
                    text("""
                        INSERT INTO role_permissions
                            (role_id, module_id, permission_code)
                        VALUES (:roleid, :module_id, :permission_code)
                    """),
                    {"roleid": roleid, "module_id": module_id,
                     "permission_code": permission_code},
                )
    except IntegrityError:
        raise HTTPException(400, "Invalid module or permission")

    # tenant transaction committed, now force affected users to re-login
    delete_sessions(affected)
    return {"ok": True, "count": len(perms), "logged_out": len(affected)}

@router.get("/permission-matrix")
def permission_matrix(db=Depends(get_tenant_db)):
    eng, user_id, storenumber, is_store_admin = db
    require_admin(is_store_admin)
    with eng.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT m.id AS module_id,
                       m.parent_id,
                       p.label AS parent_label,
                       m.label,
                       m.module_type,
                       m.sort_order,
                       ARRAY_AGG(mp.permission_code
                                 ORDER BY mp.permission_code) AS permissions
                FROM modules m
                JOIN module_permissions mp ON mp.module_id = m.id
                LEFT JOIN modules p ON p.id = m.parent_id
                GROUP BY m.id, m.parent_id, p.label,
                         m.label, m.module_type, m.sort_order
                ORDER BY string_to_array(m.sort_order, '.')::int[]
            """)
        ).mappings().all()
    return [dict(r) for r in rows]