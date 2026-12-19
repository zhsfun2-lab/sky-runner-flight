// Sky Runner — Canyon Ring Run
// A chase-view flight game: thread twelve glowing rings over a river valley
// at golden hour, manage throttle, bank and pitch, and beat the clock.
// Plain canvas 2D with a hand-rolled perspective projection — no libraries,
// no network, everything drawn from code.
import {
  ensureAudio, setEngine, ringChime, missBuzz, warningBeep,
  fanfare, thud, toggleMute, isMuted,
} from "./audio.js";

const canvas = document.getElementById("sky");
const ctx = canvas.getContext("2d");
const W = 1280;
const H = 720;
const FOCAL = 620; // perspective focal length in pixels
const RING_COUNT = 12;
const TIME_LIMIT = 150;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const deg = (rad) => ((rad * 180) / Math.PI % 360 + 360) % 360;

// Deterministic hash so the valley looks the same every flight.
function hash2(x, z) {
  let n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function riverX(z) {
  return 210 * Math.sin(z * 0.00135) + 90 * Math.sin(z * 0.00041 + 1.7);
}

function terrainHeight(x, z) {
  const fromRiver = Math.abs(x - riverX(z));
  const hills = clamp((fromRiver - 330) * 0.11, 0, 96);
  const bumps = hash2(Math.floor(x / 240), Math.floor(z / 240)) * 14;
  return hills + (fromRiver > 330 ? bumps : 0);
}

// The course: twelve rings strung north along the valley, alternating
// offsets and heights so the pilot keeps banking, climbing and diving.
function buildCourse() {
  const rings = [];
  const offsets = [-72, -150, 130, 240, -60, -260, -120, 170, 60, -190, 90, 0];
  const heights = [130, 104, 152, 118, 176, 132, 96, 148, 188, 122, 158, 116];
  for (let i = 0; i < RING_COUNT; i++) {
    const z = 460 + i * 440;
    rings.push({
      // First hoop sits almost dead ahead so a new pilot scores early.
      x: i === 0 ? 12 : riverX(z) * 0.45 + offsets[i],
      y: heights[i],
      z,
      r: 36,
      state: "pending", // pending | hit | missed
    });
  }
  return rings;
}

const RUNWAY = { x: 0, z0: -180, z1: 420, width: 50 };
const FINAL_STRIP = { x: 48, z0: 5560, z1: 6180, width: 54 };

const game = {
  mode: "title", // title | flying | paused | crashed | finished
  time: 0,
  clock: TIME_LIMIT,
  score: 0,
  combo: 0,
  bestCombo: 0,
  hits: 0,
  ringIndex: 0,
  rings: buildCourse(),
  popup: null,
  warnCooldown: 0,
  shake: 0,
  frozen: false,
  shotName: null,
  plane: null,
};

function freshPlane() {
  return {
    x: 0, z: -40, alt: 132,
    heading: 0, bank: 0, pitch: 0.02,
    speed: 118, throttle: 0.62, vsi: 0,
  };
}
game.plane = freshPlane();

function resetFlight() {
  game.plane = freshPlane();
  game.rings = buildCourse();
  game.clock = TIME_LIMIT;
  game.score = 0;
  game.combo = 0;
  game.bestCombo = 0;
  game.hits = 0;
  game.ringIndex = 0;
  game.popup = null;
  game.shake = 0;
  game.time = 0;
}

const keys = new Set();
const mouse = { x: W / 2, y: H / 2, active: false, down: false, lastMove: -99 };

window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
  ensureAudio();
  if (k === "enter" && (game.mode === "title" || game.mode === "finished" || game.mode === "crashed")) {
    resetFlight();
    game.mode = "flying";
  } else if (k === "r" && game.mode !== "title") {
    resetFlight();
    game.mode = "flying";
  } else if ((k === "p" || k === "escape") && (game.mode === "flying" || game.mode === "paused")) {
    game.mode = game.mode === "flying" ? "paused" : "flying";
  } else if (k === "m") {
    toggleMute();
  }
  keys.add(k);
});
window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

canvas.addEventListener("mousemove", (e) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * W;
  mouse.y = ((e.clientY - rect.top) / rect.height) * H;
  mouse.active = true;
  mouse.lastMove = game.time;
});
canvas.addEventListener("mousedown", () => { ensureAudio(); mouse.down = true; });
window.addEventListener("mouseup", () => { mouse.down = false; });
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  game.plane.throttle = clamp(game.plane.throttle - Math.sign(e.deltaY) * 0.05, 0, 1);
}, { passive: false });
canvas.addEventListener("click", () => {
  ensureAudio();
  if (game.mode === "title") { resetFlight(); game.mode = "flying"; }
});

// --- projection -------------------------------------------------------------
// World: x east, z north, y up (metres). Heading 0 = north, clockwise.
function project(wx, wy, wz) {
  const p = game.plane;
  const dx = wx - p.x;
  const dz = wz - p.z;
  const sinH = Math.sin(p.heading);
  const cosH = Math.cos(p.heading);
  const camZ = dx * sinH + dz * cosH;
  const camX = dx * cosH - dz * sinH;
  if (camZ < 4) return null;
  const horizon = 306 + p.pitch * 260;
  return {
    x: W / 2 + (camX / camZ) * FOCAL,
    y: horizon - ((wy - p.alt) / camZ) * FOCAL,
    z: camZ,
    scale: FOCAL / camZ,
  };
}

function groundPoint(camX, camZ) {
  // Camera-space ground offset back to world coordinates (for field colours).
  const p = game.plane;
  const sinH = Math.sin(p.heading);
  const cosH = Math.cos(p.heading);
  return {
    x: p.x + camX * cosH + camZ * sinH,
    z: p.z - camX * sinH + camZ * cosH,
  };
}

// --- simulation -------------------------------------------------------------
function update(dt) {
  const p = game.plane;
  game.time += dt;
  if (game.mode !== "flying") {
    setEngine(p.throttle, p.speed, false);
    return;
  }
  game.clock -= dt;
  if (game.clock <= 0) {
    game.clock = 0;
    finishFlight(false);
    return;
  }

  // Steering: keys win, otherwise a recently moved mouse banks the plane.
  let bankTarget = 0;
  let pitchTarget = 0;
  if (keys.has("arrowleft") || keys.has("a")) bankTarget = -0.72;
  if (keys.has("arrowright") || keys.has("d")) bankTarget = 0.72;
  if (keys.has("arrowup")) pitchTarget = 0.30;
  if (keys.has("arrowdown")) pitchTarget = -0.34;
  const mouseSteering = mouse.active && game.time - mouse.lastMove < 2.5;
  if (bankTarget === 0 && mouseSteering) {
    bankTarget = clamp((mouse.x - W / 2) / 420, -1, 1) * 0.78;
  }
  if (pitchTarget === 0 && mouseSteering) {
    pitchTarget = clamp((H / 2 - mouse.y) / 340, -1, 1) * 0.32;
  }
  p.bank = lerp(p.bank, bankTarget, 1 - Math.exp(-dt * 3.4));
  p.pitch = lerp(p.pitch, pitchTarget, 1 - Math.exp(-dt * 2.6));

  if (keys.has("w")) p.throttle = clamp(p.throttle + dt * 0.55, 0, 1);
  if (keys.has("s")) p.throttle = clamp(p.throttle - dt * 0.55, 0, 1);
  const boost = keys.has("shift") || mouse.down;

  // Airspeed chases the throttle setting; climbing bleeds speed, diving gains.
  const targetSpeed = 62 + p.throttle * 128 + (boost ? 26 : 0);
  p.speed += (targetSpeed - p.speed) * dt * 0.55;
  p.speed -= Math.sin(p.pitch) * dt * 34;
  p.speed = clamp(p.speed, 44, 228);

  const stalled = p.speed < 66 && p.pitch > 0.10;
  const speedMs = p.speed * 0.514;
  p.heading += p.bank * dt * clamp(150 / Math.max(p.speed, 60), 0.75, 1.7) * 0.30;
  p.vsi = Math.sin(p.pitch) * speedMs - (stalled ? 9 : 0);
  p.alt += p.vsi * dt;
  p.alt = Math.min(p.alt, 420);
  p.x += Math.sin(p.heading) * speedMs * dt;
  p.z += Math.cos(p.heading) * speedMs * dt;

  // Gentle turbulence low over the valley floor.
  if (p.alt < 70) game.shake = Math.max(game.shake, 0.35);
  game.shake = Math.max(0, game.shake - dt * 1.6);

  checkRing();
  checkGround(stalled);
  if (game.popup) {
    game.popup.age += dt;
    if (game.popup.age > 1.6) game.popup = null;
  }
  setEngine(p.throttle, p.speed, true);
}

