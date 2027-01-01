import fs from 'node:fs';
import path from 'node:path';

const SR = 48000;
const DURATION = 44;
const N = SR * DURATION;
const TAU = Math.PI * 2;

const outDir = path.resolve(import.meta.dirname, '../assets');
fs.mkdirSync(outDir, { recursive: true });

const drumsL = new Float64Array(N);
const drumsR = new Float64Array(N);
const bassL = new Float64Array(N);
const bassR = new Float64Array(N);
const musicL = new Float64Array(N);
const musicR = new Float64Array(N);
const fxL = new Float64Array(N);
const fxR = new Float64Array(N);
const sendL = new Float64Array(N);
const sendR = new Float64Array(N);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function midi(n) {
  return 440 * Math.pow(2, (n - 69) / 12);
}
function panGains(pan) {
  const p = clamp(pan, -1, 1);
  return [Math.cos((p + 1) * Math.PI * 0.25), Math.sin((p + 1) * Math.PI * 0.25)];
}
function addSample(L, R, i, l, r) {
  if (i >= 0 && i < N) {
    L[i] += l;
    R[i] += r;
  }
}
function addSend(i, l, r) {
  if (i >= 0 && i < N) {
    sendL[i] += l;
    sendR[i] += r;
  }
}

let seedState = 0x12345678;
function noise() {
  seedState ^= seedState << 13;
  seedState ^= seedState >>> 17;
  seedState ^= seedState << 5;
  return ((seedState >>> 0) / 0xffffffff) * 2 - 1;
}

// ---------- Waveform / filter primitives ----------
function polyBlep(t, dt) {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}
function sawSample(phase, dt) {
  return 2 * phase - 1 - polyBlep(phase, dt);
}
function squareSample(phase, dt) {
  let v = phase < 0.5 ? 1 : -1;
  v += polyBlep(phase, dt);
  v -= polyBlep((phase + 0.5) % 1, dt);
  return v;
}
function lpCoeff(fc) {
  return 1 - Math.exp((-TAU * Math.min(fc, SR * 0.45)) / SR);
}

const CHORDS = {
  Dm: { root: 73.42, notes: [146.83, 174.61, 220.0, 293.66] },
  Bb: { root: 58.27, notes: [116.54, 146.83, 174.61, 233.08] },
  F: { root: 87.31, notes: [130.81, 174.61, 220.0, 261.63] },
  C: { root: 65.41, notes: [130.81, 164.81, 196.0, 261.63] },
  D: { root: 73.42, notes: [146.83, 185.0, 220.0, 293.66, 369.99] },
};
// 22 bars, 2s per bar, 120 BPM.
const PROGRESSION = ['Dm', 'Dm', 'Dm', 'Bb', 'Dm', 'Bb', 'F', 'C', 'Dm', 'Bb', 'F', 'C', 'Bb', 'F', 'C', 'Dm', 'Bb', 'F', 'C', 'F', 'C', 'D'];

function addPadSection(startBar, endBar, level, brightness = 1600) {
  for (let bar = startBar; bar < endBar; bar += 1) {
    const chord = CHORDS[PROGRESSION[bar]];
    const barStart = bar * 2;
    const dur = 2.35;
    const i0 = Math.round(barStart * SR);
    const i1 = Math.min(N, Math.round((barStart + dur) * SR));
    const attack = 0.18 * SR;
    const release = 0.55 * SR;
    for (const [noteIndex, freq] of chord.notes.entries()) {
      const voices = [
        { detune: -0.006, pan: -0.75, gain: 0.75 },
        { detune: 0.0, pan: 0.0, gain: 0.9 },
        { detune: 0.007, pan: 0.75, gain: 0.75 },
      ];
      if (noteIndex === 0) voices.push({ detune: -0.004, pan: 0.2, gain: 0.45 });
      for (const voice of voices) {
        const f = freq * (1 + voice.detune);
        const dt = f / SR;
        let phase = Math.abs(Math.sin((bar * 31 + noteIndex * 17 + voice.pan * 5) * 12.9898)) % 1;
        let lp = 0;
        let lp2 = 0;
        const a = lpCoeff(brightness * (0.65 + noteIndex * 0.12));
        const [gl, gr] = panGains(voice.pan);
        const baseGain = level * voice.gain;
        for (let i = i0; i < i1; i += 1) {
          const pos = i - i0;
          let env = 1;
          if (pos < attack) env = pos / attack;
          else if (i1 - i < release) env = (i1 - i) / release;
          if (env <= 0) continue;
          const s = sawSample(phase, dt);
          phase += dt;
          if (phase >= 1) phase -= 1;
          lp += a * (s - lp);
          lp2 += 0.5 * (lp - lp2);
          const shimmer = 0.82 + 0.18 * Math.sin(pos * 0.00045 + bar);
          const v = lp2 * env * baseGain * shimmer;
          addSample(musicL, musicR, i, v * gl, v * gr);
          addSend(i, v * gl * 0.18, v * gr * 0.18);
        }
      }
    }
  }
}

