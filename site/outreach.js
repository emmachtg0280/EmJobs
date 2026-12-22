"use strict";
// « Préparer un message » : recommandation de fonction à contacter et brouillons de message LinkedIn.
// Tout reste dans le navigateur : ce fichier n’appelle jamais le réseau et n’envoie rien à LinkedIn.
// Le profil de la personne n’est pas dans le code : il est saisi une fois et gardé dans le navigateur.
(() => {
  const PROFILE_KEY = "emjobs.profile.v1";
  const DRAFTS_KEY = "emjobs.drafts.v1";
  const LIMIT = 300;
  const APPROACHES = [["recruiter", "Recruteur"], ["pm", "Product Manager"], ["manager", "Hiring Manager"]];
  const PROFILE_FIELDS = [
    ["prenom", "Prénom"], ["parcours", "Parcours"], ["formation", "Formation"], ["projets", "Projets"],
    ["background", "Background"], ["education", "Education"], ["projects", "Projects"],
  ];
  const BIG_GROUPS = /lvmh|dior|chanel|herm[eè]s|kering|richemont|vuitton|sephora|bon march|hennessy|amazon|salesforce|nvidia|adobe|stripe|blackrock|axa|soci[eé]t[eé] g|thales|ubisoft|s&p|hellofresh|cloudflare|devoteam|deliveroo|revolut/i;
  const FAMILY_TARGETS = {
    "Product Management": {pm: "Product Manager", manager: "Head of Product"},
    "Product Marketing & Chef de produit": {pm: "Product Marketing Manager", manager: "Head of Product Marketing"},
    "Data": {pm: "Data Product Manager", manager: "Head of Data"},
    "Design & UX Research": {pm: "Product Designer", manager: "Head of Design"},
    "Growth & Strategy": {pm: "Growth Manager", manager: "Head of Growth ou Strategy"},
    "Tech accessible": {pm: "Technical Program Manager", manager: "Engineering Manager"},
  };
  // Mots d’un intitulé qui ne désignent pas une équipe.
  const NOT_TEAM = /\b(intern(ship)?|stage|stagiaire|alternance|apprenti\w*|graduate|vie|v\.i\.e|junior|trainee|programme?|associate|assistante?|analyst|analyste|manager|owner|chef de (produit|projet)|product|produit|marketing|data|design(er)?|researcher|growth|strategy|paris|london|londres|dublin|france|uk|emea|months?|mois|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|january|february|march|april|may|june|july|august|september|october|november|december|summer|spring|autumn|winter|20\d\d)\b|\b[mfhdx](\/[mfhdx])+\b/gi;

  const tidy = text => String(text || "").replace(/\s+/g, " ").trim();
  function shortRole(title) {
    const bare = tidy(String(title || "").replace(/\([^)]*\)|\[[^\]]*\]/g, " "));
    const first = tidy(bare.split(/\s+[-–—|]\s+|\s*\|\s*/)[0]);
    // « Intern - Product Manager » : le premier morceau seul ne dit rien, on garde les deux.
    const role = first.split(" ").length < 2 ? tidy(bare.split(/\s+[-–—|]\s+/).slice(0, 2).join(" ")) : first;
    return (role || bare).slice(0, 70);
  }
  function teamOf(title) {
    const parts = String(title || "").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").split(/\s+[-–—|]\s+|\s*[|,:]\s*/).slice(1);
    for (const part of parts) {
      const rest = tidy(part.replace(NOT_TEAM, " ").replace(/^[\s&/+.\-–]+|[\s&/+.\-–]+$/g, ""));
      if (rest.length >= 3 && rest.length <= 40 && /\p{L}{3}/u.test(rest)) return tidy(part.replace(/\b[mfhdx](\/[mfhdx])+\b/gi, ""));
    }
    return "";
  }
  function recommend(offer) {
    const targets = FAMILY_TARGETS[offer.family] || FAMILY_TARGETS["Product Management"];
    const big = BIG_GROUPS.test(offer.company || ""), program = /graduate|vie/i.test(offer.kind || "");
    if (program || big) {
      return {approach: "recruiter", target: "Talent Acquisition", then: targets.pm,
        reason: program ? "Les programmes graduate et VIE passent en général par une équipe de recrutement dédiée."
          : "Dans un grand groupe, le recruteur oriente le plus souvent les candidatures juniors."};
    }
    return {approach: "pm", target: targets.pm, then: targets.manager,
      reason: "Dans une structure plus petite, l’équipe qui recrute répond souvent directement."};
  }
  const isEnglish = offer => !/\b(stage|stagiaire|alternance|chef|chargée?|produit|assistante?)\b/i.test(offer.role || "")
    && (/london|londres|dublin/i.test(offer.city || "") || /\b(intern|internship|graduate|manager|analyst|owner)\b/i.test(offer.role || ""));

  // Assemble les phrases ; tant que c’est trop long, retire la moins importante (priorité la plus haute).
  function fit(parts) {
    const kept = parts.filter(part => part && part[0]);
    const text = () => kept.map((part, i) => (i === 0 ? "" : i === 1 ? "\n" : " ") + part[0]).join("");
    while (text().length > LIMIT && kept.some(part => part[1] > 0)) {
      let worst = 0;
      for (let i = 1; i < kept.length; i++) if (kept[i][1] >= kept[worst][1]) worst = i;
      kept.splice(worst, 1);
    }
    const out = text();
    return out.length <= LIMIT ? out : out.slice(0, LIMIT - 1).replace(/\s+\S*$/, "") + "…";
  }
  function buildMessage(approach, offer, profile = {}, options = {}) {
    const lang = options.lang || (isEnglish(offer) ? "en" : "fr"), fr = lang === "fr";
    const p = Object.fromEntries(PROFILE_FIELDS.map(([key]) => [key, tidy(profile[key]).replace(/[.;]+$/, "")]));
    const role = shortRole(offer.role), company = tidy(offer.company), team = teamOf(offer.role);
    const name = tidy(options.to).split(" ")[0] || "";
    const why = tidy(options.why).replace(/\s*[.]+$/, "");
    const hello = (fr ? "Bonjour" : "Hi") + (name ? " " + name : "") + ",";
    const bye = p.prenom ? (fr ? "Merci, " : "Thanks, ") + p.prenom : (fr ? "Merci !" : "Thank you!");
    const because = why ? why + "." : "";
    const vc = fr ? p.parcours && "Mon parcours : " + p.parcours + "." : p.background && "My background: " + p.background + ".";
    const school = fr ? p.formation && "Je me forme en " + p.formation + "." : p.education && "I’m studying " + p.education + ".";
    const built = fr ? p.projets && "Projets tech : " + p.projets + "." : p.projects && "I’ve built " + p.projects + ".";
    if (approach === "recruiter") {
      return fit([[hello, 0], [fr ? `Le poste « ${role} » chez ${company} m’intéresse beaucoup.` : `I’m very interested in the ${role} role at ${company}.`, 0],
        [because, 2], [vc, 3], [school, 4], [built, 6],
        [fr ? "Pourriez-vous me dire comment se déroule le processus ?" : "Could you tell me how the process works?", 0], [bye, 1]]);
    }
    if (approach === "pm") {
      const interest = because || (fr ? `Le produit ${/^[aeiouyhéè]/i.test(company) ? "d’" : "de "}${company} m’intéresse, et je candidate au poste « ${role} ».` : `I’m drawn to ${company}’s product and I’m applying for the ${role} role.`);
      return fit([[hello, 0], [interest, 0], [vc, 3], [school, 4], [built, 5],
        [fr ? "Auriez-vous 15 minutes pour échanger sur votre quotidien ?" : "Would you have 15 minutes to talk about your work?", 0], [bye, 1]]);
    }
    const scope = team ? (fr ? `l’équipe ${team}` : `the ${team} team`) : (fr ? "votre équipe" : "your team");
    return fit([[hello, 0], [fr ? `Je vise le poste « ${role} » chez ${company}.` : `I’m aiming for the ${role} role at ${company}.`, 0],
      [because, 2], [vc, 3], [built, 4], [school, 6],
      [fr ? `Quels sont les enjeux de ${scope} en ce moment ? J’aimerais voir où je pourrais contribuer.` : `What is ${scope} focused on right now? I’d love to see where I could help.`, 0], [bye, 1]]);
  }
  // « Parcours : … » une ligne par champ.
  function parseProfile(text) {
    const byLabel = new Map(PROFILE_FIELDS.map(([key, label]) => [label.toLowerCase(), key]));
    const out = {};
    for (const line of String(text || "").split(/\r?\n/)) {
      const match = /^\s*([\p{L}]+)\s*:\s*(.+?)\s*$/u.exec(line);
      const key = match && byLabel.get(match[1].toLowerCase());
      if (key) out[key] = match[2].slice(0, 120);
    }
    return out;
  }
  const profileText = profile => PROFILE_FIELDS.map(([key, label]) => label + " : " + (profile[key] || "")).join("\n");

  if (typeof module === "object" && module.exports) {
    module.exports = {LIMIT, APPROACHES, shortRole, teamOf, recommend, isEnglish, buildMessage, parseProfile, profileText};
    return;
  }

  // ── Interface ──────────────────────────────────────────────────────────────
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* stockage indisponible */ } };
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name === "text") node.textContent = value; else if (name === "class") node.className = value;
      else if (value !== false && value !== null && value !== undefined) node.setAttribute(name, value === true ? "" : value);
    }
    node.append(...children);
    return node;
  }

  // offer : {company, role, family, kind, city, url, skills, contactUrl, rowId}
  function open(offer) {
    document.querySelector("dialog.outreach-dialog")?.remove();
    const tracker = window.emjobsTracker;
    const known = tracker?.find(offer) || null;
    const key = offer.url || offer.rowId || offer.company + "|" + offer.role;
    const drafts = read(DRAFTS_KEY, {}), draft = drafts[key] || {};
    const advice = recommend(offer);
    let profile = read(PROFILE_KEY, {});
    let approach = draft.approach || advice.approach, lang = draft.lang || (isEnglish(offer) ? "en" : "fr");

    const dialog = el("dialog", {class: "apply-dialog outreach-dialog", "aria-labelledby": "outreach-title"});
    const team = teamOf(offer.role);
    const facts = [team && "Équipe : " + team, offer.skills?.length && "Compétences citées : " + offer.skills.join(", ")].filter(Boolean).join(" · ");
    const tabs = el("div", {class: "tracker-tabs", role: "group", "aria-label": "Type de message"});
    const langs = el("div", {class: "tracker-tabs", role: "group", "aria-label": "Langue"});
    const to = el("input", {type: "text", class: "apply-who", maxlength: "80", placeholder: "Prénom de la personne (facultatif)", "aria-label": "Prénom de la personne", value: (known?.contact || "").split(/[ ,]/)[0]});
    const why = el("input", {type: "text", class: "apply-who", maxlength: "140", value: draft.why || "", "aria-label": "Ce qui te motive",
      placeholder: "Ce qui te motive chez eux, en une phrase (rend le message unique)"});
    const area = el("textarea", {class: "outreach-text", rows: "7", "aria-label": "Message"});
    const count = el("p", {class: "outreach-count"});
    const status = el("p", {class: "outreach-status", role: "status"});
    const copy = el("button", {type: "button", class: "primary-action", text: "Copier le message"});
    const sent = el("button", {type: "button", class: "secondary-action", text: "Marquer comme envoyé"});
    const close = el("button", {type: "button", class: "secondary-action", text: "Fermer"});
    const follow = el("select", {"aria-label": "Suivi du contact"}, ...["", ...(tracker?.outreachOptions || [])].map(value => el("option", {value, text: value || "Suivi : —"})));
    follow.value = known?.outreach || "Contact à identifier";

    const counter = () => { count.textContent = area.value.length + " / " + LIMIT + " caractères"; count.classList.toggle("is-over", area.value.length > LIMIT); };
    const remember = edited => { drafts[key] = {approach, lang, why: why.value, text: edited ? area.value : ""}; write(DRAFTS_KEY, drafts); };
    const generate = () => { area.value = buildMessage(approach, offer, profile, {lang, to: to.value, why: why.value}); counter(); };
    const press = (group, value) => { for (const b of group.children) b.setAttribute("aria-pressed", String(b.dataset.value === value)); };
    for (const [value, label] of APPROACHES) {
      const b = el("button", {type: "button", "data-value": value, text: label});
      b.addEventListener("click", () => { approach = value; press(tabs, value); generate(); remember(false); });
      tabs.append(b);
    }
    for (const [value, label] of [["fr", "Français"], ["en", "English"]]) {
      const b = el("button", {type: "button", "data-value": value, text: label});
      b.addEventListener("click", () => { lang = value; press(langs, value); generate(); remember(false); });
      langs.append(b);
    }
    to.addEventListener("input", generate);
    why.addEventListener("input", () => { generate(); remember(false); });
    area.addEventListener("input", () => { counter(); remember(true); });

    const track = value => {
      if (!tracker) return;
      const saved = tracker.setOutreach(offer, value);
      status.textContent = saved ? "Suivi mis à jour dans le tracker : " + (value || "—") : "Impossible de mettre à jour le tracker.";
      follow.value = value;
    };
    follow.addEventListener("change", () => track(follow.value));
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(area.value); status.textContent = "Message copié."; }
      catch { area.focus(); area.select(); status.textContent = "Copie avec Ctrl + C."; }
      // Une ligne déjà suivie avance d’un cran ; on n’en crée pas pour une simple copie.
      if (known && ["", "Contact à identifier"].includes(follow.value)) track("Message à envoyer");
    });
    sent.addEventListener("click", () => track("Message envoyé"));
    close.addEventListener("click", () => dialog.remove());
    dialog.addEventListener("cancel", () => dialog.remove());

    const settings = el("details", {class: "outreach-profile"});
    const profileArea = el("textarea", {class: "outreach-text", rows: "8", "aria-label": "Mon profil, une ligne par champ"});
    profileArea.value = profileText(profile);
    const save = el("button", {type: "button", class: "secondary-action", text: "Enregistrer mon profil"});
    save.addEventListener("click", () => { profile = parseProfile(profileArea.value); write(PROFILE_KEY, profile); generate(); settings.open = false; status.textContent = "Profil enregistré dans ce navigateur."; });
    settings.append(el("summary", {text: "Mon profil (reste dans ce navigateur)"}), profileArea, save);
    if (!Object.keys(profile).length) settings.open = true;

    const people = offer.contactUrl ? el("a", {class: "secondary-action", href: offer.contactUrl, target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer", text: "Contacts ↗"}) : null;
    const google = offer.googleUrl ? el("a", {class: "secondary-action", href: offer.googleUrl, target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer", text: "Profils de l’équipe via Google ↗"}) : null;
    const tip = offer.teamKeyword ? el("p", {class: "outreach-facts", text: "Sur la page LinkedIn de l’entreprise, tape « " + offer.teamKeyword + " » dans la recherche d’employés."}) : null;
    dialog.append(el("h2", {id: "outreach-title", text: "Préparer un message"}),
      el("p", {class: "apply-offer"}, el("strong", {text: offer.company}), " · " + offer.role),
      el("p", {class: "outreach-advice"}, el("strong", {text: "À cibler : " + advice.target}), ", puis " + advice.then + ". " + advice.reason),
      ...(facts ? [el("p", {class: "outreach-facts", text: facts})] : []),
      ...(tip ? [tip] : []), settings, tabs, langs, to, why, area, count,
      el("div", {class: "apply-actions"}, copy, sent, ...(people ? [people] : []), ...(google ? [google] : []), follow, close), status);
    document.body.append(dialog);
    press(tabs, approach); press(langs, lang);
    if (draft.text) { area.value = draft.text; counter(); } else generate();
    dialog.showModal();
  }
  globalThis.emjobsOutreach = {open, recommend};
})();
