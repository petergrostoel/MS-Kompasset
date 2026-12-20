// Kør: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import {
  holidayName, isRestDay, fixedPausesFor, remindersFor, zonedTime, localParts, addDays, weekday,
  trainingStillDue, weekStart, exerciseType,
} from "../supabase/functions/_shared/calendar.js";
import { foodStats, trainStats, predictMinutes, energyGuess, insights } from "../js/logic.js";

test("danske helligdage 2026 og Peters ekstra fridage", () => {
  assert.equal(holidayName("2026-04-02"), "Skærtorsdag");
  assert.equal(holidayName("2026-04-03"), "Langfredag");
  assert.equal(holidayName("2026-04-05"), "Påskedag");
  assert.equal(holidayName("2026-04-06"), "2. påskedag");
  assert.equal(holidayName("2026-05-14"), "Kristi himmelfartsdag");
  assert.equal(holidayName("2026-05-25"), "2. pinsedag");
  assert.equal(holidayName("2027-03-28"), "Påskedag");
  assert.equal(holidayName("2026-06-05"), "Grundlovsdag");
  assert.equal(holidayName("2026-12-24"), "Juleaften");
  assert.equal(holidayName("2026-12-31"), "Nytårsaften");
  assert.equal(holidayName("2026-11-12"), null);
  assert.equal(isRestDay("2026-12-24"), true); // torsdag, men juleaften
  assert.equal(isRestDay("2026-06-05"), true); // fredag, grundlovsdag
  assert.equal(isRestDay("2026-11-12"), false); // torsdag
  assert.equal(isRestDay("2026-11-14"), true); // lørdag
});

test("faste pauser: hverdag vs. weekend/helligdag", () => {
  assert.deepEqual(fixedPausesFor("2026-11-12", {}), ["12:30", "17:00"]);
  assert.deepEqual(fixedPausesFor("2026-11-15", {}), ["14:00"]);
  assert.deepEqual(fixedPausesFor("2026-12-24", {}), ["14:00"]);
});

test("påmindelser pr. rolle; træning kun på træningsdage og samlet", () => {
  // 2026-11-16 er mandag: romaskine + muskeltræning
  const r = remindersFor("2026-11-16", "patient", {});
  assert.deepEqual(r.map((x) => x.kind), ["fixed:12:30", "fixed:17:00", "training", "day_review", "worry"]);
  // 2026-11-15 søndag: ingen træning
  assert.ok(!remindersFor("2026-11-15", "patient", {}).some((x) => x.kind === "training"));
  // Peter: kun mad, ingen træning
  assert.deepEqual(remindersFor("2026-11-16", "supporter", {}, {}).map((x) => x.kind), ["food"]);
  assert.deepEqual(remindersFor("2026-11-16", "supporter", {}, { foodReminder: false }), []);
});

test("tidszone inkl. sommertid", () => {
  assert.equal(zonedTime("2026-11-12", "12:30", "Europe/Copenhagen").toISOString(), "2026-11-12T11:30:00.000Z");
  assert.equal(zonedTime("2026-07-01", "12:30", "Europe/Copenhagen").toISOString(), "2026-07-01T10:30:00.000Z");
  assert.deepEqual(localParts(new Date("2026-11-12T23:30:00Z"), "Europe/Copenhagen"), { day: "2026-11-13", time: "00:30" });
});

test("kost: en råvare tæller én gang pr. 7 dage, falder ud, trend og protein", () => {
  const today = "2026-11-12";
  const e = (o, item, category) => ({ day: addDays(today, -o), item, category });
  const entries = [
    e(0, "Tomat", "veg"), e(1, "Tomat", "veg"), e(2, "Tomat", "veg"),
    e(6, "Kikærter", "leg"), e(6, "Mandler", "nut"), e(3, "Mandler", "nut"),
    e(7, "Æble", "fruit"), // uden for perioden
  ];
  const s = foodStats(entries, [{ day: today, fish: 1, meat: 0, poultry: 2 }, { day: addDays(today, -8), fish: 5 }], today);
  assert.equal(s.total, 3);
  assert.deepEqual(s.by, { veg: 1, fruit: 0, leg: 1, nut: 1, grain: 0 });
  assert.deepEqual(s.drop, ["Kikærter"]);
  assert.equal(s.dropByCat.leg, 1);
  assert.deepEqual(s.prot, { fish: 1, meat: 0, poultry: 2 });
  assert.equal(s.st, "bad");
  assert.equal(s.trend.length, 7);
  assert.equal(s.trend[6].v, 3);
});