function addPluck(start, freq, dur, amp, pan = 0, sendAmount = 0.3) {
  const i0 = Math.round(start * SR);
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  const dt = freq / SR;
  let phase = 0;
  let phase2 = 0.33;
  let lp = 0;
  let lp2 = 0;
  const [gl, gr] = panGains(pan);
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    const env = Math.exp(-t * 7.5) * Math.min(1, t / 0.004);
    const cutoff = 900 + 4200 * Math.exp(-t * 10);
    const a = lpCoeff(cutoff);
    const s = (sawSample(phase, dt) * 0.65 + squareSample(phase2, dt) * 0.35);
    phase += dt;
    phase2 += dt * 1.003;
    if (phase >= 1) phase -= 1;
    if (phase2 >= 1) phase2 -= 1;
    lp += a * (s - lp);
    lp2 += a * (lp - lp2);
    const v = lp2 * env * amp;
    addSample(musicL, musicR, i, v * gl, v * gr);
    if (sendAmount > 0) addSend(i, v * gl * sendAmount, v * gr * sendAmount);
  }
}

function addBassNote(start, dur, freq, amp, brightness = 650, send = 0.04) {
  const i0 = Math.round(start * SR);
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  const dt = freq / SR;
  let phase = 0;
  let phaseSub = 0;
  let lp = 0;
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    let env = Math.min(1, t / 0.008);
    const release = 0.025;
    if (t > dur - release) env *= Math.max(0, (dur - t) / release);
    const cutoff = brightness + 900 * Math.exp(-t * 16);
    const a = lpCoeff(cutoff);
    const saw = sawSample(phase, dt) * 0.7;
    phase += dt;
    if (phase >= 1) phase -= 1;
    phaseSub += dt;
    if (phaseSub >= 1) phaseSub -= 1;
    const sub = Math.sin(phaseSub * TAU) * 0.6;
    lp += a * (saw * 0.8 + sub * 0.55 - lp);
    const v = Math.tanh(lp * 1.5) * env * amp;
    addSample(bassL, bassR, i, v, v);
    if (send > 0) addSend(i, v * send, v * send);
  }
}

// ---------- Drums / FX ----------
function addKick(start, amp = 1, deep = 1, addToSidechain = true) {
  const i0 = Math.round(start * SR);
  const dur = 0.48;
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  let phase = 0;
  let phaseClick = 0;
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    const freq = 44 + 150 * Math.exp(-t * 32) * deep;
    phase += freq / SR;
    const body = Math.sin(phase * TAU) * Math.exp(-t * 8.5);
    const click = Math.sin((phaseClick += (2200 * Math.exp(-t * 60)) / SR) * TAU) * Math.exp(-t * 110) * 0.22;
    const v = Math.tanh((body * 1.5 + click) * 1.1) * amp * Math.min(1, t / 0.002);
    addSample(drumsL, drumsR, i, v, v);
    addSend(i, v * 0.05, v * 0.05);
  }
  if (addToSidechain) sidechainKicks.push({ t: start, depth: 0 });
}

function addSnare(start, amp = 0.7, pan = 0, long = false) {
  const i0 = Math.round(start * SR);
  const dur = long ? 0.42 : 0.3;
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  let tonePhase = 0;
  let lp = 0;
  let hpPrev = 0;
  const [gl, gr] = panGains(pan);
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    const env = Math.exp(-t * (long ? 11 : 16));
    const n = noise();
    const hp = n - hpPrev;
    hpPrev = n;
    lp += 0.55 * (hp - lp);
    tonePhase += (185 + 35 * Math.exp(-t * 30)) / SR;
    const tone = Math.sin(tonePhase * TAU) * Math.exp(-t * 24);
    const v = (lp * 0.9 + tone * 0.35) * env * amp;
    addSample(drumsL, drumsR, i, v * gl, v * gr);
    addSend(i, v * 0.22, v * 0.22);
  }
}

function addClap(start, amp = 0.45) {
  const i0 = Math.round(start * SR);
  const dur = 0.25;
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  let lp = 0;
  let lastNoise = 0;
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    let env = Math.exp(-t * 22);
    if (t < 0.035) env *= 0.45 + 0.55 * Math.abs(Math.sin(t * 520));
    const n = noise();
    const hp = n - lastNoise * 0.92;
    lastNoise = n;
    lp += 0.35 * (hp - lp);
    const v = lp * env * amp;
    addSample(drumsL, drumsR, i, v * 0.9, v * 1.05);
    addSend(i, v * 0.3, v * 0.3);
  }
}

function addHat(start, amp = 0.2, open = false, pan = 0) {
  const i0 = Math.round(start * SR);
  const dur = open ? 0.16 : 0.05;
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  let hp = 0;
  let prev = 0;
  const decay = open ? 16 : 55;
  const [gl, gr] = panGains(pan);
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    const env = Math.exp(-t * decay);
    const n = noise();
    hp = 0.24 * (hp + n - prev);
    prev = n;
    const v = hp * env * amp;
    addSample(drumsL, drumsR, i, v * gl, v * gr);
  }
}