function checkRing() {
  const ring = game.rings[game.ringIndex];
  if (!ring) return;
  const p = game.plane;
  const dx = ring.x - p.x;
  const dz = ring.z - p.z;
  const camZ = dx * Math.sin(p.heading) + dz * Math.cos(p.heading);
  const camX = dx * Math.cos(p.heading) - dz * Math.sin(p.heading);
  const dy = p.alt - ring.y;
  const offset = Math.hypot(camX, dy);
  const dist3d = Math.hypot(dx, dz, dy);
  if (dist3d < ring.r * 0.85 || (Math.abs(camZ) < 14 && offset < ring.r)) {
    ring.state = "hit";
    game.hits += 1;
    game.combo += 1;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    const centreBonus = Math.round((1 - offset / ring.r) * 500);
    const gained = 600 + centreBonus + game.combo * 100;
    game.score += gained;
    game.popup = {
      text: `RING ${game.ringIndex + 1}  +${gained}`,
      sub: game.combo > 1 ? `${game.combo}× combo` : centreBonus > 380 ? "dead centre!" : "",
      age: 0, good: true,
    };
    ringChime(game.combo);
    advanceRing();
  } else if (camZ < -30 && dist3d < 320) {
    // Flew past it without threading the hoop.
    ring.state = "missed";
    game.combo = 0;
    game.popup = { text: `RING ${game.ringIndex + 1} MISSED`, sub: "next ring ahead", age: 0, good: false };
    missBuzz();
    advanceRing();
  }
}

function advanceRing() {
  game.ringIndex += 1;
  if (game.ringIndex >= RING_COUNT) finishFlight(true);
}

function checkGround(stalled) {
  const p = game.plane;
  const ground = terrainHeight(p.x, p.z);
  const onStrip =
    (Math.abs(p.x - RUNWAY.x) < RUNWAY.width && p.z > RUNWAY.z0 && p.z < RUNWAY.z1) ||
    (Math.abs(p.x - FINAL_STRIP.x) < FINAL_STRIP.width && p.z > FINAL_STRIP.z0 && p.z < FINAL_STRIP.z1);
  game.terrainWarn = !onStrip && p.alt - ground < 34;
  game.stallWarn = stalled;
  if (game.terrainWarn || stalled) {
    game.warnCooldown -= 1 / 60;
    if (game.warnCooldown <= 0) {
      warningBeep();
      game.warnCooldown = 0.55;
    }
  }
  if (!onStrip && p.alt <= ground + 3) {
    game.mode = "crashed";
    game.shake = 1;
    thud();
    setEngine(0, 0, false);
  }
}

function finishFlight(completedCourse) {
  game.mode = "finished";
  game.completedCourse = completedCourse;
  if (completedCourse) {
    game.score += Math.round(game.clock) * 25;
    fanfare();
  }
  setEngine(0, 0, false);
}

function grade() {
  if (game.hits >= 12) return "S";
  if (game.hits >= 10) return "A";
  if (game.hits >= 8) return "B";
  if (game.hits >= 5) return "C";
  return "D";
}

