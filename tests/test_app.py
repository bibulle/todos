import json
import os
import tempfile

os.environ["DB_PATH"] = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["APP_PASSWORD"] = "pw"
os.environ["MCP_TOKEN"] = "tok"
os.environ["SECRET_KEY"] = "secret"
os.environ["COOKIE_SECURE"] = "false"

import pytest  # noqa: E402
from starlette.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

MCP_HEADERS = {
    "Authorization": "Bearer tok",
    "Accept": "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-06-18",
}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def rpc(client, method, params=None, headers=MCP_HEADERS):
    body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
    return client.post("/mcp", json=body, headers=headers)


def call(client, tool, **args):
    r = rpc(client, "tools/call", {"name": tool, "arguments": args})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def test_health(client):
    assert client.get("/healthz").text == "ok"


def test_web_requires_login(client):
    assert client.get("/api/tasks").status_code == 401
    assert client.post("/api/login", json={"password": "bad"}).status_code == 401


def test_web_crud(client):
    assert client.post("/api/login", json={"password": "pw"}).status_code == 200
    m = client.post("/api/modules", json={"name": "Électronique", "icon": "🔌"}).json()
    assert client.post("/api/modules", json={"name": "electronique"}).status_code == 400  # doublon
    t = client.post("/api/tasks", json={"module_id": m["id"], "title": "Mesurer les câbles"}).json()
    assert t["module_name"] == "Électronique" and not t["done"]
    t = client.patch(f"/api/tasks/{t['id']}", json={"done": True}).json()
    assert t["done"] and t["done_at"]
    assert client.get("/api/tasks?status=open").json() == []
    assert len(client.get("/api/tasks?status=done").json()) == 1
    assert client.patch(f"/api/tasks/{t['id']}", json={"due_date": "pas-une-date"}).status_code == 400
    assert client.delete("/api/tasks/9999").status_code == 404


def test_static(client):
    r = client.get("/")
    assert r.status_code == 200 and "<title>Tâches</title>" in r.text
    assert client.get("/manifest.webmanifest").status_code == 200


def test_mcp_requires_token(client):
    assert rpc(client, "tools/list", headers={**MCP_HEADERS, "Authorization": "Bearer nope"}).status_code == 401
    assert rpc(client, "tools/list", headers={**MCP_HEADERS, "Authorization": ""}).status_code == 401
    r = rpc(client, "tools/list", headers={**MCP_HEADERS, "Authorization": "", "X-API-Key": "tok"})
    assert r.status_code == 200


def test_mcp_flow(client):
    r = rpc(client, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                   "clientInfo": {"name": "pytest", "version": "1"}})
    assert r.json()["result"]["serverInfo"]["name"] == "todos"
    names = {t["name"] for t in rpc(client, "tools/list").json()["result"]["tools"]}
    assert {"list_tasks", "add_task", "complete_task", "delete_task", "create_module"} <= names

    call(client, "create_module", name="Bricolage", icon="🔨")
    res = call(client, "add_task", module="bricolage", title="Finir la cabane", notes="barrière d'abord")
    assert not res["isError"]
    task = json.loads(res["content"][0]["text"])
    assert task["module_name"] == "Bricolage"

    found = call(client, "list_tasks", query="cabane")["structuredContent"]["result"]
    assert [t["id"] for t in found] == [task["id"]]

    done = json.loads(call(client, "complete_task", task_id=task["id"])["content"][0]["text"])
    assert done["done"] is True

    err = call(client, "add_task", module="Cuisine", title="x")
    assert err["isError"] and "Modules existants" in err["content"][0]["text"]

    call(client, "update_module", module="Bricolage", archived=True)
    mods = call(client, "list_modules")["structuredContent"]["result"]
    assert "Bricolage" not in [m["name"] for m in mods]
