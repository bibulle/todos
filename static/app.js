// Tâches Bibulle — PWA sans dépendances
const $ = (s, el = document) => el.querySelector(s);

const state = {
  modules: [],          // modules actifs (avec compteurs)
  allModules: [],       // y compris archivés (pour la gestion)
  open: [],             // tâches ouvertes, tous modules
  current: "all",       // "all" ou id de module
  search: "",
  editingTask: null,
  editingModule: null,
};

// ───────────────────────── Utilitaires ─────────────────────────

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") { showLogin(); throw new HttpError(401, "Non connecté"); }
  if (!res.ok) throw new HttpError(res.status, data.error || `Erreur ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg, action) {
  const el = $("#toast");
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement("button");
    b.textContent = action.label;
    b.onclick = () => { el.hidden = true; action.run(); };
    el.append(b);
  }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), action ? 5000 : 2500);
}
const fail = e => { if (e.status !== 401) toast(e.message || "Erreur réseau"); };

const today = () => new Date().toLocaleDateString("sv-SE"); // AAAA-MM-JJ local
function fmtDue(d) {
  if (!d) return "";
  const [y, m, j] = d.split("-");
  return `${j}/${m}${y !== String(new Date().getFullYear()) ? "/" + y.slice(2) : ""}`;
}
function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "";
}
const moduleById = id => state.allModules.find(m => m.id === id);

// ───────────────────────── Chargement ─────────────────────────

async function loadAll() {
  const [mods, all, open] = await Promise.all([
    api("/api/modules"), api("/api/modules?archived=1"), api("/api/tasks?status=open"),
  ]);
  state.modules = mods;
  state.allModules = all;
  state.open = open;
  if (state.current !== "all" && !state.modules.some(m => m.id === state.current)) state.current = "all";
  render();
}

function recount() {
  for (const m of state.modules) m.open_count = state.open.filter(t => t.module_id === m.id).length;
}

// ───────────────────────── Rendu ─────────────────────────

function render() {
  renderChips();
  renderSelects();
  renderOpen();
  if ($("#done-section").open) loadDone();
  else $("#done-list").innerHTML = "";
  const m = state.current === "all" ? null : moduleById(state.current);
  $("#view-title").textContent = state.search ? "Recherche" : m ? `${m.icon} ${m.name}` : "Tâches";
}

function renderChips() {
  const nav = $("#chips");
  const total = state.open.length;
  const chip = (id, label, count) =>
    `<button class="chip" data-id="${id}" aria-pressed="${state.current === id}">${label}<span class="count">${count}</span></button>`;
  nav.innerHTML = chip("all", "Tout", total) +
    state.modules.map(m => chip(m.id, `${esc(m.icon)} ${esc(m.name)}`, m.open_count)).join("");
  nav.hidden = !!state.search;
}

function renderSelects() {
  const opts = state.modules.map(m => `<option value="${m.id}">${esc(m.icon)} ${esc(m.name)}</option>`).join("");
  const sel = $("#add-module");
  sel.innerHTML = opts;
  const preferred = state.current !== "all" ? state.current : store.get("lastModule", state.modules[0]?.id);
  if (state.modules.some(m => m.id === preferred)) sel.value = preferred;
  sel.hidden = state.current !== "all";
  $("#add-form").hidden = state.modules.length === 0;
}

function taskHTML(t) {
  const late = !t.done && t.due_date && t.due_date < today();
  const sub = [];
  if (t.due_date) sub.push(`<span class="due ${late ? "late" : ""}">📅 ${fmtDue(t.due_date)}</span>`);
  if (state.search || (t.done && state.current === "all")) sub.push(`<span>${esc(t.module_icon)} ${esc(t.module_name)}</span>`);
  if (t.notes) sub.push(`<span class="notes">${esc(t.notes.split("\n")[0])}</span>`);
  return `<li class="task ${t.done ? "done" : ""}" data-id="${t.id}">
    <button class="check" aria-label="${t.done ? "Rouvrir" : "Terminer"}"><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg></button>
    <div class="task-body"><div class="task-title">${esc(t.title)}</div>${sub.length ? `<div class="task-sub">${sub.join("")}</div>` : ""}</div>
  </li>`;
}

function renderOpen() {
  const box = $("#open-groups");
  const empty = $("#empty");
  $("#done-section").hidden = !!state.search;

  if (state.search) return renderSearch();

  if (state.modules.length === 0) {
    box.innerHTML = "";
    empty.hidden = false;
    empty.innerHTML = `Aucun module pour l'instant.<br><br><button class="primary" id="empty-new">Créer un module</button>`;
    $("#empty-new").onclick = () => openModule(null);
    return;
  }

  let html = "";
  if (state.current === "all") {
    for (const m of state.modules) {
      const tasks = state.open.filter(t => t.module_id === m.id);
      if (!tasks.length) continue;
      html += `<section class="group"><div class="group-head"><span class="dot" style="background:${esc(m.color)}"></span>${esc(m.icon)} ${esc(m.name)}</div>
        <ul class="task-list">${tasks.map(taskHTML).join("")}</ul></section>`;
    }
  } else {
    const tasks = state.open.filter(t => t.module_id === state.current);
    if (tasks.length) html = `<ul class="task-list">${tasks.map(taskHTML).join("")}</ul>`;
    const m = moduleById(state.current);
    if (m?.description) html = `<p class="meta" style="margin:0 4px 10px">${esc(m.description)}</p>` + html;
  }
  box.innerHTML = html;
  const nothing = !box.querySelector(".task");
  empty.hidden = !nothing;
  if (nothing) empty.textContent = "Rien à faire ici 🎉";
}

