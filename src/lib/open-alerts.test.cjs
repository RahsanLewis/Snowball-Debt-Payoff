const assert = require("node:assert/strict");
const { test } = require("node:test");
const { openAlertCount, openAlertsNotice } = require("./open-alerts.ts");

const unanswered = { answer: null, done: false };
const recognized = { answer: "recognized", done: false };
const calling = { answer: "not_recognized", done: false };
const finished = { answer: "not_recognized", done: true };

test("an alert counts until it's recognized, or not recognized and done", () => {
  assert.deepEqual([unanswered, recognized, calling, finished].map((alert) => openAlertCount([alert])), [1, 0, 1, 0]);
  assert.equal(openAlertCount([unanswered, recognized, calling, finished, unanswered]), 3);
});

test("changing a finished answer to not recognized counts again until done", () => {
  assert.deepEqual([recognized, calling, finished].map((alert) => openAlertCount([finished, alert])), [0, 1, 0]);
});

test("nothing counts before alerts load or when there are none", () => {
  assert.deepEqual([openAlertCount(null), openAlertCount([])], [0, 0]);
});

test("the home page's words match the count and never say fraud", () => {
  assert.deepEqual(openAlertsNotice(1), { title: "1 purchase flagged", action: "Review it" });
  assert.deepEqual(openAlertsNotice(3), { title: "3 purchases flagged", action: "Review them" });
  assert.doesNotMatch(JSON.stringify([openAlertsNotice(1), openAlertsNotice(3)]), /fraud/i);
});