test("kost: grøn kræver 30, gul hvis nogle falder ud under 30", () => {
  const today = "2026-11-12";
  const entries = [];
  for (let i = 0; i < 31; i++) entries.push({ day: addDays(today, i < 5 ? -6 : -1), item: "R" + i, category: "veg" });
  assert.equal(foodStats(entries, [], today).st, "warn"); // 31 nu, men 5 falder ud → 26
  const steady = entries.map((x) => ({ ...x, day: today }));
  assert.equal(foodStats(steady, [], today).st, "ok");
});

test("træning: ugemål tæller antal gange, ikke dage; bagud kun for dage der er gået", () => {
  // Ro mandag, onsdag, fredag. 2026-11-16 er mandag.
  const plan = { trainingPlan: { ro: [1, 3, 5], bal: [], mus: [] } };
  const mon = "2026-11-16", tue = "2026-11-17", wed = "2026-11-18", sun = "2026-11-22";
  // Mandag: intet trænet endnu → ikke bagud (dagen er ikke gået)
  let t = trainStats(plan, [], mon);
  assert.equal(t.types.ro.goal, 3);
  assert.equal(t.st, "ok");
  assert.deepEqual(trainingStillDue(plan, [], mon), ["ro"]);
  // Tirsdag uden træning mandag → bagud
  t = trainStats(plan, [], tue);
  assert.equal(t.st, "bad");
  assert.deepEqual(t.behind, ["ro"]);
  // Trænet tirsdag → tilbage på planen
  const log = [{ day: tue, exercise: "ro", done: true }];
  assert.equal(trainStats(plan, log, tue).st, "ok");
  // Onsdag: 1 af 2 til og med i dag → stadig påmindelse, men ikke bagud
  assert.equal(trainStats(plan, log, wed).st, "ok");
  assert.deepEqual(trainingStillDue(plan, log, wed), ["ro"]);
  // To gange samme dag tæller som to; tre gange → mål nået (guldstjerne)
  const log3 = [...log, { day: wed, exercise: "ro", done: true }, { day: wed, exercise: "ro:2", done: true }];
  t = trainStats(plan, log3, wed);
  assert.equal(t.types.ro.done, 3);
  assert.equal(t.types.ro.reached, true);
  assert.deepEqual(trainingStillDue(plan, log3, wed), []);
  // Nej-svar fra den gamle model tæller ikke
  assert.equal(trainStats(plan, [{ day: mon, exercise: "ro", done: false }], tue).types.ro.done, 0);
  // Søndag hører til samme uge; mandag efter starter forfra
  assert.equal(weekStart(sun), mon);
  assert.equal(trainStats(plan, log3, "2026-11-23").types.ro.done, 0);
  assert.equal(exerciseType("ro:2"), "ro");
});

