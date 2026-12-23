"use strict";
const $ = (id) => document.getElementById(id);
const controls = ["search", "category", "place", "family", "sector", "period", "start"];
const selects = controls.slice(1);
// Short, shareable query keys for each control.
const urlKeys = {search: "q", category: "contrat", place: "lieu", family: "metier", sector: "secteur", period: "publication", start: "debut"};
// "Paris · France / Londres · Royaume-Uni" -> [{city:"Paris", country:"France"}, …]
function places(location) {
  return String(location || "").split(" / ").map(part => part.split(" · "))
    .filter(bits => bits[0] && bits[0] !== "Non précisé")
    .map(bits => ({city: bits[0].replace(/^Paris \d{1,2}(?:er|e)$/, "Paris"), country: bits[bits.length - 1]}));
}
function placeOptions(list) {
  const countries = new Map();
  for (const job of list) {
    const seen = new Set();
    for (const {city, country} of places(job.location)) {
      if (!countries.has(country)) countries.set(country, {count: 0, cities: new Map()});
      const entry = countries.get(country);
      if (!seen.has("p:" + country)) { entry.count++; seen.add("p:" + country); }
      if (city !== country && !seen.has("c:" + city)) { entry.cities.set(city, (entry.cities.get(city) || 0) + 1); seen.add("c:" + city); }
    }
  }
  const options = [];
  for (const [country, entry] of [...countries].filter(([, e]) => e.count >= 1).sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], "fr"))) {
    options.push({value: "p:" + country, name: country, count: entry.count, child: false});
    const cities = [...entry.cities].filter(([, count]) => count >= 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"));
    if (cities.length > 1 || cities.length === 1 && cities[0][1] < entry.count) {
      for (const [city, count] of cities) options.push({value: "c:" + city, name: city, count, child: true});
    }
  }
  return options;
}
function matchesPlace(job, value) {
  if (!value) return true;
  const [kind, name] = [value.slice(0, 2), value.slice(2)];
  return places(job.location).some(place => kind === "c:" ? place.city === name : place.country === name);
}
const normalize = (s) => String(s || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
let offers = [], shown = 0;
let sortMode = "rank";
let resultsAnimation;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const touchScreen = matchMedia("(pointer: coarse)").matches;
const sheetLayout = matchMedia("(max-width: 760px)");
const size = 50;
const filterViews = new Map();
let openFilter = null;
const initialQuery = new URLSearchParams(location.search);
let pendingQuery = initialQuery;
function enhanceFilter(select) {
  const field = select.parentElement;
  const trigger = document.createElement("button"), value = document.createElement("span");
  const chevron = document.createElement("span"), menu = document.createElement("div");
  trigger.type = "button"; trigger.id = select.id + "-trigger"; trigger.className = "filter-trigger";
  value.id = select.id + "-value"; chevron.className = "filter-chevron"; chevron.setAttribute("aria-hidden", "true");
  trigger.append(value, chevron);
  menu.id = select.id + "-menu"; menu.className = "filter-menu"; menu.hidden = true;
  menu.setAttribute("role", "listbox"); menu.setAttribute("aria-labelledby", select.id + "-label");
  trigger.setAttribute("role", "combobox"); trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false"); trigger.setAttribute("aria-controls", menu.id);
  trigger.setAttribute("aria-labelledby", select.id + "-label " + value.id);
  $(select.id + "-label").htmlFor = trigger.id;
  field.append(trigger, menu); select.hidden = true;
  let active = 0, typed = "", typedAt = 0;
  const isOpen = () => !menu.hidden;
  function highlight(index, scroll = true) {
    active = Math.max(0, Math.min(index, menu.children.length - 1));
    for (const [i, option] of [...menu.children].entries()) option.classList.toggle("is-highlighted", i === active);
    if (isOpen() && menu.children[active]) {
      trigger.setAttribute("aria-activedescendant", menu.children[active].id);
      if (scroll) menu.children[active].scrollIntoView({block:"nearest"});
    }
  }
  function close() {
    menu.hidden = true; trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-activedescendant"); field.classList.remove("is-open");
    if (openFilter === api) openFilter = null;
    typed = "";
  }
  function sync() {
    value.textContent = select.selectedOptions[0]?.textContent || "";
    trigger.classList.toggle("is-selected", Boolean(select.value));
    for (const [i, option] of [...menu.children].entries()) option.setAttribute("aria-selected", String(i === select.selectedIndex));
  }
  function choose(index) {
    select.selectedIndex = index; close(); sync();
    select.dispatchEvent(new Event("change", {bubbles:true})); trigger.focus();
  }
  function open() {
    if (openFilter) openFilter.close();
    menu.hidden = false; trigger.setAttribute("aria-expanded", "true"); field.classList.add("is-open");
    menu.style.maxHeight = "";
    const box = field.getBoundingClientRect(), height = menu.getBoundingClientRect().height;
    // Keep the 6px menu gap and an 8px viewport margin.
    const below = window.innerHeight - box.bottom - 14, above = box.top - 14;
    const opensUp = below < height && above > below;
    menu.classList.toggle("opens-up", opensUp);
    menu.style.maxHeight = Math.max(0, Math.min(height, opensUp ? above : below)) + "px";
    openFilter = api; highlight(select.selectedIndex);
  }
  function refresh() {
    close(); menu.replaceChildren();
    for (const [i, option] of [...select.options].entries()) {
      const item = document.createElement("div"); item.id = select.id + "-option-" + i;
      item.className = "filter-option" + (option.dataset.child ? " is-child" : "");
      item.setAttribute("role", "option"); item.textContent = option.textContent;
      item.addEventListener("click", () => choose(i));
      item.addEventListener("pointermove", () => highlight(i, false)); menu.append(item);
    }
    sync();
  }
  const api = {close, sync, refresh};
  trigger.addEventListener("click", () => isOpen() ? close() : open());
  trigger.addEventListener("keydown", (event) => {
    if (event.key === "Tab") {close(); return;}
    if (event.key === "Escape") {if (isOpen()) event.preventDefault(); close(); return;}
    if (["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      const wasOpen = isOpen(); if (!wasOpen) open();
      if (event.key === "Home") highlight(0);
      else if (event.key === "End") highlight(menu.children.length - 1);
      else if (wasOpen && ["Enter", " "].includes(event.key)) choose(active);
      else if (wasOpen) highlight(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault(); if (!isOpen()) open();
      typed = Date.now() - typedAt > 700 ? event.key : typed + event.key; typedAt = Date.now();
      const choices = [...select.options];
      const match = choices.findIndex(option => normalize(option.textContent).startsWith(normalize(typed)));
      if (match >= 0) highlight(match);
    }
  });
  filterViews.set(select.id, api); refresh();
}
document.addEventListener("pointerdown", (event) => {
  if (openFilter && !event.target.closest(".filter-field.is-open")) openFilter.close();
});
function safeLink(value) {
  try { const u = new URL(value); return u.protocol === "https:" && !u.username && !u.password ? u.href : null; }
  catch { return null; }
}
// ── Contacts : personnes de l’équipe qui recrute (pas les RH) ─────────────────
// Intitulés de poste à viser selon la famille de l’offre (jamais de noms : on cherche des fonctions).
const CONTACT_ROLES = {
  "Product Management": ["Head of Product", "Group Product Manager", "Senior Product Manager", "VP Product", "Chief Product Officer"],
  "Product Marketing & Chef de produit": ["Head of Product Marketing", "Product Marketing Manager", "Head of Marketing"],
  "Data": ["Head of Data", "Data Product Manager", "Analytics Lead", "Chief Data Officer", "Head of Analytics"],
  "Design & UX Research": ["Head of Design", "Design Lead", "Lead Product Designer", "Head of UX Research"],
  "Growth & Strategy": ["Head of Growth", "Head of Strategy", "Chief of Staff", "Head of Operations", "Strategy Lead"],
  "Tech accessible": ["Technical Program Manager", "Head of Engineering", "Engineering Manager", "Head of Product"],
};
const CONTACT_DEFAULT = ["Head of Product", "Product Lead", "Product Manager"];
function contactRoles(job) {
  return CONTACT_ROLES[job.family] || CONTACT_DEFAULT;
}
// Recherche courte : LinkedIn n’affiche rien quand la requête est longue ou pleine de « NOT ». Trois fonctions
// au plus, entre guillemets, et le nom de l’entreprise sans ponctuation. Les RH ne sont pas visés par les fonctions choisies.
function teamSearch(job) {
  const company = String(job.company).replace(/["()&,]/g, " ").replace(/\s+(inc|ltd|llc|plc|gmbh|sas|sa|sarl)\.?$/i, "").replace(/\s+/g, " ").trim();
  const roles = contactRoles(job).slice(0, 3).map(role => '"' + role + '"').join(" OR ");
  return '"' + company + '" (' + roles + ")";
}

// Le métier à chercher dans l’équipe, lu dans l’intitulé.
function teamKeyword(job) {
  const title = String(job.title || job.role || "");
  const found = [["product owner", /product owner/i], ["product manager", /product manager|chef(fe)? de produit/i],
    ["product designer", /designer|\bux\b/i], ["data", /\bdata\b/i], ["product marketing", /product marketing/i]].find(([, pattern]) => pattern.test(title));
  return found ? found[0] : TEAM_WORD[job.family] || "product";
}
// L’onglet « Personnes » d’une page entreprise ne liste que ses employés (une recherche par mots-clés ramène
// aussi d’anciens employés ou des profils qui citent le nom). Identifiants des pages entreprise LinkedIn :
const COMPANY_PAGES = {
  "CHANEL": "chanel", "Wiremind": "wiremind", "Revolut": "revolut", "Hermès": "hermes-group", "Richemont": "richemont",
  "Hubvisory": "hubvisory", "Yousign": "yousign", "Alan": "avec-alan", "Voodoo": "voodoo.io",
  "Christian Dior Couture": "christian-dior-couture", "Bigblue": "bigblue-co", "Deliveroo": "deliveroo", "Amazon": "amazon",
  "Brevo": "brevo", "Salesforce": "salesforce", "AXA": "axa", "BlackRock": "blackrock", "Kering": "kering",
  "Louis Vuitton": "louis-vuitton", "LVMH": "lvmh", "Groupe Bon Marché": "le-bon-marche", "Moët Hennessy": "moethennessy",
  "NVIDIA": "nvidia", "Nabla": "nablahq", "Theodo": "theodo", "Doctolib": "doctolib", "Ubisoft": "ubisoft", "Sephora": "sephora",
  "S&P Global": "spglobal", "Parfums Christian Dior": "parfums-christian-dior", "Cloudflare": "cloudflare", "Odin": "joinodin",
  "Stripe": "stripe", "Devoteam": "devoteam", "Alma": "almapay", "Adobe": "adobe", "Société Générale": "societe-generale",
  "HelloFresh": "hellofresh", "Thales": "thales",
};
const TEAM_WORD = {
  "Product Management": "product", "Product Marketing & Chef de produit": "product marketing", "Data": "data",
  "Design & UX Research": "design", "Growth & Strategy": "growth", "Tech accessible": "engineering",
};
function contactUrl(job) {
  const page = COMPANY_PAGES[job.company];
  if (page) return "https://www.linkedin.com/company/" + page + "/people/"; // LinkedIn efface tout filtre passé dans le lien
  return "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(teamSearch(job)) + "&origin=GLOBAL_SEARCH_HEADER";
}

// Lu par le tracker pour préparer un message sur une ligne venue d’une offre publiée.
window.emjobsOfferInfo = url => {
  const job = url && offers.find(item => safeLink(item.url) === url);
  return job ? {family: job.family, kind: job.kind, skills: job.skills, brief: job.brief, contactUrl: contactUrl(job),
    teamKeyword: teamKeyword(job)} : null;
};

function parisToday() {
  return new Intl.DateTimeFormat("en-CA", {timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date());
}
function relativeDate(published, today) {
  const days = Math.round((Date.parse(today + "T12:00:00Z") - Date.parse(published + "T12:00:00Z")) / 86400000);
  if (!Number.isFinite(days) || days < 0) return {text: "", fresh: false};
  if (days === 0) return {text: "Nouveau · aujourd’hui", fresh: true};
  if (days === 1) return {text: "Nouveau · hier", fresh: true};
  if (days < 60) return {text: `Il y a ${days} j`, fresh: false};
  if (days < 365) return {text: `Il y a ${Math.floor(days / 30)} mois`, fresh: false};
  const years = Math.floor(days / 365);
  return {text: `Il y a ${years} an${years > 1 ? "s" : ""}`, fresh: false};
}
// Variants differ only by a trailing parenthesis (language, class…); everything else must match.
const baseTitle = (title) => {
  const base = title.replace(/\s*\([^()]*\)\s*$/u, "").replace(/[\s,;:–-]+$/u, "").trim();
  return base !== title.trim() && base.length >= 8 ? base : "";
};
function groupVariants(list) {
  const groups = new Map(), result = [];
  for (const job of list) {
    const base = baseTitle(job.title);
    const key = [job.company, normalize(base), job.location, job.start, job.kind].join("|");
    const group = base && groups.get(key);
    if (group) { group.variants.push(job); continue; }
    const entry = {job, base, variants: [job]};
    if (base) groups.set(key, entry);
    result.push(entry);
  }
  return result;
}
// Tri « pertinence » : deux offres tech pour une offre d'un autre secteur, l'ordre restant celui du score dans chaque file.
const TECH_SECTORS = ["IA", "Logiciels & outils", "Fintech", "Grand public", "Réseaux sociaux", "Santé", "Données & médias"];
function mixSectors(entries) {
  const tech = entries.filter((e) => TECH_SECTORS.includes(e.job.sector)), others = entries.filter((e) => !TECH_SECTORS.includes(e.job.sector));
  const result = [];
  let t = 0, o = 0;
  while (t < tech.length || o < others.length) {
    result.push(...tech.slice(t, t += 2));
    if (o < others.length) result.push(others[o++]);
  }
  return result;
}
function filteredOffers() {
  const terms = normalize($("search").value).split(/\s+/).filter(Boolean);
  const today = parisToday();
  const week = new Date(today + "T12:00:00Z"); week.setUTCDate(week.getUTCDate() - 6);
  const first = week.toISOString().slice(0,10);
  const selected = offers.filter((j) => terms.every((t) => normalize(j.title + " " + j.company + " " + j.location + " " + j.family + " " + j.sector + " " + (j.location_source || "")).includes(t))
    && (!$("category").value || j.kind === $("category").value)
    && (!$("sector").value || j.sector === $("sector").value)
    && matchesPlace(j, $("place").value)
    && (!$("family").value || j.family === $("family").value)
    && (!$("start").value || j.start_month && j.start_month >= $("start").value)
    && (!$("period").value || $("period").value === "daily" && j.published === today
      || $("period").value === "weekly" && j.published >= first && j.published <= today));
  if (sortMode === "recent") selected.sort((a,b) => b.published.localeCompare(a.published));
  const grouped = groupVariants(selected);
  return sortMode === "recent" ? grouped : mixSectors(grouped);
}
function activeFilters() {
  const active = [];
  const search = $("search").value.trim();
  if (search) active.push({id: "search", label: "« " + search + " »"});
  for (const id of selects) if ($(id).value) {
    const option = $(id).selectedOptions[0];
    active.push({id, label: option?.dataset.name || option?.textContent || $(id).value});
  }
  return active;
}
function clearControl(id) {
  if (id === "search") $("search").value = "";
  else $(id).selectedIndex = 0;
}
function writeUrl() {
  const params = new URLSearchParams();
  for (const id of controls) { const value = $(id).value.trim(); if (value) params.set(urlKeys[id], value); }
  if (sortMode !== "rank") params.set("tri", "recent");
  const query = params.toString();
  const target = location.pathname + (query ? "?" + query : "") + location.hash;
  if (target !== location.pathname + location.search + location.hash) {
    try { history.replaceState(history.state, "", target); } catch { /* Sandboxed previews may refuse URL updates. */ }
  }
}
function renderActiveFilters(active, total) {
  const bar = $("active-filters");
  bar.hidden = !active.length;
  const fragment = document.createDocumentFragment();
  for (const filter of active) {
    const chip = document.createElement("button");
    chip.type = "button"; chip.className = "filter-chip";
    chip.setAttribute("aria-label", "Retirer le filtre " + filter.label);
    const text = document.createElement("span"); text.textContent = filter.label;
    const mark = document.createElement("span"); mark.setAttribute("aria-hidden", "true"); mark.textContent = "×";
    chip.append(text, mark);
    chip.addEventListener("click", () => { clearControl(filter.id); changed(true); ($("active-filters").querySelector("button") || $("search")).focus(); });
    fragment.append(chip);
  }
  if (active.length > 1) {
    const reset = document.createElement("button");
    reset.type = "button"; reset.className = "filter-reset"; reset.textContent = "Tout effacer";
    reset.addEventListener("click", () => { resetFilters(); $("search").focus(); });
    fragment.append(reset);
  }
  bar.replaceChildren(fragment);
  const count = active.filter(filter => filter.id !== "search").length;
  $("filters-count").hidden = !count; $("filters-count").textContent = String(count);
  $("filters-toggle").setAttribute("aria-label", count ? `Filtres, ${count} actif${count > 1 ? "s" : ""}` : "Filtres");
  $("sheet-apply").textContent = total ? `Voir ${total} offre${total > 1 ? "s" : ""}` : "Aucune offre";
}
function resetFilters() {
  for (const id of controls) clearControl(id);
  changed(true);
}
function fillCard(entry, today) {
  const j = entry.job, href = safeLink(j.url); if (!href) return null;
  const card = $("offer-template").content.firstElementChild.cloneNode(true);
  const grouped = entry.variants.length > 1;
  const title = grouped ? entry.base : j.title;
  const link = card.querySelector(".card-link"); link.href = href; link.textContent = title;
  card.querySelector("h3").title = title;
  const kindLabel = j.kind;
  for (const [selector, value] of [[".company",j.company],[".kind",kindLabel],[".location",j.location],[".start",j.start],[".family",j.family]]) {
    const node = card.querySelector(selector); node.textContent = value; node.title = value;
  }
  // Phones hide the country part (CSS) so the city stays readable.
  const location = card.querySelector(".location"), parts = String(j.location).split(" / ");
  if (parts.some(part => part.includes(" · "))) {
    location.replaceChildren();
    parts.forEach((part, index) => {
      const [city, ...country] = part.split(" · ");
      if (index) location.append(" / ");
      location.append(city);
      if (country.length) {
        const suffix = document.createElement("span"); suffix.className = "loc-country";
        suffix.textContent = " · " + country.join(" · "); location.append(suffix);
      }
    });
  }
  if (j.start === "Non précisé") {
    const start = card.querySelector(".start");
    start.textContent = "à confirmer"; start.title = "Date de début non précisée par l’employeur";
    start.classList.add("is-unknown");
  }
  card.querySelector(".kind").dataset.kind = kindLabel;
  // LinkedIn : simple recherche de personnes ouverte dans l’onglet de l’utilisateur (rien n’est collecté).
  const people = card.querySelector(".card-people");
  people.href = contactUrl(j);
  people.title = COMPANY_PAGES[j.company]
    ? "Contacts chez " + j.company
    : "Chercher sur LinkedIn : " + contactRoles(j).slice(0, 3).join(", ");
  const offerInfo = {company: j.company, role: title,
    family: j.family, kind: j.kind, brief: j.brief, city: (j.cities || []).join(" / "), url: href, skills: j.skills, contactUrl: contactUrl(j), teamKeyword: teamKeyword(j),
    track: trackFor(j.family), domain: domainFor(j)};
  const known = window.emjobsContacts?.count(offerInfo) || 0; // Relations importées liées à cette offre.
  people.textContent = known ? `Contacts (${known}) ↗` : "Contacts\u00a0↗";
  card.querySelector(".card-message").addEventListener("click", () => window.emjobsOutreach?.open(offerInfo));
  // « Contacts » ouvre le panneau ; le lien reste utilisable sans script ou avec Ctrl + clic.
  people.addEventListener("click", event => {
    if (!window.emjobsContacts || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault(); window.emjobsContacts.open(offerInfo);
  });
  Object.assign(card.dataset, {company: j.company, role: title, family: j.family, city: (j.cities || []).join(" / ")});
  card.querySelector(".ai-badge").hidden = j.ai !== true;
  const date = card.querySelector(".date"), relative = relativeDate(j.published, today);
  date.textContent = relative.text || j.date_label; date.title = j.date_label;
  date.classList.toggle("is-new", relative.fresh);
  const img = card.querySelector("img"), initials = card.querySelector(".initials");
  initials.textContent = j.company.split(/\s+/).slice(0,2).map(s=>s[0] || "").join("").toUpperCase();
  img.hidden = true;
  if (/^logos\/[a-zA-Z0-9._-]+\.png$/.test(j.logo)) {
    img.loading = "eager";
    img.onload = () => { img.hidden = false; initials.hidden = true; };
    img.src = j.logo;
  }
  if (grouped) {
    const details = card.querySelector(".card-variants"), list = details.querySelector("ul");
    details.hidden = false;
    const summary = details.querySelector("summary");
    summary.textContent = "+" + (entry.variants.length - 1);
    summary.title = entry.variants.length + " variantes de cette offre";
    summary.setAttribute("aria-label", "Voir les " + entry.variants.length + " variantes de " + title);
    for (const variant of entry.variants) {
      const url = safeLink(variant.url); if (!url) continue;
      const item = document.createElement("li"), anchor = document.createElement("a");
      anchor.href = url; anchor.target = "_blank"; anchor.rel = "noopener noreferrer"; anchor.referrerPolicy = "no-referrer";
      anchor.textContent = variant.title.slice(entry.base.length).replace(/^[\s,;:–-]+/u, "").replace(/^\((.*)\)$/s, "$1") || variant.title;
      anchor.title = variant.title;
      item.append(anchor); list.append(item);
    }
    details.addEventListener("toggle", () => {
      if (details.open) for (const other of document.querySelectorAll(".card-variants[open]")) if (other !== details) other.open = false;
    });
  }
  return card;
}
function render(animateResults = false, append = false) {
  for (const view of filterViews.values()) view.sync();
  for (const button of $("sort-options").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.sort === sortMode));
  }
  const entries = filteredOffers(), today = parisToday();
  const previous = append ? shown : 0;
  shown = Math.min(entries.length, Math.max(size, append ? shown + size : shown || size));
  const fragment = document.createDocumentFragment();
  for (const entry of entries.slice(previous, shown)) {
    const card = fillCard(entry, today); if (card) fragment.append(card);
  }
  const grid = $("offers");
  resultsAnimation?.cancel();
  resultsAnimation = undefined;
  if (append) grid.append(fragment); else grid.replaceChildren(fragment);
  grid.removeAttribute("aria-busy");
  if (animateResults && !append && !reduceMotion.matches && grid.firstElementChild && grid.animate) {
    resultsAnimation = grid.animate(
      [{opacity: .72, transform: "translateY(3px)"}, {opacity: 1, transform: "none"}],
      {duration: 170, easing: "ease-out"},
    );
  }
  const total = entries.length;
  $("count").textContent = total ? `${total} offre${total > 1 ? "s" : ""}` : "Aucune offre pour ces critères";
  $("shown").textContent = total > shown ? `${shown} affichées sur ${total}` : "";
  $("more").hidden = total <= shown;
  $("more").textContent = `Afficher ${Math.min(size, total - shown)} offres de plus`;
  renderActiveFilters(activeFilters(), total);
  writeUrl();
}
function changed(animate) {
  shown = 0;
  render(animate);
}
function options(id, pairs) {
  $(id).replaceChildren($(id).options[0]);
  for (const [value,label] of pairs) { const o = document.createElement("option"); o.value = value; o.textContent = label; $(id).append(o); }
  filterViews.get(id)?.refresh();
}
function applyQuery(ids) {
  for (const id of ids) {
    const value = pendingQuery.get(urlKeys[id]);
    if (value === null) continue;
    if (id === "search") $("search").value = value.slice(0, 120);
    else if ([...$(id).options].some(option => option.value === value)) $(id).value = value;
  }
}
let loading = false;
// Remplit la ville des lignes du tracker qui ont un lien d’offre connu (ne touche pas aux villes déjà saisies).
function fillTrackerCities(list, tries = 0) {
  const tracker = window.emjobsTracker;
  if (!tracker || !tracker.fillCities) { if (tries < 20) setTimeout(() => fillTrackerCities(list, tries + 1), 300); return; }
  const byUrl = {};
  for (const job of list) if (job.url && (job.cities || []).length) byUrl[job.url] = job.cities.join(" / ");
  const pay = {};
  for (const job of list) if (job.url && job.pay?.unit) pay[job.url] = job.pay;
  tracker.fillCities(byUrl, pay);
}
async function load() {
  if (loading) return;
  loading = true;
  try {
    const response = await fetch("offers.json", {cache: "no-cache", credentials: "omit"});
    if (!response.ok) throw new Error("load");
    const data = await response.json();
    if (!Array.isArray(data.offers)) throw new Error("schema");
    offers = data.offers;
    fillTrackerCities(offers);
    const family = $("family").value, start = $("start").value, place = $("place").value, sector = $("sector").value;
    options("family", [...new Set(offers.map(j=>j.family).filter(Boolean))].sort().map(v=>[v,v]));
    options("sector", [...new Set(offers.map(j=>j.sector).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"fr")).map(v=>[v,v]));
    $("sector").value = sector; if ($("sector").selectedIndex < 0) $("sector").selectedIndex = 0;
    $("place").replaceChildren($("place").options[0]);
    for (const item of placeOptions(offers)) {
      const option = document.createElement("option");
      option.value = item.value; option.dataset.name = item.name;
      if (item.child) option.dataset.child = "1";
      // Native pickers cannot indent, so child cities get a visual prefix there.
      option.textContent = (item.child && touchScreen ? " " : "") + `${item.name} (${item.count})`;
      $("place").append(option);
    }
    filterViews.get("place")?.refresh();
    $("place").value = place;
    if ($("place").selectedIndex < 0) $("place").selectedIndex = 0;
    const months = new Set(offers.map(j=>j.start_month).filter(Boolean));
    const now = new Date();
    for (let n=0;n<24;n++) months.add(new Date(Date.UTC(now.getFullYear(),now.getMonth()+n,1)).toISOString().slice(0,7));
    options("start", [...months].sort().map(v=>[v,new Intl.DateTimeFormat("fr-FR",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(v+"-01T12:00:00Z"))]));
    $("family").value = family; $("start").value = start;
    if ($("family").selectedIndex < 0) $("family").selectedIndex = 0;
    if ($("start").selectedIndex < 0) $("start").selectedIndex = 0;
    if (pendingQuery) { applyQuery(["place", "family", "sector", "start"]); pendingQuery = null; }
    const s = data.sources;
    $("updated").textContent = "Actualisé le " + new Intl.DateTimeFormat("fr-FR", {day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Paris"}).format(new Date(data.updated)) + (s.unavailable || s.retained ? " · Certaines entreprises à vérifier" : "");
    $("updated").title = `Heure de Paris · ${s.checked} entreprises suivies · ${s.unavailable} indisponibles · ${s.retained} avec offres précédentes conservées`;
    $("message").textContent = ""; render();
  } catch {
    $("message").textContent = "Impossible de charger les nouvelles données. Réessaie dans un instant. Les offres déjà affichées sont conservées.";
    if (!offers.length) { $("offers").replaceChildren(); $("offers").removeAttribute("aria-busy"); }
  }
  finally { loading = false; }
}
// Bottom sheet for filters on phones; the same panel stays inline on wider screens.
const panel = $("filter-panel"), backdrop = $("sheet-backdrop"), toggle = $("filters-toggle");
const sheetOpen = () => panel.classList.contains("is-open");
function openSheet() {
  panel.classList.add("is-open"); backdrop.hidden = false; document.body.classList.add("sheet-open");
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true");
  toggle.setAttribute("aria-expanded", "true"); $("filters-close").focus();
}
function closeSheet(returnFocus = true) {
  if (!sheetOpen()) return;
  if (openFilter) openFilter.close();
  panel.classList.remove("is-open"); backdrop.hidden = true; document.body.classList.remove("sheet-open");
  panel.removeAttribute("role"); panel.removeAttribute("aria-modal");
  toggle.setAttribute("aria-expanded", "false");
  if (returnFocus) toggle.focus({preventScroll:true});
}
toggle.addEventListener("click", () => sheetOpen() ? closeSheet() : openSheet());
$("filters-close").addEventListener("click", () => closeSheet());
$("sheet-apply").addEventListener("click", () => { closeSheet(); $("count").scrollIntoView({block:"nearest"}); });
$("sheet-reset").addEventListener("click", () => resetFilters());
backdrop.addEventListener("click", () => closeSheet());
sheetLayout.addEventListener("change", () => closeSheet(false));
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const variants = document.querySelector(".card-variants[open]");
  if (variants) { variants.open = false; variants.querySelector("summary").focus(); return; }
  if (sheetOpen()) closeSheet();
});
document.addEventListener("click", (event) => {
  for (const details of document.querySelectorAll(".card-variants[open]")) if (!details.contains(event.target)) details.open = false;
});
for (const id of controls) {
  $(id).addEventListener(id === "search" ? "input" : "change", () => changed(id !== "search"));
}
for (const button of $("sort-options").querySelectorAll("button")) {
  button.addEventListener("click", () => {sortMode=button.dataset.sort;changed(true);});
}
$("more").addEventListener("click", () => {
  const next = $("offers").children.length;
  render(false, true);
  $("offers").children[next]?.querySelector(".card-link")?.focus({preventScroll:true});
});
applyQuery(["search", "category", "period"]);
if (initialQuery.get("tri") === "recent") sortMode = "recent";
if (!touchScreen) for (const id of selects) enhanceFilter($(id));
load();
setInterval(() => { if (!document.hidden) load(); }, 5 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
window.addEventListener("pageshow", event => { if (event.persisted) load(); });

// ── « Tu as postulé ? » : quand tu reviens d’une offre, on te demande si tu as postulé ─────────
// Rien ne quitte ton navigateur : la visite est gardée ici, et la ligne va dans ton tracker (aussi local).
const PENDING_KEY = "emjobs.pending.v1";
function readPending() {
  try {
    const data = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
    return data && typeof data === "object" && Date.now() - data.ts < 3 * 86400000 ? data : null;
  } catch { return null; }
}
function writePending(data) {
  try { data ? localStorage.setItem(PENDING_KEY, JSON.stringify(data)) : localStorage.removeItem(PENDING_KEY); } catch { /* stockage indisponible */ }
}
document.addEventListener("click", event => {
  const anchor = event.target.closest(".card-link, .card-variants a");
  const card = anchor && anchor.closest(".card");
  const url = anchor && safeLink(anchor.href);
  if (!card || !url || !card.dataset.company) return;
  const role = anchor.matches(".card-link") ? card.dataset.role : card.dataset.role + " – " + anchor.textContent;
  writePending({url, role: role.slice(0, 200), company: card.dataset.company, family: card.dataset.family || "", city: card.dataset.city || "", ts: Date.now(), left: false});
});
function trackFor(family) {
  if (/product/i.test(family)) return "Product";
  if (/data/i.test(family)) return "Data";
  if (/design/i.test(family)) return "Design";
  if (/growth/i.test(family)) return "Growth";
  if (/strateg/i.test(family)) return "Strategy";
  return "";
}
const FAMILY_DOMAIN = {"Product Management": "Product", "Data": "Data", "Design & UX Research": "Design & UX", "Growth & Strategy": "Growth & Strategy"};
function domainFor(pending) {
  return FAMILY_DOMAIN[pending.family] || pending.family || "";
}
function askApplied() {
  const pending = readPending();
  if (!pending || !pending.left || document.querySelector("dialog.apply-dialog")) return;
  const tracker = window.emjobsTracker;
  if (tracker && tracker.hasUrl(pending.url)) { writePending(null); return; }
  const dialog = document.createElement("dialog"); dialog.className = "apply-dialog";
  dialog.setAttribute("aria-labelledby", "apply-title");
  const heading = document.createElement("h2"); heading.id = "apply-title"; heading.textContent = "Tu as fait quoi sur cette offre ?";
  const text = document.createElement("p"); text.className = "apply-offer";
  const strong = document.createElement("strong"); strong.textContent = pending.company;
  text.append(strong, " · " + pending.role);
  const who = document.createElement("input"); who.type = "text"; who.className = "apply-who"; who.maxLength = 200; who.hidden = true;
  who.placeholder = "Qui as-tu contacté ? (nom, poste : facultatif)"; who.setAttribute("aria-label", "Personne contactée");
  const row = document.createElement("div"); row.className = "apply-actions";
  const button = (label, cls) => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = label; return b; };
  const cold = button("J’ai postulé (cold)", "primary-action"), warm = button("J’ai contacté quelqu’un (warm)", "secondary-action"), no = button("Pas encore", "secondary-action");
  row.append(cold, warm, no); dialog.append(heading, text, who, row);
  const close = () => { dialog.close(); dialog.remove(); };
  const finish = () => { writePending(null); close(); };
  no.addEventListener("click", finish);
  dialog.addEventListener("cancel", event => { event.preventDefault(); finish(); });
  const record = lead => {
    const today = parisToday(), contact = who.value.trim();
    return !!(tracker && tracker.add({company: pending.company, role: pending.role, city: pending.city || "", lead, source: "Em Jobs", track: trackFor(pending.family),
      domain: domainFor(pending), applied: today, stage: lead === "Cold" ? "Applied" : "", url: pending.url,
      contact: lead === "Warm" ? contact : ""}));
  };
  const done = (lead, added) => {
    row.replaceChildren(); who.hidden = true;
    heading.textContent = added ? "Ajouté au tracker ✓ (" + lead + ")" : "Je n’ai pas pu l’ajouter";
    text.textContent = added ? "Tu peux ajouter l’autre canal pour la même offre : le suivi garde les deux lignes séparées." : "Ouvre l’onglet Tracker et ajoute la ligne à la main.";
    const other = lead === "Cold" ? "Warm" : "Cold";
    if (added) {
      const again = button(other === "Warm" ? "Ajouter aussi un contact (warm)" : "Ajouter aussi ma candidature (cold)", "secondary-action");
      again.addEventListener("click", () => {
        if (other === "Cold") { done(other, record(other)); return; }
        row.replaceChildren(); who.hidden = false; who.focus(); heading.textContent = "Qui as-tu contacté ?";
        const save = button("Ajouter (warm)", "primary-action"); save.addEventListener("click", () => done("Warm", record("Warm")));
        row.append(save);
      });
      row.append(again);
    }
    const link = document.createElement("a"); link.className = "secondary-action"; link.href = "#tracker"; link.textContent = "Voir le tracker";
    link.addEventListener("click", () => { writePending(null); close(); });
    const end = button("Fermer", "secondary-action"); end.addEventListener("click", finish);
    row.append(link, end); writePending(null);
  };
  cold.addEventListener("click", () => done("Cold", record("Cold")));
  warm.addEventListener("click", () => {
    who.hidden = false; who.focus(); row.replaceChildren();
    const save = button("Ajouter (warm)", "primary-action"), back = button("Retour", "secondary-action");
    save.addEventListener("click", () => done("Warm", record("Warm")));
    back.addEventListener("click", () => { who.hidden = true; row.replaceChildren(cold, warm, no); });
    row.append(save, back);
  });
  document.body.append(dialog); dialog.showModal(); cold.focus();
}
document.addEventListener("visibilitychange", () => {
  const pending = readPending();
  if (document.hidden) { if (pending && !pending.left) writePending({...pending, left: true}); }
  else askApplied();
});
window.addEventListener("pageshow", () => setTimeout(askApplied, 400));
