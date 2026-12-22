const test = require("node:test");
const assert = require("node:assert/strict");
const { Tracker, iou } = require("../src/tracker.js");

const det = (x, y, size = 20) => ({ bbox: { x, y, w: size, h: size }, class: "object", score: 0.9 });

test("iou is 1 for identical boxes and 0 for separate ones", () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(iou(a, a), 1);
  assert.equal(iou(a, { x: 50, y: 50, w: 10, h: 10 }), 0);
});

test("a moving object keeps one ID", () => {
  const tracker = new Tracker();
  for (let i = 0; i < 60; i++) tracker.update([det(i * 2, i)]);
  assert.equal(tracker.totalCreated, 1);
  assert.equal(tracker.tracks[0].id, 1);
});

test("an object keeps its ID through a short run of missed detections", () => {
  const tracker = new Tracker();
  for (let i = 0; i < 30; i++) tracker.update([det(i * 2, 0)]);
  for (let i = 30; i < 35; i++) tracker.update([]);
  for (let i = 35; i < 60; i++) tracker.update([det(i * 2, 0)]);
  assert.equal(tracker.totalCreated, 1);
});

test("a track is dropped after too many misses", () => {
  const tracker = new Tracker({ maxMisses: 3 });
  let lost = 0;
  tracker.onTrackLost = () => (lost += 1);
  tracker.update([det(0, 0)]);
  for (let i = 0; i < 5; i++) tracker.update([]);
  assert.equal(tracker.tracks.length, 0);
  assert.equal(lost, 1);
});