let searchSeq = 0;
async function renderSearch() {
  const seq = ++searchSeq;
  const q = state.search;
  try {
    const res = await api(`/api/tasks?status=all&limit=100&q=${encodeURIComponent(q)}`);
    if (seq !== searchSeq) return;
    $("#open-groups").innerHTML = res.length ? `<ul class="task-list">${res.map(taskHTML).join("")}</ul>` : "";
    $("#empty").hidden = !!res.length;
    $("#empty").textContent = "Aucun résultat";
    searchCache = res;
  } catch (e) { fail(e); }
}
let searchCache = [];
let doneCache = [];

async function loadDone() {
  const mod = state.current === "all" ? "" : `&module_id=${state.current}`;
  try {
    doneCache = await api(`/api/tasks?status=done&limit=50${mod}`);
    $("#done-list").innerHTML = doneCache.map(taskHTML).join("");
    $("#done-list").hidden = !doneCache.length;
    $("#done-count").textContent = doneCache.length ? `(${doneCache.length}${doneCache.length === 50 ? "+" : ""})` : "(0)";
  } catch (e) { fail(e); }
}

function findTask(id) {
  return state.open.find(t => t.id === id) || doneCache.find(t => t.id === id) || searchCache.find(t => t.id === id);
}

// ───────────────────────── Actions tâches ─────────────────────────

async function setDone(id, done, li) {
  const t = findTask(id);
  if (!t) return;
  li?.classList.add("leaving");
  try {
    const updated = await api(`/api/tasks/${id}`, { method: "PATCH", body: { done } });
    if (done) state.open = state.open.filter(x => x.id !== id);
    else state.open.push(updated);
    recount();
    render();
    if (done) toast("Tâche terminée", { label: "Annuler", run: () => setDone(id, false) });
  } catch (e) { li?.classList.remove("leaving"); fail(e); }
}

async function addTask(e) {
  e.preventDefault();
  const input = $("#add-title");
  const title = input.value.trim();
  if (!title) return;
  const module_id = state.current !== "all" ? state.current : Number($("#add-module").value);
  store.set("lastModule", module_id);
  input.value = "";
  try {
    const t = await api("/api/tasks", { method: "POST", body: { module_id, title } });
    state.open.push(t);
    recount();
    render();
  } catch (err) { input.value = title; fail(err); }
}

function openTask(id) {
  const t = findTask(id);
  if (!t) return;
  state.editingTask = t;
  const f = $("#task-form");
  f.title.value = t.title;
  f.notes.value = t.notes || "";
  f.due_date.value = t.due_date || "";
  f.module_id.innerHTML = state.allModules
    .filter(m => !m.archived || m.id === t.module_id)
    .map(m => `<option value="${m.id}">${esc(m.icon)} ${esc(m.name)}</option>`).join("");
  f.module_id.value = t.module_id;
  $("#task-toggle").textContent = t.done ? "Rouvrir" : "Terminer";
  $("#task-meta").textContent = `Créée le ${fmtDate(t.created_at)}` + (t.done_at ? ` · terminée le ${fmtDate(t.done_at)}` : "");
  $("#task-dialog").showModal();
}

async function saveTask(e) {
  e.preventDefault();
  const t = state.editingTask, f = $("#task-form");
  try {
    await api(`/api/tasks/${t.id}`, { method: "PATCH", body: {
      title: f.title.value, notes: f.notes.value, due_date: f.due_date.value || "", module_id: Number(f.module_id.value),
    } });
    $("#task-dialog").close();
    await loadAll();
  } catch (err) { fail(err); }
}

async function toggleEditing() {
  const t = state.editingTask;
  $("#task-dialog").close();
  await setDone(t.id, !t.done);
}

async function deleteTask() {
  const t = state.editingTask;
  if (!confirm(`Supprimer définitivement « ${t.title} » ?`)) return;
  try {
    await api(`/api/tasks/${t.id}`, { method: "DELETE" });
    $("#task-dialog").close();
    await loadAll();
    toast("Tâche supprimée");
  } catch (err) { fail(err); }
}

// ───────────────────────── Modules ─────────────────────────

function renderModulesList() {
  $("#modules-list").innerHTML = state.allModules.map(m => `
    <li data-id="${m.id}" class="${m.archived ? "archived" : ""}">
      <span class="icon">${esc(m.icon)}</span>
      <div class="info"><div>${esc(m.name)}</div>${m.description ? `<div class="desc">${esc(m.description)}</div>` : ""}</div>
      ${m.archived ? `<span class="badge">archivé</span>` : `<span class="badge">${m.open_count}</span>`}
    </li>`).join("") || `<li class="desc">Aucun module</li>`;
}

