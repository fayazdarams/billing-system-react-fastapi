from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.db_errors import handle_db_error

router = APIRouter(prefix="/user_modules", tags=["user_modules"])

@router.get("")
def get_user_modules(db=Depends(get_tenant_db)):
    tenant_eng, user_id, _, is_store_admin = db

    try:
        with tenant_eng.connect() as conn:
            rows = conn.execute(
                text("""
                WITH RECURSIVE
                user_perms AS (
                    SELECT module_id, permission_code
                    FROM user_permissions
                    WHERE user_id = :user_id
                    ),
                base_visible AS (
                    SELECT module_id FROM user_perms
                    UNION
                    SELECT id FROM modules WHERE :is_store_admin
                ),
                visible(module_id) AS (
                    SELECT module_id FROM base_visible
                    UNION
                    SELECT m.parent_id
                    FROM modules m
                    JOIN visible v ON v.module_id = m.id
                    WHERE m.parent_id IS NOT NULL
                )
                SELECT
                    m.id, m.parent_id, m.label, m.icon, m.route,
                    m.module_type, m.sort_order,
                    CASE
                        WHEN :is_store_admin THEN
                            COALESCE((SELECT array_agg(mp.permission_code ORDER BY mp.permission_code)
                                      FROM module_permissions mp WHERE mp.module_id = m.id), '{}')
                        ELSE
                            COALESCE((SELECT array_agg(up.permission_code ORDER BY up.permission_code)
                                      FROM user_perms up WHERE up.module_id = m.id), '{}')
                    END AS permission_codes,
                    COALESCE((SELECT array_agg(mp.permission_code ORDER BY mp.permission_code)
                              FROM module_permissions mp
                              WHERE mp.module_id = m.id AND mp.is_basic), '{}') AS basic_permission_codes,
                    kc.key AS key
                FROM modules m
                JOIN visible v ON v.module_id = m.id
                LEFT JOIN key_configuration kc
                  ON kc.module_id = m.id
                 AND kc.user_id = :user_id
                ORDER BY string_to_array(m.sort_order, '.')::int[]
                """),
                {"user_id": user_id, "is_store_admin": is_store_admin},
            ).fetchall()

            return {"modules": [dict(r._mapping) for r in rows], "is_store_admin": is_store_admin}

    except SQLAlchemyError as e:
        handle_db_error(e)