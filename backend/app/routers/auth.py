import os
import re
import secrets
from fastapi import APIRouter, HTTPException, Response, Cookie,BackgroundTasks
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from datetime import date
from app.database import auth_eng
from app.services.security import hash_password, check_password
from app.services.email import send_otp_email
from app.services.tenant import get_tenant_engine,get_tenant_db,seed_default_keys
from app.db_errors import handle_db_error


router = APIRouter()


class RegisterIn(BaseModel):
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



@router.post("/register")
def register(data: RegisterIn):
    if data.password != data.confirmPassword:
        raise HTTPException(400, "Passwords do not match")

    db_host = os.getenv("DEMO_DB_HOST")
    db_user = os.getenv("DEMO_DB_USER")
    db_pass = os.getenv("DEMO_DB_PASSWORD")
    db_name = os.getenv("DEMO_DB_NAME")

    try:
        with auth_eng.begin() as conn:
            exists = conn.execute(
                text("SELECT 1 FROM users WHERE username = :u"),
                {"u": data.username},
            ).first()
            if exists:
                raise HTTPException(400, "Username already exists")

            # 1. Insert store, get back the generated storenumber
            storenumber = conn.execute(
                text("""
                    INSERT INTO stores
                    (storename, mobile, whatsapp, email,
                    databaseuser, databasepassword, databasename, databasehost)
                    VALUES
                    (:storename, :mobile, :whatsapp, :email,
                    :db_user, :db_pass, :db_name, :db_host)
                    RETURNING storenumber
                """),
                {
                    "storename": data.storeName,
                    "mobile": data.mobile,
                    "whatsapp": data.whatsapp,
                    "email": data.email,
                    "db_user": db_user,
                    "db_pass": db_pass,
                    "db_name": db_name,
                    "db_host": db_host,
                },
            ).scalar_one()

            # 2. Insert admin user, using that storenumber, get back userid
            user_id = conn.execute(
                text("""
                    INSERT INTO users
                    (username, password_hash, mobile, whatsapp, email,
                    store_number, is_store_admin, is_active)
                    VALUES
                    (:username, :password_hash, :mobile, :whatsapp, :email,
                    :storenumber, true, true)
                    RETURNING userid
                """),
                {
                    "username": data.username,
                    "password_hash": hash_password(data.password),
                    "mobile": data.mobile,
                    "whatsapp": data.whatsapp,
                    "email": data.email,
                    "storenumber": storenumber,
                },
            ).scalar_one()
    except SQLAlchemyError as e:
        handle_db_error(e)

    # 3. Auth committed above. Now seed default keys in tenant DB.
    # Must be outside auth transaction: get_tenant_engine does its own
    # auth lookup for this userid, row must be visible/committed first.
    seed_default_keys(user_id)

    return {"message": "User created successfully"}


# ---------- Forgot Password ----------

class ForgotPasswordIn(BaseModel):
    username: str


class VerifyCodeIn(BaseModel):
    username: str
    code: str = Field(max_length=6)


class ResetPasswordIn(BaseModel):
    username: str
    code: str = Field(max_length=6)
    newPassword: str = Field(max_length=8)
    confirmPassword: str = Field(max_length=8)


def _get_user(conn, username: str):
    """Return (user_id, email) for forgot-password — needs email to send OTP."""
    row = conn.execute(
        text("SELECT userid, email, store_number FROM users WHERE username = :u"),
        {"u": username},
    ).first()
    if not row:
        return None, None, None
    return row[0], row[1], row[2]


def _get_valid_reset(conn, user_id: int, code: str):
    """Find latest unused, unexpired reset row (Handles Race condition also) and check code hash."""
    row = conn.execute(
        text("""
            SELECT resetid, code_hash FROM password_reset
            WHERE user_id = :uid AND status = 'pending' AND valid_upto > now()
            ORDER BY created_at DESC LIMIT 1
        """),
        {"uid": user_id},
    ).first()
    if not row:
        return None
    reset_id, code_hash = row[0], row[1]
    if not check_password(code, code_hash):
        return None
    return reset_id


