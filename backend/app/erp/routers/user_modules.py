from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.db_errors import handle_db_error
from app.database import auth_eng

router = APIRouter(prefix="/user_modules", tags=["user_modules"])

@router.get("")
def get_user_modules(db=Depends(get_tenant_db)):
    tenant_eng, user_id, storenumber = db

    # Always-allowed — NOT in role_permissions, NOT assignable / revocable.
    # Every user gets these, even with zero roles.
    ALWAYS_ALLOWED = {
        "settingsKeys",          # Settings -> Key Configuration
        "settingsChangePassword",# Settings -> Change Password
        "optionsAppearance",     # Settings -> Options -> Appearance
    }

    try:
        # 1. Modules + permission_codes from billing_auth
        with auth_eng.connect() as aconn:
            module_rows = aconn.execute(text("""
                SELECT
                  m.id, m.parent_id, m.label, m.icon, m.route,
                  m.module_type, m.sort_order,
                  COALESCE(array_agg(mp.permission_code ORDER BY mp.permission_code), '{}') AS permission_codes
                FROM modules m
                LEFT JOIN module_permissions mp ON mp.module_id = m.id
                GROUP BY m.id, m.parent_id, m.label, m.icon, m.route, m.module_type, m.sort_order
                ORDER BY string_to_array(m.sort_order, '.')::int[]
            """)).fetchall()
            modules = [dict(r._mapping) for r in module_rows]

        # 1b. Keys for this user, from tenant DB
        with tenant_eng.connect() as tconn:
            key_rows = tconn.execute(text("""
                SELECT key, functionality FROM key_configuration WHERE user_id = :user_id
            """), {"user_id": user_id}).fetchall()
            key_map = {r._mapping['functionality']: r._mapping['key'] for r in key_rows}

            # Admin check
            admin_row = tconn.execute(text("""
                SELECT 1 FROM user_roles ur
                JOIN roles r ON r.id = ur.role_id
                WHERE ur.user_id = :user_id
                  AND ur.storenumber = :storenumber
                  AND r.name = 'Admin'
                LIMIT 1
            """), {"user_id": user_id, "storenumber": storenumber}).fetchone()

            if admin_row is not None:
                # Admin: all modules, full codes, + keys
                # (Admin already gets ALWAYS_ALLOWED via all modules, no extra work)
                for m in modules:
                    m['key'] = key_map.get(m['label'])
                return {"modules": modules}

        # 2. Non-Admin: user permissions
        with tenant_eng.connect() as tconn:
            perm_rows = tconn.execute(text("""
                SELECT DISTINCT rp.module_id, rp.permission_code
                FROM user_roles ur
                JOIN role_permissions rp ON rp.role_id = ur.role_id
                WHERE ur.user_id = :user_id
                  AND ur.storenumber = :storenumber
                  AND rp.storenumber = :storenumber
            """), {"user_id": user_id, "storenumber": storenumber}).fetchall()
            user_permissions = {f"{r._mapping['module_id']}:{r._mapping['permission_code']}" for r in perm_rows}

        # 3. Filter
        def is_visible(m):
            return any(f"{m['id']}:{a}" in user_permissions for a in m['permission_codes'])

        visible_ids = {m['id'] for m in modules if is_visible(m)}

        # 3b. ALWAYS-ALLOWED — add even if user has zero roles / zero permissions.
        #      Only add ids that actually exist in modules table, so a typo
        #      in ALWAYS_ALLOWED doesn't create a ghost module.
        existing_ids = {m['id'] for m in modules}
        visible_ids |= (ALWAYS_ALLOWED & existing_ids)

        # 3c. Parent chain — walk up until root.
        #      This is what makes appearance visible:
        #      appearance -> options -> settings
        #      Without this, buildTree in MainApp would drop appearance.
        changed = True
        while changed:
            changed = False
            for m in modules:
                if m['id'] in visible_ids and m['parent_id'] and m['parent_id'] not in visible_ids:
                    visible_ids.add(m['parent_id'])
                    changed = True

        visible_modules = []
        for m in modules:
            if m['id'] not in visible_ids:
                continue
            if m['id'] in ALWAYS_ALLOWED:
                # Grant full codes for always-allowed modules.
                # Key Configuration needs edit (PUT), Change Password needs edit,
                # Appearance needs edit — filtering by user_permissions would give [].
                allowed = list(m['permission_codes'])
            else:
                allowed = [a for a in m['permission_codes'] if f"{m['id']}:{a}" in user_permissions]
            visible_modules.append({**m, "permission_codes": allowed, "key": key_map.get(m['label'])})

        return {"modules": visible_modules}

    except SQLAlchemyError as e:
        handle_db_error(e)