function addCrash(start, amp = 0.5) {
  const i0 = Math.round(start * SR);
  const dur = 2.2;
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  let hpL = 0;
  let hpR = 0;
  let prevL = 0;
  let prevR = 0;
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    const env = Math.exp(-t * 2.4) * Math.min(1, t / 0.004);
    const nl = noise();
    const nr = noise();
    hpL = 0.42 * (hpL + nl - prevL);
    hpR = 0.42 * (hpR + nr - prevR);
    prevL = nl;
    prevR = nr;
    const v = env * amp;
    addSample(fxL, fxR, i, hpL * v, hpR * v);
    addSend(i, hpL * v * 0.4, hpR * v * 0.4);
  }
}

function addImpact(start, amp = 0.9, freq = 42, send = 0.4) {
  const i0 = Math.round(start * SR);
  const dur = 1.8;
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  let phase = 0;
  let lp = 0;
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    const f = freq + 55 * Math.exp(-t * 14);
    phase += f / SR;
    const sub = Math.sin(phase * TAU) * Math.exp(-t * 2.6);
    const n = noise();
    lp += 0.08 * (n - lp);
    const v = (Math.tanh(sub * 1.6) * 0.9 + lp * Math.exp(-t * 10) * 0.5) * amp * Math.min(1, t / 0.003);
    addSample(fxL, fxR, i, v, v);
    addSend(i, v * send, v * send);
  }
}

function addBraam(start, rootFreq, amp = 0.4, dur = 1.9) {
  const i0 = Math.round(start * SR);
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  const layers = [
    { mult: 0.5, detune: -0.005, pan: -0.4, gain: 0.9 },
    { mult: 0.5, detune: 0.004, pan: 0.4, gain: 0.9 },
    { mult: 1.0, detune: -0.006, pan: -0.65, gain: 0.8 },
    { mult: 1.0, detune: 0.007, pan: 0.65, gain: 0.8 },
    { mult: 1.5, detune: -0.003, pan: -0.2, gain: 0.45 },
    { mult: 1.5, detune: 0.005, pan: 0.2, gain: 0.45 },
    { mult: 2.0, detune: 0.004, pan: 0.0, gain: 0.35 },
  ].map((layer) => ({
    ...layer,
    freq: rootFreq * layer.mult * (1 + layer.detune),
    phase: Math.random() * 0.0001 * 1e4 % 1,
    lp: 0,
    lp2: 0,
    gains: panGains(layer.pan),
  }));
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    const env = Math.min(1, t / 0.025) * Math.exp(-t * 1.55);
    const cutoff = 140 + 1500 * Math.exp(-t * 2.2);
    const a = lpCoeff(cutoff);
    let l = 0;
    let r = 0;
    for (const layer of layers) {
      const dt = layer.freq / SR;
      const s = sawSample(layer.phase, dt);
      layer.phase += dt;
      if (layer.phase >= 1) layer.phase -= 1;
      layer.lp += a * (s - layer.lp);
      layer.lp2 += a * (layer.lp - layer.lp2);
      l += layer.lp2 * layer.gain * layer.gains[0];
      r += layer.lp2 * layer.gain * layer.gains[1];
    }
    const drive = 2.2;
    const vl = Math.tanh(l * drive) * env * amp;
    const vr = Math.tanh(r * drive) * env * amp;
    addSample(fxL, fxR, i, vl, vr);
    addSend(i, vl * 0.35, vr * 0.35);
  }
}

function addRiser(start, end, amp = 0.45) {
  const i0 = Math.round(start * SR);
  const i1 = Math.min(N, Math.round(end * SR));
  const len = i1 - i0;
  let lowL = 0;
  let bandL = 0;
  let lowR = 0;
  let bandR = 0;
  let sweepPhaseL = 0;
  let sweepPhaseR = 0;
  for (let i = i0; i < i1; i += 1) {
    const p = (i - i0) / len;
    const env = Math.pow(p, 2.2) * amp;
    const fc = 260 * Math.pow(18, p);
    const f = 2 * Math.sin(Math.PI * Math.min(fc, 12000) / SR);
    const q = 0.6;
    const nl = noise();
    const nr = noise();
    const highL = nl - lowL - q * bandL;
    bandL += f * highL;
    lowL += f * bandL;
    const highR = nr - lowR - q * bandR;
    bandR += f * highR;
    lowR += f * bandR;
    const sweepFreq = 180 * Math.pow(8, p);
    sweepPhaseL += sweepFreq / SR;
    sweepPhaseR += sweepFreq * 1.006 / SR;
    const sawL = sawSample(sweepPhaseL % 1, sweepFreq / SR);
    const sawR = sawSample(sweepPhaseR % 1, (sweepFreq * 1.006) / SR);
    const l = (bandL * 0.75 + sawL * 0.22) * env;
    const r = (bandR * 0.75 + sawR * 0.22) * env;
    addSample(fxL, fxR, i, l, r);
    addSend(i, l * 0.35, r * 0.35);
  }
}