@router.post("/forgot-password")
def forgot_password(data: ForgotPasswordIn, background_tasks: BackgroundTasks):
    # Generate random 6-digit OTP — backend only, never in frontend
    otp = f"{secrets.randbelow(900000) + 100000:06d}"  # 100000 - 999999

    user_email = None
    try:
        with auth_eng.begin() as conn:
            user_id, user_email, storenumber = _get_user(conn, data.username)
            if not user_id:
                raise HTTPException(400, "Username not found")

            if not user_email or not user_email.strip():
                user_email = conn.execute(
                                text("SELECT email FROM stores WHERE storenumber = :s"),
                                {"s": storenumber},
                            ).scalar_one_or_none()

            # 1. Mark old pending OTPs that timed out as 'expired'
            conn.execute(
                text("""
                    UPDATE password_reset SET status = 'expired'
                    WHERE user_id = :uid AND status = 'pending' AND valid_upto <= now()
                """),   {"uid": user_id},
            )
            # 2. Mark remaining pending OTPs (still within 10 min) as 'discarded'
            conn.execute(
                text("""
                    UPDATE password_reset SET status = 'discarded'
                    WHERE user_id = :uid AND status = 'pending'
                """),
                {"uid": user_id},
            )

            # 3. Insert new OTP as 'pending'
            conn.execute(
                text("""
                    INSERT INTO password_reset (user_id, code_hash, valid_upto, status)
                    VALUES (:uid, :code_hash, now() + interval '10 minutes', 'pending')
                """),
                {"uid": user_id, "code_hash": hash_password(otp)}
            )
    except SQLAlchemyError as e:
        handle_db_error(e)

    background_tasks.add_task(send_otp_email, user_email, data.username, otp)

    return {"message": "OTP sent to your registered email"}


@router.post("/verify-code")
def verify_code(data: VerifyCodeIn):
    try:
        with auth_eng.begin() as conn:
            user_id, _,_ = _get_user(conn, data.username)  # ignore email , storenumber here
            if not user_id:
                raise HTTPException(400, "Invalid or expired code")
            reset_id = _get_valid_reset(conn, user_id, data.code)
            if not reset_id:
                raise HTTPException(400, "Invalid or expired code")

            # Only latest stays pending, rest become discarded
            # Race condition Two valid OTPS of a user. _get_valid_reset gets latest one. Discard the other(s)
            conn.execute(
                text("""
                    UPDATE password_reset SET status = 'discarded'
                    WHERE user_id = :uid AND status = 'pending' AND resetid != :rid
                """),
                {"uid": user_id, "rid": reset_id},
            )
    except SQLAlchemyError as e:
        handle_db_error(e)

    return {"message": "Code verified"}


@router.post("/reset-password")
def reset_password(data: ResetPasswordIn):
    if data.newPassword != data.confirmPassword:
        raise HTTPException(400, "Passwords do not match")

    try:
        with auth_eng.begin() as conn:
            user_id, _ ,_= _get_user(conn, data.username)  # ignore email,storenumber here
            if not user_id:
                raise HTTPException(400, "Invalid or expired code")

            reset_id = _get_valid_reset(conn, user_id, data.code)
            if not reset_id:
                raise HTTPException(400, "Invalid or expired code")

            # Update password
            conn.execute(
                text("UPDATE users SET password_hash = :ph WHERE userid = :uid"),
                {"ph": hash_password(data.newPassword), "uid": user_id},
            )
            # Mark code as used — one-time use
            conn.execute(
                text("UPDATE password_reset SET status = 'used' WHERE resetid = :rid"),
                {"rid": reset_id},
            )
            # Option B — kill all sessions, force re-login (same as Change Password)
            conn.execute(
                text("DELETE FROM session WHERE user_id = :uid"),
                {"uid": user_id},
            )
    except SQLAlchemyError as e:
        handle_db_error(e)

    return {"message": "Password reset successfully"}


# ---------- Login / Session ----------

class LoginIn(BaseModel):
    username: str
    password: str


def _get_login_user(conn, username: str):
    row = conn.execute(
        text("""
            SELECT u.userid, u.password_hash, s.valid_upto, u.is_active
            FROM users u
            JOIN stores s ON s.storenumber = u.store_number
            WHERE u.username = :u
        """),
        {"u": username},
    ).first()
    if not row:
        return None, None, None, None
    return row[0], row[1], row[2], row[3]
