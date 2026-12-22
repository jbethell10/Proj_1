const test = require("node:test");
const assert = require("node:assert/strict");
const { Simulation } = require("../src/simulation.js");

// Regression: contacts used to be deleted on the frame they spawned whenever the
// viewport was wider than about 670 px, so the demo showed an empty radar.
for (const [width, height] of [[375, 500], [914, 543], [1920, 1080]]) {
  test(`contacts survive and reach the visible area at ${width}x${height}`, () => {
    const base = { x: width / 2, y: height / 2 };
    const sim = new Simulation(width, height, base);
    let seenOnScreen = false;
    for (let frame = 0; frame < 60 * 60; frame++) {
      sim.step(1000 / 60);
      seenOnScreen ||= sim.contacts.some(
        (c) => c.x > 0 && c.x < width && c.y > 0 && c.y < height
      );
    }
    assert.ok(sim.contacts.length > 0);
    assert.ok(seenOnScreen);
  });
}
