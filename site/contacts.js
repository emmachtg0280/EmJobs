"use strict";
// Panneau « Contacts » : page « Personnes » de l’entreprise, mots-clés adaptés à l’offre et liste de contacts.
// Rien n’est lu sur LinkedIn : les personnes sont celles que tu ajoutes toi-même. La liste reste dans ce navigateur.
(() => {
  const KEY = "emjobs.contacts.v1";
  const CATEGORIES = [["recruiter", "Recruiter"], ["product", "Product"], ["manager", "Hiring Manager"]];
  const STATUSES = ["À contacter", "Contacté", "Ignorer"];
  const PRIORITIES = ["Prioritaire", "Secondaire", "Non pertinent"];
  // Sujets reconnus dans l’intitulé : [motif, mots à chercher].
  const TOPICS = [
    [/\b(ia|ai|llm)\b|intelligence artificielle|machine learning/i, ["AI", "IA", "Data"]],
    [/retail|boutique|magasin/i, ["Retail", "E-commerce", "Digital"]],
    [/e-?commerce|digital|omnicanal/i, ["E-commerce", "Digital"]],
    [/\bdata\b|analytics|analyst/i, ["Data", "Analytics"]],
    [/design|\bux\b|\bui\b/i, ["Design", "UX"]],
    [/marketing/i, ["Marketing"]],
    [/payment|paiement|fintech/i, ["Payments"]],
    [/\bcrm\b|client/i, ["CRM"]],
  ];
  const topicsOf = role => [...new Set(TOPICS.filter(([pattern]) => pattern.test(String(role || ""))).flatMap(([, words]) => words))];
  function keywords(offer, category, lang = "fr") {
    const fr = lang === "fr", topics = topicsOf(offer.role);
    let list;
    if (category === "recruiter") {
      list = ["Talent Acquisition", "Recruiter", "Talent Partner", "Campus", "HR Business Partner", ...(fr ? ["Recrutement"] : ["Technical Recruiter"])];
    } else if (category === "product") {
      list = ["Product Owner", "Product Manager", "Head of Product", "Senior Product Manager", "VP Product", ...(fr ? ["Chef de produit", "Responsable produit"] : ["Product Lead"])];
      if (!/product owner/i.test(offer.role || "")) [list[0], list[1]] = [list[1], list[0]];
    } else {
      list = [...topics.map(topic => "Head of " + topic), ...(fr ? topics.map(topic => "Responsable " + topic) : []), "Director " + (topics[0] || "Product"), "Engineering Manager"];
    }
    return [...new Set(list)].slice(0, 8);
  }
  function classify(title) {
    const text = String(title || "");
    if (/talent|recruit|recrut|\bhr\b|\brh\b|human resources|ressources humaines|people partner/i.test(text)) return "recruiter";
    if (/product (owner|manager|lead|director)|(head|vp|director) of product|chef(fe)? de produit|responsable produit|\bcpo\b|\bproduit\b/i.test(text)) return "product";
    if (/\bhead\b|director|directeur|directrice|\bvp\b|vice[- ]president|\bmanager\b|\blead\b|responsable|\bchief\b|\bchef(fe)?\b/i.test(text)) return "manager";
    return "";
  }
  function priority(title, role) {
    const category = classify(title);
    if (!category) return "Non pertinent";
    const text = String(title || "").toLowerCase();
    const near = topicsOf(role).some(topic => new RegExp("\\b" + topic.toLowerCase() + "\\b").test(text));
    if (category === "recruiter") return near || /campus|early|intern|stage|tech|product|digital/.test(text) ? "Prioritaire" : "Secondaire";
    if (category === "product") return near || /product (owner|manager)|chef(fe)? de produit/.test(text) ? "Prioritaire" : "Secondaire";
    return near ? "Prioritaire" : "Secondaire";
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

  if (typeof module === "object" && module.exports) {
    module.exports = {CATEGORIES, keywords, classify, priority, profileUrl, nameFromUrl, parseContact, topicsOf};
    return;
  }

  // ── Interface ──────────────────────────────────────────────────────────────
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const write = value => { try { localStorage.setItem(KEY, JSON.stringify(value)); return true; } catch { return false; } };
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

  // offer : {company, role, family, kind, city, url, contactUrl, rowId, …}
  function open(offer) {
    document.querySelector("dialog.outreach-dialog")?.remove();
    const companyPage = /linkedin\.com\/company\//.test(offer.contactUrl || "");
    let category = "product", lang = /london|londres|dublin/i.test(offer.city || "") ? "en" : "fr", index = 0;
    const listKey = String(offer.company || "").toLowerCase() + "|" + (offer.role || "");
    const contacts = () => (read()[listKey] || []).slice().sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority));
    const store = list => { const all = read(); all[listKey] = list; return write(all); };

    const dialog = el("dialog", {class: "apply-dialog outreach-dialog contacts-dialog", "aria-labelledby": "contacts-title"});
    const status = el("p", {class: "outreach-status", role: "status"});
    const tabs = el("div", {class: "tracker-tabs", role: "group", "aria-label": "Type de contact"});
    const langs = el("div", {class: "tracker-tabs", role: "group", "aria-label": "Langue"});
    const chips = el("div", {class: "contacts-chips"});
    const list = el("div", {class: "contacts-list"});
    const press = (group, value) => { for (const b of group.children) b.setAttribute("aria-pressed", String(b.dataset.value === value)); };

    // Un clic : le mot-clé est copié et LinkedIn s’ouvre ; il reste à coller dans la recherche d’employés.
    function renderChips() {
      chips.replaceChildren(...keywords(offer, category, lang).map(word => {
        const href = companyPage ? offer.contactUrl : "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent('"' + offer.company + '" "' + word + '"');
        const chip = link(href, word, "contacts-chip");
        chip.addEventListener("click", () => {
          if (!companyPage) return;
          copy(word).then(done => { status.textContent = done ? "« " + word + " » copié : sur LinkedIn, clique dans « Rechercher des employés », colle (Ctrl + V) puis Entrée." : "Tape « " + word + " » dans la recherche d’employés."; });
        });
        return chip;
      }));
      press(tabs, category); press(langs, lang);
    }
    for (const [value, label] of CATEGORIES) {
      const b = el("button", {type: "button", "data-value": value, text: label});
      b.addEventListener("click", () => { category = value; renderChips(); });
      tabs.append(b);
    }
    for (const [value, label] of [["fr", "FR"], ["en", "EN"]]) {
      const b = el("button", {type: "button", "data-value": value, text: label});
      b.addEventListener("click", () => { lang = value; renderChips(); });
      langs.append(b);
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
      if (!all.length) { list.replaceChildren(el("p", {class: "outreach-facts", text: "Aucun contact pour cette offre. Ajoute ceux que tu retiens ci-dessus."})); return; }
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
      remove.addEventListener("click", () => { store(contacts().filter(item => item.url !== person.url)); renderList(); });
      list.replaceChildren(
        el("div", {class: "contacts-nav"}, previous, el("span", {text: (index + 1) + " / " + all.length}), next),
        el("div", {class: "contacts-person"},
          el("p", {}, el("strong", {text: person.name || "Nom non renseigné"}), " · " + (person.title || "Poste non renseigné")),
          el("p", {class: "outreach-facts", text: "Entreprise visée : " + offer.company + " (à vérifier sur le profil)"}),
          el("div", {class: "apply-actions"},
            select([["", "Catégorie : à préciser"], ...CATEGORIES], person.category, "Catégorie", "category"),
            select(PRIORITIES.map(v => [v, v]), person.priority, "Pertinence", "priority"),
            select(STATUSES.map(v => [v, v]), person.status, "Statut", "status")),
          el("div", {class: "apply-actions"}, link(person.url, "Voir le profil LinkedIn ↗", "secondary-action"), copyLink, message, remove)));
    }

    const paste = el("textarea", {class: "outreach-text", rows: "3", "aria-label": "Ajouter un contact",
      placeholder: "Colle le lien du profil LinkedIn.\nFacultatif, sur les lignes suivantes : Prénom Nom, puis son poste."});
    const add = el("button", {type: "button", class: "secondary-action", text: "Ajouter à ma liste"});
    add.addEventListener("click", () => {
      const found = parseContact(paste.value);
      if (!found) { status.textContent = "Il manque un lien de profil (linkedin.com/in/…)."; return; }
      if (contacts().some(item => item.url === found.url)) { status.textContent = "Ce profil est déjà dans la liste."; renderList(found.url); return; }
      // Sans poste indiqué, on reprend le type de contact choisi ci-dessus.
      const person = {...found, category: found.title ? classify(found.title) : category,
        priority: found.title ? priority(found.title, offer.role) : "Secondaire", status: "À contacter"};
      if (!store([...contacts(), person])) { status.textContent = "Ce navigateur n’enregistre pas la liste."; return; }
      paste.value = ""; status.textContent = "Contact ajouté."; renderList(person.url);
    });

    const close = el("button", {type: "button", class: "secondary-action", text: "Fermer"});
    close.addEventListener("click", () => dialog.remove());
    dialog.addEventListener("cancel", () => dialog.remove());
    dialog.append(el("h2", {id: "contacts-title", text: "Contacts"}),
      el("p", {class: "apply-offer"}, el("strong", {text: offer.company}), " · " + offer.role),
      el("p", {class: "outreach-advice", text: companyPage ? "Choisis un métier : le mot est copié et la page « Personnes » de l’entreprise s’ouvre."
        : "Page entreprise inconnue : chaque mot lance une recherche LinkedIn, qui compte dans ta limite mensuelle."}),
      tabs, langs, chips, el("h3", {text: "Ma liste"}), paste, add, list, status, el("div", {class: "apply-actions"}, close));
    document.body.append(dialog);
    renderChips(); renderList();
    dialog.showModal();
  }
  globalThis.emjobsContacts = {open};
})();