def _cleanup_auth():
    try:
        with auth_eng.begin() as conn:  
            conn.execute(text("DELETE FROM password_reset WHERE valid_upto < NOW()"))
            conn.execute(text("DELETE FROM session WHERE valid_upto < NOW()"))
    except SQLAlchemyError as e:
        print(f"cleanup auth failed: {e}")

def _cleanup_tenant(tenant_eng):
    # tenant DB only - needs the store's engine
    try:
        with tenant_eng.begin() as conn:
            conn.execute(text("DELETE FROM mutations WHERE created_at < now() - interval '3 days'"))
    except SQLAlchemyError as e:
        print(f"cleanup tenant failed: {e}")

@router.post("/login")
def login(data: LoginIn, response: Response):

    try:
        with auth_eng.begin() as conn:
            user_id, password_hash, valid_upto, is_active = _get_login_user(conn, data.username)

            if not user_id:
                raise HTTPException(400, "Invalid username or password")
            if not check_password(data.password, password_hash):
                raise HTTPException(400, "Invalid username or password")
            if not is_active:
                raise HTTPException(400, "User is deactivated. Please contact admin.")
            
            if valid_upto is None or valid_upto < date.today():
                raise HTTPException(400, "Your account has expired. Please contact admin.")

            tenant_eng, _storenumber, is_store_admin = get_tenant_engine(user_id)
            if not is_store_admin:
                try:
                    with tenant_eng.connect() as tconn:
                      has_perm = tconn.execute(
                            text("SELECT EXISTS (SELECT 1 FROM user_permissions WHERE user_id = :uid)"),
                            {"uid": user_id},
                            ).scalar()
                except SQLAlchemyError as e:
                    handle_db_error(e)
                if not has_perm:
                    raise HTTPException(400, "No permissions assigned. Please contact admin.")
            conn.execute(text("DELETE FROM session WHERE valid_upto < NOW()"))

            session_value = secrets.token_urlsafe(32)
            conn.execute(
                text("""
                    INSERT INTO session (user_id, session_value, valid_upto)
                    VALUES (:uid, :sval, now() + interval '12 hours')
                """),
                {"uid": user_id, "sval": session_value},
            )

    except SQLAlchemyError as e:
        handle_db_error(e)

    response.set_cookie(
        key="session_id",
        value=session_value,
        max_age=12 * 60 * 60,
        httponly=True,
        samesite="lax",
        secure=False,
        path="/",
    )
    return {"message": "Login successful"}

@router.get("/me")
def me(session_id: str | None = Cookie(default=None)):
    if not session_id:
        raise HTTPException(401, "Not logged in")
    try:
        with auth_eng.begin() as conn:
            row = conn.execute(
                text("""
                    SELECT u.username, u.store_number, st.storename
                    FROM session sess
                    JOIN users u ON u.userid = sess.user_id
                    JOIN stores st ON st.storenumber = u.store_number
                    WHERE sess.session_value = :sid
                      AND sess.valid_upto > now()
                """),
                {"sid": session_id},
            ).first()
            if not row:
                raise HTTPException(401, "Session expired. Please login again.")
            return {"username": row[0], "storenumber": row[1], "storeName": row[2]}
    except SQLAlchemyError as e:
        handle_db_error(e)


@router.post("/logout")
def logout(response: Response, session_id: str | None = Cookie(default=None)):
    if session_id:
        tenant_eng = None
        try:
            tenant_eng, _,_,_ = get_tenant_db(session_id)
        except Exception as e:
            print(f"logout get_tenant_db failed: {e}")

        try:
            with auth_eng.begin() as conn:
                conn.execute(
                    text("DELETE FROM session WHERE session_value = :sid"),
                    {"sid": session_id},
                )
        except Exception as e:
            print(f"logout delete session failed: {e}")

        _cleanup_auth()

        if tenant_eng is not None:
            _cleanup_tenant(tenant_eng)
    
    response.delete_cookie(key="session_id", path="/")
    return {"message": "Logged out"}