function openModule(m) {
  state.editingModule = m;
  const f = $("#module-form");
  f.name.value = m?.name || "";
  f.icon.value = m?.icon || "📁";
  f.description.value = m?.description || "";
  f.color.value = m?.color || "#0f766e";
  $("#module-dialog-title").textContent = m ? "Modifier le module" : "Nouveau module";
  $("#module-delete").hidden = !m;
  $("#module-archive").hidden = !m;
  if (m) $("#module-archive").textContent = m.archived ? "Désarchiver" : "Archiver";
  $("#module-dialog").showModal();
}

async function saveModule(e) {
  e.preventDefault();
  const f = $("#module-form");
  const body = { name: f.name.value, icon: f.icon.value, description: f.description.value, color: f.color.value };
  try {
    const m = state.editingModule
      ? await api(`/api/modules/${state.editingModule.id}`, { method: "PATCH", body })
      : await api("/api/modules", { method: "POST", body });
    $("#module-dialog").close();
    await loadAll();
    renderModulesList();
    if (!state.editingModule) { state.current = m.id; render(); }
  } catch (err) { fail(err); }
}

async function archiveModule() {
  const m = state.editingModule;
  try {
    await api(`/api/modules/${m.id}`, { method: "PATCH", body: { archived: !m.archived } });
    $("#module-dialog").close();
    await loadAll();
    renderModulesList();
  } catch (err) { fail(err); }
}

async function deleteModule() {
  const m = state.editingModule;
  const n = (m.open_count || 0) + (m.done_count || 0);
  if (!confirm(`Supprimer « ${m.name} » et ses ${n} tâche(s) ? C'est définitif.\n(Pour simplement le masquer, utilisez « Archiver ».)`)) return;
  try {
    await api(`/api/modules/${m.id}`, { method: "DELETE" });
    $("#module-dialog").close();
    await loadAll();
    renderModulesList();
  } catch (err) { fail(err); }
}

// ───────────────────────── Session ─────────────────────────

function showLogin() {
  $("#app").hidden = true;
  $("#login").hidden = false;
  document.querySelectorAll("dialog[open]").forEach(d => d.close());
  $("#login-password").focus();
}

async function login(e) {
  e.preventDefault();
  const err = $("#login-error");
  err.hidden = true;
  try {
    await api("/api/login", { method: "POST", body: { password: $("#login-password").value } });
    $("#login-password").value = "";
    await start();
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
}

async function start() {
  $("#login").hidden = true;
  $("#app").hidden = false;
  await loadAll();
}

// ───────────────────────── Évènements ─────────────────────────

$("#login-form").addEventListener("submit", login);
$("#add-form").addEventListener("submit", addTask);
$("#task-form").addEventListener("submit", saveTask);
$("#task-toggle").addEventListener("click", toggleEditing);
$("#task-delete").addEventListener("click", deleteTask);
$("#module-form").addEventListener("submit", saveModule);
$("#module-archive").addEventListener("click", archiveModule);
$("#module-delete").addEventListener("click", deleteModule);
$("#module-new").addEventListener("click", () => openModule(null));
$("#add-module").addEventListener("change", e => store.set("lastModule", Number(e.target.value)));

$("#chips").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (!b) return;
  state.current = b.dataset.id === "all" ? "all" : Number(b.dataset.id);
  render();
  b.scrollIntoView({ inline: "nearest", block: "nearest" });
});

document.addEventListener("click", e => {
  if (e.target.closest("[data-close]")) e.target.closest("dialog").close();
  const li = e.target.closest(".task");
  if (!li) return;
  const id = Number(li.dataset.id);
  if (e.target.closest(".check")) {
    const t = findTask(id);
    if (t) setDone(id, !t.done, li);
  } else openTask(id);
});

// Ferme une feuille en cliquant sur le fond
document.querySelectorAll("dialog").forEach(d =>
  d.addEventListener("click", e => { if (e.target === d) d.close(); }));

$("#done-section").addEventListener("toggle", e => { if (e.target.open) loadDone(); });

$("#btn-modules").addEventListener("click", () => { renderModulesList(); $("#modules-dialog").showModal(); });
$("#modules-list").addEventListener("click", e => {
  const li = e.target.closest("li[data-id]");
  if (li) openModule(moduleById(Number(li.dataset.id)));
});
$("#logout").addEventListener("click", async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); showLogin(); });

$("#btn-search").addEventListener("click", () => {
  const bar = $("#search-bar");
  bar.hidden = !bar.hidden;
  if (bar.hidden) { state.search = ""; $("#search-input").value = ""; render(); }
  else $("#search-input").focus();
});
let searchTimer;
$("#search-input").addEventListener("input", e => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.search = e.target.value.trim(); render(); }, 250);
});

// Rafraîchit quand on revient sur l'appli (ex. tâche ajoutée par Claude entre-temps)
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !$("#app").hidden && !document.querySelector("dialog[open]")) loadAll().catch(fail);
});

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

api("/api/me").then(start).catch(e => { if (e.status !== 401) { showLogin(); toast(e.message); } });
