(function () {
  "use strict";

  // ---------- DOM ----------
  const viewport = document.getElementById("viewport");
  const video = document.getElementById("video");
  const canvas = document.getElementById("overlay");
  const ctx = canvas.getContext("2d");
  const viewportMsg = document.getElementById("viewportMsg");

  const modeButtons = document.querySelectorAll(".mode-btn");
  const startBtn = document.getElementById("startBtn");
  const resetBtn = document.getElementById("resetBtn");
  const snapshotBtn = document.getElementById("snapshotBtn");
  const threshSlider = document.getElementById("threshSlider");
  const threshVal = document.getElementById("threshVal");
  const trailToggle = document.getElementById("trailToggle");
  const vectorToggle = document.getElementById("vectorToggle");

  const statStatus = document.getElementById("statStatus");
  const statFps = document.getElementById("statFps");
  const statActive = document.getElementById("statActive");
  const statTotal = document.getElementById("statTotal");
  const statConf = document.getElementById("statConf");
  const statLatency = document.getElementById("statLatency");
  const clockEl = document.getElementById("clock");
  const targetListEl = document.getElementById("targetList");
  const logEl = document.getElementById("log");

  // ---------- Threat weighting ----------
  const CLASS_WEIGHTS_SIM = {
    "hostile-drone": 0.95,
    "recon-drone": 0.6,
    "friendly-uav": 0.1,
    debris: 0.15,
  };
  const CLASS_WEIGHTS_LIVE = {
    person: 0.55, car: 0.5, truck: 0.55, bus: 0.55, motorcycle: 0.5,
    bicycle: 0.4, airplane: 0.7, boat: 0.45, train: 0.5, bird: 0.3,
    kite: 0.35, backpack: 0.3, "cell phone": 0.15,
  };

  // ---------- State ----------
  const state = {
    mode: "sim",
    running: false,
    tracker: new Tracker(),
    simulation: null,
    currentTracks: [],
    selectedId: null,
    settings: { threshold: 0.55, trails: true, vectors: true },
    model: null,
    modelLoading: false,
    fps: 0,
    lastFrameT: performance.now(),
    lastPanelUpdate: 0,
    latencyMs: null,
    breached: new Set(),
    stream: null,
  };

  state.tracker.onTrackCreated = (t) => {
    log(`TRACK #${t.id} ACQUIRED — ${t.class} (${Math.round(t.score * 100)}%)`);
  };
  state.tracker.onTrackLost = (t) => {
    log(`TRACK #${t.id} LOST — ${t.class}`, "warn");
    state.breached.delete(t.id);
  };

  // ---------- Utility ----------
  function log(msg, level = "") {
    const ts = new Date().toLocaleTimeString("en-GB", { hour12: false });
    const div = document.createElement("div");
    div.className = "log-entry" + (level ? ` ${level}` : "");
    div.innerHTML = `<span class="ts">${ts}</span>${msg}`;
    logEl.appendChild(div);
    while (logEl.children.length > 80) logEl.removeChild(logEl.firstChild);
  }

  function threatLevel(score) {
    if (score >= 70) return { label: "HIGH", cls: "threat-high" };
    if (score >= 40) return { label: "MED", cls: "threat-mid" };
    return { label: "LOW", cls: "threat-low" };
  }

  function threatColor(score) {
    if (score >= 70) return "#ff4d4d";
    if (score >= 40) return "#ffb020";
    return "#39ff9d";
  }

  function computeThreat(track) {
    if (state.mode === "sim") {
      const base = getBase();
      const c = track.center();
      const dx = base.x - c.x, dy = base.y - c.y;
      const dist = Math.hypot(dx, dy);
      const maxDist = Math.max(canvas.width, canvas.height) * 0.65;
      const distFactor = 1 - Math.min(dist / maxDist, 1);
      const dirLen = dist || 1;
      const closing = (track.velocity.x * dx + track.velocity.y * dy) / dirLen;
      const closingFactor = Math.max(0, Math.min(closing / 4, 1));
      const weight = CLASS_WEIGHTS_SIM[track.class] ?? 0.4;
      return Math.round(Math.max(0, Math.min(100, distFactor * 40 + closingFactor * 35 + weight * 25)));
    }
    const area = canvas.width * canvas.height || 1;
    const areaFrac = (track.bbox.w * track.bbox.h) / area;
    const sizeFactor = Math.min(areaFrac * 12, 1);
    const weight = CLASS_WEIGHTS_LIVE[track.class] ?? 0.4;
    return Math.round(Math.max(0, Math.min(100, sizeFactor * 35 + weight * 40 + track.score * 25)));
  }

  function getBase() {
    return { x: canvas.width / 2, y: canvas.height / 2 };
  }

  function perimeterRadius() {
    return Math.min(canvas.width, canvas.height) * 0.28;
  }

  // ---------- Canvas sizing ----------
  function resizeCanvas() {
    const rect = viewport.getBoundingClientRect();
    canvas.width = Math.round(rect.width);
    canvas.height = Math.round(rect.height);
    if (state.simulation) state.simulation.resize(canvas.width, canvas.height, getBase());
  }
  new ResizeObserver(resizeCanvas).observe(viewport);
  resizeCanvas();

  // ---------- Mode switching ----------
  function setMode(mode) {
    if (mode === state.mode) return;
    stopAll();
    state.mode = mode;
    modeButtons.forEach((b) => {
      const active = b.dataset.mode === mode;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    startBtn.textContent = mode === "sim" ? "START SIMULATION" : "START CAMERA";
    viewportMsg.textContent = mode === "sim" ? "SIMULATION READY — PRESS START" : "LIVE CAMERA READY — PRESS START";
    viewportMsg.style.display = "block";
    video.style.display = "none";
    state.tracker.reset();
    state.currentTracks = [];
    state.breached.clear();
    renderTargetList();
    log(`MODE SET — ${mode.toUpperCase()}`);
  }
  modeButtons.forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));

  function stopAll() {
    state.running = false;
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
    startBtn.textContent = state.mode === "sim" ? "START SIMULATION" : "START CAMERA";
    startBtn.classList.remove("danger");
    startBtn.classList.add("primary");
  }

  // ---------- Start/stop ----------
  startBtn.addEventListener("click", async () => {
    if (state.running) {
      stopAll();
      statStatus.textContent = "STANDBY";
      viewportMsg.style.display = "block";
      return;
    }
    if (state.mode === "sim") {
      startSimulation();
    } else {
      await startLiveCamera();
    }
  });

  function startSimulation() {
    viewportMsg.style.display = "none";
    state.simulation = new Simulation(canvas.width, canvas.height, getBase());
    state.running = true;
    statStatus.textContent = "ENGAGED";
    startBtn.textContent = "STOP SIMULATION";
    startBtn.classList.remove("primary");
    startBtn.classList.add("danger");
    log("SIMULATION ENGAGED — radar sweep active");
  }

  async function startLiveCamera() {
    try {
      statStatus.textContent = "REQUESTING CAMERA";
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      state.stream = stream;
      video.srcObject = stream;
      await video.play();
      video.style.display = "block";
      viewportMsg.style.display = "none";
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      log("CAMERA STREAM ACTIVE");

      if (!state.model) {
        statStatus.textContent = "LOADING MODEL";
        log("LOADING coco-ssd MODEL...");
        const t0 = performance.now();
        state.model = await cocoSsd.load();
        log(`MODEL READY (${Math.round(performance.now() - t0)}ms)`);
      }

      state.running = true;
      statStatus.textContent = "TRACKING";
      startBtn.textContent = "STOP CAMERA";
      startBtn.classList.remove("primary");
      startBtn.classList.add("danger");
      liveDetectLoop();
    } catch (err) {
      log(`CAMERA/MODEL ERROR — ${err.message}`, "danger");
      statStatus.textContent = "ERROR";
      stopAll();
    }
  }

  async function liveDetectLoop() {
    if (!state.running || state.mode !== "live") return;
    try {
      const t0 = performance.now();
      const preds = await state.model.detect(video);
      state.latencyMs = Math.round(performance.now() - t0);
      const dets = preds
        .filter((p) => p.score >= state.settings.threshold)
        .map((p) => ({
          bbox: { x: p.bbox[0], y: p.bbox[1], w: p.bbox[2], h: p.bbox[3] },
          class: p.class,
          score: p.score,
        }));
      state.currentTracks = state.tracker.update(dets);
    } catch (err) {
      log(`DETECTION ERROR — ${err.message}`, "danger");
    }
    if (state.running && state.mode === "live") requestAnimationFrame(liveDetectLoop);
  }

  // ---------- Controls ----------
  resetBtn.addEventListener("click", () => {
    state.tracker.reset();
    state.currentTracks = [];
    state.breached.clear();
    log("TRACKS RESET");
  });

  snapshotBtn.addEventListener("click", () => {
    const out = document.createElement("canvas");
    out.width = canvas.width;
    out.height = canvas.height;
    const octx = out.getContext("2d");
    octx.fillStyle = "#020403";
    octx.fillRect(0, 0, out.width, out.height);
    if (state.mode === "live" && video.videoWidth) {
      octx.drawImage(video, 0, 0, out.width, out.height);
    }
    octx.drawImage(canvas, 0, 0);
    const link = document.createElement("a");
    link.download = `sentinel-snapshot-${Date.now()}.png`;
    link.href = out.toDataURL("image/png");
    link.click();
    log("SNAPSHOT SAVED");
  });

  threshSlider.addEventListener("input", () => {
    state.settings.threshold = parseFloat(threshSlider.value);
    threshVal.textContent = state.settings.threshold.toFixed(2);
  });
  trailToggle.addEventListener("change", () => (state.settings.trails = trailToggle.checked));
  vectorToggle.addEventListener("change", () => (state.settings.vectors = vectorToggle.checked));

  // ---------- Drawing ----------
  function drawSweep(base, radius, angle) {
    const steps = 40;
    for (let i = 0; i < steps; i++) {
      const a = angle - (i / steps) * 0.9;
      const alpha = (1 - i / steps) * 0.15;
      ctx.strokeStyle = `rgba(57,255,157,${alpha})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(base.x + Math.cos(a) * radius, base.y + Math.sin(a) * radius);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(57,255,157,0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(base.x + Math.cos(angle) * radius, base.y + Math.sin(angle) * radius);
    ctx.stroke();
  }

  function drawBaseMarker(base, t) {
    const radius = perimeterRadius();
    ctx.save();
    ctx.strokeStyle = "rgba(57,255,157,0.35)";
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(base.x, base.y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawSweep(base, Math.max(canvas.width, canvas.height), (t / 3000) * Math.PI * 2);

    const pulse = 6 + Math.sin(t / 300) * 3;
    ctx.strokeStyle = "#39ff9d";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(base.x - 10, base.y);
    ctx.lineTo(base.x + 10, base.y);
    ctx.moveTo(base.x, base.y - 10);
    ctx.lineTo(base.x, base.y + 10);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(base.x, base.y, pulse, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(57,255,157,0.5)";
    ctx.stroke();
  }

  function drawTrail(track, color) {
    if (!state.settings.trails || track.trail.length < 2) return;
    for (let i = 1; i < track.trail.length; i++) {
      const alpha = (i / track.trail.length) * 0.6;
      ctx.strokeStyle = color.replace("__A__", alpha.toFixed(2));
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(track.trail[i - 1].x, track.trail[i - 1].y);
      ctx.lineTo(track.trail[i].x, track.trail[i].y);
      ctx.stroke();
    }
  }

  function drawVector(track, color) {
    if (!state.settings.vectors) return;
    const c = track.center();
    const scale = 8;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(c.x + track.velocity.x * scale, c.y + track.velocity.y * scale);
    ctx.stroke();
  }

  function drawLabel(x, y, text, color) {
    ctx.font = "11px 'JetBrains Mono', monospace";
    const pad = 4;
    const w = ctx.measureText(text).width + pad * 2;
    ctx.fillStyle = "rgba(2,6,4,0.75)";
    ctx.fillRect(x, y - 14, w, 16);
    ctx.fillStyle = color;
    ctx.fillText(text, x + pad, y - 2);
  }

  function drawSimTrack(track, t) {
    const threat = computeThreat(track);
    const color = threatColor(threat);
    const c = track.center();
    const selected = state.selectedId === track.id;

    drawTrail(track, color.startsWith("#") ? hexToRgba(color, "__A__") : color);

    const heading = Math.atan2(track.velocity.y, track.velocity.x || 0.001);
    const size = 9;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(heading);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.6, size * 0.6);
    ctx.lineTo(-size * 0.6, -size * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    if (selected) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(c.x, c.y, size + 8, 0, Math.PI * 2);
      ctx.stroke();
    }

    drawVector(track, color);
    drawLabel(c.x + 12, c.y - 8, `#${track.id} ${track.class.toUpperCase()} T:${threat}`, color);

    const base = getBase();
    const dist = Math.hypot(c.x - base.x, c.y - base.y);
    if (dist <= perimeterRadius()) {
      if (!state.breached.has(track.id)) {
        state.breached.add(track.id);
        log(`PERIMETER BREACH — TRACK #${track.id} (${track.class})`, "danger");
      }
    } else if (dist > perimeterRadius() * 1.1) {
      // Re-arm only once clearly outside, so jitter on the line logs one breach.
      state.breached.delete(track.id);
    }
  }

  function drawLiveTrack(track) {
    const threat = computeThreat(track);
    const color = threatColor(threat);
    const { x, y, w, h } = track.bbox;
    const selected = state.selectedId === track.id;

    drawTrail(track, color.startsWith("#") ? hexToRgba(color, "__A__") : color);

    ctx.strokeStyle = selected ? "#ffffff" : color;
    ctx.lineWidth = selected ? 2.5 : 2;
    const len = Math.min(16, w / 3, h / 3);
    ctx.beginPath();
    ctx.moveTo(x, y + len); ctx.lineTo(x, y); ctx.lineTo(x + len, y);
    ctx.moveTo(x + w - len, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + len);
    ctx.moveTo(x + w, y + h - len); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - len, y + h);
    ctx.moveTo(x + len, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - len);
    ctx.stroke();

    drawVector(track, color);
    drawLabel(x, y, `#${track.id} ${track.class.toUpperCase()} ${Math.round(track.score * 100)}% T:${threat}`, color);
  }

  function hexToRgba(hex, alphaToken) {
    const v = hex.replace("#", "");
    const r = parseInt(v.substring(0, 2), 16);
    const g = parseInt(v.substring(2, 4), 16);
    const b = parseInt(v.substring(4, 6), 16);
    return `rgba(${r},${g},${b},${alphaToken})`;
  }

  // ---------- Side panel ----------
  function renderTargetList() {
    const tracks = state.currentTracks;
    if (tracks.length === 0) {
      targetListEl.innerHTML = '<p class="empty-hint">No active tracks</p>';
      return;
    }
    const rows = tracks
      .map((t) => ({ t, threat: computeThreat(t) }))
      .sort((a, b) => b.threat - a.threat)
      .map(({ t, threat }) => {
        const lvl = threatLevel(threat);
        const selected = state.selectedId === t.id ? "selected" : "";
        return `<div class="target-row ${selected}" data-id="${t.id}">
          <span class="tid">#${t.id}</span>
          <span>
            <div class="tclass">${t.class}</div>
            <div class="tmeta">${Math.round(t.score * 100)}% CONF · SPD ${t.speed().toFixed(1)}</div>
          </span>
          <span class="threat-pill ${lvl.cls}">${lvl.label}</span>
        </div>`;
      })
      .join("");
    targetListEl.innerHTML = rows;
    targetListEl.querySelectorAll(".target-row").forEach((row) => {
      row.addEventListener("click", () => {
        const id = parseInt(row.dataset.id, 10);
        state.selectedId = state.selectedId === id ? null : id;
        renderTargetList();
      });
    });
  }

  // ---------- Main loop ----------
  let fpsAccum = 0, fpsFrames = 0, fpsLastReport = performance.now();

  function frame(now) {
    const dt = now - state.lastFrameT;
    state.lastFrameT = now;

    fpsAccum += dt;
    fpsFrames += 1;
    if (now - fpsLastReport > 500) {
      state.fps = Math.round((fpsFrames * 1000) / fpsAccum);
      fpsAccum = 0;
      fpsFrames = 0;
      fpsLastReport = now;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (state.mode === "sim" && state.running && state.simulation) {
      const dets = state.simulation.step(dt);
      state.currentTracks = state.tracker.update(dets);
      drawBaseMarker(getBase(), now);
      for (const t of state.currentTracks) drawSimTrack(t, now);
    } else if (state.mode === "live") {
      for (const t of state.currentTracks) drawLiveTrack(t);
    }

    // stats
    statFps.textContent = state.fps;
    statActive.textContent = state.currentTracks.length;
    statTotal.textContent = state.tracker.totalCreated;
    if (state.currentTracks.length) {
      const avg = state.currentTracks.reduce((s, t) => s + t.score, 0) / state.currentTracks.length;
      statConf.textContent = `${Math.round(avg * 100)}%`;
    } else {
      statConf.textContent = "--";
    }
    statLatency.textContent = state.mode === "live" && state.latencyMs != null ? `${state.latencyMs}ms` : "--";

    if (now - state.lastPanelUpdate > 250) {
      renderTargetList();
      state.lastPanelUpdate = now;
    }

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---------- Clock ----------
  setInterval(() => {
    clockEl.textContent = new Date().toLocaleTimeString("en-GB", { hour12: false });
  }, 1000);
  clockEl.textContent = new Date().toLocaleTimeString("en-GB", { hour12: false });

  log("SENTINEL SYSTEM INITIALIZED");
})();
