"use strict";
// Panneau « Contacts » : tout part de l’annonce (équipe, périmètre, missions). Rien n’est lu sur LinkedIn :
// les personnes viennent de ton export officiel de relations ou des liens que tu ajoutes. Tout reste dans ce navigateur.
(() => {
  const KEY = "emjobs.contacts.v1", RELATIONS_KEY = "emjobs.relations.v1";
  const CATEGORIES = [["recruiter", "Recruiter"], ["product", "Product Manager"], ["manager", "Hiring Manager"]];
  const STATUSES = ["À contacter", "Contacté", "Ignorer"];
  const LEVELS = {direct: "Équipe directe", management: "Management", recrutement: "Recrutement", "": "Hors périmètre"};
  // Façons d’écrire un même sujet, pour comparer un intitulé de poste au périmètre lu dans l’annonce.
  const SYNONYMS = {
    "IA": /\b(ia|ai|genai|llm)\b|intelligence artificielle|artificial intelligence|machine learning/, "Data": /\bdata\b|donnees|analytics/,
    "Retail": /retail|magasin|boutique|\bstores?\b/, "E-commerce": /e-?commerce/, "Digital": /digital/, "Supply chain": /supply|logisti/,
    "CRM": /\bcrm\b|relation client|customer relationship/, "Parfums Beauté": /parfum|fragrance|beaut/, "Paiements": /payment|paiement/,
    "Fraude": /fraud|financial crime|\baml\b/, "Conformité": /compliance|conformite|regulatory/, "Crédit": /credit|lending/,
    "Marketing": /marketing/, "Design": /design|\bux\b|\bui\b/, "Finance": /financ/, "Ressources humaines": /\bhr\b|\brh\b|human resources|ressources humaines/,
    "Cybersécurité": /cyber|securit/, "Cloud": /cloud/, "Publicité": /advertis|\bads\b|publicite/, "Mobile": /mobile|\bios\b|android/,
  };
  const RECRUITER = /talent|recruit|recrut|human resources|ressources humaines|\bhr\b|\brh\b|people partner|campus/;
  const LEADS = /\b(head|lead|manager|director|directeur|directrice|responsable|referent|referente|chief|vp|chef|cheffe)\b/;
  const CONTRACT = /\b(stage|stagiaire|intern|internship|alternance|alternant|apprenti|apprentie|apprentissage|graduate|junior|vie|assistant|assistante|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|january|february|march|april|june|july|september|october|november|december|20\d\d)(?![a-zà-ÿ])/gi;
  const GENDER = /(?<![a-zà-ÿ])[hfmwx](\s*\/\s*[hfmwxnd]){1,3}(?![a-zà-ÿ])/gi;
  const STOP = new Set("de des du la le les l d and et the of in at a au aux en team equipe direction domaine department office referent si it".split(" "));

  const plain = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const words = value => plain(value).split(/[^a-z0-9]+/).filter(word => word.length > 1 && !STOP.has(word));
  const isTopic = word => Object.values(SYNONYMS).some(pattern => pattern.test(word));
  const roleCore = role => String(role || "").replace(/\([^)]*\)/g, " ").replace(GENDER, " ").replace(CONTRACT, " ").replace(/[|:,–—]| - /g, " ").replace(/^[\s-]+|[\s-]+$/g, "").replace(/\s+/g, " ").trim();
  const unitName = unit => String(unit || "").replace(/^(la |le |l[’'])?(direction|domaine|pôle|département|équipe)\s+/i, "").replace(/[&/,]+/g, " ").replace(/\s+/g, " ").trim();

  // Ce que l’annonce dit (lu à la collecte), complété par l’intitulé quand elle ne dit rien.
  function profileOf(offer) {
    const brief = offer.brief || {};
    const fromTitle = Object.keys(SYNONYMS).filter(label => SYNONYMS[label].test(plain(offer.role)));
    return {units: brief.units || [], manager: brief.manager || "", terms: brief.terms?.length ? brief.terms : fromTitle,
      tech: brief.tech || [], core: roleCore(offer.role), read: Boolean(offer.brief && Object.keys(offer.brief).length)};
  }
  // Trois recherches au plus, toutes tirées de cette annonce, aucune ne répétant les mots d’une autre.
  function queries(offer) {
    const p = profileOf(offer), list = [], used = new Set();
    const add = (level, ...labels) => {
      for (const label of labels) {
        const text = String(label || "").replace(/\s+/g, " ").trim(), found = words(text);
        if (text.length < 3 || !found.some(word => !used.has(word))) continue;
        found.forEach(word => used.add(word)); list.push({level, label: text}); return;
      }
    };
    add("direct", p.core);
    add("management", unitName(p.manager), ...p.units.map(unitName));
    const domain = p.terms[0] || p.core;
    if (domain) list.push({level: "recrutement", label: "recrutement " + domain});
    return list;
  }
  const searchUrl = (company, label) => "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(company + " " + label);

  // 35 périmètre, 25 équipe, 20 missions, 10 hiérarchie, 10 capacité à intervenir dans le recrutement.
  function evaluate(title, offer) {
    const p = profileOf(offer), text = plain(title), own = new Set(words(title));
    if (!text.trim()) return {score: null, level: "", matched: [], team: "", why: "Ajoute son poste pour évaluer ce profil.", category: ""};
    const matched = p.terms.filter(term => SYNONYMS[term]?.test(text));
    const perimeter = Math.min(matched.length / Math.max(1, Math.min(2, p.terms.length)), 1);
    let team = 0, teamName = "";
    for (const unit of [p.manager, ...p.units].filter(Boolean)) {
      const hits = [...new Set(words(unit))].filter(word => own.has(word));
      const value = hits.length >= 2 ? 1 : hits.some(word => !isTopic(word)) ? 0.5 : 0;
      if (value > team) { team = value; teamName = unit; }
    }
    const tasks = [...new Set([...words(p.core).filter(word => !p.terms.some(term => SYNONYMS[term]?.test(word))), ...p.tech.flatMap(words)])];
    const shared = tasks.filter(word => own.has(word));
    const missions = Math.min(shared.length / Math.max(1, Math.min(2, tasks.length)), 1);
    const recruiter = RECRUITER.test(text), leads = LEADS.test(text), near = perimeter > 0 || team > 0;
    const rank = /\b(intern|stagiaire|stage|apprenti|alternant|student|etudiant)/.test(text) ? 0.2 : /\b(chief|vp|vice president|c[epto]o)\b/.test(text) ? 0.5 : leads ? 1 : 0.7;
    const hire = recruiter ? 1 : leads && near ? 0.8 : near ? 0.4 : 0.1;
    const score = Math.round(35 * perimeter + 25 * team + 20 * missions + 10 * rank + 10 * hire);
    const level = recruiter ? "recrutement" : !near || score < 40 ? "" : leads ? "management" : "direct";
    const facts = [matched.length ? "son intitulé cite " + matched.join(" et ") : "", team ? "il reprend le nom « " + teamName + " »" : "",
      shared.length ? "métier proche (" + shared.join(", ") + ")" : ""].filter(Boolean);
    const why = recruiter ? "Fonction de recrutement" + (matched.length ? " sur " + matched.join(" et ") : "") + " ; son rôle sur cette offre reste à vérifier."
      : level ? (facts.join(" ; ") + " ; son appartenance à cette équipe reste une hypothèse.").replace(/^./, c => c.toUpperCase())
      : "Rien dans son intitulé ne le rattache assez à l’équipe de cette offre.";
    const category = recruiter ? "recruiter" : leads && !/product (owner|manager)|chef(fe)? de produit/.test(text) ? "manager" : /product|produit/.test(text) ? "product" : "";
    return {score, level, matched, team: teamName, why, category};
  }
  function profileUrl(value) {
    const match = /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^\s/?#]+)/i.exec(String(value || ""));
    return match ? "https://www.linkedin.com/in/" + match[1] + "/" : "";
  }
  function nameFromUrl(url) {
    const slug = profileUrl(url).split("/in/")[1];
    if (!slug) return "";
    let words;
    try { words = decodeURIComponent(slug.slice(0, -1)).split("-"); } catch { return ""; }
    words = words.filter(word => word && !/\d/.test(word));
    return words.length < 2 ? "" : words.map(word => word[0].toUpperCase() + word.slice(1)).join(" ");
  }
  // Texte collé : le lien du profil, et si tu veux le nom puis le poste (une ligne chacun, ou séparés par « | »).
  function parseContact(text) {
    const url = profileUrl(text);
    if (!url) return null;
    const parts = String(text).replace(/https?:\/\/\S+/g, "\n").split(/\n|\||\s[–—-]\s/).map(part => part.replace(/\s+/g, " ").trim()).filter(Boolean);
    return {url, name: (parts[0] || nameFromUrl(url)).slice(0, 80), title: parts.slice(1).join(" · ").slice(0, 140)};
  }

  // Fichier de relations (export LinkedIn ou API de portabilité) : CSV avec une ligne d’en-tête.
  function parseRelations(text) {
    const rows = []; let row = [], cell = "", quoted = false;
    const source = String(text || "").replace(/^\ufeff/, "");
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (quoted) { if (c !== '"') cell += c; else if (source[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    row.push(cell.replace(/\r$/, "")); rows.push(row);
    const start = rows.findIndex(r => r.some(v => /^first ?name$|^prénom$/i.test(v.trim())));
    if (start < 0) return {people: [], detailed: false};
    const head = rows[start].map(v => plain(v).replace(/[^a-z]/g, ""));
    const at = (r, ...names) => { const i = head.findIndex(h => names.includes(h)); return i < 0 ? "" : String(r[i] || "").trim(); };
    const people = rows.slice(start + 1).map(r => ({name: (at(r, "firstname", "prenom") + " " + at(r, "lastname", "nom")).trim().slice(0, 80),
      url: profileUrl(at(r, "url", "profileurl")), company: at(r, "company", "entreprise").slice(0, 80), title: at(r, "position", "poste").slice(0, 140)}))
      .filter(person => person.url && person.name);
    return {people, detailed: people.some(person => person.company)};
  }
  const sameCompany = (theirs, ours) => Boolean(ours) && (" " + words(theirs).join(" ") + " ").includes(" " + words(ours).join(" ") + " ");
  // Parmi tes relations dans l’entreprise : seulement celles que leur intitulé rattache à l’offre, 5 au plus.
  function shortlist(people, offer) {
    const inside = people.filter(person => sameCompany(person.company, offer.company));
    const scored = inside.map(person => ({...person, ...evaluate(person.title, offer)})).filter(person => person.level).sort((a, b) => b.score - a.score);
    const recruiters = scored.filter(person => person.level === "recrutement").slice(0, 2);
    const team = scored.filter(person => person.level !== "recrutement").slice(0, 5 - recruiters.length);
    return {inside: inside.length, people: [...team, ...recruiters]};
  }

  const read = key => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

  if (typeof module === "object" && module.exports) {
    module.exports = {CATEGORIES, profileOf, queries, evaluate, parseRelations, shortlist, profileUrl, nameFromUrl, parseContact};
    return;
  }

  // ── Interface ──────────────────────────────────────────────────────────────
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name === "text") node.textContent = value; else if (name === "class") node.className = value;
      else if (value !== false && value !== null && value !== undefined) node.setAttribute(name, value === true ? "" : value);
    }
    node.append(...children);
    return node;
  }
  const link = (href, text, cls) => el("a", {class: cls, href, target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer", text});
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  }

  // offer : {company, role, brief, city, url, rowId, …}
  function open(offer) {
    document.querySelector("dialog.outreach-dialog")?.remove();
    const profile = profileOf(offer);
    let index = 0;
    const listKey = String(offer.company || "").toLowerCase() + "|" + (offer.role || "");
    const contacts = () => (read(KEY)[listKey] || []).map(item => ({...item, ...evaluate(item.title, offer), category: item.category}))
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    const store = list => { const all = read(KEY); all[listKey] = list.map(({url, name, title, category, status, source}) => ({url, name, title, category, status, source})); return write(KEY, all); };

    const dialog = el("dialog", {class: "apply-dialog outreach-dialog contacts-dialog", "aria-labelledby": "contacts-title"});
    const status = el("p", {class: "outreach-status", role: "status"});
    const list = el("div", {class: "contacts-list"});
    const network = el("div", {class: "contacts-network"});

    const fact = (label, value) => value ? [el("p", {class: "outreach-facts"}, el("strong", {text: label + " : "}), value)] : [];
    const fold = (title, ...children) => el("details", {class: "outreach-profile"}, el("summary", {text: title}), ...children);
    const seen = new Set();
    const headline = [...profile.units.map(unitName), ...profile.terms].filter(item => {
      const key = plain(item), found = words(item);
      const repeated = found.length ? found.every(word => seen.has(word)) : seen.has(key);
      found.forEach(word => seen.add(word)); seen.add(key);
      // « IA » répète « Intelligence Artificielle ».
      const twin = Object.entries(SYNONYMS).find(([label, pattern]) => pattern.test(key))?.[0];
      if (twin && seen.has("sujet " + twin)) return false;
      if (twin) seen.add("sujet " + twin);
      return !repeated;
    }).slice(0, 3);
    const team = el("p", {class: "contacts-team", text: headline.join(" · ")});
    const searches = el("div", {class: "contacts-chips"}, ...queries(offer).map(query =>
      link(searchUrl(offer.company, query.label), query.label + " ↗", "contacts-chip")));

    const add = (person) => {
      if (contacts().some(item => item.url === person.url)) { status.textContent = "Ce profil est déjà dans la liste."; renderList(person.url); return; }
      const made = {...person, category: evaluate(person.title, offer).category, status: "À contacter"};
      if (!store([...contacts(), made])) { status.textContent = "Ce navigateur n’enregistre pas la liste."; return; }
      status.textContent = "Contact ajouté."; renderList(person.url); renderNetwork();
    };

    function renderNetwork() {
      const saved = read(RELATIONS_KEY), people = saved.people || [];
      const file = el("input", {type: "file", accept: ".csv,text/csv", "aria-label": "Importer mes relations LinkedIn"});
      file.addEventListener("change", async () => {
        const found = parseRelations(await file.files[0].text());
        if (!found.people.length) { status.textContent = "Ce fichier ne ressemble pas à une liste de relations LinkedIn."; return; }
        if (!found.detailed) { status.textContent = "Ce fichier n’indique ni entreprise ni poste : utilise l’export par l’API de portabilité."; return; }
        if (!write(RELATIONS_KEY, {date: new Date().toISOString().slice(0, 10), people: found.people})) { status.textContent = "Liste trop grande pour ce navigateur."; return; }
        status.textContent = found.people.length + " relations importées."; renderNetwork();
      });
      const importer = el("label", {class: "outreach-facts"}, people.length ? "Mettre à jour mes relations : " : "Importer mes relations (CSV) : ", file);
      if (!people.length) { network.replaceChildren(importer); return; }
      const found = shortlist(people, offer), kept = new Set(contacts().map(item => item.url));
      const rows = found.people.filter(person => !kept.has(person.url)).map(person => {
        const keep = el("button", {type: "button", class: "secondary-action", text: "Ajouter"});
        keep.addEventListener("click", () => add({url: person.url, name: person.name, title: person.title, source: "Relations LinkedIn du " + saved.date}));
        return el("div", {class: "contacts-person"},
          el("p", {}, el("strong", {text: person.name}), " · " + person.title),
          el("p", {class: "outreach-facts", text: LEVELS[person.level] + " · " + person.score + "/100"}),
          el("div", {class: "apply-actions"}, link(person.url, "Voir le profil ↗", "secondary-action"), keep));
      });
      const summary = found.people.length ? "" : found.inside ? "Aucune de tes relations chez " + offer.company + " ne correspond à cette équipe." : "Aucune relation chez " + offer.company + ".";
      network.replaceChildren(...(summary ? [el("p", {class: "outreach-facts", text: summary})] : []), ...rows, fold("Mettre à jour mes relations", importer));
    }

    function update(url, change) {
      const next = contacts().map(item => item.url === url ? {...item, ...change} : item);
      if (!store(next)) status.textContent = "Ce navigateur n’enregistre pas la liste.";
      renderList(url);
    }
    function renderList(keep) {
      const all = contacts();
      if (keep) index = Math.max(0, all.findIndex(item => item.url === keep));
      index = Math.min(index, Math.max(0, all.length - 1));
      if (!all.length) { list.replaceChildren(); return; }
      const person = all[index];
      const previous = el("button", {type: "button", class: "secondary-action", text: "‹ Précédent", disabled: index === 0});
      const next = el("button", {type: "button", class: "secondary-action", text: "Suivant ›", disabled: index === all.length - 1});
      previous.addEventListener("click", () => { index--; renderList(); });
      next.addEventListener("click", () => { index++; renderList(); });
      const select = (values, current, label, key) => {
        const node = el("select", {"aria-label": label}, ...values.map(([value, text]) => el("option", {value, text})));
        node.value = current;
        node.addEventListener("change", () => update(person.url, {[key]: node.value}));
        return node;
      };
      const copyLink = el("button", {type: "button", class: "secondary-action", text: "Copier le lien"});
      copyLink.addEventListener("click", async () => { status.textContent = await copy(person.url) ? "Lien copié." : person.url; });
      const message = el("button", {type: "button", class: "primary-action", text: "Préparer un message"});
      message.addEventListener("click", () => window.emjobsOutreach?.open({...offer, to: person.name.split(" ")[0], contactName: person.name,
        approach: {recruiter: "recruiter", product: "pm", manager: "manager"}[person.category] || undefined,
        onSent: () => store(contacts().map(item => item.url === person.url ? {...item, status: "Contacté"} : item))}));
      const remove = el("button", {type: "button", class: "secondary-action", text: "Retirer"});
      remove.addEventListener("click", () => { store(contacts().filter(item => item.url !== person.url)); renderList(); renderNetwork(); });
      const nav = all.length > 1 ? [el("div", {class: "contacts-nav"}, previous, el("span", {text: (index + 1) + " / " + all.length}), next)] : [];
      list.replaceChildren(el("h3", {text: "Ma liste"}), ...nav,
        el("div", {class: "contacts-person"},
          el("p", {}, el("strong", {text: person.name || "Nom non renseigné"}), " · " + (person.title || "Poste non renseigné")),
          el("p", {class: "outreach-facts", text: person.score === null ? "À évaluer : ajoute son poste." : LEVELS[person.level] + " · " + person.score + "/100"}),
          el("div", {class: "apply-actions"}, link(person.url, "Voir le profil ↗", "secondary-action"), message,
            select(STATUSES.map(v => [v, v]), person.status, "Statut", "status")),
          fold("Pourquoi ce profil ?",
            el("p", {class: "outreach-facts", text: person.why}),
            ...fact("Équipe", person.team), ...fact("Lien avec l’offre", person.matched.join(", ")),
            ...fact("Source", (person.source || "Ajouté par toi") + " (poste actuel à vérifier)"),
            el("div", {class: "apply-actions"}, select([["", "Catégorie : à préciser"], ...CATEGORIES], person.category || "", "Catégorie", "category"), copyLink, remove))));
    }

    const paste = el("textarea", {class: "outreach-text", rows: "3", "aria-label": "Ajouter un contact",
      placeholder: "Colle le lien du profil LinkedIn.\nSur les lignes suivantes : Prénom Nom, puis son poste (pour le noter)."});
    const addButton = el("button", {type: "button", class: "secondary-action", text: "Ajouter à ma liste"});
    addButton.addEventListener("click", () => {
      const found = parseContact(paste.value);
      if (!found) { status.textContent = "Il manque un lien de profil (linkedin.com/in/…)."; return; }
      paste.value = ""; add(found);
    });

    const close = el("button", {type: "button", class: "secondary-action", text: "Fermer"});
    close.addEventListener("click", () => dialog.remove());
    dialog.addEventListener("cancel", () => dialog.remove());
    dialog.append(el("h2", {id: "contacts-title", text: "Contacts"}),
      el("p", {class: "apply-offer"}, el("strong", {text: offer.company}), " · " + offer.role),
      team, searches, network, list, fold("Ajouter un contact", paste, addButton),
      status, el("div", {class: "apply-actions"}, close));
    document.body.append(dialog);
    renderNetwork(); renderList();
    dialog.showModal();
  }
  const count = offer => shortlist(read(RELATIONS_KEY).people || [], offer).people.length;
  globalThis.emjobsContacts = {open, count};
})();
