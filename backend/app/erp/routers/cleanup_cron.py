# app/cleanup_cron.py
# Run once a day via Windows Task Scheduler:
# python D:\modern-web-stack\projects\billing\backend\app\cleanup_cron.py
from sqlalchemy import text
from app.database import auth_eng
from app.services.tenant import get_tenant_engine

def main():
    # 1. Auth DB cleanup - once, not per user
    try:
        with auth_eng.begin() as conn:
            conn.execute(text("DELETE FROM password_reset WHERE valid_upto < NOW()"))
            conn.execute(text("DELETE FROM session WHERE valid_upto < NOW()"))
            users = conn.execute(text("SELECT userid FROM users")).fetchall()
    except Exception as e:
        print(f"cleanup cron auth failed: {e}")
        return

    # 2. Tenant DB cleanup - for every user in auth
    for (user_id,) in users:
        try:
            tenant_eng,_,_ = get_tenant_engine(user_id)
            with tenant_eng.begin() as conn:
                conn.execute(text("DELETE FROM mutations WHERE created_at < now() - interval '3 days'"))
            print(f"cleaned tenant for user {user_id}")
        except Exception as e:
            print(f"cleanup cron tenant failed for user {user_id}: {e}")

if __name__ == "__main__":
    main()