function addReverseCrash(at, dur = 0.8, amp = 0.35) {
  const i0 = Math.round((at - dur) * SR);
  const i1 = Math.round(at * SR);
  let hpL = 0;
  let hpR = 0;
  for (let i = i0; i < i1; i += 1) {
    const p = (i - i0) / (i1 - i0);
    const env = Math.pow(p, 3) * amp;
    const nl = noise();
    const nr = noise();
    hpL = 0.6 * (hpL + nl - (hpL * 0.1));
    hpR = 0.6 * (hpR + nr - (hpR * 0.1));
    addSample(fxL, fxR, i, hpL * env, hpR * env);
  }
}

function addBell(start, freq, dur, amp, pan = 0, send = 0.5) {
  const i0 = Math.round(start * SR);
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  const partials = [
    { mult: 1, gain: 1, decay: 1.8 },
    { mult: 2.0, gain: 0.36, decay: 2.6 },
    { mult: 2.76, gain: 0.22, decay: 3.4 },
    { mult: 4.07, gain: 0.1, decay: 5.5 },
  ];
  const [gl, gr] = panGains(pan);
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    const attack = Math.min(1, t / 0.006);
    let s = 0;
    for (const p of partials) {
      s += Math.sin(t * TAU * freq * p.mult) * p.gain * Math.exp(-t * p.decay);
    }
    const v = s * attack * amp;
    addSample(musicL, musicR, i, v * gl, v * gr);
    if (send > 0) addSend(i, v * gl * send, v * gr * send);
  }
}

function addLeadNote(start, dur, freq, amp = 0.085, octaveDouble = false, send = 0.32) {
  const i0 = Math.round(start * SR);
  const i1 = Math.min(N, i0 + Math.round(dur * SR));
  const voices = [
    { detune: -0.004, pan: -0.35, gain: 0.55, octave: 1 },
    { detune: 0.004, pan: 0.35, gain: 0.55, octave: 1 },
    { detune: 0, pan: 0, gain: 0.75, octave: 1 },
  ];
  if (octaveDouble) voices.push({ detune: 0.002, pan: 0.12, gain: 0.42, octave: 2 });
  const state = voices.map((v) => ({ ...v, f: freq * v.octave * (1 + v.detune), phase: 0.19, phase2: 0.41, lp: 0, lp2: 0, gains: panGains(v.pan) }));
  for (let i = i0; i < i1; i += 1) {
    const t = (i - i0) / SR;
    const attack = Math.min(1, t / 0.015);
    const releaseT = 0.06;
    const rel = t > dur - releaseT ? Math.max(0, (dur - t) / releaseT) : 1;
    const env = attack * rel * (0.82 + 0.18 * Math.sin(t * 5.2 * TAU) * Math.min(1, t / 0.25));
    const vib = 1 + 0.004 * Math.sin(t * TAU * 5.4) * Math.min(1, t / 0.35);
    let l = 0;
    let r = 0;
    for (const v of state) {
      const f = v.f * vib;
      const dt = f / SR;
      const sw = sawSample(v.phase, dt) * 0.55 + squareSample(v.phase2, dt) * 0.25;
      v.phase = (v.phase + dt) % 1;
      v.phase2 = (v.phase2 + dt * 0.997) % 1;
      const a = lpCoeff(2100 + 1500 * Math.exp(-t * 4));
      v.lp += a * (sw - v.lp);
      v.lp2 += a * (v.lp - v.lp2);
      l += v.lp2 * v.gain * v.gains[0];
      r += v.lp2 * v.gain * v.gains[1];
    }
    const vl = l * env * amp;
    const vr = r * env * amp;
    addSample(musicL, musicR, i, vl, vr);
    addSend(i, vl * send, vr * send);
  }
}

// ---------- Arrangement ----------
const sidechainKicks = [];

// Pads / choir bed across sections with dynamics.
addPadSection(0, 2, 0.028, 900); // intro drone
addPadSection(2, 4, 0.042, 1300); // build
addPadSection(4, 12, 0.062, 1900); // main drop
addPadSection(12, 15, 0.07, 2100); // privacy lift (wider)
addPadSection(15, 19, 0.078, 2300); // final drop
addPadSection(19, 22, 0.06, 1700); // outro

// Intro: ticking pulse + heartbeat + riser + soft sub.
for (let t = 0.0; t < 4.0; t += 0.25) {
  const p = t / 4;
  addHat(t, 0.05 + p * 0.06, false, Math.sin(t * 3) * 0.4);
}
for (const [t, amp] of [[0, 0.4], [1.0, 0.45], [2.0, 0.5], [2.5, 0.55], [3.0, 0.62], [3.5, 0.7]]) {
  addKick(t, amp, 1.1, t >= 2.0);
}
addBassNote(0, 1.9, CHORDS.Dm.root, 0.16, 260);
addBassNote(2, 1.9, CHORDS.Dm.root, 0.2, 320);
addRiser(2.0, 4.0, 0.34);
addReverseCrash(4.0, 0.9, 0.3);

