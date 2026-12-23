"use strict";
// "Tracker" tab: a private application sheet. Rows live in this browser (localStorage); this file never
// touches the network. The optional private sync lives in sync.js and only uses the hooks exported below.
// CSV export / import moves the sheet to Excel or Google Sheets.
(() => {
  const STORE_KEY = "emjobs.tracker.v1";
  const DELETED_KEY = STORE_KEY + ".deleted";
  const MAX_ROWS = 2000;
  const OPTIONS = {
    lead: ["", "Warm", "Cold"],
    track: ["", "Product", "Data", "Design", "Growth", "Strategy", "Unknown"],
    outcome: ["", "Offer Accepted", "Offer Received", "Offer Declined", "Rejected", "Withdrawn", "Superseded", "No Response"],
    stage: ["", "Applied", "Recruiter Screen", "Interview", "Case / Test", "Final Round", "Offer"],
    outreach: ["", "Contact à identifier", "Message à envoyer", "Message envoyé", "Réponse reçue", "Échange organisé"],
    unit: ["", "€/mois", "€/an", "£/mois", "£/an", "$/an"],
  };
  // Same columns, same order as the reference job-search sheet; Domain, Pay Unit, Link and Notes are added.
  const COLUMNS = [
    {key: "company", label: "Company", type: "text", cls: "c-company"},
    {key: "role", label: "Role", type: "text", cls: "c-role"},
    {key: "city", label: "City", type: "text", cls: "c-medium"},
    {key: "lead", label: "Lead Type", type: "select", options: OPTIONS.lead, cls: "c-short"},
    {key: "source", label: "Source", type: "text", list: "tracker-sources", cls: "c-medium"},
    {key: "track", label: "Track", type: "select", options: OPTIONS.track, cls: "c-medium"},
    {key: "domain", label: "Domain", type: "text", list: "tracker-domains", cls: "c-medium"},
    {key: "applied", label: "Applied / First Contact", type: "date", cls: "c-date"},
    {key: "outcomeDate", label: "Outcome Date", type: "date", cls: "c-date"},
    {key: "outcome", label: "Outcome", type: "select", options: OPTIONS.outcome, cls: "c-medium"},
    {key: "stage", label: "Furthest Stage", type: "select", options: OPTIONS.stage, cls: "c-medium"},
    {key: "daysToOutcome", label: "Days to Outcome", type: "calc", cls: "c-num"},
    {key: "daysOpen", label: "Days Open (no response)", type: "calc", cls: "c-num"},
    {key: "payLow", label: "Pay Low", type: "number", cls: "c-num"},
    {key: "payHigh", label: "Pay High", type: "number", cls: "c-num"},
    {key: "payMid", label: "Pay Midpoint", type: "calc", cls: "c-num"},
    {key: "unit", label: "Pay Unit", type: "select", options: OPTIONS.unit, cls: "c-short"},
    {key: "url", label: "Link", type: "url", cls: "c-medium"},
    {key: "contact", label: "Contact", type: "text", cls: "c-medium"},
    {key: "outreach", label: "Suivi contact", type: "select", options: OPTIONS.outreach, cls: "c-role"},
    {key: "notes", label: "Notes", type: "text", cls: "c-role"},
  ];
  const STORED = COLUMNS.filter(column => column.type !== "calc");

  // ── Pure logic (no DOM): also exported for tests ───────────────────────────
  const normalize = value => String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const clean = (value, max = 500) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);

  function parseDay(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
    if (!match) return null;
    const [year, month, day] = match.slice(1).map(Number);
    const time = Date.UTC(year, month - 1, day), check = new Date(time);
    return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
      ? time / 86400000 : null;
  }
  const todayDay = (now = new Date()) => Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
  const isoDay = (now = new Date()) => now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0")
    + "-" + String(now.getDate()).padStart(2, "0");
  const num = value => value === "" || value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value);

  function validValue(column, value) {
    const text = clean(value, column.key === "notes" ? 1000 : 300);
    if (column.type === "select") return column.options.includes(text) ? text : "";
    if (column.type === "date") return parseDay(text) === null ? "" : text;
    if (column.type === "number") return num(text) !== null && Number(text) >= 0 ? text : "";
    if (column.type === "url") return /^https:\/\/[^\s]+$/.test(text) ? text : "";
    return text;
  }
  function makeId() {
    return globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function blankRow(values = {}) {
    const row = {id: makeId()};
    for (const column of STORED) row[column.key] = validValue(column, values[column.key]);
    row.u = Number(values.u) > 0 ? Math.floor(Number(values.u)) : Date.now(); // last edit (ms), used by the sync merge
    return row;
  }

  function derived(row, today) {
    const applied = parseDay(row.applied), done = parseDay(row.outcomeDate);
    const low = num(row.payLow), high = num(row.payHigh);
    return {
      daysToOutcome: applied !== null && done !== null && done >= applied ? done - applied : null,
      daysOpen: applied !== null && done === null && (row.outcome === "" || row.outcome === "No Response")
        && today !== null && today >= applied ? today - applied : null,
      payMid: low !== null && high !== null ? (low + high) / 2 : low !== null ? low : high,
    };
  }

  const isOffer = row => row.outcome.startsWith("Offer");
  // Ligne créée pour un message à un contact, sans candidature : elle ne compte pas dans la synthèse.
  const isProspect = row => Boolean(row.outreach && !row.applied && !row.outcome && !row.stage);
  const mean = list => list.length ? Math.round(list.reduce((sum, value) => sum + value, 0) / list.length) : null;
  function tally(list) {
    const opportunities = list.length;
    const engaged = list.filter(row => row.stage && row.stage !== "Applied").length;
    const offers = list.filter(isOffer).length;
    const rejected = list.filter(row => row.outcome === "Rejected").length;
    const withdrawn = list.filter(row => row.outcome === "Withdrawn").length;
    return {opportunities, engaged, rate: opportunities ? Math.round(100 * engaged / opportunities) : null,
      offers, rejected, withdrawn, other: opportunities - offers - rejected - withdrawn};
  }
  function summarize(rows, today, unit) {
    const items = rows.filter(row => row.company && !isProspect(row)).map(row => ({...row, ...derived(row, today)}));
    const group = keyOf => {
      const groups = new Map();
      for (const item of items) {
        const key = keyOf(item) || "Unknown";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
      }
      return [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "fr")).map(([label, list]) => ({
        label, ...tally(list),
        pay: mean(list.filter(item => item.unit === unit && item.payMid !== null).map(item => item.payMid)),
        daysToRejection: mean(list.filter(item => item.outcome === "Rejected" && item.daysToOutcome !== null).map(item => item.daysToOutcome)),
      }));
    };
    const rejections = items.filter(item => item.outcome === "Rejected" && item.daysToOutcome !== null).map(item => item.daysToOutcome);
    const offerDays = items.filter(item => isOffer(item) && item.daysToOutcome !== null).map(item => item.daysToOutcome);
    return {
      leads: ["Warm", "Cold"].map(label => ({label, ...tally(items.filter(item => item.lead === label))})),
      total: {label: "Total", ...tally(items)},
      tracks: group(item => item.track), domains: group(item => item.domain),
      timing: {avgOffer: mean(offerDays), avgRejection: mean(rejections),
        fastest: rejections.length ? Math.min(...rejections) : null, slowest: rejections.length ? Math.max(...rejections) : null,
        within7: rejections.filter(days => days <= 7).length, after30: rejections.filter(days => days >= 30).length},
    };
  }
  function mainUnit(rows) {
    const counts = new Map();
    for (const row of rows) {
      if (row.unit && (num(row.payLow) !== null || num(row.payHigh) !== null)) counts.set(row.unit, (counts.get(row.unit) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || "€/mois";
  }

  // CSV ---------------------------------------------------------------------
  function parseCSV(text, delimiter) {
    const rows = []; let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === delimiter) { row.push(cell); cell = ""; }
      else if (char === "\n" || char === "\r") {
        if (char === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += char;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(line => line.some(value => value.trim() !== ""));
  }
  function detectDelimiter(text) {
    const first = text.split(/\r?\n/, 1)[0] || "";
    return [";", "\t", ","].map(char => [char, first.split(char).length]).sort((a, b) => b[1] - a[1])[0][0];
  }
  function csvCell(value) {
    let text = String(value ?? "");
    if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+([.,]\d+)?$/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function toCSV(rows, today) {
    const lines = [COLUMNS.map(column => csvCell(column.label)).join(";")];
    for (const row of rows) {
      const extra = derived(row, today);
      lines.push(COLUMNS.map(column => csvCell(column.type === "calc" ? (extra[column.key] ?? "") : row[column.key])).join(";"));
    }
    return "\ufeff" + lines.join("\r\n") + "\r\n";
  }
  // ── Export Excel (.xlsx) : vraies dates, vrais nombres, filtres et en-tête figé, sans bibliothèque ──
  const CRC_TABLE = (() => { const table = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
  const crc32 = bytes => { let crc = 0xFFFFFFFF; for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8); return (crc ^ 0xFFFFFFFF) >>> 0; };
  function zipStore(files) {
    const encoder = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    const u16 = value => [value & 255, (value >>> 8) & 255], u32 = value => [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255];
    for (const file of files) {
      const name = encoder.encode(file.name), data = encoder.encode(file.text), crc = crc32(data);
      const head = [0x50, 0x4B, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
      parts.push(Uint8Array.from(head), name, data);
      central.push(Uint8Array.from([0x50, 0x4B, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc),
        ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
      offset += head.length + name.length + data.length;
    }
    const size = central.reduce((sum, part) => sum + part.length, 0);
    const end = Uint8Array.from([0x50, 0x4B, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(size), ...u32(offset), ...u16(0)]);
    const all = [...parts, ...central, end], out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
    let position = 0; for (const part of all) { out.set(part, position); position += part.length; }
    return out;
  }
  const xmlText = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const columnName = index => String.fromCharCode(65 + index);
  function toXLSX(rows, today) {
    const header = COLUMNS.map((column, i) => `<c r="${columnName(i)}1" s="1" t="inlineStr"><is><t>${xmlText(column.label)}</t></is></c>`).join("");
    const body = rows.map((row, r) => {
      const extra = derived(row, today);
      const cells = COLUMNS.map((column, i) => {
        const ref = columnName(i) + (r + 2), value = column.type === "calc" ? extra[column.key] : row[column.key];
        if (value === null || value === undefined || value === "") return "";
        if (column.type === "date") { const day = parseDay(value); return day === null ? "" : `<c r="${ref}" s="2"><v>${day + 25569}</v></c>`; }
        if (column.type === "number" || column.type === "calc") return Number.isFinite(Number(value)) ? `<c r="${ref}"><v>${Number(value)}</v></c>` : "";
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
      }).join("");
      return `<row r="${r + 2}">${cells}</row>`;
    }).join("");
    const last = columnName(COLUMNS.length - 1) + (rows.length + 1);
    const widths = COLUMNS.map((column, i) => `<col min="${i + 1}" max="${i + 1}" width="${column.type === "text" || column.type === "url" ? 28 : 16}" customWidth="1"/>`).join("");
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    return zipStore([
      {name: "[Content_Types].xml", text: head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'},
      {name: "_rels/.rels", text: head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
      {name: "xl/workbook.xml", text: head + `<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Tracker" sheetId="1" r:id="rId1"/></sheets></workbook>`},
      {name: "xl/_rels/workbook.xml.rels", text: head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'},
      {name: "xl/styles.xml", text: head + `<styleSheet ${ns}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`},
      {name: "xl/worksheets/sheet1.xml", text: head + `<worksheet ${ns}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData><row r="1">${header}</row>${body}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`},
    ]);
  }

  function toIsoDate(text) {
    const value = clean(text, 40);
    const french = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
    const iso = french ? `${french[3]}-${french[2].padStart(2, "0")}-${french[1].padStart(2, "0")}` : value.slice(0, 10);
    return parseDay(iso) === null ? "" : iso;
  }
  function rowsFromCSV(text) {
    const source = text.replace(/^\ufeff/, "");
    const table = parseCSV(source, detectDelimiter(source));
    if (table.length < 2) return [];
    const byName = new Map();
    for (const column of STORED) { byName.set(normalize(column.label), column); byName.set(normalize(column.key), column); }
    const columns = table[0].map(name => byName.get(normalize(name)) || null);
    if (!columns.some(Boolean)) return [];
    return table.slice(1, MAX_ROWS + 1).map(line => {
      const values = {};
      columns.forEach((column, index) => {
        if (!column) return;
        let value = line[index] ?? "";
        if (column.type === "date") value = toIsoDate(value);
        else if (column.type === "number") value = String(value).replace(/[\s\u00a0€£$]/g, "").replace(",", ".");
        else if (column.type === "select") value = column.options.find(option => normalize(option) === normalize(value)) || "";
        values[column.key] = value;
      });
      return blankRow(values);
    }).filter(row => row.company || row.role);
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {toXLSX, COLUMNS, OPTIONS, parseDay, derived, summarize, mainUnit, toCSV, rowsFromCSV, blankRow, parseCSV, detectDelimiter};
    return;
  }

  // ── Interface ──────────────────────────────────────────────────────────────
  const byId = id => document.getElementById(id);
  const nf = new Intl.NumberFormat("fr-FR");
  let rows = [], sort = {key: "", dir: 1}, query = "", tab = "detail", unit = "", lastDeleted = null, saveTimer = 0;
  let storageOk = true, deleted = {};
  const listeners = [];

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
  function say(text, undo = false) {
    const box = byId("tracker-message");
    box.replaceChildren(text);
    if (undo) {
      const button = el("button", {type: "button", class: "tracker-undo", text: "Annuler"});
      button.addEventListener("click", () => {
        if (!lastDeleted) return;
        rows.splice(Math.min(lastDeleted.index, rows.length), 0, lastDeleted.row);
        const back = lastDeleted.row; delete deleted[back.id]; back.u = Date.now();
        lastDeleted = null; box.replaceChildren(); changed(true);
      });
      box.append(" ", button);
    }
  }

  function load() {
    try {
      const data = JSON.parse(localStorage.getItem(STORE_KEY) || "[]");
      if (Array.isArray(data)) rows = data.slice(0, MAX_ROWS).filter(item => item && typeof item === "object").map(blankRowKeepId);
    } catch { /* unreadable storage: start empty */ }
    try { deleted = cleanDeleted(JSON.parse(localStorage.getItem(DELETED_KEY) || "{}")); } catch { deleted = {}; }
    try { localStorage.setItem(STORE_KEY + ".check", "1"); localStorage.removeItem(STORE_KEY + ".check"); } catch { storageOk = false; }
  }
  function blankRowKeepId(item) {
    const old = /^Contact : (.+)$/.exec(String(item.notes || "").trim()); // ancien format : le contact était dans les notes
    const row = blankRow(old && !item.contact ? {...item, contact: old[1], notes: ""} : item);
    if (item.outreach === undefined && !row.outcome) row.outreach = "Contact à identifier"; // candidature en cours
    if (typeof item.id === "string" && /^[\w-]{1,64}$/.test(item.id)) row.id = item.id;
    row.u = Number(item.u) > 0 ? Math.floor(Number(item.u)) : 0; // rows from before sync have no edit time: any synced copy wins
    return row;
  }
  function cleanDeleted(data) {
    const out = {};
    if (data && typeof data === "object") {
      for (const [id, time] of Object.entries(data).slice(0, 5000)) if (/^[\w-]{1,64}$/.test(id) && Number(time) > 0) out[id] = Math.floor(Number(time));
    }
    return out;
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      persist();
      byId("tracker-storage").hidden = storageOk;
      for (const listener of listeners) listener();
    }, 250);
  }
  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(rows)); localStorage.setItem(DELETED_KEY, JSON.stringify(deleted)); } catch { storageOk = false; }
  }

  function cellValue(row, column, today) {
    if (column.type === "calc") {
      const value = derived(row, today)[column.key];
      return value === null ? "" : column.key === "payMid" ? nf.format(Math.round(value)) : String(value);
    }
    return row[column.key];
  }
  function sortValue(row, column, today) {
    if (column.type === "calc") return derived(row, today)[column.key];
    if (column.type === "number") return num(row[column.key]);
    return row[column.key] || null;
  }
  function visibleRows() {
    const today = todayDay();
    const terms = normalize(query).split(" ").filter(Boolean);
    let list = rows.filter(row => !terms.length || terms.every(term => normalize(STORED.map(column => row[column.key]).join(" ")).includes(term)));
    if (sort.key) {
      const column = COLUMNS.find(item => item.key === sort.key);
      list = list.map(row => [sortValue(row, column, today), row]).sort(([a], [b]) => {
        if (a === null && b === null) return 0;
        if (a === null) return 1;
        if (b === null) return -1;
        return (typeof a === "number" ? a - b : String(a).localeCompare(String(b), "fr")) * sort.dir;
      }).map(([, row]) => row);
    }
    return list;
  }

  function rowClass(row) {
    return isOffer(row) ? "is-offer" : row.outcome === "Rejected" ? "is-rejected" : row.outcome === "Withdrawn" ? "is-withdrawn" : "";
  }
  function control(row, column) {
    const label = column.label + (row.company ? " · " + row.company : "");
    const common = {"data-key": column.key, "aria-label": label};
    if (column.type === "select") {
      const select = el("select", common, ...column.options.map(option => el("option", {value: option, text: option || "—"})));
      select.value = row[column.key]; return select;
    }
    if (column.type === "date") return el("input", {...common, type: "date", value: row[column.key]});
    if (column.type === "number") return el("input", {...common, type: "number", min: "0", step: "any", inputmode: "decimal", value: row[column.key]});
    return el("input", {...common, type: "text", maxlength: column.key === "notes" ? "1000" : "300", autocomplete: "off",
      value: row[column.key], list: column.list || false, placeholder: column.type === "url" ? "https://…" : false});
  }
  function linkFor(row) {
    return row.url ? el("a", {class: "tracker-open", href: row.url, target: "_blank", rel: "noopener noreferrer",
      "aria-label": "Ouvrir le lien : " + (row.company || row.url), text: "↗"}) : null;
  }
  const offerOf = row => ({company: row.company, role: row.role, city: row.city, url: row.url, rowId: row.id,
    family: {Product: "Product Management", Data: "Data", Design: "Design & UX Research", Growth: "Growth & Strategy", Strategy: "Growth & Strategy"}[row.track] || "",
    ...(globalThis.emjobsOfferInfo?.(row.url) || {})});
  function messageButton(row) {
    const advice = globalThis.emjobsOutreach?.recommend(offerOf(row));
    return el("button", {type: "button", class: "tracker-message-button", "data-action": "message",
      title: advice ? "À cibler : " + advice.target : "", text: "Préparer un message"});
  }
  function rowElement(row, today) {
    const tr = el("tr", {"data-id": row.id, class: rowClass(row)});
    for (const column of COLUMNS) {
      const td = el("td", {class: column.cls + (column.type === "calc" ? " is-calc" : "")});
      if (column.type === "calc") { td.dataset.calc = column.key; td.textContent = cellValue(row, column, today); }
      else {
        td.append(control(row, column));
        if (column.key === "outreach" && row.company) td.append(messageButton(row));
        if (column.type === "url") { const link = linkFor(row); if (link) td.append(link); }
      }
      tr.append(td);
    }
    const remove = el("button", {type: "button", class: "tracker-remove", "data-action": "delete", "aria-label": "Supprimer la ligne" + (row.company ? " " + row.company : ""), text: "×"});
    tr.append(el("td", {class: "c-action"}, remove));
    return tr;
  }

  function renderLists() {
    for (const [id, key] of [["tracker-sources", "source"], ["tracker-domains", "domain"]]) {
      const values = [...new Set(rows.map(row => row[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
      byId(id).replaceChildren(...values.map(value => el("option", {value})));
    }
  }
  function renderTable() {
    const today = todayDay(), list = visibleRows();
    const head = el("tr", {}, ...COLUMNS.map(column => {
      const active = sort.key === column.key;
      const button = el("button", {type: "button", "data-sort": column.key, text: column.label + (active ? (sort.dir > 0 ? " ↑" : " ↓") : "")});
      return el("th", {scope: "col", class: column.cls, "aria-sort": active ? (sort.dir > 0 ? "ascending" : "descending") : "none"}, button);
    }), el("th", {scope: "col", class: "c-action"}, el("span", {class: "sr-only", text: "Actions"})));
    byId("tracker-head").replaceChildren(head);
    byId("tracker-body").replaceChildren(...list.map(row => rowElement(row, today)));
    byId("tracker-empty").hidden = list.length > 0;
    byId("tracker-empty").textContent = rows.length ? "Aucune ligne ne correspond à cette recherche."
      : "Aucune candidature pour l’instant. Ajoute ta première ligne avec le bouton ci-dessus.";
    byId("tracker-count").textContent = rows.length + " ligne" + (rows.length > 1 ? "s" : "")
      + (list.length !== rows.length ? " · " + list.length + " affichée" + (list.length > 1 ? "s" : "") : "");
    renderLists();
  }

  const show = (value, suffix = "") => value === null || value === undefined ? "—" : nf.format(value) + suffix;
  function summaryTable(title, headers, bodyRows, note) {
    const section = el("section", {class: "tracker-block"}, el("h2", {text: title}));
    const table = el("table", {class: "tracker-summary-table"},
      el("thead", {}, el("tr", {}, ...headers.map((header, index) => el("th", {scope: "col", class: index ? "is-number" : "", text: header})))),
      el("tbody", {}, ...bodyRows.map(cells => el("tr", {class: cells.total ? "is-total" : ""},
        ...cells.values.map((value, index) => el(index ? "td" : "th", {scope: index ? false : "row", class: index ? "is-number" : "", text: value}))))));
    section.append(el("div", {class: "tracker-scroll"}, table));
    if (note) section.append(el("p", {class: "tracker-note", text: note}));
    return section;
  }
  function renderSummary() {
    const today = todayDay();
    if (!unit) unit = mainUnit(rows);
    const units = [...new Set([...OPTIONS.unit.filter(Boolean), unit])];
    const select = byId("tracker-unit");
    select.replaceChildren(...units.map(value => el("option", {value, text: value})));
    select.value = unit;
    const data = summarize(rows, today, unit);
    const leadRow = item => ({total: item.label === "Total", values: [item.label, show(item.opportunities), show(item.engaged),
      item.rate === null ? "—" : item.rate + " %", show(item.offers), show(item.rejected), show(item.withdrawn), show(item.other)]});
    const groupRow = (item, withDays) => ({values: [item.label, show(item.opportunities), show(item.engaged), show(item.offers),
      show(item.rejected), show(item.withdrawn), show(item.other), show(item.pay, " " + unit), ...(withDays ? [show(item.daysToRejection)] : [])]});
    const t = data.timing;
    byId("tracker-summary-body").replaceChildren(
      summaryTable("By lead type", ["Lead Type", "Opportunities", "Company engaged (beyond auto-reply)", "Engaged rate", "Offers", "Rejected", "Withdrawn", "No Response / Other"],
        [...data.leads.map(leadRow), leadRow(data.total)], "Une ligne sans Lead Type n’est comptée que dans le Total."),
      summaryTable("By role track", ["Track", "Opportunities", "Company engaged", "Offers", "Rejected", "Withdrawn", "No Response / Other", "Avg pay midpoint", "Avg days to rejection"],
        data.tracks.map(item => groupRow(item, true)), "Rémunération moyenne : uniquement les lignes dont le Pay Unit est « " + unit + " »."),
      summaryTable("By domain", ["Domain", "Opportunities", "Company engaged", "Offers", "Rejected", "Withdrawn", "No Response / Other", "Avg pay midpoint"],
        data.domains.map(item => groupRow(item, false))),
      summaryTable("Timing", ["Metric", "Days"], [
        {values: ["Avg days to offer", show(t.avgOffer)]}, {values: ["Avg days to rejection", show(t.avgRejection)]},
        {values: ["Fastest rejection", show(t.fastest)]}, {values: ["Slowest rejection", show(t.slowest)]},
        {values: ["Rejections within 7 days", show(t.within7)]}, {values: ["Rejections after 30+ days", show(t.after30)]}]));
  }

  function setTab(next) {
    tab = next;
    byId("tracker-detail").hidden = tab !== "detail";
    byId("tracker-summary").hidden = tab !== "summary";
    for (const button of document.querySelectorAll("[data-tracker-tab]")) button.setAttribute("aria-pressed", String(button.dataset.trackerTab === tab));
    if (tab === "summary") renderSummary();
  }
  function changed(structure) {
    save();
    if (structure) renderTable();
    if (tab === "summary") renderSummary();
  }

  function refreshRow(tr, row) {
    const today = todayDay();
    for (const column of COLUMNS.filter(item => item.type === "calc")) tr.querySelector(`[data-calc="${column.key}"]`).textContent = cellValue(row, column, today);
    tr.className = rowClass(row);
  }
  function onEdit(event) {
    const target = event.target, tr = target.closest("tr[data-id]");
    if (!tr || !target.dataset.key) return;
    const row = rows.find(item => item.id === tr.dataset.id), column = STORED.find(item => item.key === target.dataset.key);
    if (!row || !column) return;
    row[column.key] = validValue(column, target.value);
    row.u = Date.now();
    if (column.type === "url") {
      const old = tr.querySelector(".tracker-open"), link = linkFor(row);
      if (old) old.remove();
      if (link) target.after(link);
    }
    refreshRow(tr, row);
    changed(false);
    if (column.key === "source" || column.key === "domain") renderLists();
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], {type}));
    const link = el("a", {href: url, download: name});
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function importFile(file) {
    if (!file) return;
    if (file.size > 1_000_000) { say("Ce fichier est trop volumineux (1 Mo maximum)."); return; }
    try {
      const added = rowsFromCSV(await file.text()).slice(0, Math.max(0, MAX_ROWS - rows.length));
      if (!added.length) { say("Aucune ligne reconnue. Le fichier doit avoir une ligne d’en-têtes (Company, Role, Lead Type…)."); return; }
      rows = [...added, ...rows]; changed(true);
      say(added.length + " ligne" + (added.length > 1 ? "s" : "") + " ajoutée" + (added.length > 1 ? "s" : "") + ".");
    } catch { say("Ce fichier n’a pas pu être lu."); }
  }

  function init() {
    load();
    byId("tracker-storage").hidden = storageOk;
    byId("tracker-add").addEventListener("click", () => {
      if (rows.length >= MAX_ROWS) { say("Limite de " + MAX_ROWS + " lignes atteinte."); return; }
      query = ""; byId("tracker-search").value = ""; sort = {key: "", dir: 1};
      rows.unshift(blankRow({applied: isoDay(), outreach: "Contact à identifier"})); changed(true);
      byId("tracker-body").querySelector("input")?.focus();
    });
    byId("tracker-export").addEventListener("click", () => {
      if (!rows.length) { say("Rien à exporter pour l’instant."); return; }
      download("em-jobs-tracker-" + isoDay() + ".csv", toCSV(rows, todayDay()), "text/csv;charset=utf-8");
    });
    byId("tracker-export-xlsx").addEventListener("click", () => {
      if (!rows.length) { say("Rien à exporter pour l’instant."); return; }
      download("em-jobs-tracker-" + isoDay() + ".xlsx", toXLSX(rows, todayDay()), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    });
    byId("tracker-import").addEventListener("change", async event => { await importFile(event.target.files[0]); event.target.value = ""; });
    byId("tracker-search").addEventListener("input", event => { query = event.target.value; renderTable(); });
    byId("tracker-unit").addEventListener("change", event => { unit = event.target.value; renderSummary(); });
    for (const button of document.querySelectorAll("[data-tracker-tab]")) button.addEventListener("click", () => setTab(button.dataset.trackerTab));
    const body = byId("tracker-body");
    body.addEventListener("input", event => { if (event.target.tagName !== "SELECT") onEdit(event); });
    body.addEventListener("change", onEdit);
    body.addEventListener("click", event => {
      const message = event.target.closest("[data-action='message']");
      if (message) {
        const row = rows.find(item => item.id === message.closest("tr").dataset.id);
        if (row) globalThis.emjobsOutreach?.open(offerOf(row));
        return;
      }
      const button = event.target.closest("[data-action='delete']"); if (!button) return;
      const tr = button.closest("tr"), index = rows.findIndex(item => item.id === tr.dataset.id);
      if (index < 0) return;
      lastDeleted = {row: rows[index], index}; deleted[rows[index].id] = Date.now(); rows.splice(index, 1);
      changed(true); say("Ligne supprimée.", true);
    });
    byId("tracker-head").addEventListener("click", event => {
      const button = event.target.closest("[data-sort]"); if (!button) return;
      sort = sort.key === button.dataset.sort ? (sort.dir > 0 ? {key: sort.key, dir: -1} : {key: "", dir: 1}) : {key: button.dataset.sort, dir: 1};
      renderTable();
    });
    renderTable(); setTab("detail");
  }
  init();
  // Utilisé par la pop-up « Tu as postulé ? » de la page des offres.
  globalThis.emjobsTracker = {
    hasUrl: (url, lead) => rows.some(row => row.url === url && !isProspect(row) && (!lead || row.lead === lead)),
    add(values) {
      // Une candidature sur une offre déjà dans le suivi des messages complète la même ligne.
      const prospect = values.applied && values.url && rows.find(row => row.url === values.url && row.lead === values.lead && isProspect(row));
      if (prospect) {
        const kept = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== "" && value !== undefined));
        Object.assign(prospect, blankRow({...prospect, ...kept}), {id: prospect.id, u: Date.now()});
        changed(true); return true;
      }
      if (rows.length >= MAX_ROWS) return false;
      rows.unshift(blankRow({outreach: "Contact à identifier", ...values})); changed(true); return true;
    },
    outreachOptions: OPTIONS.outreach.slice(1),
    // La ligne suivie pour une offre : celle demandée, sinon la ligne « warm » du même lien, sinon la première.
    find(offer) {
      const same = rows.filter(row => offer.rowId ? row.id === offer.rowId : offer.url && row.url === offer.url);
      const row = same.find(item => item.lead === "Warm") || same[0];
      return row ? {...row} : null;
    },
    // Met à jour le suivi ; depuis une offre pas encore suivie, ou seulement « cold », ajoute la ligne « warm ».
    setOutreach(offer, value) {
      const id = this.find(offer)?.id, row = rows.find(item => item.id === id);
      if (row && (offer.rowId || row.lead !== "Cold")) {
        row.outreach = validValue(COLUMNS.find(column => column.key === "outreach"), value); row.u = Date.now();
        if (offer.contactName && !row.contact) row.contact = offer.contactName;
        changed(true); return true;
      }
      if (offer.rowId) return false;
      return this.add({company: offer.company, role: offer.role, city: offer.city || "", lead: "Warm", source: "Em Jobs",
        url: offer.url, track: offer.track, domain: offer.domain, outreach: value, contact: offer.contactName || ""});
    },
    // Hooks for sync.js (the only file that talks to the network).
    snapshot: () => ({rows: rows.map(row => ({...row})), deleted: {...deleted}}),
    replace(nextRows, nextDeleted) {
      rows = nextRows.slice(0, MAX_ROWS).filter(item => item && typeof item === "object").map(blankRowKeepId);
      deleted = cleanDeleted(nextDeleted);
      persist(); renderTable(); if (tab === "summary") renderSummary();
    },
    onChange: listener => { listeners.push(listener); },
    // Appelé par app.js avec {lien d’offre: ville} et {lien: salaire de l’annonce} : ne remplit que le vide.
    fillCities(byUrl, payByUrl = {}) {
      let count = 0;
      for (const row of rows) {
        const city = row.url && !row.city ? validValue(COLUMNS.find(column => column.key === "city"), byUrl[row.url]) : "";
        if (city) { row.city = city; row.u = Date.now(); count++; }
        const pay = row.url && !row.payLow && !row.payHigh && !row.unit ? payByUrl[row.url] : null;
        if (pay) { row.payLow = String(pay.low); row.payHigh = String(pay.high); row.unit = pay.unit; row.u = Date.now(); count++; }
      }
      if (count) changed(true);
      return count;
    },
  };
})();
