// Procedural contact generator for the simulated radar scenario.
// Produces noisy, occasionally-dropped "detections" so the shared Tracker
// has to do real association/prediction work, same as it would with a
// live CV feed.

const CONTACT_TYPES = [
  { class: "hostile-drone", weight: 0.35, color: "#ff4d4d", speed: [0.6, 1.4], size: 16 },
  { class: "recon-drone", weight: 0.3, color: "#ffb020", speed: [0.4, 0.9], size: 13 },
  { class: "friendly-uav", weight: 0.2, color: "#39ff9d", speed: [0.5, 1.1], size: 13 },
  { class: "debris", weight: 0.15, color: "#9aa7a0", speed: [0.15, 0.4], size: 9 },
];

function pickContactType() {
  const r = Math.random();
  let acc = 0;
  for (const t of CONTACT_TYPES) {
    acc += t.weight;
    if (r <= acc) return t;
  }
  return CONTACT_TYPES[0];
}

class SimContact {
  constructor(width, height, base) {
    const type = pickContactType();
    this.type = type;
    this.class = type.class;
    this.size = type.size + (Math.random() * 6 - 3);

    // Spawn on a ring around the edge, heading generally toward the base
    // with lateral drift so paths aren't perfectly straight lines.
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.max(width, height) * 0.62;
    this.x = base.x + Math.cos(angle) * radius;
    this.y = base.y + Math.sin(angle) * radius;

    const speed = type.speed[0] + Math.random() * (type.speed[1] - type.speed[0]);
    const toBase = Math.atan2(base.y - this.y, base.x - this.x);
    const drift = (Math.random() - 0.5) * 0.9;
    this.vx = Math.cos(toBase + drift) * speed;
    this.vy = Math.sin(toBase + drift) * speed;
    this.score = 0.72 + Math.random() * 0.26;
    this.alive = true;
  }

  step(width, height, base) {
    this.x += this.vx;
    this.y += this.vy;

    // Gentle course correction back toward the base so contacts don't
    // wander off on pure tangents.
    const toBase = Math.atan2(base.y - this.y, base.x - this.x);
    const curHeading = Math.atan2(this.vy, this.vx);
    let diff = toBase - curHeading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const turn = diff * 0.01;
    const speed = Math.hypot(this.vx, this.vy);
    const newHeading = curHeading + turn;
    this.vx = Math.cos(newHeading) * speed;
    this.vy = Math.sin(newHeading) * speed;

    const margin = 80;
    if (this.x < -margin || this.x > width + margin || this.y < -margin || this.y > height + margin) {
      this.alive = false;
    }
  }

  toDetection(jitter = 3) {
    const jx = (Math.random() - 0.5) * jitter;
    const jy = (Math.random() - 0.5) * jitter;
    return {
      bbox: {
        x: this.x - this.size / 2 + jx,
        y: this.y - this.size / 2 + jy,
        w: this.size,
        h: this.size,
      },
      class: this.class,
      score: Math.min(0.99, this.score + (Math.random() - 0.5) * 0.06),
      color: this.type.color,
    };
  }
}

class Simulation {
  constructor(width, height, base) {
    this.width = width;
    this.height = height;
    this.base = base;
    this.contacts = [];
    this.spawnAccumulator = 0;
    this.spawnIntervalMs = 1400;
    this.dropoutChance = 0.06; // simulate an occasional missed detection
  }

  resize(width, height, base) {
    this.width = width;
    this.height = height;
    this.base = base;
  }

  step(dtMs) {
    this.spawnAccumulator += dtMs;
    if (this.spawnAccumulator >= this.spawnIntervalMs && this.contacts.length < 14) {
      this.spawnAccumulator = 0;
      this.contacts.push(new SimContact(this.width, this.height, this.base));
    }

    for (const c of this.contacts) c.step(this.width, this.height, this.base);
    this.contacts = this.contacts.filter((c) => c.alive);

    const detections = [];
    for (const c of this.contacts) {
      if (Math.random() < this.dropoutChance) continue; // simulated missed frame
      detections.push(c.toDetection());
    }
    return detections;
  }
}
