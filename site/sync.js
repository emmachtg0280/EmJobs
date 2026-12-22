"use strict";
// Optional private sync of the Tracker tab. Without signing in, nothing here runs and the tracker stays
// in this browser. Signing in uses a one-time link sent by e-mail (no password). Rows are stored in a
// private Supabase table protected by row-level security; this file only ever talks to that one host.
// The publishable key below is public by design: it grants nothing without a signed-in session.
(() => {
  const API = "https://teeloxpgmhetpeeodfpk.supabase.co";
  const KEY = "sb_publishable_wXhFuSc_-ncbAYXYpjaiqw_YpyGy-zR";
  const AUTH_KEY = "emjobs.auth.v1";
  const PAGE = 1000, CHUNK = 200;

  // ── Pure merge (no DOM, no network): last edit wins, per row; deletions are kept as tombstones ──
  const stamp = value => Number(value) > 0 ? Math.floor(Number(value)) : 0;
  function mergeRows(localRows, localDeleted, remote) {
    const best = new Map();
    const consider = (id, candidate) => {
      const current = best.get(id);
      if (!current || candidate.u > current.u || (candidate.u === current.u && current.local && !candidate.local)) best.set(id, candidate);
    };
    for (const row of localRows) consider(row.id, {u: stamp(row.u), row, local: true});
    for (const [id, time] of Object.entries(localDeleted)) consider(id, {u: stamp(time), gone: true, local: true});
    for (const item of remote) {
      const data = item && item.data && typeof item.data === "object" ? item.data : {};
      if (typeof item.id !== "string") continue;
      if (data.deleted) consider(item.id, {u: stamp(data.u), gone: true, local: false});
      else consider(item.id, {u: stamp(data.u), row: {...data, id: item.id}, local: false});
    }
    const localIds = new Set(localRows.map(row => row.id));
    const rows = [], deleted = {}, push = [];
    const fresh = [];
    for (const [id, win] of best) {
      if (win.gone) deleted[id] = win.u;
      else if (!localIds.has(id)) fresh.push(win);
      if (win.local) push.push({id, data: win.gone ? {deleted: true, u: win.u} : win.row});
    }
    fresh.sort((a, b) => b.u - a.u);
    rows.push(...fresh.map(win => win.row));
    for (const row of localRows) {
      const win = best.get(row.id);
      if (win && !win.gone) rows.push(win.row);
    }
    return {rows, deleted, push};
  }

  if (typeof module === "object" && module.exports) { module.exports = {mergeRows}; return; }

  // ── Session (tokens stay in this browser's localStorage) ──
  const byId = id => document.getElementById(id);
  let session = null, busy = false, again = false, timer = 0, lastRun = 0;
  const tracker = globalThis.emjobsTracker;
  if (!tracker || !byId("tracker-sync")) return;

  function readSession() {
    try { const data = JSON.parse(localStorage.getItem(AUTH_KEY) || "null"); return data && data.access && data.refresh ? data : null; } catch { return null; }
  }
  function writeSession(next) {
    session = next;
    try { if (next) localStorage.setItem(AUTH_KEY, JSON.stringify(next)); else localStorage.removeItem(AUTH_KEY); } catch { /* storage blocked */ }
  }
  function adopt(params) {
    const access = params.get("access_token"), refresh = params.get("refresh_token");
    if (!access || !refresh) return false;
    writeSession({access, refresh, expires: Date.now() + (Number(params.get("expires_in")) || 3600) * 1000});
    return true;
  }
  async function call(path, options = {}, token) {
    const headers = {apikey: KEY, "Content-Type": "application/json", ...(options.headers || {})};
    if (token) headers.Authorization = "Bearer " + token;
    const response = await fetch(API + path, {...options, headers});
    if (!response.ok) { const error = new Error("http " + response.status); error.status = response.status; throw error; }
    return response.status === 204 ? null : response.json().catch(() => null);
  }
  async function accessToken() {
    if (!session) return null;
    if (session.expires - Date.now() > 60000) return session.access;
    try {
      const data = await call("/auth/v1/token?grant_type=refresh_token", {method: "POST", body: JSON.stringify({refresh_token: session.refresh})});
      writeSession({access: data.access_token, refresh: data.refresh_token, expires: Date.now() + (Number(data.expires_in) || 3600) * 1000});
      return session.access;
    } catch (error) {
      if (error.status === 400 || error.status === 401) { writeSession(null); render("Session expirée : reconnecte-toi."); }
      throw error;
    }
  }

  // ── Table access ──
  async function pull(token) {
    const out = [];
    for (let offset = 0; offset < 10000; offset += PAGE) {
      const page = await call(`/rest/v1/tracker_rows?select=id,data&order=id&limit=${PAGE}&offset=${offset}`, {}, token);
      if (!Array.isArray(page)) throw new Error("bad answer");
      out.push(...page);
      if (page.length < PAGE) break;
    }
    return out;
  }
  async function push(token, items) {
    for (let i = 0; i < items.length; i += CHUNK) {
      const body = items.slice(i, i + CHUNK).map(item => ({id: item.id, data: item.data, updated_at: new Date().toISOString()}));
      await call("/rest/v1/tracker_rows?on_conflict=id", {method: "POST", headers: {Prefer: "resolution=merge-duplicates,return=minimal"}, body: JSON.stringify(body)}, token);
    }
  }
  async function sync() {
    if (!session) return;
    if (busy) { again = true; return; }
    busy = true; lastRun = Date.now();
    render("Synchronisation…");
    try {
      const token = await accessToken();
      const remote = await pull(token);
      const local = tracker.snapshot();
      const merged = mergeRows(local.rows, local.deleted, remote);
      const same = JSON.stringify(merged.rows) === JSON.stringify(local.rows)
        && JSON.stringify(merged.deleted) === JSON.stringify(local.deleted);
      if (!same) tracker.replace(merged.rows, merged.deleted);
      await push(token, merged.push);
      render("Synchronisé à " + new Date().toLocaleTimeString("fr-FR", {hour: "2-digit", minute: "2-digit"}) + ".");
    } catch (error) {
      if (session) render("Synchronisation impossible pour l’instant (" + (error.status || "réseau") + "). Tes lignes restent enregistrées ici.");
    } finally {
      busy = false;
      if (again) { again = false; schedule(); }
    }
  }
  function schedule() {
    clearTimeout(timer);
    if (session) timer = setTimeout(sync, 2000);
  }

  // ── Interface ──
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name === "class") node.className = value;
      else if (name === "text") node.textContent = value;
      else if (value === true) node.setAttribute(name, "");
      else if (value !== false && value !== null && value !== undefined) node.setAttribute(name, value);
    }
    node.append(...children);
    return node;
  }
  function render(message) {
    const box = byId("tracker-sync");
    if (session) {
      const now = el("button", {type: "button", class: "secondary-action", text: "Synchroniser maintenant"});
      now.addEventListener("click", sync);
      const out = el("button", {type: "button", class: "secondary-action", text: "Se déconnecter"});
      out.addEventListener("click", () => { writeSession(null); render("Déconnecté. Tes lignes restent dans ce navigateur."); });
      box.replaceChildren(el("p", {class: "tracker-sync-status", role: "status", text: message || "Connecté : tes lignes se synchronisent entre tes appareils."}), now, out);
      return;
    }
    const input = el("input", {type: "email", id: "sync-email", placeholder: "ton adresse e-mail", autocomplete: "email", required: true, "aria-label": "Adresse e-mail"});
    const send = el("button", {type: "submit", class: "secondary-action", text: "Recevoir un lien de connexion"});
    const form = el("form", {class: "tracker-sync-form"}, input, send);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const email = input.value.trim();
      if (!email) return;
      send.disabled = true;
      try {
        const redirect = encodeURIComponent(location.origin + location.pathname);
        await call("/auth/v1/otp?redirect_to=" + redirect, {method: "POST", body: JSON.stringify({email, create_user: false})});
        render("Si cette adresse est autorisée, un lien de connexion vient d’être envoyé. Ouvre-le sur cet appareil.");
      } catch (error) {
        send.disabled = false;
        render(error.status === 429 ? "Trop de demandes : réessaie dans une minute." : "Impossible d’envoyer le lien pour l’instant.");
      }
    });
    box.replaceChildren(el("p", {class: "tracker-sync-status", role: "status",
      text: message || "Facultatif : connecte-toi pour retrouver ton tracker sur tes autres appareils. Sans connexion, rien ne quitte ce navigateur."}), form);
  }

  function init() {
    let notice = "";
    if (location.hash.includes("access_token=") || location.hash.includes("error_description=")) {
      const params = new URLSearchParams(location.hash.slice(1));
      if (adopt(params)) notice = "Connecté.";
      else if (params.get("error_description")) notice = "Lien invalide ou expiré : demande-en un nouveau.";
      try { history.replaceState(null, "", location.pathname + location.search); } catch { /* preview sandboxes */ }
      location.hash = "#tracker";
    } else session = readSession();
    render(notice);
    tracker.onChange(schedule);
    if (session) sync();
    document.addEventListener("visibilitychange", () => { if (!document.hidden && session && Date.now() - lastRun > 30000) sync(); });
  }
  init();
})();