// Build 4–8s: pulse + snare roll + riser.
for (let t = 4.0; t < 8.0; t += 0.5) {
  addKick(t, 0.72, 1.0, true);
  const bar = Math.floor(t / 2);
  const chord = CHORDS[PROGRESSION[bar]];
  addBassNote(t, 0.22, chord.root, 0.16, 420);
  addBassNote(t + 0.25, 0.2, chord.root * 2, 0.11, 400);
  addHat(t + 0.25, 0.16, true);
}
for (let t = 4.0; t < 8.0; t += 0.125) {
  addHat(t, t % 0.25 === 0 ? 0.12 : 0.07, false, (t * 7) % 2 - 1);
}
// Arp enters softly in build.
for (let t = 4.0, idx = 0; t < 8.0; t += 0.125, idx += 1) {
  const chord = CHORDS[PROGRESSION[Math.floor(t / 2)]];
  const note = chord.notes[(idx * 3 + Math.floor(idx / 4)) % chord.notes.length] * 2;
  addPluck(t, note, 0.22, 0.022 + (t - 4) * 0.004, idx % 2 === 0 ? -0.45 : 0.45, 0.2);
}
for (let t = 7.0, i = 0; t < 8.0; t += 0.0625, i += 1) {
  const p = (t - 7.0) / 1.0;
  addSnare(t, 0.12 + p * 0.38, (i % 2 ? 0.2 : -0.2), false);
}
addRiser(7.0, 8.0, 0.36);
addReverseCrash(8.0, 0.8, 0.3);

// Main drop 8–16s and 16–24s (bars 4–11).
for (let bar = 4; bar < 12; bar += 1) {
  const barStart = bar * 2;
  const chord = CHORDS[PROGRESSION[bar]];
  const isSecondHalf = bar >= 8;
  const energy = isSecondHalf ? 1.08 : 1.0;
  // Drums
  for (let b = 0; b < 4; b += 1) {
    const bt = barStart + b * 0.5;
    addKick(bt, 0.95 * energy, 1.0, true);
    if (b % 2 === 1) {
      addSnare(bt, 0.48 * energy, 0.05);
      addClap(bt, 0.28 * energy);
    }
  }
  for (let s = 0; s < 16; s += 1) {
    const st = barStart + s * 0.125;
    const accent = s % 4 === 0 ? 1 : s % 2 === 0 ? 0.68 : 0.45;
    if (s % 4 === 2) addHat(st, 0.21 * energy, true, s % 8 === 2 ? -0.2 : 0.2);
    else addHat(st, 0.135 * accent * energy, false, s % 2 ? 0.25 : -0.25);
  }
  // Bass gallop
  for (let b = 0; b < 4; b += 1) {
    const bt = barStart + b * 0.5;
    addBassNote(bt, 0.11, chord.root, 0.25 * energy, 620);
    addBassNote(bt + 0.125, 0.06, chord.root, 0.13 * energy, 520);
    addBassNote(bt + 0.25, 0.1, chord.root * 2, 0.18 * energy, 680);
    addBassNote(bt + 0.375, 0.06, chord.root, 0.13 * energy, 520);
  }
  // Arp 16ths
  const arpPattern = [0, 1, 2, 3, 2, 1, 0, 2, 1, 3, 2, 0, 3, 2, 1, 0];
  for (let s = 0; s < 16; s += 1) {
    const st = barStart + s * 0.125;
    const base = chord.notes[arpPattern[s] % chord.notes.length];
    const octave = s % 4 === 3 ? 4 : 2;
    const pluckAmp = (isSecondHalf ? 0.042 : 0.032) * (s % 4 === 0 ? 1.15 : 0.9);
    addPluck(st, base * octave, 0.19, pluckAmp, s % 2 === 0 ? -0.55 : 0.55, 0.32);
  }
}

// Lead melody (bars 4–11).
const leadPart1 = [
  [8.0, 0.9, midi(74)], [9.0, 0.45, midi(77)], [9.5, 0.45, midi(81)],
  [10.0, 0.9, midi(77)], [11.0, 0.45, midi(74)], [11.5, 0.45, midi(70)],
  [12.0, 0.45, midi(72)], [12.5, 0.45, midi(77)], [13.0, 0.9, midi(81)],
  [14.0, 0.45, midi(79)], [14.5, 0.45, midi(76)], [15.0, 0.9, midi(72)],
  [16.0, 0.45, midi(81)], [16.5, 0.45, midi(79)], [17.0, 0.45, midi(77)], [17.5, 0.45, midi(74)],
  [18.0, 0.5, midi(77)], [18.5, 0.5, midi(79)], [19.0, 0.85, midi(82)],
  [20.0, 0.45, midi(81)], [20.5, 0.45, midi(84)], [21.0, 0.45, midi(81)], [21.5, 0.45, midi(77)],
  [22.0, 1.0, midi(79)], [23.0, 0.4, midi(76)], [23.5, 0.4, midi(72)],
];
for (const [start, dur, freq] of leadPart1) {
  addLeadNote(start, dur, freq, start >= 16 ? 0.075 : 0.062, false, 0.34);
}

