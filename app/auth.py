"""Authentification : mot de passe + cookie signé pour le web, jeton fixe pour le MCP."""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import secrets
import time

from starlette.types import ASGIApp, Receive, Scope, Send

log = logging.getLogger("taches.auth")

APP_PASSWORD = os.environ.get("APP_PASSWORD", "")
MCP_TOKEN = os.environ.get("MCP_TOKEN", "")
SECRET_KEY = os.environ.get("SECRET_KEY", "")
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "true").lower() != "false"

COOKIE_NAME = "taches_session"
SESSION_MAX_AGE = 90 * 24 * 3600  # 90 jours

if not SECRET_KEY:
    SECRET_KEY = secrets.token_hex(32)
    log.warning("SECRET_KEY absent : clé temporaire générée, les sessions seront perdues au redémarrage.")
if not APP_PASSWORD:
    log.warning("APP_PASSWORD absent : la connexion à l'interface web est impossible.")
if not MCP_TOKEN:
    log.warning("MCP_TOKEN absent : l'endpoint MCP refusera toutes les requêtes.")


def _sign(payload: str) -> str:
    return hmac.new(SECRET_KEY.encode(), payload.encode(), hashlib.sha256).hexdigest()


def make_session() -> str:
    exp = str(int(time.time()) + SESSION_MAX_AGE)
    return f"{exp}.{_sign(exp)}"


def check_session(value: str | None) -> bool:
    if not value or "." not in value:
        return False
    exp, sig = value.split(".", 1)
    if not hmac.compare_digest(sig, _sign(exp)):
        return False
    return exp.isdigit() and int(exp) > time.time()


def check_password(password: str) -> bool:
    if not APP_PASSWORD:
        return False
    return hmac.compare_digest(password.encode(), APP_PASSWORD.encode())


class MCPTokenGuard:
    """Middleware ASGI : exige `Authorization: Bearer <MCP_TOKEN>` ou `X-API-Key: <MCP_TOKEN>`."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {k.decode().lower(): v.decode() for k, v in scope.get("headers", [])}
        token = headers.get("x-api-key", "")
        auth = headers.get("authorization", "")
        if not token and auth.lower().startswith("bearer "):
            token = auth[7:].strip()
        if MCP_TOKEN and token and hmac.compare_digest(token.encode(), MCP_TOKEN.encode()):
            await self.app(scope, receive, send)
            return
        body = b'{"error":"unauthorized"}'
        await send({
            "type": "http.response.start",
            "status": 401,
            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
        })
        await send({"type": "http.response.body", "body": body})
