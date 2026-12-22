"use strict";
const assert = require("node:assert/strict");
const c = require("../site/contacts.js");
const hermes = {company: "Hermès", role: "STAGE - Product Owner IA Retail", brief: {units: ["La Direction SI Retail & Digital", "Architecture, DATA & IA"],
  manager: "Référent DATA / IA", terms: ["IA", "Retail", "Data", "Digital"], tech: ["LLM", "RAG", "GenAI"]}};
const design = {company: "Acme", role: "Product Designer Intern (Payments)", brief: {units: ["Checkout Experience"], terms: ["Paiements", "Mobile"], tech: ["Figma"]}};
const labels = offer => c.queries(offer).map(q => q.label);
assert.equal(labels(hermes)[0], "Product Owner IA Retail");
assert.deepEqual(labels(hermes), ["Product Owner IA Retail", "Référent DATA IA", "recrutement IA"]);
const chanel = {company: "CHANEL", role: "Stage - Data Scientist - Parfums Beauté - H/F/X - Mars 2027", brief: {units: ["Parfums Beauté", "Intelligence Artificielle"], terms: ["Parfums Beauté", "Data", "IA"]}};
assert.deepEqual(labels(chanel), ["Data Scientist Parfums Beauté", "Intelligence Artificielle", "recrutement Parfums Beauté"]);
assert.ok(labels(design).every(label => !/retail|\bIA\b/i.test(label)) && labels(design).includes("Checkout Experience"), labels(design));
assert.ok(labels(hermes).length <= 3);
const score = (title, offer = hermes) => c.evaluate(title, offer);
assert.ok(score("Product Owner IA Retail").score > 60);
assert.equal(score("Product Owner IA Retail").level, "direct");
assert.equal(score("Head of Data & AI").level, "management");
assert.equal(score("Product Manager Maroquinerie").level, "");
assert.equal(score("Data Analyst").level, "");
assert.equal(score("Talent Acquisition Partner").level, "recrutement");
assert.ok(score("Product Owner").score < 40);
assert.equal(score("Product Owner IA Retail", design).level, "");
assert.equal(score("Senior Product Designer, Payments", design).level, "direct");
assert.equal(score("").score, null);
const csv = 'Notes:\n"texte, libre"\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\n' +
  'Ana,Test,https://www.linkedin.com/in/ana-test,,Hermès,"Product Owner Data, IA",01 Jan 2026\n' +
  'Bob,Test,https://www.linkedin.com/in/bob-test,,Hermès,Sales Associate,01 Jan 2026\n' +
  'Cleo,Test,https://www.linkedin.com/in/cleo-test,,Autre,Product Owner IA Retail,01 Jan 2026\n';
const parsed = c.parseRelations(csv);
assert.equal(parsed.people.length, 3);
const list = c.shortlist(parsed.people, hermes);
assert.equal(list.inside, 2);
assert.deepEqual(list.people.map(p => p.name), ["Ana Test"]);
assert.equal(c.parseRelations("First Name,Last Name,URL,Connected On\nA,B,https://www.linkedin.com/in/ab,x\n").detailed, false);
assert.equal(c.profileUrl("https://fr.linkedin.com/in/jane-doe-1a2b/?trk=x"), "https://www.linkedin.com/in/jane-doe-1a2b/");
assert.equal(c.profileUrl("https://example.com/in/jane"), "");
assert.deepEqual(c.parseContact("https://www.linkedin.com/in/jane-doe-1a2b/"), {url: "https://www.linkedin.com/in/jane-doe-1a2b/", name: "Jane Doe", title: ""});
assert.equal(c.parseContact("Jane Doe | Product Owner\nhttps://www.linkedin.com/in/jd/").title, "Product Owner");
assert.equal(c.parseContact("pas de lien"), null);
console.log("contacts logic: ok");
