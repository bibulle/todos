"""Serveur MCP : expose les modules et tâches à Claude."""

from __future__ import annotations

from typing import Annotated, Literal

import functools

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from pydantic import Field

from . import db

INSTRUCTIONS = """\
Gestionnaire de tâches personnel de Bibulle, organisé par modules (sujets : Électronique,
Bricolage, Home Assistant…).
- Un module se désigne par son nom (casse et accents ignorés) ou son id.
- « J'ai fait / termine la tâche X » → complete_task. « Annule / supprime X » → delete_task.
- Si le module d'une nouvelle tâche est ambigu, demander à l'utilisateur plutôt que deviner.
- Pour retrouver une tâche à partir d'une description, utiliser list_tasks avec query.
- Ne créer un module que si l'utilisateur le demande explicitement.
"""

mcp = MCPServer(name="todos", title="Tâches Bibulle", instructions=INSTRUCTIONS, version="1.0.0")

ModuleRef = Annotated[str, Field(description="Nom du module (ex. « Électronique ») ou son id")]
TaskId = Annotated[int, Field(description="Identifiant numérique de la tâche")]


def friendly(fn):
    """Transforme les erreurs métier en ToolError pour que Claude voie le message."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except (ValueError, LookupError) as e:
            raise ToolError(str(e)) from e
    return wrapper


def _slim_task(t: dict) -> dict:
    out = {k: t[k] for k in ("id", "title", "module_name", "done", "created_at")}
    if t["notes"]:
        out["notes"] = t["notes"]
    if t["due_date"]:
        out["due_date"] = t["due_date"]
    if t["done_at"]:
        out["done_at"] = t["done_at"]
    return out


def _slim_module(m: dict) -> dict:
    keys = ("id", "name", "icon", "description", "archived", "open_count", "done_count")
    return {k: m[k] for k in keys if k in m}


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
@friendly
def list_modules(include_archived: bool = False) -> list[dict]:
    """Liste les modules avec leur nombre de tâches ouvertes et terminées."""
    return [_slim_module(m) for m in db.list_modules(include_archived)]


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
@friendly
def list_tasks(
    module: Annotated[str | None, Field(description="Filtrer sur un module (nom ou id). Vide = tous")] = None,
    status: Literal["open", "done", "all"] = "open",
    query: Annotated[str | None, Field(description="Texte à chercher dans le titre et les notes")] = None,
    limit: Annotated[int, Field(ge=1, le=500)] = 100,
) -> list[dict]:
    """Liste les tâches. Par défaut : les tâches ouvertes de tous les modules."""
    module_id = db.find_module(module)["id"] if module else None
    return [_slim_task(t) for t in db.list_tasks(module_id, status, query, limit)]


@mcp.tool()
@friendly
def add_task(
    module: ModuleRef,
    title: Annotated[str, Field(description="Texte court de la tâche")],
    notes: Annotated[str, Field(description="Détails optionnels (texte libre, Markdown accepté)")] = "",
    due_date: Annotated[str | None, Field(description="Échéance optionnelle, AAAA-MM-JJ")] = None,
) -> dict:
    """Ajoute une tâche dans un module existant."""
    return _slim_task(db.create_task(db.find_module(module)["id"], title, notes, due_date))


@mcp.tool()
@friendly
def update_task(
    task_id: TaskId,
    title: str | None = None,
    notes: Annotated[str | None, Field(description="Remplace les notes existantes")] = None,
    module: Annotated[str | None, Field(description="Déplacer vers ce module (nom ou id)")] = None,
    due_date: Annotated[str | None, Field(description="AAAA-MM-JJ, ou chaîne vide pour retirer l'échéance")] = None,
) -> dict:
    """Modifie une tâche (titre, notes, module, échéance). Seuls les champs fournis changent."""
    fields: dict = {"title": title, "notes": notes}
    if module:
        fields["module_id"] = db.find_module(module)["id"]
    if due_date is not None:
        fields["due_date"] = due_date
    return _slim_task(db.update_task(task_id, **fields))


@mcp.tool(annotations=ToolAnnotations(idempotentHint=True))
@friendly
def complete_task(task_id: TaskId) -> dict:
    """Marque une tâche comme terminée."""
    return _slim_task(db.update_task(task_id, done=True))


@mcp.tool(annotations=ToolAnnotations(idempotentHint=True))
@friendly
def reopen_task(task_id: TaskId) -> dict:
    """Rouvre une tâche terminée."""
    return _slim_task(db.update_task(task_id, done=False))


@mcp.tool(annotations=ToolAnnotations(destructiveHint=True))
@friendly
def delete_task(task_id: TaskId) -> dict:
    """Supprime définitivement une tâche (pour une tâche faite, préférer complete_task)."""
    t = db.delete_task(task_id)
    return {"deleted": True, "task": _slim_task(t)}


@mcp.tool()
@friendly
def create_module(
    name: str,
    description: str = "",
    icon: Annotated[str, Field(description="Un emoji, ex. 🔌")] = "📁",
) -> dict:
    """Crée un nouveau module (sujet). Uniquement sur demande explicite de l'utilisateur."""
    return _slim_module(db.create_module(name, description, icon))


@mcp.tool()
@friendly
def update_module(
    module: ModuleRef,
    name: str | None = None,
    description: str | None = None,
    icon: str | None = None,
    archived: Annotated[bool | None, Field(description="true pour masquer le module, false pour le réafficher")] = None,
) -> dict:
    """Renomme, modifie ou archive un module. Archiver le masque sans perdre ses tâches."""
    m = db.find_module(module)
    return _slim_module(db.update_module(m["id"], name=name, description=description, icon=icon, archived=archived))