// Impact accents at section boundaries.
addImpact(0.0, 0.5, 46, 0.25);
addBraam(4.0, CHORDS.Dm.root, 0.3);
addImpact(4.0, 0.62, 44);
addBraam(8.0, CHORDS.Dm.root, 0.46);
addImpact(8.0, 0.95, 42);
addCrash(8.0, 0.32);
addImpact(16.0, 0.8, 43);
addCrash(16.0, 0.24);
addBraam(16.0, CHORDS.Dm.root, 0.34);
// fill into 16s boundary (end of bar 7 at 15.5–16.0)
for (let t = 15.5, i = 0; t < 16.0; t += 0.0625, i += 1) {
  addSnare(t, 0.12 + (t - 15.5) * 0.6, i % 2 ? 0.3 : -0.3, false);
}

// 24–30s privacy section: half-time spacious groove.
for (let bar = 12; bar < 15; bar += 1) {
  const barStart = bar * 2;
  const chord = CHORDS[PROGRESSION[bar]];
  const isBuildBar = bar === 14;
  if (!isBuildBar) {
    addKick(barStart, 0.78, 1.05, true);
    addKick(barStart + 1.0, 0.7, 1.05, true);
    addSnare(barStart + 1.0, 0.36, 0.05, true);
    addClap(barStart + 1.0, 0.2);
    for (let s = 0; s < 8; s += 1) {
      addHat(barStart + s * 0.25, s % 2 === 0 ? 0.11 : 0.075, false, s % 2 ? -0.3 : 0.3);
    }
    addBassNote(barStart, 0.85, chord.root, 0.17, 340);
    addBassNote(barStart + 1.0, 0.8, chord.root, 0.16, 320);
    addBassNote(barStart + 1.25, 0.12, chord.root * 2, 0.08, 360);
  } else {
    for (let b = 0; b < 4; b += 1) {
      addKick(barStart + b * 0.5, 0.72 + b * 0.05, 1.0, true);
      addBassNote(barStart + b * 0.5, 0.2, chord.root, 0.17, 480);
      addBassNote(barStart + b * 0.5 + 0.25, 0.18, chord.root * 2, 0.11, 450);
    }
    for (let t = 28.5, i = 0; t < 30.0; t += 0.0625, i += 1) {
      const p = (t - 28.5) / 1.5;
      addSnare(t, 0.09 + p * 0.36, i % 2 ? 0.22 : -0.22, false);
    }
  }
  const arpPattern = [0, 2, 1, 3, 2, 0, 3, 1];
  for (let s = 0; s < 16; s += 1) {
    const st = barStart + s * 0.125;
    const base = chord.notes[arpPattern[s % arpPattern.length] % chord.notes.length];
    addPluck(st, base * 2, 0.45, 0.026, s % 2 === 0 ? -0.5 : 0.5, 0.5);
  }
}
// Noble sparse lead in privacy section.
for (const [start, dur, freq] of [
  [24.0, 0.9, midi(74)], [25.0, 0.9, midi(77)],
  [26.0, 0.9, midi(81)], [27.0, 0.9, midi(77)],
  [28.0, 0.9, midi(79)], [29.0, 0.5, midi(76)], [29.5, 0.45, midi(72)],
]) {
  addLeadNote(start, dur, freq, 0.052, false, 0.45);
}
addBraam(24.0, CHORDS.Bb.root, 0.36);
addImpact(24.0, 0.82, 40);
addCrash(24.0, 0.2);
addReverseCrash(24.0, 0.7, 0.22);
addRiser(28.2, 30.0, 0.38);
addReverseCrash(30.0, 0.85, 0.32);

