// Minimal SORT-style multi-object tracker: greedy IoU assignment +
// constant-velocity motion model with exponential smoothing.
// Works on any stream of frame-local detections {bbox:{x,y,w,h}, class, score}.

function bboxCenter(b) {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

function iou(a, b) {
  const ax2 = a.x + a.w, ay2 = a.y + a.h;
  const bx2 = b.x + b.w, by2 = b.y + b.h;
  const ix1 = Math.max(a.x, b.x), iy1 = Math.max(a.y, b.y);
  const ix2 = Math.min(ax2, bx2), iy2 = Math.min(ay2, by2);
  const iw = Math.max(0, ix2 - ix1), ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  const union = a.w * a.h + b.w * b.h - inter;
  return union <= 0 ? 0 : inter / union;
}

class Track {
  constructor(id, det) {
    this.id = id;
    this.bbox = { ...det.bbox };
    this.class = det.class;
    this.score = det.score;
    this.age = 0;
    this.hits = 1;
    this.misses = 0;
    this.velocity = { x: 0, y: 0 };
    const c = bboxCenter(this.bbox);
    this.trail = [c];
    this.firstSeen = performance.now();
  }

  predict() {
    this.bbox.x += this.velocity.x;
    this.bbox.y += this.velocity.y;
  }

  update(det) {
    const prevCenter = bboxCenter(this.bbox);
    this.bbox = { ...det.bbox };
    this.class = det.class;
    this.score = det.score;
    const newCenter = bboxCenter(this.bbox);
    const alpha = 0.55; // smoothing factor for velocity estimate
    this.velocity.x = alpha * (newCenter.x - prevCenter.x) + (1 - alpha) * this.velocity.x;
    this.velocity.y = alpha * (newCenter.y - prevCenter.y) + (1 - alpha) * this.velocity.y;
    this.hits += 1;
    this.misses = 0;
    this._pushTrail(newCenter);
  }

  markMissed() {
    this.misses += 1;
    this.predict();
    this._pushTrail(bboxCenter(this.bbox));
  }

  _pushTrail(pt) {
    this.trail.push(pt);
    if (this.trail.length > 50) this.trail.shift();
  }

  center() {
    return bboxCenter(this.bbox);
  }

  speed() {
    return Math.hypot(this.velocity.x, this.velocity.y);
  }
}

class Tracker {
  constructor({ iouThreshold = 0.25, maxMisses = 10 } = {}) {
    this.tracks = [];
    this.nextId = 1;
    this.iouThreshold = iouThreshold;
    this.maxMisses = maxMisses;
    this.totalCreated = 0;
    this.onTrackCreated = null;
    this.onTrackLost = null;
  }

  reset() {
    this.tracks = [];
    this.nextId = 1;
    this.totalCreated = 0;
  }

  update(detections) {
    const unmatchedTracks = new Set(this.tracks.map((_, i) => i));
    const unmatchedDets = new Set(detections.map((_, i) => i));
    const candidates = [];

    for (let i = 0; i < this.tracks.length; i++) {
      for (let j = 0; j < detections.length; j++) {
        const score = iou(this.tracks[i].bbox, detections[j].bbox);
        if (score > 0) candidates.push({ i, j, score });
      }
    }
    candidates.sort((a, b) => b.score - a.score);

    for (const c of candidates) {
      if (c.score < this.iouThreshold) break;
      if (!unmatchedTracks.has(c.i) || !unmatchedDets.has(c.j)) continue;
      this.tracks[c.i].update(detections[c.j]);
      unmatchedTracks.delete(c.i);
      unmatchedDets.delete(c.j);
    }

    for (const i of unmatchedTracks) this.tracks[i].markMissed();

    for (const j of unmatchedDets) {
      const track = new Track(this.nextId++, detections[j]);
      this.tracks.push(track);
      this.totalCreated += 1;
      if (this.onTrackCreated) this.onTrackCreated(track);
    }

    this.tracks.forEach((t) => (t.age += 1));

    const survivors = [];
    for (const t of this.tracks) {
      if (t.misses > this.maxMisses) {
        if (this.onTrackLost) this.onTrackLost(t);
      } else {
        survivors.push(t);
      }
    }
    this.tracks = survivors;

    // Hide ghost tracks that have never been confirmed by a real detection.
    return this.tracks.filter((t) => t.hits > 1 || t.misses === 0);
  }
}

// Lets the Node tests load this file; browsers ignore it.
if (typeof module !== "undefined") module.exports = { Track, Tracker, iou };