// --- scenery ----------------------------------------------------------------
function drawSky() {
  const p = game.plane;
  const horizon = 306 + p.pitch * 260;
  const sky = ctx.createLinearGradient(0, 0, 0, horizon + 90);
  sky.addColorStop(0, "#2e5f9e");
  sky.addColorStop(0.45, "#6fa8cf");
  sky.addColorStop(0.78, "#cfe3d8");
  sky.addColorStop(1, "#f6d9a0");
  ctx.fillStyle = sky;
  ctx.fillRect(-260, -260, W + 520, horizon + 360);

  // Low sun, sliding sideways as the plane turns.
  const sunX = W * 0.74 - Math.sin(p.heading) * 520;
  const sunY = horizon - 128 + Math.cos(p.heading) * 26;
  const glow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 210);
  glow.addColorStop(0, "rgba(255,244,196,0.95)");
  glow.addColorStop(0.18, "rgba(255,214,140,0.55)");
  glow.addColorStop(1, "rgba(255,214,140,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - 220, sunY - 220, 440, 440);
  ctx.fillStyle = "#fff3c4";
  ctx.beginPath();
  ctx.arc(sunX, sunY, 27, 0, Math.PI * 2);
  ctx.fill();

  // Clouds drift slowly and parallax against the heading.
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  for (let i = 0; i < 16; i++) {
    const seed = hash2(i, 77);
    const drift = (game.time * (2 + seed * 3)) % (W + 420);
    let cx = ((seed * 1700 + drift - p.heading * 300) % (W + 420) + W + 420) % (W + 420) - 210;
    const cy = 34 + hash2(i, 78) * 168 + p.pitch * 120;
    const s = 0.55 + hash2(i, 79) * 1.15;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 58 * s, 15 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(cx - 34 * s, cy + 5 * s, 38 * s, 11 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 38 * s, cy + 4 * s, 42 * s, 12 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function mountainLayer(baseY, amp, colour, snow, parallax, seedRow) {
  const p = game.plane;
  const offset = -p.heading * parallax;
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(-280, baseY + 130);
  const peaks = [];
  for (let x = -280; x <= W + 280; x += 46) {
    const idx = Math.floor((x - offset) / 46);
    const h = 0.35 + hash2(idx, seedRow) * 0.85;
    const y = baseY - amp * h + Math.sin((x - offset) * 0.004 + seedRow) * amp * 0.16;
    peaks.push([x, y, h]);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W + 280, baseY + 130);
  ctx.closePath();
  ctx.fill();
  if (snow) {
    ctx.fillStyle = "rgba(250,252,255,0.92)";
    for (const [x, y, h] of peaks) {
      if (h < 0.92) continue;
      ctx.beginPath();
      ctx.moveTo(x - 17, y + 19);
      ctx.lineTo(x, y - 1);
      ctx.lineTo(x + 17, y + 19);
      ctx.lineTo(x + 6, y + 12);
      ctx.lineTo(x, y + 18);
      ctx.lineTo(x - 7, y + 11);
      ctx.closePath();
      ctx.fill();
    }
  }
}

function drawMountains() {
  const horizon = 306 + game.plane.pitch * 260;
  mountainLayer(horizon - 6, 168, "#7d94b8", true, 190, 41);
  mountainLayer(horizon + 8, 112, "#5d7d68", false, 320, 42);
  // Flat-topped mesas flanking the valley.
  mountainLayer(horizon + 26, 58, "#8a6a4e", false, 470, 43);
}

const FIELD_COLOURS = [
  "#7fae56", "#93bb5e", "#6f9c4c", "#c9b26a", "#86a95c",
  "#a8bf6a", "#77975a", "#d3bd7d", "#5f8f52", "#9db56b",
];

function drawGround() {
  const p = game.plane;
  const horizon = 306 + p.pitch * 260;
  ctx.fillStyle = "#7fae56";
  ctx.fillRect(-280, horizon, W + 560, H - horizon + 280);

  // Patchwork fields: camera-space depth bands coloured by world cell.
  const depths = [16, 26, 40, 58, 82, 114, 156, 212, 286, 384, 514, 688, 920, 1230, 1650, 2300, 3200];
  for (let d = depths.length - 2; d >= 0; d--) {
    const zNear = depths[d];
    const zFar = depths[d + 1];
    const span = Math.max(340, zFar * 1.55);
    const steps = 14;
    for (let s = 0; s < steps; s++) {
      const x0 = -span + (2 * span * s) / steps;
      const x1 = -span + (2 * span * (s + 1)) / steps;
      const mid = groundPoint((x0 + x1) / 2, (zNear + zFar) / 2);
      const cell = hash2(Math.floor(mid.x / 190), Math.floor(mid.z / 190));
      const nearRiver = Math.abs(mid.x - riverX(mid.z)) < 120;
      ctx.fillStyle = nearRiver && cell > 0.35
        ? "#8fbf6d"
        : FIELD_COLOURS[Math.floor(cell * FIELD_COLOURS.length) % FIELD_COLOURS.length];
      const yNear = horizon + (p.alt / zNear) * FOCAL;
      const yFar = horizon + (p.alt / zFar) * FOCAL;
      ctx.beginPath();
      ctx.moveTo(W / 2 + (x0 / zNear) * FOCAL, yNear);
      ctx.lineTo(W / 2 + (x1 / zNear) * FOCAL, yNear);
      ctx.lineTo(W / 2 + (x1 / zFar) * FOCAL, yFar);
      ctx.lineTo(W / 2 + (x0 / zFar) * FOCAL, yFar);
      ctx.closePath();
      ctx.fill();
    }
  }

  drawRiverAndRoad();

  // Warm haze toward the horizon.
  const haze = ctx.createLinearGradient(0, horizon - 30, 0, horizon + 190);
  haze.addColorStop(0, "rgba(246,217,160,0.55)");
  haze.addColorStop(1, "rgba(246,217,160,0)");
  ctx.fillStyle = haze;
  ctx.fillRect(-280, horizon - 30, W + 560, 220);
}

function drawRibbon(offsetFn, width, colour, shine) {
  const p = game.plane;
  let prev = null;
  for (let z = Math.floor((p.z - 240) / 60) * 60; z < p.z + 3000; z += 60) {
    const pt = project(offsetFn(z), 0, z);
    if (pt && prev) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = clamp(width * pt.scale, 1, 130);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      if (shine) {
        ctx.strokeStyle = shine;
        ctx.lineWidth = clamp(width * 0.34 * pt.scale, 0.6, 42);
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
      }
    }
    prev = pt;
  }
}

function drawRiverAndRoad() {
  // Sandy banks, then the river itself with a sunlit spine.
  drawRibbon((z) => riverX(z), 86, "#d8c491");
  drawRibbon((z) => riverX(z), 62, "#3f83b8", "rgba(190,228,250,0.75)");
  // A country road running beside the river, with a dashed centre line.
  drawRibbon((z) => riverX(z) + 128, 15, "#6b6f72");
  const p = game.plane;
  ctx.fillStyle = "rgba(255,244,200,0.9)";
  for (let z = Math.floor((p.z - 120) / 46) * 46; z < p.z + 2200; z += 46) {
    const pt = project(riverX(z) + 128, 0, z);
    if (!pt) continue;
    const w = clamp(1.6 * pt.scale, 0.6, 7);
    const len = clamp(9 * pt.scale, 1, 34);
    ctx.fillRect(pt.x - w / 2, pt.y - len / 2, w, len);
  }
}

function drawRunway(strip) {
  const corners = [
    project(strip.x - strip.width / 2, 0, strip.z0),
    project(strip.x + strip.width / 2, 0, strip.z0),
    project(strip.x + strip.width / 2, 0, strip.z1),
    project(strip.x - strip.width / 2, 0, strip.z1),
  ];
  if (corners.some((c) => !c)) return;
  ctx.fillStyle = "#3c4148";
  ctx.beginPath();
  corners.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = 2;
  ctx.stroke();
  // Threshold bars and centreline dashes.
  ctx.fillStyle = "#f4f6f8";
  for (let i = -2; i <= 2; i++) {
    const a = project(strip.x + i * strip.width * 0.17, 0, strip.z0 + 14);
    const b = project(strip.x + i * strip.width * 0.17, 0, strip.z0 + 58);
    if (a && b) {
      ctx.lineWidth = clamp(3.4 * a.scale, 1, 16);
      ctx.strokeStyle = "#f4f6f8";
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }
  for (let z = strip.z0 + 90; z < strip.z1 - 40; z += 64) {
    const a = project(strip.x, 0, z);
    const b = project(strip.x, 0, z + 30);
    if (!a || !b) continue;
    ctx.lineWidth = clamp(1.8 * a.scale, 0.8, 9);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  // Edge lights glowing amber.
  for (let z = strip.z0; z <= strip.z1; z += 72) {
    for (const side of [-1, 1]) {
      const pt = project(strip.x + side * (strip.width / 2 + 3), 1, z);
      if (!pt) continue;
      const r = clamp(1.5 * pt.scale, 1.2, 6);
      ctx.fillStyle = "rgba(255,190,80,0.35)";
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r * 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffcf7a";
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2); ctx.fill();
    }
  }
}

// Trees, farmhouses, barns, rocks and a windmill scattered by world cell.
function drawFeatures() {
  const p = game.plane;
  const items = [];
  const cell = 130;
  const cx0 = Math.floor((p.x - 1500) / cell);
  const cx1 = Math.floor((p.x + 1500) / cell);
  const cz0 = Math.floor((p.z - 200) / cell);
  const cz1 = Math.floor((p.z + 2400) / cell);
  for (let gx = cx0; gx <= cx1; gx++) {
    for (let gz = cz0; gz <= cz1; gz++) {
      const h = hash2(gx, gz);
      if (h < 0.34) continue;
      const wx = gx * cell + hash2(gx, gz + 9) * cell;
      const wz = gz * cell + hash2(gx + 9, gz) * cell;
      if (Math.abs(wx - riverX(wz)) < 78) continue;
      if (Math.abs(wx - RUNWAY.x) < 90 && wz > RUNWAY.z0 - 80 && wz < RUNWAY.z1 + 80) continue;
      const pt = project(wx, 0, wz);
      if (!pt || pt.z > 2300 || pt.x < -180 || pt.x > W + 180) continue;
      items.push({ pt, h, wx, wz });
    }
  }
  items.sort((a, b) => b.pt.z - a.pt.z);
  for (const { pt, h } of items) {
    const s = pt.scale;
    if (h > 0.965) drawWindmill(pt.x, pt.y, s);
    else if (h > 0.90) drawHouse(pt.x, pt.y, s, h);
    else if (h > 0.82) drawBarn(pt.x, pt.y, s);
    else if (h > 0.76) drawRock(pt.x, pt.y, s, h);
    else drawTree(pt.x, pt.y, s, h);
  }
}

function shadowEllipse(x, y, rx, ry) {
  ctx.fillStyle = "rgba(30,50,25,0.28)";
  ctx.beginPath();
  ctx.ellipse(x + rx * 0.35, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawTree(x, y, s, h) {
  const height = clamp((11 + h * 9) * s, 2, 120);
  const width = height * 0.62;
  shadowEllipse(x, y, width * 0.55, height * 0.07);
  ctx.fillStyle = "#6b4a2f";
  ctx.fillRect(x - width * 0.045, y - height * 0.34, width * 0.09, height * 0.34);
  const greens = ["#3e7a3c", "#4c8a42", "#35703e", "#5a9648"];
  ctx.fillStyle = greens[Math.floor(h * 40) % greens.length];
  for (const [ox, oy, r] of [[0, -0.72, 0.42], [-0.26, -0.52, 0.3], [0.26, -0.52, 0.3], [0, -0.42, 0.34]]) {
    ctx.beginPath();
    ctx.arc(x + ox * width, y + oy * height, r * width, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(255,230,160,0.35)";
  ctx.beginPath();
  ctx.arc(x - width * 0.14, y - height * 0.8, width * 0.2, 0, Math.PI * 2);
  ctx.fill();
}

function drawHouse(x, y, s, h) {
  const w = clamp(17 * s, 3, 150);
  const wallH = w * 0.42;
  shadowEllipse(x, y, w * 0.62, w * 0.09);
  ctx.fillStyle = h > 0.95 ? "#f2e4c8" : "#e8dcc4";
  ctx.fillRect(x - w / 2, y - wallH, w, wallH);
  ctx.fillStyle = "#9c4a38";
  ctx.beginPath();
  ctx.moveTo(x - w * 0.58, y - wallH);
  ctx.lineTo(x, y - wallH - w * 0.34);
  ctx.lineTo(x + w * 0.58, y - wallH);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#ffe9a8";
  const win = Math.max(1.4, w * 0.11);
  ctx.fillRect(x - w * 0.32, y - wallH * 0.72, win, win);
  ctx.fillRect(x + w * 0.18, y - wallH * 0.72, win, win);
  ctx.fillStyle = "#6b4a2f";
  ctx.fillRect(x - win * 0.4, y - wallH * 0.55, win * 0.8, wallH * 0.55);
}

function drawBarn(x, y, s) {
  const w = clamp(21 * s, 3, 170);
  const wallH = w * 0.46;
  shadowEllipse(x, y, w * 0.64, w * 0.09);
  ctx.fillStyle = "#a83c30";
  ctx.fillRect(x - w / 2, y - wallH, w, wallH);
  ctx.fillStyle = "#7c2d24";
  ctx.beginPath();
  ctx.moveTo(x - w * 0.56, y - wallH);
  ctx.lineTo(x - w * 0.28, y - wallH - w * 0.3);
  ctx.lineTo(x + w * 0.28, y - wallH - w * 0.3);
  ctx.lineTo(x + w * 0.56, y - wallH);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(255,240,220,0.85)";
  ctx.lineWidth = Math.max(1, w * 0.03);
  ctx.strokeRect(x - w * 0.18, y - wallH * 0.78, w * 0.36, wallH * 0.78);
  ctx.beginPath();
  ctx.moveTo(x - w * 0.18, y - wallH * 0.78);
  ctx.lineTo(x + w * 0.18, y);
  ctx.moveTo(x + w * 0.18, y - wallH * 0.78);
  ctx.lineTo(x - w * 0.18, y);
  ctx.stroke();
}

function drawRock(x, y, s, h) {
  const w = clamp((7 + h * 8) * s, 2, 90);
  shadowEllipse(x, y, w * 0.6, w * 0.1);
  ctx.fillStyle = "#8d8578";
  ctx.beginPath();
  ctx.moveTo(x - w / 2, y);
  ctx.lineTo(x - w * 0.28, y - w * 0.52);
  ctx.lineTo(x + w * 0.08, y - w * 0.68);
  ctx.lineTo(x + w * 0.44, y - w * 0.3);
  ctx.lineTo(x + w / 2, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.beginPath();
  ctx.moveTo(x - w * 0.28, y - w * 0.52);
  ctx.lineTo(x + w * 0.08, y - w * 0.68);
  ctx.lineTo(x + w * 0.12, y - w * 0.3);
  ctx.lineTo(x - w * 0.1, y - w * 0.28);
  ctx.closePath();
  ctx.fill();
}

function drawWindmill(x, y, s) {
  const hgt = clamp(30 * s, 6, 230);
  shadowEllipse(x, y, hgt * 0.3, hgt * 0.05);
  ctx.strokeStyle = "#d9dee2";
  ctx.lineWidth = Math.max(1.2, hgt * 0.035);
  ctx.beginPath();
  ctx.moveTo(x - hgt * 0.16, y);
  ctx.lineTo(x, y - hgt);
  ctx.lineTo(x + hgt * 0.16, y);
  ctx.moveTo(x - hgt * 0.1, y - hgt * 0.42);
  ctx.lineTo(x + hgt * 0.1, y - hgt * 0.42);
  ctx.stroke();
  const hubY = y - hgt;
  const blade = hgt * 0.34;
  const spin = game.time * 1.6;
  ctx.strokeStyle = "#f4f7f9";
  ctx.lineWidth = Math.max(1.4, hgt * 0.045);
  for (let i = 0; i < 3; i++) {
    const a = spin + (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.moveTo(x, hubY);
    ctx.lineTo(x + Math.cos(a) * blade, hubY + Math.sin(a) * blade);
    ctx.stroke();
  }
  ctx.fillStyle = "#c8433a";
  ctx.beginPath();
  ctx.arc(x, hubY, Math.max(2, hgt * 0.05), 0, Math.PI * 2);
  ctx.fill();
}

function drawRings() {
  // Far rings first so the active hoop draws on top.
  const sorted = game.rings
    .map((ring, i) => ({ ring, i, pt: project(ring.x, ring.y, ring.z) }))
    .filter((e) => e.pt && e.pt.z < 3200)
    .sort((a, b) => b.pt.z - a.pt.z);
  for (const { ring, i, pt } of sorted) {
    const active = i === game.ringIndex && game.mode !== "finished";
    const radius = ring.r * pt.scale;
    if (radius < 3) continue;
    const pulse = active ? 1 + Math.sin(game.time * 4.2) * 0.035 : 1;
    const rx = radius * pulse;
    const ry = radius * 0.94 * pulse;
    // Support glow and halo.
    if (active) {
      const halo = ctx.createRadialGradient(pt.x, pt.y, rx * 0.4, pt.x, pt.y, rx * 1.7);
      halo.addColorStop(0, "rgba(255,196,64,0.30)");
      halo.addColorStop(1, "rgba(255,196,64,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, rx * 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    const colours = {
      pending: active ? "#ffc93c" : "rgba(255,201,60,0.55)",
      hit: "rgba(84,220,140,0.75)",
      missed: "rgba(150,155,165,0.5)",
    };
    ctx.strokeStyle = colours[ring.state];
    ctx.lineWidth = clamp(2.6 * pt.scale, 2, 26);
    ctx.beginPath();
    ctx.ellipse(pt.x, pt.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = active ? "rgba(255,246,214,0.95)" : "rgba(255,255,255,0.35)";
    ctx.lineWidth = clamp(0.8 * pt.scale, 1, 7);
    ctx.beginPath();
    ctx.ellipse(pt.x, pt.y, rx * 0.9, ry * 0.9, 0, 0, Math.PI * 2);
    ctx.stroke();
    // Chevrons pointing into the active hoop.
    if (active && rx > 26) {
      ctx.fillStyle = "#fff2c8";
      for (const side of [-1, 1]) {
        const cxp = pt.x + side * rx * 1.22;
        ctx.beginPath();
        ctx.moveTo(cxp, pt.y - ry * 0.16);
        ctx.lineTo(cxp - side * rx * 0.17, pt.y);
        ctx.lineTo(cxp, pt.y + ry * 0.16);
        ctx.closePath();
        ctx.fill();
      }
    }
    if (rx > 20) {
      ctx.fillStyle = active ? "#5a3c00" : "rgba(60,50,20,0.75)";
      ctx.font = `800 ${clamp(radius * 0.42, 11, 44)}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), pt.x, pt.y - ry - clamp(radius * 0.3, 10, 30));
    }
  }
}

// --- the aircraft -----------------------------------------------------------
// Rear chase view of a little red-and-cream pusher plane, "SR-7".
function drawPlane() {
  const p = game.plane;
  const bob = Math.sin(game.time * 2.1) * 3;
  const cx = W / 2 + Math.sin(game.time * 1.3) * 2;
  const cy = 452 + bob - p.pitch * 46;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(p.bank * 0.34);

  // Propeller disc behind the fuselage (pusher layout), blurred by speed.
  const propR = 64;
  const spin = game.time * (14 + p.throttle * 26);
  ctx.fillStyle = "rgba(40,44,52,0.16)";
  ctx.beginPath();
  ctx.arc(0, 26, propR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(240,244,248,0.35)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 26, propR - 3, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 3; i++) {
    const a = spin + (i * Math.PI * 2) / 3;
    ctx.save();
    ctx.translate(0, 26);
    ctx.rotate(a);
    ctx.fillStyle = "rgba(52,56,64,0.55)";
    ctx.beginPath();
    ctx.ellipse(0, -propR * 0.55, 7, propR * 0.48, 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f2c14e";
    ctx.beginPath();
    ctx.ellipse(2, -propR * 0.94, 6, 9, 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Main wing, tapered with red tips and cream centre section.
  const wingY = 6;
  const span = 238;
  for (const side of [-1, 1]) {
    const grad = ctx.createLinearGradient(side * 30, 0, side * span, 0);
    grad.addColorStop(0, "#f3ead6");
    grad.addColorStop(0.72, "#e9dcc0");
    grad.addColorStop(0.86, "#c8433a");
    grad.addColorStop(1, "#a9342c");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(side * 26, wingY - 17);
    ctx.lineTo(side * span, wingY - 30 + Math.abs(p.bank) * -6);
    ctx.lineTo(side * (span + 8), wingY - 12);
    ctx.lineTo(side * (span - 6), wingY + 12);
    ctx.lineTo(side * 30, wingY + 20);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(90,60,40,0.35)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Aileron hinge line and panel ribs.
    ctx.strokeStyle = "rgba(120,90,60,0.4)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(side * 120, wingY - 23);
    ctx.lineTo(side * 228, wingY - 8);
    ctx.stroke();
    for (const fx of [0.32, 0.48, 0.64]) {
      ctx.beginPath();
      ctx.moveTo(side * span * fx, wingY - 17 - fx * 10);
      ctx.lineTo(side * span * fx, wingY + 16 - fx * 6);
      ctx.stroke();
    }
    // Wingtip navigation light, lit.
    const lightX = side * (span + 4);
    const lightY = wingY - 10;
    const glow = ctx.createRadialGradient(lightX, lightY, 1, lightX, lightY, 22);
    glow.addColorStop(0, side < 0 ? "rgba(255,70,60,0.9)" : "rgba(70,255,150,0.9)");
    glow.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(lightX, lightY, 22, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = side < 0 ? "#ff5040" : "#3fe08a";
    ctx.beginPath(); ctx.arc(lightX, lightY, 4.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = "rgba(90,50,30,0.75)";
  ctx.font = "800 17px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("SR-7", -148, wingY + 3);
  ctx.fillText("SR-7", 148, wingY + 3);

  // Tailplane and fin.
  for (const side of [-1, 1]) {
    ctx.fillStyle = "#c8433a";
    ctx.beginPath();
    ctx.moveTo(side * 14, 66);
    ctx.lineTo(side * 96, 52);
    ctx.lineTo(side * 102, 66);
    ctx.lineTo(side * 16, 82);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = "#c8433a";
  ctx.beginPath();
  ctx.moveTo(-7, 78);
  ctx.quadraticCurveTo(-9, 6, 0, -34);
  ctx.quadraticCurveTo(10, 8, 8, 78);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#f3ead6";
  ctx.beginPath();
  ctx.moveTo(-4, 30);
  ctx.quadraticCurveTo(0, -20, 3, -30);
  ctx.quadraticCurveTo(6, 4, 5, 30);
  ctx.closePath();
  ctx.fill();
  // Tail strobe.
  const strobe = (game.time % 1.1) < 0.09;
  ctx.fillStyle = strobe ? "#ffffff" : "rgba(255,255,255,0.35)";
  ctx.beginPath(); ctx.arc(0, 84, strobe ? 5 : 3, 0, Math.PI * 2); ctx.fill();

  // Fuselage teardrop over the wing centre.
  const body = ctx.createLinearGradient(-34, 0, 34, 0);
  body.addColorStop(0, "#d9c9a8");
  body.addColorStop(0.38, "#f7efdb");
  body.addColorStop(0.62, "#f1e5cc");
  body.addColorStop(1, "#c9b48c");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, -92);
  ctx.quadraticCurveTo(30, -66, 33, -6);
  ctx.quadraticCurveTo(34, 48, 17, 82);
  ctx.quadraticCurveTo(0, 94, -17, 82);
  ctx.quadraticCurveTo(-34, 48, -33, -6);
  ctx.quadraticCurveTo(-30, -66, 0, -92);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(110,80,50,0.4)";
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // Cheatline stripe.
  ctx.fillStyle = "#c8433a";
  ctx.beginPath();
  ctx.moveTo(-33, 22);
  ctx.quadraticCurveTo(0, 34, 33, 22);
  ctx.lineTo(31, 38);
  ctx.quadraticCurveTo(0, 50, -31, 38);
  ctx.closePath();
  ctx.fill();

  // Canopy glass with sky reflection and a pilot silhouette.
  const glass = ctx.createLinearGradient(-20, -84, 22, -18);
  glass.addColorStop(0, "#bfe2f2");
  glass.addColorStop(0.5, "#5d94b8");
  glass.addColorStop(1, "#2e5a7c");
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.moveTo(0, -86);
  ctx.quadraticCurveTo(21, -72, 22, -34);
  ctx.quadraticCurveTo(20, -14, 0, -10);
  ctx.quadraticCurveTo(-20, -14, -22, -34);
  ctx.quadraticCurveTo(-21, -72, 0, -86);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(28,36,48,0.78)";
  ctx.beginPath();
  ctx.arc(0, -44, 10.5, 0, Math.PI * 2); // helmet
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, -22, 13, 10, 0, 0, Math.PI * 2); // shoulders
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.beginPath();
  ctx.ellipse(-9, -62, 5, 15, 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(40,60,80,0.65)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-22, -34);
  ctx.quadraticCurveTo(0, -26, 22, -34);
  ctx.stroke();

  // Fixed landing gear with wheel spats.
  ctx.strokeStyle = "#4a4f57";
  ctx.lineWidth = 5;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 24, 62);
    ctx.lineTo(side * 52, 104);
    ctx.stroke();
    ctx.fillStyle = "#2c2f36";
    ctx.beginPath();
    ctx.ellipse(side * 54, 112, 10, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#c8433a";
    ctx.beginPath();
    ctx.ellipse(side * 54, 104, 11, 9, 0, Math.PI, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// --- instruments ------------------------------------------------------------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function gauge(cx, cy, r, label, valueText, frac, colour) {
  // Lit amber instrument face with tick ring and needle.
  const face = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
  face.addColorStop(0, "#3d3423");
  face.addColorStop(0.75, "#241d12");
  face.addColorStop(1, "#151009");
  ctx.fillStyle = "#0d0f14";
  ctx.beginPath(); ctx.arc(cx, cy, r + 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = face;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(255,196,92,0.5)";
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(cx, cy, r - 1, 0, Math.PI * 2); ctx.stroke();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    const inner = i % 5 === 0 ? r * 0.74 : r * 0.82;
    ctx.strokeStyle = i >= 9 ? "#ff7a5c" : "#ffd98a";
    ctx.lineWidth = i % 5 === 0 ? 2.6 : 1.4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * r * 0.92, cy + Math.sin(a) * r * 0.92);
    ctx.stroke();
  }
  const needleA = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 3.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(needleA) * r * 0.18, cy - Math.sin(needleA) * r * 0.18);
  ctx.lineTo(cx + Math.cos(needleA) * r * 0.8, cy + Math.sin(needleA) * r * 0.8);
  ctx.stroke();
  ctx.fillStyle = "#f2c14e";
  ctx.beginPath(); ctx.arc(cx, cy, 4.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#ffdf9e";
  ctx.font = "700 10.5px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(label, cx, cy + r * 0.46);
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 15px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText(valueText, cx, cy + r * 0.72);
}

function attitudeBall(cx, cy, r) {
  const p = game.plane;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-p.bank);
  const pitchPx = p.pitch * r * 1.5;
  ctx.fillStyle = "#4d94c9";
  ctx.fillRect(-r * 1.5, -r * 1.5 + pitchPx, r * 3, r * 1.5);
  ctx.fillStyle = "#8a6a42";
  ctx.fillRect(-r * 1.5, pitchPx, r * 3, r * 1.5);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r * 1.5, pitchPx);
  ctx.lineTo(r * 1.5, pitchPx);
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = "rgba(255,196,92,0.65)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = "#ffd23c";
  ctx.lineWidth = 3.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy);
  ctx.lineTo(cx - r * 0.2, cy);
  ctx.lineTo(cx, cy + r * 0.16);
  ctx.lineTo(cx + r * 0.2, cy);
  ctx.lineTo(cx + r * 0.62, cy);
  ctx.stroke();
  ctx.fillStyle = "#ffdf9e";
  ctx.font = "700 10.5px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("ATTITUDE", cx, cy + r + 15);
}

function drawDashboard() {
  const p = game.plane;
  const top = 604;
  const panel = ctx.createLinearGradient(0, top, 0, H);
  panel.addColorStop(0, "rgba(24,28,38,0.94)");
  panel.addColorStop(1, "rgba(12,14,20,0.97)");
  ctx.fillStyle = panel;
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, top + 34);
  ctx.quadraticCurveTo(W * 0.28, top - 16, W / 2, top - 8);
  ctx.quadraticCurveTo(W * 0.72, top - 16, W, top + 34);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(255,196,92,0.35)";
  ctx.lineWidth = 2;
  ctx.stroke();

  const altFt = Math.round(p.alt * 3.281);
  gauge(118, 664, 44, "ALT · FT", altFt.toLocaleString("en-US"), p.alt / 420, "#ffd23c");
  gauge(238, 664, 44, "SPEED · KT", String(Math.round(p.speed)), p.speed / 230, "#6ee7a0");
  attitudeBall(640, 656, 40);
  gauge(1042, 664, 44, "HEADING", `${String(Math.round(deg(p.heading))).padStart(3, "0")}°`, deg(p.heading) / 360, "#7cc7ff");
  gauge(1162, 664, 44, "VSI · M/S", `${p.vsi >= 0 ? "+" : ""}${p.vsi.toFixed(0)}`, (p.vsi + 22) / 44, "#ffb35c");

  // Throttle quadrant with a moving lever.
  const tx = 352;
  const ty = 628;
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  roundRect(tx, ty, 190, 16, 8);
  ctx.fill();
  const thrGrad = ctx.createLinearGradient(tx, 0, tx + 190, 0);
  thrGrad.addColorStop(0, "#57b06a");
  thrGrad.addColorStop(0.75, "#f2c14e");
  thrGrad.addColorStop(1, "#e05240");
  ctx.fillStyle = thrGrad;
  roundRect(tx, ty, 190 * p.throttle, 16, 8);
  ctx.fill();
  ctx.fillStyle = "#f4f6f8";
  roundRect(tx + 190 * p.throttle - 6, ty - 7, 12, 30, 5);
  ctx.fill();
  ctx.fillStyle = "#ffdf9e";
  ctx.font = "700 11px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(`THROTTLE ${Math.round(p.throttle * 100)}%`, tx, ty + 40);
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.font = "600 10.5px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText("W / S or mouse wheel", tx, ty + 57);

  // Annunciator lamps.
  const lamps = [
    ["STALL", game.stallWarn, "#ff5040"],
    ["TERRAIN", game.terrainWarn, "#ffb020"],
    ["BOOST", keys.has("shift") || mouse.down, "#57b6ff"],
    [isMuted() ? "MUTED" : "SOUND", !isMuted(), "#6ee7a0"],
  ];
  lamps.forEach(([label, on, colour], i) => {
    const lx = 742 + i * 64;
    ctx.fillStyle = on ? colour : "rgba(255,255,255,0.13)";
    roundRect(lx, 632, 56, 20, 5);
    ctx.fill();
    if (on) {
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      roundRect(lx, 632, 56, 9, 5);
      ctx.fill();
    }
    ctx.fillStyle = on ? "#14181f" : "rgba(255,255,255,0.45)";
    ctx.font = "800 9.5px 'Segoe UI', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(label, lx + 28, 646);
  });
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.font = "600 10.5px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("← → bank · ↑ ↓ pitch · P pause · R restart", 870, 682);
}

// --- HUD --------------------------------------------------------------------
function hudChip(x, y, w, label, value, accent) {
  ctx.fillStyle = "rgba(13,18,28,0.72)";
  roundRect(x, y, w, 52, 10);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillRect(x, y + 9, 4, 34);
  ctx.textAlign = "left";
  ctx.fillStyle = "rgba(255,255,255,0.66)";
  ctx.font = "700 10.5px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText(label, x + 13, y + 19);
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 21px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText(value, x + 13, y + 43);
}

function drawCompass() {
  const p = game.plane;
  const cx = W / 2;
  const y = 18;
  const w = 360;
  ctx.fillStyle = "rgba(13,18,28,0.72)";
  roundRect(cx - w / 2, y, w, 40, 10);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.stroke();
  const heading = deg(p.heading);
  const pxPerDeg = 3.2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - w / 2 + 4, y + 2, w - 8, 36);
  ctx.clip();
  for (let d = -70; d <= 70; d += 5) {
    const value = Math.round((heading + d) / 5) * 5;
    const x = cx + (value - heading) * pxPerDeg;
    const norm = ((value % 360) + 360) % 360;
    ctx.strokeStyle = norm % 45 === 0 ? "#ffd98a" : "rgba(255,255,255,0.55)";
    ctx.lineWidth = norm % 45 === 0 ? 2.2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y + 26);
    ctx.lineTo(x, y + (norm % 45 === 0 ? 36 : 32));
    ctx.stroke();
    if (norm % 45 === 0) {
      const names = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" };
      ctx.fillStyle = norm === 0 ? "#ff8a70" : "#ffffff";
      ctx.font = "800 14px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(names[norm], x, y + 20);
    }
  }
  ctx.restore();
  ctx.fillStyle = "#ffd23c";
  ctx.beginPath();
  ctx.moveTo(cx - 7, y - 1);
  ctx.lineTo(cx + 7, y - 1);
  ctx.lineTo(cx, y + 9);
  ctx.closePath();
  ctx.fill();
}

function drawHud() {
  const p = game.plane;
  hudChip(18, 16, 148, "ALTITUDE", `${Math.round(p.alt * 3.281).toLocaleString("en-US")} ft`, "#ffd23c");
  hudChip(176, 16, 128, "AIRSPEED", `${Math.round(p.speed)} kt`, "#6ee7a0");
  hudChip(314, 16, 122, "HEADING", `${String(Math.round(deg(p.heading))).padStart(3, "0")}°`, "#7cc7ff");
  drawCompass();
  hudChip(906, 16, 118, "SCORE", game.score.toLocaleString("en-US"), "#ffb35c");
  hudChip(1034, 16, 104, "RINGS", `${game.hits}/${RING_COUNT}`, "#ffc93c");
  const mins = Math.floor(game.clock / 60);
  const secs = Math.floor(game.clock % 60);
  hudChip(1148, 16, 114, "TIME LEFT", `${mins}:${String(secs).padStart(2, "0")}`,
    game.clock < 20 ? "#ff5040" : "#ffffff");

  // Objective pill under the compass, with a bearing arrow to the next ring.
  const ring = game.rings[game.ringIndex];
  if (ring && game.mode !== "finished") {
    const dx = ring.x - p.x;
    const dz = ring.z - p.z;
    const dist = Math.round(Math.hypot(dx, dz));
    const bearing = Math.atan2(dx, dz);
    let rel = bearing - p.heading;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    const label = `RING ${game.ringIndex + 1} OF ${RING_COUNT} · ${dist} m`;
    ctx.font = "800 15px 'Segoe UI', system-ui, sans-serif";
    const w = ctx.measureText(label).width + 64;
    ctx.fillStyle = "rgba(90,60,0,0.78)";
    roundRect(W / 2 - w / 2, 68, w, 34, 17);
    ctx.fill();
    ctx.strokeStyle = "#ffc93c";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.save();
    ctx.translate(W / 2 - w / 2 + 24, 85);
    ctx.rotate(rel);
    ctx.fillStyle = "#ffc93c";
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 7);
    ctx.lineTo(0, 3);
    ctx.lineTo(-7, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#fff3d0";
    ctx.textAlign = "left";
    ctx.fillText(label, W / 2 - w / 2 + 42, 91);
  }

  // Course progress rail on the right edge.
  const railX = W - 26;
  const railTop = 150;
  const railH = 330;
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(railX, railTop);
  ctx.lineTo(railX, railTop + railH);
  ctx.stroke();
  game.rings.forEach((r, i) => {
    const y = railTop + railH - (i / (RING_COUNT - 1)) * railH;
    ctx.fillStyle = r.state === "hit" ? "#54dc8c"
      : r.state === "missed" ? "#8a8f98"
      : i === game.ringIndex ? "#ffc93c" : "rgba(255,255,255,0.75)";
    ctx.beginPath();
    ctx.arc(railX, y, i === game.ringIndex ? 7 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(10,14,20,0.6)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
  });
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.font = "700 10px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("COURSE", railX, railTop - 12);

  // Flight-path marker at screen centre.
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(W / 2, 330, 13, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(W / 2 - 30, 330); ctx.lineTo(W / 2 - 16, 330);
  ctx.moveTo(W / 2 + 16, 330); ctx.lineTo(W / 2 + 30, 330);
  ctx.moveTo(W / 2, 330 - 24); ctx.lineTo(W / 2, 330 - 16);
  ctx.stroke();

  if (game.popup) {
    const a = clamp(1.6 - game.popup.age, 0, 1);
    ctx.globalAlpha = a;
    ctx.textAlign = "center";
    ctx.font = "900 40px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = game.popup.good ? "#ffe08a" : "#ff9a86";
    ctx.strokeStyle = "rgba(20,16,4,0.75)";
    ctx.lineWidth = 6;
    const y = 196 - game.popup.age * 26;
    ctx.strokeText(game.popup.text, W / 2, y);
    ctx.fillText(game.popup.text, W / 2, y);
    if (game.popup.sub) {
      ctx.font = "800 19px 'Segoe UI', system-ui, sans-serif";
      ctx.fillStyle = "#ffffff";
      ctx.strokeText(game.popup.sub, W / 2, y + 30);
      ctx.fillText(game.popup.sub, W / 2, y + 30);
    }
    ctx.globalAlpha = 1;
  }

  if ((game.terrainWarn || game.stallWarn) && game.mode === "flying") {
    const flash = Math.floor(game.time * 3) % 2 === 0;
    if (flash) {
      ctx.fillStyle = "rgba(200,40,30,0.88)";
      roundRect(W / 2 - 118, 118, 236, 36, 9);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = "900 19px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(game.stallWarn ? "⚠ STALL — NOSE DOWN" : "⚠ TERRAIN — CLIMB", W / 2, 143);
    }
  }
}

// --- screens ----------------------------------------------------------------
function panel(x, y, w, h) {
  ctx.fillStyle = "rgba(11,16,26,0.82)";
  roundRect(x, y, w, h, 18);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,201,60,0.55)";
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawTitle() {
  panel(48, 128, 494, 392);
  ctx.textAlign = "left";
  ctx.fillStyle = "#ffc93c";
  ctx.font = "900 54px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText("SKY RUNNER", 92, 202);
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 25px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText("Canyon Ring Run", 94, 238);
  ctx.fillStyle = "rgba(255,255,255,0.86)";
  ctx.font = "500 17.5px 'Segoe UI', system-ui, sans-serif";
  const lines = [
    "Thread all 12 golden rings down the river valley",
    "before the clock runs out. Centre hits and combos",
    "pay bonus points — the hills and the stall buzzer",
    "are less forgiving.",
    "",
    "← → / A D   bank        ↑ ↓   climb & dive",
    "W / S        throttle    mouse   steer",
    "Shift / click boost      P pause · R restart · M mute",
  ];
  lines.forEach((line, i) => ctx.fillText(line, 94, 282 + i * 27));
  const pulse = 0.72 + Math.sin(game.time * 3.4) * 0.28;
  ctx.fillStyle = `rgba(255,201,60,${pulse})`;
  roundRect(94, 452, 300, 46, 12);
  ctx.fill();
  ctx.fillStyle = "#2a1d00";
  ctx.font = "900 20px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("▶  PRESS ENTER TO FLY", 244, 482);
}

function drawEnd() {
  panel(390, 150, 500, 330);
  ctx.textAlign = "center";
  if (game.mode === "crashed") {
    ctx.fillStyle = "#ff8a70";
    ctx.font = "900 46px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("DOWN IN THE VALLEY", W / 2, 228);
    ctx.fillStyle = "rgba(255,255,255,0.88)";
    ctx.font = "500 18px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("The SR-7 met the terrain. Walk away, fly again.", W / 2, 266);
  } else {
    ctx.fillStyle = "#ffc93c";
    ctx.font = "900 46px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(game.completedCourse ? "COURSE COMPLETE!" : "TIME'S UP", W / 2, 228);
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 74px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(grade(), W / 2, 322);
    ctx.font = "700 15px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.fillText("PILOT GRADE", W / 2, 348);
  }
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = "600 19px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText(
    `Rings ${game.hits}/${RING_COUNT} · Best combo ${game.bestCombo}× · Score ${game.score.toLocaleString("en-US")}`,
    W / 2, 398,
  );
  const pulse = 0.72 + Math.sin(game.time * 3.4) * 0.28;
  ctx.fillStyle = `rgba(255,201,60,${pulse})`;
  roundRect(W / 2 - 160, 420, 320, 44, 12);
  ctx.fill();
  ctx.fillStyle = "#2a1d00";
  ctx.font = "900 19px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText("↻  ENTER — FLY AGAIN", W / 2, 449);
}

function drawPaused() {
  ctx.fillStyle = "rgba(8,12,20,0.45)";
  ctx.fillRect(0, 0, W, H);
  panel(465, 262, 350, 170);
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = "900 40px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText("PAUSED", W / 2, 332);
  ctx.font = "600 17px 'Segoe UI', system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillText("P to resume · R to restart", W / 2, 372);
}

// --- frame ------------------------------------------------------------------
function render() {
  const p = game.plane;
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (game.shake > 0) {
    ctx.translate((Math.random() - 0.5) * game.shake * 7, (Math.random() - 0.5) * game.shake * 7);
  }
  // The world rolls against the bank so turns feel real.
  ctx.translate(W / 2, 360);
  ctx.rotate(-p.bank * 0.62);
  ctx.translate(-W / 2, -360);
  drawSky();
  drawMountains();
  drawGround();
  drawRunway(RUNWAY);
  drawRunway(FINAL_STRIP);
  drawFeatures();
  drawRings();
  ctx.restore();

  // Speed streaks at the frame edges when fast or boosting.
  if (game.mode === "flying" && p.speed > 165) {
    ctx.strokeStyle = `rgba(255,255,255,${clamp((p.speed - 165) / 260, 0, 0.4)})`;
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 14; i++) {
      const side = i % 2 === 0 ? 0 : W;
      const y = hash2(i, Math.floor(game.time * 9)) * 520 + 30;
      const len = 46 + hash2(i, 5) * 70;
      ctx.beginPath();
      ctx.moveTo(side, y);
      ctx.lineTo(side + (side === 0 ? len : -len), y + 8);
      ctx.stroke();
    }
  }

  drawPlane();
  drawDashboard();
  drawHud();
  if (game.mode === "title") drawTitle();
  if (game.mode === "paused") drawPaused();
  if (game.mode === "crashed" || game.mode === "finished") drawEnd();
}

// --- screenshot presets -----------------------------------------------------
// ?shot=play|start|low|final freezes a composed frame for the entry shots.
function applyShot(name) {
  game.frozen = true;
  game.shotName = name;
  resetFlight();
  const p = game.plane;
  if (name === "start") {
    game.mode = "title";
    p.x = 0; p.z = -330; p.alt = 30; p.heading = 0;
    p.bank = 0; p.pitch = 0.06; p.speed = 86; p.throttle = 0.78; p.vsi = 4;
    game.time = 2.4;
  } else if (name === "low") {
    game.mode = "flying";
    const ring = game.rings[5];
    game.ringIndex = 5;
    game.hits = 4; game.score = 5210; game.combo = 3; game.clock = 104;
    game.rings.forEach((r, i) => { if (i < 5) r.state = i === 3 ? "missed" : "hit"; });
    p.x = ring.x + 66; p.z = ring.z - 330; p.alt = 62;
    p.heading = Math.atan2(ring.x - p.x, ring.z - p.z);
    p.bank = -0.38; p.pitch = 0.10; p.speed = 151; p.throttle = 0.74; p.vsi = 7;
    game.time = 41;
  } else if (name === "final") {
    game.mode = "flying";
    game.ringIndex = 11;
    game.hits = 11; game.score = 14280; game.combo = 6; game.clock = 38;
    game.rings.forEach((r, i) => { if (i < 11) r.state = "hit"; });
    const ring = game.rings[11];
    p.x = ring.x + 18; p.z = ring.z - 300; p.alt = ring.y + 8;
    p.heading = Math.atan2(ring.x - p.x, ring.z - p.z);
    p.bank = 0.16; p.pitch = -0.03; p.speed = 128; p.throttle = 0.52; p.vsi = -3;
    game.time = 108;
  } else {
    // play: the cover shot — banking toward ring 4 over the river bend.
    game.mode = "flying";
    const ring = game.rings[3];
    game.ringIndex = 3;
    game.hits = 3; game.score = 3980; game.combo = 3; game.clock = 121;
    game.rings.forEach((r, i) => { if (i < 3) r.state = "hit"; });
    p.x = ring.x - 92; p.z = ring.z - 360; p.alt = ring.y + 14;
    p.heading = Math.atan2(ring.x - p.x, ring.z - p.z);
    p.bank = 0.34; p.pitch = 0.05; p.speed = 143; p.throttle = 0.68; p.vsi = 5;
    game.popup = { text: "RING 3  +1,180", sub: "3× combo", age: 0.5, good: true };
    game.time = 26;
  }
}

const params = new URLSearchParams(location.search);
if (params.has("shot")) applyShot(params.get("shot") || "play");

// Small handle for automated play-testing; harmless in normal play.
window.__sky = {
  snapshot: () => ({
    mode: game.mode,
    score: game.score,
    hits: game.hits,
    ringIndex: game.ringIndex,
    clock: game.clock,
    alt: game.plane.alt,
    speed: game.plane.speed,
    headingDeg: deg(game.plane.heading),
  }),
  start: () => { resetFlight(); game.mode = "flying"; },
  step: (seconds) => {
    const steps = Math.round(seconds * 60);
    for (let i = 0; i < steps; i++) update(1 / 60);
    render();
    return window.__sky.snapshot();
  },
};

let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!game.frozen) {
    if (game.mode === "title" || game.mode === "finished" || game.mode === "crashed") {
      game.time += dt; // keep clouds, prop and pulses alive on menus
    }
    update(dt);
  }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