// Final drop 30–38s (bars 15–18): maximum energy.
for (let bar = 15; bar < 19; bar += 1) {
  const barStart = bar * 2;
  const chord = CHORDS[PROGRESSION[bar]];
  for (let b = 0; b < 4; b += 1) {
    const bt = barStart + b * 0.5;
    addKick(bt, 1.0, 1.05, true);
    if (b % 2 === 1) {
      addSnare(bt, 0.58, 0.05, true);
      addClap(bt, 0.34);
    }
  }
  // extra 16th hats & open hats
  for (let s = 0; s < 16; s += 1) {
    const st = barStart + s * 0.125;
    if (s % 4 === 2) addHat(st, 0.25, true, s % 8 === 2 ? -0.25 : 0.25);
    else addHat(st, s % 2 === 0 ? 0.15 : 0.1, false, s % 2 ? 0.3 : -0.3);
  }
  // bass: 16th drive + octave
  for (let b = 0; b < 4; b += 1) {
    const bt = barStart + b * 0.5;
    addBassNote(bt, 0.1, chord.root, 0.28, 720);
    addBassNote(bt + 0.125, 0.055, chord.root * 2, 0.13, 560);
    addBassNote(bt + 0.25, 0.09, chord.root, 0.2, 680);
    addBassNote(bt + 0.375, 0.055, chord.root * 2, 0.13, 560);
  }
  // double-time arps
  const arpPattern = [0, 2, 3, 1, 2, 3, 0, 2, 1, 3, 2, 0, 3, 1, 2, 3];
  for (let s = 0; s < 16; s += 1) {
    const st = barStart + s * 0.125;
    const base = chord.notes[arpPattern[s] % chord.notes.length];
    addPluck(st, base * (s % 4 === 1 ? 4 : 2), 0.17, 0.052, s % 2 === 0 ? -0.6 : 0.6, 0.34);
    if (s % 2 === 0) addPluck(st, base * 4, 0.13, 0.022, s % 4 === 0 ? 0.35 : -0.35, 0.3);
  }
  // brass-like stabs at bar start & mid
  addBraam(barStart, chord.root, 0.18, 0.45);
  addBraam(barStart + 1.0, chord.root, 0.1, 0.35);
}
// Final lead melody with octave doubling.
const leadFinal = [
  [30.0, 0.45, midi(74)], [30.5, 0.45, midi(77)], [31.0, 0.9, midi(81)],
  [32.0, 0.45, midi(81)], [32.5, 0.45, midi(79)], [33.0, 0.45, midi(77)], [33.5, 0.45, midi(74)],
  [34.0, 0.5, midi(77)], [34.5, 0.5, midi(79)], [35.0, 0.9, midi(82)],
  [36.0, 0.45, midi(81)], [36.5, 0.45, midi(84)], [37.0, 0.5, midi(79)], [37.5, 0.45, midi(76)],
];
for (const [start, dur, freq] of leadFinal) {
  addLeadNote(start, dur, freq, 0.085, true, 0.36);
}
addBraam(30.0, CHORDS.Dm.root, 0.52);
addImpact(30.0, 1.0, 41);
addCrash(30.0, 0.36);
addImpact(34.0, 0.55, 45);
addCrash(34.0, 0.16);
for (let t = 37.0, i = 0; t < 38.0; t += 0.0625, i += 1) {
  const p = (t - 37.0) / 1.0;
  addSnare(t, 0.08 + p * 0.38, i % 2 ? 0.25 : -0.25, false);
}
addRiser(36.5, 38.0, 0.42);
addReverseCrash(38.0, 0.9, 0.34);

// Outro 38–44s.
addImpact(38.0, 0.92, 40);
addBraam(38.0, CHORDS.F.root, 0.44);
addCrash(38.0, 0.3);
addKick(38.0, 0.6, 1.1, false);
addKick(40.0, 0.42, 1.0, false);
addKick(42.0, 0.85, 1.1, false);
addBassNote(38.0, 1.7, CHORDS.F.root, 0.17, 250);
addBassNote(40.0, 1.7, CHORDS.C.root, 0.16, 250);
addBassNote(42.0, 1.8, CHORDS.D.root, 0.18, 280);
addBraam(40.0, CHORDS.C.root, 0.22, 1.4);
addBraam(42.0, CHORDS.D.root, 0.42, 2.0);
addImpact(42.0, 0.7, 48);
addCrash(42.0, 0.26);
addRiser(40.4, 42.0, 0.26);
// Bell / piano motif.
const bellNotes = [
  [38.2, midi(74), 1.1], [38.9, midi(77), 1.0], [39.6, midi(81), 1.2],
  [40.4, midi(79), 1.0], [41.1, midi(76), 1.2], [41.8, midi(72), 1.1],
  [42.2, midi(74), 1.4], [42.8, midi(78), 1.2], [43.2, midi(81), 1.2], [43.6, midi(86), 1.0],
];
for (const [start, freq, dur] of bellNotes) {
  addBell(start, freq, dur, 0.075, (start * 3) % 1.2 - 0.6, 0.5);
}
// subtle ticking tail
for (let t = 38.0; t < 42.0; t += 0.5) {
  addHat(t + 0.25, 0.07, false, 0.3);
}

// ---------- Sidechain ----------
// Assign duck depth per kick based on section energy.
const kickDepth = (kick) => {
  const t = kick.t;
  if (t >= 8 && t < 16) return 0.5;
  if (t >= 30 && t < 38) return 0.58;
  if (t >= 4 && t < 8) return 0.32;
  if (t >= 24 && t < 28) return 0.3;
  if (t >= 28 && t < 30) return 0.32;
  if (t >= 2 && t <= 3.5) return 0.22;
  return 0;
};
const kickPoints = sidechainKicks.filter((k) => kickDepth(k) > 0).sort((a, b) => a.t - b.t);
let kpIndex = 0;
for (let i = 0; i < N; i += 1) {
  const t = i / SR;
  while (kpIndex + 1 < kickPoints.length && kickPoints[kpIndex + 1].t <= t) kpIndex += 1;
  const cur = kickPoints[kpIndex];
  let duck = 1;
  if (cur && t >= cur.t && t - cur.t < 0.45) {
    const depth = kickDepth(cur);
    duck = 1 - depth * Math.exp(-(t - cur.t) / 0.1);
  }
  bassL[i] *= duck;
  bassR[i] *= duck;
  musicL[i] *= 0.62 + 0.38 * duck;
  musicR[i] *= 0.62 + 0.38 * duck;
}

