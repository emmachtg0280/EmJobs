"use strict";
// Logic checks for site/tracker.js (run with: node tests/tracker_logic.js).
const assert = require("node:assert/strict");
const path = require("node:path");
const t = require(path.join(__dirname, "..", "site", "tracker.js"));

const row = values => t.blankRow(values);
const day = iso => t.parseDay(iso);

// Dates
assert.equal(day("2026-02-30"), null);
assert.equal(day("2026-12-18") - day("2026-12-01"), 17);

// Derived columns
const d1 = t.derived(row({applied: "2026-11-01", outcomeDate: "2026-11-09", outcome: "Rejected"}), day("2026-12-18"));
assert.equal(d1.daysToOutcome, 8);
assert.equal(d1.daysOpen, null);
const d2 = t.derived(row({applied: "2026-11-18", outcome: "No Response"}), day("2026-12-18"));
assert.equal(d2.daysOpen, 30);
assert.equal(d2.daysToOutcome, null);
assert.equal(t.derived(row({payLow: "30000", payHigh: "40000"}), null).payMid, 35000);
assert.equal(t.derived(row({payLow: "2000"}), null).payMid, 2000);
assert.equal(t.derived(row({}), null).payMid, null);

// Invalid values are dropped
assert.equal(row({lead: "Hot"}).lead, "");
assert.equal(row({url: "javascript:alert(1)"}).url, "");
assert.equal(row({url: "https://example.com/job"}).url, "https://example.com/job");
assert.equal(row({payLow: "-5"}).payLow, "");
assert.equal(row({applied: "18/12/2026"}).applied, "");

// Summary: 7 warm leads, 6 engaged, 2 offers, 1 rejected, 3 withdrawn, 1 no response
const warm = [
  {outcome: "Offer Accepted", stage: "Offer"}, {outcome: "Offer Received", stage: "Offer"},
  {outcome: "Rejected", stage: "Interview"}, {outcome: "Withdrawn", stage: "Interview"},
  {outcome: "Withdrawn", stage: "Recruiter Screen"}, {outcome: "Withdrawn", stage: "Interview"},
  {outcome: "No Response", stage: "Applied"},
].map((values, index) => row({company: "W" + index, lead: "Warm", track: "Product", domain: "Fintech", ...values}));
const cold = [
  {outcome: "Rejected", stage: "Applied", applied: "2026-10-01", outcomeDate: "2026-10-01"},
  {outcome: "Rejected", stage: "Applied", applied: "2026-10-01", outcomeDate: "2026-10-08"},
  {outcome: "Rejected", stage: "Applied", applied: "2026-10-01", outcomeDate: "2026-11-26"},
  {outcome: "No Response", stage: "Applied", track: "Data"},
].map((values, index) => row({company: "C" + index, lead: "Cold", ...values}));
const summary = t.summarize([...warm, ...cold, row({role: "no company"})], day("2026-12-18"), "€/mois");
const w = summary.leads[0];
assert.deepEqual([w.opportunities, w.engaged, w.rate, w.offers, w.rejected, w.withdrawn, w.other], [7, 6, 86, 2, 1, 3, 1]);
assert.equal(summary.total.opportunities, 11);
assert.equal(summary.leads[1].opportunities, 4);
assert.equal(summary.timing.fastest, 0);
assert.equal(summary.timing.slowest, 56);
assert.equal(summary.timing.within7, 2);
assert.equal(summary.timing.after30, 1);
assert.equal(summary.timing.avgRejection, 21); // (0 + 7 + 56) / 3
assert.equal(summary.tracks[0].label, "Product");

// Average pay only counts the chosen unit
const pay = t.summarize([
  row({company: "A", track: "Product", payLow: "2000", payHigh: "2400", unit: "€/mois"}),
  row({company: "B", track: "Product", payLow: "50000", payHigh: "60000", unit: "€/an"}),
], null, "€/mois");
assert.equal(pay.tracks[0].pay, 2200);
assert.equal(t.mainUnit([row({company: "A", payLow: "1", unit: "£/an"}), row({company: "B", payLow: "1", unit: "£/an"}), row({company: "C", payLow: "1", unit: "€/an"})]), "£/an");

