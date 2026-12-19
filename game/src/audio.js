// Synthesized sound for Sky Runner: engine hum, ring chimes, warnings.
// Everything is generated with WebAudio — no audio files, no network.
let ctx = null;
let engineOsc = null;
let engineGain = null;
let windGain = null;
let muted = false;

export function ensureAudio() {
  if (ctx) {
    if (ctx.state === "suspended") ctx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();

  // Engine: two detuned sawtooths through a low-pass filter.
  engineGain = ctx.createGain();
  engineGain.gain.value = 0;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 420;
  engineOsc = ctx.createOscillator();
  engineOsc.type = "sawtooth";
  engineOsc.frequency.value = 72;
  const sub = ctx.createOscillator();
  sub.type = "triangle";
  sub.frequency.value = 36;
  const subGain = ctx.createGain();
  subGain.gain.value = 0.6;
  engineOsc.connect(filter);
  sub.connect(subGain).connect(filter);
  filter.connect(engineGain).connect(ctx.destination);
  engineOsc.start();
  sub.start();

  // Wind: filtered noise whose level follows airspeed.
  const len = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  noise.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 900;
  band.Q.value = 0.6;
  windGain = ctx.createGain();
  windGain.gain.value = 0;
  noise.connect(band).connect(windGain).connect(ctx.destination);
  noise.start();
}

export function setEngine(throttle, speedKnots, running) {
  if (!ctx || !engineOsc) return;
  const t = ctx.currentTime;
  const level = muted || !running ? 0 : 0.028 + throttle * 0.05;
  engineGain.gain.setTargetAtTime(level, t, 0.12);
  engineOsc.frequency.setTargetAtTime(58 + throttle * 86, t, 0.12);
  const wind = muted || !running ? 0 : Math.min(0.05, Math.max(0, (speedKnots - 70) / 2600));
  windGain.gain.setTargetAtTime(wind, t, 0.2);
}

function tone(freq, start, dur, type = "sine", vol = 0.12) {
  if (!ctx || muted) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  const t0 = ctx.currentTime + start;
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

export function ringChime(combo) {
  const base = 660 + Math.min(combo, 8) * 55;
  tone(base, 0, 0.28, "sine", 0.14);
  tone(base * 1.5, 0.07, 0.34, "sine", 0.11);
  tone(base * 2, 0.14, 0.4, "triangle", 0.07);
}

export function missBuzz() {
  tone(196, 0, 0.22, "square", 0.045);
  tone(147, 0.1, 0.3, "square", 0.045);
}

export function warningBeep() {
  tone(880, 0, 0.09, "square", 0.035);
}

export function fanfare() {
  [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.13, 0.5, "triangle", 0.13));
}

export function thud() {
  tone(64, 0, 0.5, "sine", 0.22);
  tone(48, 0.05, 0.65, "triangle", 0.18);
}

export function toggleMute() {
  muted = !muted;
  return muted;
}

export function isMuted() {
  return muted;
}
