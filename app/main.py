"""Point d'entrée ASGI : API REST + PWA statique + endpoint MCP (/mcp)."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
from pathlib import Path

from mcp.server.transport_security import TransportSecuritySettings
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from . import auth, db
from .mcp_server import mcp

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


# ───────────────────────── Helpers ─────────────────────────

def _err(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


def api(handler):
    """Décorateur : session obligatoire + conversion des erreurs métier en HTTP."""
    async def wrapper(request: Request):
        if not auth.check_session(request.cookies.get(auth.COOKIE_NAME)):
            return _err(401, "Non connecté")
        try:
            return await handler(request)
        except LookupError as e:
            return _err(404, str(e))
        except ValueError as e:
            return _err(400, str(e))
    return wrapper


async def _body(request: Request) -> dict:
    try:
        data = await request.json()
    except json.JSONDecodeError:
        raise ValueError("JSON invalide") from None
    if not isinstance(data, dict):
        raise ValueError("Un objet JSON est attendu")
    return data


def _id(request: Request) -> int:
    return int(request.path_params["id"])


# ───────────────────────── Session ─────────────────────────

async def login(request: Request):
    try:
        data = await _body(request)
    except ValueError as e:
        return _err(400, str(e))
    if not auth.check_password(str(data.get("password", ""))):
        await asyncio.sleep(1)  # freine le brute-force
        return _err(401, "Mot de passe incorrect")
    resp = JSONResponse({"ok": True})
    resp.set_cookie(auth.COOKIE_NAME, auth.make_session(), max_age=auth.SESSION_MAX_AGE,
                    httponly=True, secure=auth.COOKIE_SECURE, samesite="lax")
    return resp


async def logout(request: Request):
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(auth.COOKIE_NAME)
    return resp


@api
async def me(request: Request):
    return JSONResponse({"ok": True})


async def healthz(request: Request):
    return Response("ok")


# ───────────────────────── Modules ─────────────────────────

@api
async def modules_list(request: Request):
    archived = request.query_params.get("archived") in ("1", "true")
    return JSONResponse(db.list_modules(include_archived=archived))


@api
async def modules_create(request: Request):
    d = await _body(request)
    m = db.create_module(d.get("name", ""), d.get("description", ""), d.get("icon", "📁"), d.get("color", "#0f766e"))
    return JSONResponse(m, status_code=201)


@api
async def modules_update(request: Request):
    d = await _body(request)
    allowed = {k: d[k] for k in ("name", "description", "icon", "color", "archived", "position") if k in d}
    return JSONResponse(db.update_module(_id(request), **allowed))


@api
async def modules_delete(request: Request):
    return JSONResponse(db.delete_module(_id(request)))


# ───────────────────────── Tâches ─────────────────────────

@api
async def tasks_list(request: Request):
    q = request.query_params
    module_id = int(q["module_id"]) if q.get("module_id") else None
    return JSONResponse(db.list_tasks(module_id, q.get("status", "open"), q.get("q"), int(q.get("limit", 500))))


@api
async def tasks_create(request: Request):
    d = await _body(request)
    t = db.create_task(int(d.get("module_id") or 0), d.get("title", ""), d.get("notes", ""), d.get("due_date"))
    return JSONResponse(t, status_code=201)


@api
async def tasks_update(request: Request):
    d = await _body(request)
    allowed = {k: d[k] for k in ("title", "notes", "due_date", "module_id", "done") if k in d}
    return JSONResponse(db.update_task(_id(request), **allowed))


@api
async def tasks_delete(request: Request):
    return JSONResponse(db.delete_task(_id(request)))


# ───────────────────────── Application ─────────────────────────

@contextlib.asynccontextmanager
async def lifespan(app):
    db.init()
    async with mcp.session_manager.run():
        yield


web_app = Starlette(
    routes=[
        Route("/healthz", healthz),
        Route("/api/login", login, methods=["POST"]),
        Route("/api/logout", logout, methods=["POST"]),
        Route("/api/me", me),
        Route("/api/modules", modules_list),
        Route("/api/modules", modules_create, methods=["POST"]),
        Route("/api/modules/{id:int}", modules_update, methods=["PATCH"]),
        Route("/api/modules/{id:int}", modules_delete, methods=["DELETE"]),
        Route("/api/tasks", tasks_list),
        Route("/api/tasks", tasks_create, methods=["POST"]),
        Route("/api/tasks/{id:int}", tasks_update, methods=["PATCH"]),
        Route("/api/tasks/{id:int}", tasks_delete, methods=["DELETE"]),
        Mount("/", StaticFiles(directory=STATIC_DIR, html=True)),
    ],
    lifespan=lifespan,
)

# L'auth est faite par MCPTokenGuard ; la protection DNS-rebinding n'a pas de sens derrière Traefik.
mcp_app = auth.MCPTokenGuard(
    mcp.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
        host="0.0.0.0",
    )
)


async def app(scope, receive, send):
    """Aiguillage : /mcp vers le serveur MCP, le reste vers l'appli web (qui gère le lifespan)."""
    if scope["type"] == "http" and scope["path"].rstrip("/") == "/mcp":
        scope = dict(scope, path="/mcp")
        await mcp_app(scope, receive, send)
    else:
        await web_app(scope, receive, send)
