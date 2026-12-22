"use strict";
const assert = require("node:assert/strict");
const o = require("../site/outreach.js");
const profile = {prenom: "Alex", parcours: "cinq ans en conseil et en investissement", formation: "Product Management et technologie",
  projets: "trois applications menées en équipe", background: "five years in consulting and investing", education: "Product Management and Technology",
  projects: "three team-built apps"};
const offers = [
  {company: "Wiremind", role: "AI Product Owner (M/F) - Internship - Paris", family: "Product Management", kind: "Stage", city: "Paris"},
  {company: "Revolut", role: "Product Owner Graduate Programme – Payments and Financial Crime Platform (2027)", family: "Product Management", kind: "Graduate", city: "Londres"},
  {company: "Groupe Bon Marché", role: "Stage - Chef de produit digital e-commerce et expérience client omnicanale H/F", family: "Product Marketing & Chef de produit", kind: "Stage", city: "Paris"},
];
const why = "J’ai suivi vos derniers lancements et la manière dont vous traitez la donnée m’a beaucoup marquée ici";
for (const offer of offers) {
  for (const [approach] of o.APPROACHES) {
    for (const options of [{lang: "fr"}, {lang: "en"}, {lang: "fr", why, to: "Camille Martin"}]) {
      const text = o.buildMessage(approach, offer, profile, options);
      assert.ok(text.length <= o.LIMIT, text.length + " " + text);
      assert.ok(text.includes(offer.company) || options.why, text);
      assert.ok(!text.includes("…") && !text.includes("undefined"), text);
    }
  }
}
assert.ok(o.buildMessage("pm", offers[0], {}, {lang: "fr"}).includes("15 minutes"));
assert.equal(o.shortRole(offers[0].role), "AI Product Owner");
assert.equal(o.teamOf(offers[0].role), "");
assert.equal(o.teamOf("Product Manager Intern – Payments"), "Payments");
assert.equal(o.recommend(offers[1]).target, "Talent Acquisition");
assert.equal(o.recommend(offers[0]).target, "Product Manager");
assert.equal(o.isEnglish(offers[0]), true);
assert.equal(o.isEnglish(offers[2]), false);
assert.deepEqual(o.parseProfile(o.profileText(profile)), profile);
console.log("outreach logic: ok");

// Une ligne ouverte pour un message ne compte pas comme candidature.
const t = require("../site/tracker.js");
const prospect = t.blankRow({company: "Alan", role: "PM Intern", outreach: "Message envoyé"});
const applied = t.blankRow({company: "Alan", role: "PM Intern", outreach: "Message envoyé", applied: "2026-12-01"});
assert.equal(prospect.outreach, "Message envoyé");
assert.equal(t.summarize([prospect, applied], null, "").total.opportunities, 1);
assert.equal(t.rowsFromCSV(t.toCSV([applied]))[0].outreach, "Message envoyé");
