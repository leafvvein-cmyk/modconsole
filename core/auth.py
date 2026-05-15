from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import Header, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from mod.core.config import _read_settings_file
from mod.core.database import UserAccount, session_scope, utc_now


TOKEN_TTL_HOURS = 12


def get_auth_secret() -> str:
    return os.getenv("MOD_AUTH_SECRET") or _read_settings_file().get("auth_secret") or "mod-workflow-dev-secret"


def hash_password(password: str, salt: str | None = None) -> str:
    salt_value = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_value.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256${salt_value}${base64.urlsafe_b64encode(digest).decode('ascii')}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, salt, expected = stored_hash.split("$", 2)
    except ValueError:
        return False
    if algorithm != "pbkdf2_sha256":
        return False
    return hmac.compare_digest(hash_password(password, salt), stored_hash)


def create_token(user: UserAccount) -> str:
    expires_at = int((datetime.now(timezone.utc) + timedelta(hours=TOKEN_TTL_HOURS)).timestamp())
    payload = {
        "sub": str(user.id),
        "username": user.username,
        "role": user.role,
        "exp": expires_at,
    }
    payload_bytes = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    encoded_payload = base64.urlsafe_b64encode(payload_bytes).decode("ascii").rstrip("=")
    signature = _sign(encoded_payload)
    return f"{encoded_payload}.{signature}"


def decode_token(token: str) -> dict[str, Any]:
    payload_part, separator, signature = token.partition(".")
    if not separator or not hmac.compare_digest(_sign(payload_part), signature):
        raise HTTPException(status_code=401, detail={"message": "invalid session token"})
    try:
        padded = payload_part + "=" * (-len(payload_part) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=401, detail={"message": "invalid session token"}) from exc
    if int(payload.get("exp") or 0) < int(datetime.now(timezone.utc).timestamp()):
        raise HTTPException(status_code=401, detail={"message": "session expired"})
    return payload


def authenticate_user(username: str, password: str) -> UserAccount | None:
    with session_scope() as session:
        user = session.execute(select(UserAccount).where(UserAccount.username == username)).scalar_one_or_none()
        if user is None or not user.enabled or not verify_password(password, user.password_hash):
            return None
        user.last_login_at = utc_now()
        session.flush()
        session.expunge(user)
        return user


async def require_user(authorization: str | None = Header(default=None)) -> UserAccount:
    token = _extract_bearer_token(authorization)
    if not token:
        raise HTTPException(status_code=401, detail={"message": "missing session token"})
    payload = decode_token(token)
    with session_scope() as session:
        user = session.get(UserAccount, uuid.UUID(str(payload["sub"])))
        if user is None or not user.enabled:
            raise HTTPException(status_code=401, detail={"message": "invalid session user"})
        session.expunge(user)
        return user


def seed_default_admin(session: Session | None = None) -> None:
    username = os.getenv("MOD_ADMIN_USERNAME", "admin")
    password = os.getenv("MOD_ADMIN_PASSWORD", "admin123456")
    if session is not None:
        _seed_default_admin(session, username, password)
        return
    with session_scope() as session:
        _seed_default_admin(session, username, password)


def user_payload(user: UserAccount) -> dict[str, Any]:
    return {
        "id": str(user.id),
        "username": user.username,
        "display_name": user.display_name,
        "role": user.role,
        "project_codes": user.project_codes,
    }


def _seed_default_admin(session: Session, username: str, password: str) -> None:
    user = session.execute(select(UserAccount).where(UserAccount.username == username)).scalar_one_or_none()
    if user is None:
        session.add(
            UserAccount(
                username=username,
                display_name="系统管理员",
                password_hash=hash_password(password),
                role="admin",
                project_codes=[],
                enabled=True,
            )
        )


def _extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer":
        return None
    return token.strip() or None


def _sign(payload: str) -> str:
    digest = hmac.new(get_auth_secret().encode("utf-8"), payload.encode("ascii"), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