test("energi-læring: bruger historik og justerer efter for sene forslag", () => {
  const now = Date.parse("2026-11-12T14:00:00Z");
  const mk = (daysAgo, minutes, energy) => {
    const s = now - daysAgo * 864e5;
    return { type: "solo", started_at: new Date(s).toISOString(), ended_at: new Date(s + minutes * 60000).toISOString(), energy };
  };
  // Standard uden data
  assert.equal(predictMinutes("solo", [], [], 4, now), 90);
  assert.equal(predictMinutes("spis", [], [], 4, now), null);
  const acts = [mk(1, 70, 2), mk(2, 80, 1), mk(3, 60, 2), mk(4, 30, 4)];
  assert.equal(predictMinutes("solo", acts, [], 4, now), 60); // median 70 − 10
  const late = [{ activity_type: "solo", answer: "yes", energy_after: 1 }, { activity_type: "solo", answer: "yes", energy_after: 1 }];
  assert.equal(predictMinutes("solo", acts, late, 4, now), 48);
  assert.equal(predictMinutes("solo", acts, [], 2, now), 42); // træt ved start → tidligere
  const g = energyGuess({ type: "solo", started_at: new Date(now - 55 * 60000).toISOString() }, acts, [], "2026-11-12", now);
  assert.match(g.s, /hjernepause/);
  const ins = insights(acts, [], now);
  assert.equal(ins.enough, true);
  assert.equal(ins.types[0].type, "solo");
});

import { weekHistory } from "../supabase/functions/_shared/calendar.js";

test("weekHistory: én værdi pr. uge, mere/mindre end ugens mål, igangværende uge mod planen før i dag", () => {
  const settings = { trainingPlan: { ro: [1, 3], bal: [2], mus: [] } }; // mål 3 pr. uge
  const log = [
    // uge fra man 30. nov.: 4 træninger (+1)
    { day: "2026-11-30", exercise: "ro" }, { day: "2026-12-01", exercise: "bal" }, { day: "2026-12-02", exercise: "ro" }, { day: "2026-12-02", exercise: "ro:2" },
    // uge fra man 7. dec.: 1 træning (−2), én ikke-gennemført tæller ikke
    { day: "2026-12-08", exercise: "bal" }, { day: "2026-12-09", exercise: "ro", done: false },
    // uge fra man 14. dec.: præcis 3 (0)
    { day: "2026-12-14", exercise: "ro" }, { day: "2026-12-15", exercise: "bal" }, { day: "2026-12-16", exercise: "ro" },
    // denne uge (i dag ons 23. dec.): mandag ro lavet, tirsdag bal mangler → −1
    { day: "2026-12-21", exercise: "ro" },
  ];
  const w = weekHistory(settings, log, "2026-12-23", 5, "2026-11-30");
  assert.deepEqual(w.map((x) => x.from), ["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]);
  assert.deepEqual(w.map((x) => x.v), [null, 1, -2, 0, -1]);
  assert.deepEqual(w.map((x) => x.cur), [false, false, false, false, true]);
});

import { withPlanChange, planForWeek } from "../supabase/functions/_shared/calendar.js";

test("weekHistory: hver uge måles mod den plan, der gjaldt i ugen", () => {
  const old = { ro: [1, 3], bal: [2], mus: [] }; // 3 pr. uge
  const neu = { ro: [1, 3, 5], bal: [2], mus: [] }; // 4 pr. uge
  // Planen ændres onsdag 16. dec. (ugen fra 14. dec.), og igen samme uge (kun sidste ændring gælder)
  let settings = { trainingPlan: old };
  settings = { trainingPlan: { ...old, ro: [1] }, planHistory: withPlanChange(settings, { ...old, ro: [1] }, "2026-12-14") };
  settings = { trainingPlan: neu, planHistory: withPlanChange(settings, neu, "2026-12-14") };
  assert.equal(settings.planHistory.length, 2);
  assert.deepEqual(planForWeek(settings, "2026-12-07"), old);
  assert.deepEqual(planForWeek(settings, "2026-12-14"), neu);
  const log = [
    { day: "2026-12-07", exercise: "ro" }, { day: "2026-12-08", exercise: "bal" }, { day: "2026-12-09", exercise: "ro" }, // 3 = gammelt mål
    { day: "2026-12-14", exercise: "ro" }, { day: "2026-12-15", exercise: "bal" }, { day: "2026-12-16", exercise: "ro" }, { day: "2026-12-18", exercise: "ro" }, // 4 = nyt mål
  ];
  const w = weekHistory(settings, log, "2026-12-21", 3, "2026-12-07");
  assert.deepEqual(w.map((x) => x.v), [0, 0, 0]);
});