// CSV round trip, with quotes, semicolons and a formula-looking cell
const original = [row({company: 'Acme; "Inc"', role: "=HYPERLINK(\"x\")", lead: "Warm", applied: "2026-11-02", payLow: "2000", unit: "€/mois", notes: "ligne 1\nligne 2"})];
const csv = t.toCSV(original, day("2026-12-18"));
assert.ok(csv.startsWith("\ufeff"));
assert.ok(csv.includes("'=HYPERLINK"));
const back = t.rowsFromCSV(csv);
assert.equal(back.length, 1);
assert.equal(back[0].company, 'Acme; "Inc"');
assert.equal(back[0].lead, "Warm");
assert.equal(back[0].applied, "2026-11-02");
assert.equal(back[0].payLow, "2000");

// Import from a French-style sheet export (semicolon, DD/MM/YYYY, comma decimals)
const imported = t.rowsFromCSV("Company;Role;Lead Type;Applied / First Contact;Outcome;Pay Low\r\nL'Oréal;Data PO;warm;05/11/2026;rejected;1 800,5\r\n;;;;;\r\n");
assert.equal(imported.length, 1);
assert.equal(imported[0].company, "L'Oréal");
assert.equal(imported[0].lead, "Warm");
assert.equal(imported[0].applied, "2026-11-05");
assert.equal(imported[0].outcome, "Rejected");
assert.equal(imported[0].payLow, "1800.5");
assert.deepEqual(t.rowsFromCSV("n'importe quoi"), []);

// Sync merge: last edit wins per row, deletions win over older copies, new remote rows come first
const {mergeRows} = require(path.join(__dirname, "..", "site", "sync.js"));
const mine = [{id: "a", company: "A", u: 100}, {id: "b", company: "B", u: 300}, {id: "c", company: "C", u: 0}];
const theirs = [
  {id: "a", data: {company: "A2", u: 200}},      // newer remote edit
  {id: "b", data: {company: "B0", u: 100}},      // older remote edit
  {id: "d", data: {company: "D", u: 150}},       // only remote
  {id: "e", data: {deleted: true, u: 50}},       // remote tombstone for something unknown locally
];
const merged = mergeRows(mine, {x: 400}, theirs);
assert.deepEqual(merged.rows.map(item => item.id), ["d", "a", "b", "c"]);
assert.equal(merged.rows.find(item => item.id === "a").company, "A2");
assert.equal(merged.rows.find(item => item.id === "b").company, "B");
assert.deepEqual(merged.deleted, {e: 50, x: 400});
assert.deepEqual(merged.push.map(item => item.id).sort(), ["b", "c", "x"]);
const afterDelete = mergeRows([{id: "a", company: "A", u: 100}], {}, [{id: "a", data: {deleted: true, u: 500}}]);
assert.deepEqual(afterDelete.rows, []);
assert.equal(afterDelete.push.length, 0);
const again = mergeRows(merged.rows, merged.deleted, theirs.concat([{id: "b", data: {company: "B", u: 300}}, {id: "c", data: {company: "C", u: 0}}, {id: "x", data: {deleted: true, u: 400}}]));
assert.equal(again.push.length, 0);

// City and Contact columns round-trip through CSV
assert.ok(t.COLUMNS.some(c => c.key === "city") && t.COLUMNS.some(c => c.key === "contact"));
const withPlace = t.rowsFromCSV("Company;Role;City;Contact\r\nStripe;Product Intern;Londres;Responsable produit\r\n");
assert.equal(withPlace[0].city, "Londres");
assert.equal(withPlace[0].contact, "Responsable produit");

console.log("tracker logic: ok");