// ---------- Reverb (simple stereo Schroeder) ----------
function processReverb(inL, inR) {
  const outL = new Float64Array(N);
  const outR = new Float64Array(N);
  const combDelaysL = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0617].map((d) => Math.round(d * SR));
  const combDelaysR = [0.0307, 0.0383, 0.0423, 0.0449, 0.0547, 0.0631].map((d) => Math.round(d * SR));
  const feedback = 0.81;
  const damp = 0.28;
  for (let ch = 0; ch < 2; ch += 1) {
    const input = ch === 0 ? inL : inR;
    const out = ch === 0 ? outL : outR;
    const combDelays = ch === 0 ? combDelaysL : combDelaysR;
    const combs = combDelays.map((delay) => ({ buf: new Float32Array(delay), pos: 0, lp: 0 }));
    for (let i = 0; i < N; i += 1) {
      const x = input[i] * 0.6;
      let sum = 0;
      for (const c of combs) {
        const y = c.buf[c.pos];
        c.lp = y * (1 - damp) + c.lp * damp;
        c.buf[c.pos] = x + c.lp * feedback;
        c.pos = (c.pos + 1) % c.buf.length;
        sum += y;
      }
      out[i] = sum * 0.16;
    }
  }
  // allpass diffusers
  for (const [delay, gain] of [[0.005, 0.62], [0.0017, 0.55]]) {
    const d = Math.round(delay * SR);
    for (const out of [outL, outR]) {
      const buf = new Float32Array(d);
      let pos = 0;
      for (let i = 0; i < N; i += 1) {
        const delayed = buf[pos];
        const input = out[i];
        out[i] = -gain * input + delayed;
        buf[pos] = input + gain * out[i];
        pos = (pos + 1) % d;
      }
    }
  }
  return [outL, outR];
}
const [wetL, wetR] = processReverb(sendL, sendR);

// ---------- Mixdown / master ----------
const mixL = new Float64Array(N);
const mixR = new Float64Array(N);
let peak = 0;
for (let i = 0; i < N; i += 1) {
  const l = drumsL[i] * 0.92 + bassL[i] * 0.95 + musicL[i] * 1.0 + fxL[i] * 0.85 + wetL[i] * 0.55;
  const r = drumsR[i] * 0.92 + bassR[i] * 0.95 + musicR[i] * 1.0 + fxR[i] * 0.85 + wetR[i] * 0.55;
  mixL[i] = l;
  mixR[i] = r;
  const p = Math.max(Math.abs(l), Math.abs(r));
  if (p > peak) peak = p;
}

// Gentle soft clip + normalize, fade in/out.
const preGain = 0.92 / Math.max(0.001, peak);
const masterL = new Float64Array(N);
const masterR = new Float64Array(N);
let rmsSum = 0;
let masterPeak = 0;
for (let i = 0; i < N; i += 1) {
  const t = i / SR;
  let fade = 1;
  if (t < 0.08) fade = t / 0.08;
  if (t > DURATION - 1.6) fade = Math.max(0, (DURATION - t) / 1.6);
  const l = Math.tanh(mixL[i] * preGain * 1.25) / Math.tanh(1.25) * fade;
  const r = Math.tanh(mixR[i] * preGain * 1.25) / Math.tanh(1.25) * fade;
  masterL[i] = l;
  masterR[i] = r;
  rmsSum += l * l + r * r;
  const p = Math.max(Math.abs(l), Math.abs(r));
  if (p > masterPeak) masterPeak = p;
}
const norm = 0.94 / Math.max(0.001, masterPeak);
const rms = Math.sqrt(rmsSum / (N * 2));
console.log(`pre-peak=${peak.toFixed(3)} master-peak=${(masterPeak * norm).toFixed(3)} rms=${(rms * norm).toFixed(4)} (${(20 * Math.log10(rms * norm)).toFixed(1)} dBFS)`);

// Write 16-bit stereo WAV.
const dataBytes = N * 4;
const buf = Buffer.alloc(44 + dataBytes);
buf.write('RIFF', 0);
buf.writeUInt32LE(36 + dataBytes, 4);
buf.write('WAVE', 8);
buf.write('fmt ', 12);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write('data', 36);
buf.writeUInt32LE(dataBytes, 40);
for (let i = 0; i < N; i += 1) {
  const l = clamp(masterL[i] * norm, -1, 1);
  const r = clamp(masterR[i] * norm, -1, 1);
  buf.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
  buf.writeInt16LE(Math.round(r * 32767), 44 + i * 4 + 2);
}
const outPath = path.join(outDir, 'soundtrack.wav');
fs.writeFileSync(outPath, buf);
console.log('wrote', outPath, (buf.length / 1024 / 1024).toFixed(1), 'MB');
