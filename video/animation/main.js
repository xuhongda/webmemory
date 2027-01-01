const DURATION = 44;
const W = 1080;
const H = 1920;

// ---------- deterministic utilities ----------
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const seg = (t, a, b) => clamp01((t - a) / (b - a));
const lerp = (a, b, p) => a + (b - a) * p;
const smooth = (p) => { p = clamp01(p); return p * p * (3 - 2 * p); };
const eoc = (p) => 1 - Math.pow(1 - clamp01(p), 3);
const eoe = (p) => { p = clamp01(p); return p >= 1 ? 1 : 1 - Math.pow(2, -10 * p); };
const eic = (p) => { p = clamp01(p); return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; };
const eob = (p, c1 = 1.70158) => {
  p = clamp01(p);
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
};
const appear = (t, start, dur = 0.45) => eoc(seg(t, start, start + dur));
const pulseAt = (t, at, decay = 0.12) => {
  const dt = t - at;
  if (dt < 0 || dt > decay * 6) return 0;
  return Math.exp(-dt / decay);
};

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- element cache ----------
const E = {};
document.querySelectorAll('[id]').forEach((el) => { E[el.id] = el; });

function tf(el, { x = 0, y = 0, s = 1, r = 0, rx = 0, ry = 0, o = 1, blur = 0 } = {}) {
  el.style.transform =
    `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) ` +
    `perspective(1700px) rotate(${r.toFixed(3)}deg) rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg) ` +
    `scale(${s.toFixed(4)})`;
  el.style.opacity = clamp01(o).toFixed(3);
  el.style.filter = blur > 0.04 ? `blur(${blur.toFixed(2)}px)` : 'none';
}

function maskIn(el, t, start, dur = 0.52) {
  const p = eoc(seg(t, start, start + dur));
  el.style.transform = `translate3d(0, ${((1 - p) * 112).toFixed(2)}%, 0)`;
}

function showOut(el, t, start, dur = 0.22, highlight = false) {
  const p = seg(t, start, start + dur);
  el.style.opacity = smooth(p).toFixed(3);
  el.style.transform = `translate3d(${((1 - eoc(p)) * 16).toFixed(2)}px, 0, 0)`;
  if (highlight) {
    const pl = pulseAt(t, start + 0.04, 0.16);
    el.style.filter = pl > 0.04 ? `brightness(${(1 + 1.3 * pl).toFixed(2)})` : 'none';
  }
}

function typeCmd(el, full, t, start, cps = 40) {
  const line = el.parentElement;
  if (t < start) {
    line.style.opacity = '0';
    el.textContent = '';
    return;
  }
  line.style.opacity = '1';
  const n = Math.min(full.length, Math.floor((t - start) * cps));
  const doneAt = start + full.length / cps;
  const blink = ((t * 2) % 1) < 0.5;
  if (n < full.length) {
    el.textContent = full.slice(0, n) + (blink ? '▌' : '');
  } else if (t < doneAt + 0.28) {
    el.textContent = full + (blink ? '▌' : '');
  } else {
    el.textContent = full;
  }
}

// ---------- canvas background ----------
const canvas = document.getElementById('bg');
const ctx = canvas.getContext('2d');

const IMPACTS = [[4, 0.9], [8, 0.85], [16, 0.85], [24, 0.8], [30, 1.0], [38, 1.15], [42, 0.65]];

const bgRand = mulberry32(987654321);
const particles = Array.from({ length: 96 }, () => ({
  x: bgRand(),
  y: bgRand(),
  vx: (bgRand() * 2 - 1) * 0.6 + 0.2,
  vy: 0.25 + bgRand() * 0.9,
  size: 1 + bgRand() * 2.4,
  phase: bgRand() * Math.PI * 2,
  a: 0.35 + bgRand() * 0.5,
  ci: Math.floor(bgRand() * 5),
}));
const PART_PALETTE = ['125,211,252', '129,140,248', '192,132,252', '255,255,255', '103,232,249'];

const CODE_TOKENS = [
  'insightService.ts', 'await rebuild()', '46 passed', '0 page errors', 'npm run release',
  'e2e-extension.mjs', 'historyService.ts', 'topics / topicPages', 'Schema v3', 'dist/chrome-mv3',
  'backup.zip', 'clustering.ts', 'recommendations.ts', 'manifest.json', 'typecheck ok', 'build 812ms',
];

function energyAt(t) {
  if (t < 1) return lerp(0.15, 0.5, smooth(t / 1));
  if (t < 4) return lerp(0.5, 0.9, smooth(seg(t, 1, 4)));
  if (t < 8) return 0.62;
  if (t < 24) return 0.85;
  if (t < 28.6) return 0.35;
  if (t < 30) return lerp(0.35, 0.9, smooth(seg(t, 28.6, 30)));
  if (t < 38) return 1.0;
  return lerp(0.85, 0.45, smooth(seg(t, 38, 44)));
}

const MOOD = {
  base: { a: [37, 99, 235], b: [6, 182, 212], c: [124, 58, 237] },
  priv: { a: [6, 95, 70], b: [16, 185, 129], c: [13, 148, 136] },
  eng: { a: [37, 99, 235], b: [56, 189, 248], c: [99, 102, 241] },
  outro: { a: [56, 189, 248], b: [99, 102, 241], c: [192, 132, 252] },
};

function mixRgb(parts) {
  let r = 0; let g = 0; let b = 0; let wsum = 0;
  for (const [rgb, w] of parts) {
    if (w <= 0) continue;
    r += rgb[0] * w; g += rgb[1] * w; b += rgb[2] * w; wsum += w;
  }
  if (wsum <= 0) return [37, 99, 235];
  return [r / wsum, g / wsum, b / wsum];
}

function moodAt(t) {
  const wPriv = smooth(seg(t, 23.7, 24.3)) * (1 - smooth(seg(t, 29.75, 30.1)));
  const wEng = smooth(seg(t, 29.75, 30.1)) * (1 - smooth(seg(t, 37.75, 38.15)));
  const wOut = smooth(seg(t, 37.75, 38.15));
  const wBase = Math.max(0, 1 - wPriv - wEng - wOut);
  return {
    a: mixRgb([[MOOD.base.a, wBase], [MOOD.priv.a, wPriv], [MOOD.eng.a, wEng], [MOOD.outro.a, wOut]]),
    b: mixRgb([[MOOD.base.b, wBase], [MOOD.priv.b, wPriv], [MOOD.eng.b, wEng], [MOOD.outro.b, wOut]]),
    c: mixRgb([[MOOD.base.c, wBase], [MOOD.priv.c, wPriv], [MOOD.eng.c, wEng], [MOOD.outro.c, wOut]]),
  };
}

function drawGlow(x, y, r, rgb, a) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  const c = `${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])}`;
  g.addColorStop(0, `rgba(${c},${Math.max(0, a).toFixed(3)})`);
  g.addColorStop(0.52, `rgba(${c},${Math.max(0, a * 0.34).toFixed(3)})`);
  g.addColorStop(1, `rgba(${c},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function drawBg(t) {
  const e = energyAt(t);
  const mood = moodAt(t);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;

  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, '#040713');
  bg.addColorStop(0.45, '#071128');
  bg.addColorStop(1, '#04060e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.globalCompositeOperation = 'lighter';

  const beatGate = smooth(seg(t, 8, 8.3)) * (1 - smooth(seg(t, 24, 24.1))) + smooth(seg(t, 30, 30.2)) * (1 - smooth(seg(t, 38, 38.2)));
  const beat = Math.pow(1 - (((t * 2) % 1) + 1) % 1, 3);
  const pulse = 0.045 * beat * Math.min(1, beatGate);

  const gx = 540 + Math.sin(t * 0.33) * 250;
  const gy = 560 + Math.cos(t * 0.27) * 170;
  drawGlow(gx, gy, 800, mood.a, 0.22 * e + 0.05 + pulse);

  const gx2 = 540 + Math.cos(t * 0.29 + 1.2) * 300;
  const gy2 = 1130 + Math.sin(t * 0.23 + 0.5) * 210;
  drawGlow(gx2, gy2, 860, mood.b, 0.16 * e + 0.035 + pulse);

  const gx3 = 540 + Math.sin(t * 0.21 + 2.2) * 270;
  const gy3 = 1520 + Math.cos(t * 0.31) * 150;
  drawGlow(gx3, gy3, 740, mood.c, 0.15 * e + 0.03 + pulse * 0.7);

  // perspective floor grid
  const gridA = smooth(seg(t, 0.2, 1.2)) * (0.55 + 0.45 * e);
  if (gridA > 0.01) {
    ctx.strokeStyle = 'rgb(125,211,252)';
    ctx.lineWidth = 1.2;
    const horizon = 1090;
    for (let i = -12; i <= 12; i++) {
      const xb = 540 + i * 168;
      const xt = 540 + i * 14;
      ctx.globalAlpha = 0.055 * gridA * (1 - Math.abs(i) / 17);
      ctx.beginPath();
      ctx.moveTo(xt, horizon);
      ctx.lineTo(xb, H);
      ctx.stroke();
    }
    for (let k = 0; k < 13; k++) {
      const p = ((k / 13) + t * 0.1) % 1;
      const y = horizon + Math.pow(p, 2.3) * (H - horizon) + 3;
      ctx.globalAlpha = (0.018 + 0.085 * p) * gridA;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
  }

  // engineering code rain
  const codeFade = smooth(seg(t, 29.6, 30.3)) * (1 - smooth(seg(t, 37.7, 38.2)));
  if (codeFade > 0.01) {
    ctx.font = '600 19px Consolas, monospace';
    ctx.textBaseline = 'alphabetic';
    const span = H + 520;
    for (let c = 0; c < 15; c++) {
      const x = 16 + ((c * 167 + 51) % 1010);
      const speed = 120 + (c % 5) * 44;
      for (let k = 0; k < 3; k++) {
        const token = CODE_TOKENS[(c * 2 + k * 5) % CODE_TOKENS.length];
        const y = (((c * 263 + k * 431 + (t - 29.5) * speed) % span) + span) % span - 260;
        ctx.globalAlpha = codeFade * (0.085 + 0.045 * ((c + k) % 3));
        ctx.fillStyle = (c + k) % 4 === 0 ? 'rgb(253,230,138)' : 'rgb(125,211,252)';
        ctx.fillText(token, x, y);
      }
    }
  }

  // particles
  for (const p of particles) {
    const spd = 1 + e * 2.1;
    let x = (p.x * W + t * p.vx * 64 * spd) % W;
    if (x < 0) x += W;
    const y = (((p.y * H - t * p.vy * 86 * spd) % H) + H) % H;
    const tw = 0.5 + 0.5 * Math.sin(t * 2.3 + p.phase);
    const a = p.a * (0.28 + 0.62 * e) * (0.55 + 0.45 * tw);
    ctx.globalAlpha = a;
    ctx.fillStyle = `rgb(${PART_PALETTE[p.ci]})`;
    const sz = p.size * (0.85 + 0.35 * e);
    ctx.beginPath();
    ctx.arc(x, y, sz, 0, Math.PI * 2);
    ctx.fill();
    if (e > 0.55) {
      ctx.globalAlpha = a * 0.35;
      ctx.strokeStyle = `rgb(${PART_PALETTE[p.ci]})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - p.vx * 26 * spd, y + p.vy * 30 * spd);
      ctx.stroke();
    }
  }

  // impact shockwaves
  for (const [ti, strength] of IMPACTS) {
    const dt = t - ti;
    if (dt < 0 || dt > 1.5) continue;
    const p = dt / 1.5;
    ctx.strokeStyle = 'rgb(165,243,252)';
    ctx.globalAlpha = Math.pow(1 - p, 2.2) * 0.6 * strength;
    ctx.lineWidth = 1 + 4 * (1 - p);
    ctx.beginPath();
    ctx.arc(540, 930, 80 + eoe(p) * 1000, 0, Math.PI * 2);
    ctx.stroke();
    const p2 = clamp01(p - 0.1);
    if (p2 > 0) {
      ctx.globalAlpha = Math.pow(1 - p2, 2.2) * 0.32 * strength;
      ctx.lineWidth = 1 + 2.2 * (1 - p2);
      ctx.beginPath();
      ctx.arc(540, 930, 80 + eoe(p2) * 1120, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

// ---------- scene 1: hook ----------
const FLOOD_DATA = [
  ['09:42', 'Milvus Vector Database Guide: Index Types and Memory Tuning', 'milvus.io'],
  ['09:31', 'MCP Agent Tool Guide: Model Context Protocol Documentation', 'modelcontextprotocol.io'],
  ['09:18', 'Web Performance Optimization Guide: Core Web Vitals', 'web.dev'],
  ['08:57', 'Qdrant Vector Database Guide: Indexing and Search Optimization', 'qdrant.tech'],
  ['08:40', 'Google 搜索：Milvus Vector Database Memory Tuning', 'google.com'],
  ['08:12', 'Design System Guide: Tailwind CSS UI Tokens', 'tailwindcss.com'],
  ['07:46', 'Product Launch Guide: Stripe Billing Subscription Setup', 'stripe.com'],
  ['07:20', 'MCP Agent Tool Guide: LangGraph Multi-step Workflow', 'langchain-ai.github.io'],
  ['06:55', 'Milvus vs Qdrant Vector Database Guide: Benchmark Comparison', 'zilliz.com'],
  ['06:12', 'Web Performance Optimization Guide: Vue 3 Best Practices', 'vuejs.org'],
  ['05:40', 'Google 搜索：MCP Agent Tool Calling Best Practices', 'google.com'],
  ['05:02', 'Design System Guide: Figma UI Consistency', 'figma.com'],
  ['04:30', 'Product Launch Guide: Product Hunt Front Page Strategy', 'producthunt.com'],
  ['03:58', 'Milvus Qdrant Vector Database Guide: Recall and Latency Benchmarks', 'arxiv.org'],
  ['03:21', 'Web Performance Optimization Guide: Lighthouse Audit and Scoring', 'developer.chrome.com'],
  ['02:44', 'MCP Agent Tool Guide: Claude Tool Use Development', 'docs.anthropic.com'],
];

const floodRows = [];
function buildFlood() {
  const r = mulberry32(20261231);
  FLOOD_DATA.forEach(([time, title, domain], i) => {
    const el = document.createElement('div');
    el.className = 'flood-row';
    const tSpan = document.createElement('span');
    tSpan.className = 'f-time';
    tSpan.textContent = time;
    const titleSpan = document.createElement('span');
    titleSpan.textContent = title;
    const dSpan = document.createElement('span');
    dSpan.className = 'f-domain';
    dSpan.textContent = domain;
    el.append(tSpan, titleSpan, dSpan);
    E.flood.appendChild(el);
    floodRows.push({
      el,
      x: -170 + r() * 860,
      y0: i * 128 + r() * 110,
      speed: 0.65 + r() * 0.85,
      scale: 0.8 + r() * 0.34,
      rot: (r() - 0.5) * 4,
      alpha: 0.55 + r() * 0.45,
      phase: r() * Math.PI * 2,
    });
  });
}

const CHAOS_CFG = [
  { id: 'cc1', rot: 4, start: 1.68 },
  { id: 'cc2', rot: -3, start: 1.8 },
  { id: 'cc3', rot: 2.5, start: 1.92 },
  { id: 'cc4', rot: -2, start: 2.04 },
  { id: 'cc5', rot: 3, start: 2.16 },
  { id: 'cc6', rot: -3.5, start: 2.28 },
];

function renderHook(t) {
  const floodFade = smooth(seg(t, 0, 0.6)) * (1 - 0.6 * smooth(seg(t, 2.75, 3.25)));
  const total = H + 360;
  for (const r of floodRows) {
    const y = ((((r.y0 - (120 * t + 32 * t * t) * r.speed) % total) + total) % total) - 220;
    const x = r.x + Math.sin(t * 0.7 + r.phase) * 22;
    r.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${r.rot.toFixed(2)}deg) scale(${r.scale.toFixed(3)})`;
    r.el.style.opacity = (r.alpha * floodFade * 0.55).toFixed(3);
  }

  const ea = appear(t, 0.12, 0.5);
  const eo = ea * (1 - smooth(seg(t, 1.82, 2.08)));
  E.hookEyebrow.style.opacity = eo.toFixed(3);
  E.hookEyebrow.style.transform = `translate3d(${(-30 * (1 - ea)).toFixed(1)}px,0,0)`;

  const glPulse = Math.max(pulseAt(t, 1.12, 0.09), pulseAt(t, 2.3, 0.09), pulseAt(t, 2.86, 0.08));
  const glAmp = 2.2 + 30 * glPulse + 1.5 * Math.sin(t * 57);
  const textOut = eoc(seg(t, 2.7, 3.02));
  const textFade = 1 - textOut;

  const p1 = eoc(seg(t, 0.24, 0.86));
  tf(E.hookLine1, {
    x: glPulse * 5 * Math.sin(t * 81),
    y: 88 * (1 - p1) - 64 * textOut,
    s: 1.14 - 0.14 * p1 - 0.04 * textOut,
    blur: 14 * (1 - p1) + 8 * textOut,
    o: smooth(seg(t, 0.24, 0.5)) * textFade,
  });

  const p2 = eoc(seg(t, 0.98, 1.42));
  const baseS2 = 1.52 - 0.52 * p2 + 0.008 * Math.sin((t - 1.5) * 3.2) - 0.04 * textOut;
  tf(E.hookLine2, {
    y: 40 * (1 - p2) - 64 * textOut,
    s: baseS2,
    blur: 10 * (1 - p2) + 8 * textOut,
    o: smooth(seg(t, 0.98, 1.16)) * textFade,
  });
  E.glMain.style.transform = `translate3d(${(glAmp * 0.25 * Math.sin(t * 83)).toFixed(2)}px, ${(glPulse * 3 * Math.sin(t * 67)).toFixed(2)}px, 0)`;
  E.glCyan.style.transform = `translate3d(${(-glAmp).toFixed(2)}px, ${(glAmp * 0.12).toFixed(2)}px, 0)`;
  E.glMag.style.transform = `translate3d(${glAmp.toFixed(2)}px, ${(-glAmp * 0.12).toFixed(2)}px, 0)`;
  E.glCyan.style.opacity = (0.45 + 0.5 * glPulse).toFixed(3);
  E.glMag.style.opacity = (0.45 + 0.5 * glPulse).toFixed(3);

  // glitch bars
  const barPulse = Math.max(
    pulseAt(t, 0.26, 0.1), pulseAt(t, 1.12, 0.1), pulseAt(t, 2.3, 0.1),
    pulseAt(t, 2.86, 0.09), pulseAt(t, 3.62, 0.1),
  );
  const bars = E.hookBars.children;
  const barCfg = [[-90, 1], [120, -1], [-70, 1], [140, -1]];
  for (let i = 0; i < bars.length; i++) {
    const [sx, dir] = barCfg[i];
    bars[i].style.opacity = (barPulse * 0.75).toFixed(3);
    bars[i].style.transform = `translate3d(${(sx * barPulse * dir).toFixed(1)}px, 0, 0) scaleY(${(1 + 1.6 * barPulse).toFixed(2)})`;
  }

  const chaosOut = 1 - smooth(seg(t, 2.68, 2.98));
  CHAOS_CFG.forEach((c, i) => {
    const el = E[c.id];
    const p = seg(t, c.start, c.start + 0.42);
    const a = eoc(p);
    const sc = 0.55 + 0.45 * eob(p, 1.6);
    const o = smooth(seg(t, c.start, c.start + 0.18)) * chaosOut;
    const x = Math.sin(t * 1.3 + i * 1.9) * 9 + (1 - a) * (i % 2 ? 34 : -34);
    const y = (1 - a) * 34 + Math.sin(t * 2.1 + i * 1.4) * 7;
    const r = c.rot + Math.sin(t * 1.5 + i) * 3 + (1 - a) * (i % 2 ? 10 : -10);
    tf(el, { x, y, s: sc, r, o });
  });

  const hp = seg(t, 2.96, 3.5);
  const ha = eoc(hp);
  const hPush = eoc(seg(t, 3.5, 4.0));
  E.hookFinal.style.opacity = smooth(seg(t, 2.96, 3.22)).toFixed(3);
  E.hookFinal.style.transform = `scale(${(0.92 + 0.08 * ha + 0.05 * hPush).toFixed(4)})`;
  E.hookFinal.style.filter = `blur(${(12 * (1 - ha)).toFixed(2)}px)`;
  E.hfSmall.style.transform = `translate3d(0, ${(26 * (1 - eoc(seg(t, 2.96, 3.34)))).toFixed(2)}px, 0)`;
  E.hfBig.style.transform = `translate3d(0, ${(42 * (1 - eoc(seg(t, 3.06, 3.52)))).toFixed(2)}px, 0)`;
}

// ---------- scene 2: zip ----------
function renderZip(t) {
  const ea = appear(t, 4.04, 0.4);
  E.zipEyebrow.style.opacity = ea.toFixed(3);
  E.zipEyebrow.style.transform = `translate3d(${(-24 * (1 - ea)).toFixed(1)}px, 0, 0)`;
  maskIn(E.zipL1, t, 4.06, 0.5);
  maskIn(E.zipL2, t, 4.18, 0.52);

  const cp = seg(t, 4.22, 4.8);
  const ca = eoc(cp);
  // rings
  const ringA = 0.82 + 0.18 * ca;
  E.zr1.style.transform = `rotate(${(t * 16).toFixed(2)}deg) scale(${ringA.toFixed(3)})`;
  E.zr1.style.opacity = ca.toFixed(3);
  E.zr2.style.transform = `rotate(${(-t * 11).toFixed(2)}deg) scale(${ringA.toFixed(3)})`;
  E.zr2.style.opacity = (ca * 0.9).toFixed(3);
  E.zr3.style.transform = `rotate(${(t * 7).toFixed(2)}deg) scale(${ringA.toFixed(3)})`;
  E.zr3.style.opacity = (ca * 0.8).toFixed(3);

  // card
  const cardS = 0.82 + 0.18 * eob(cp, 1.4);
  tf(E.zipCard, {
    y: 120 * (1 - ca) + 10 * Math.sin(t * 1.6),
    s: cardS,
    ry: -38 * (1 - ca) + 8 * Math.sin((t - 4) * 0.95),
    rx: 26 * (1 - ca) + 5 * Math.sin((t - 4) * 1.25 + 0.4),
    blur: 10 * (1 - ca),
    o: smooth(seg(t, 4.22, 4.5)),
  });
  const sp = ((t - 4.4) / 2.6) % 1;
  E.zipShine.style.transform = `translate3d(${(-280 + (sp > 0 ? sp : 0) * 1050).toFixed(1)}px, 0, 0) rotate(24deg)`;
  E.zipShine.style.opacity = t > 4.4 ? '0.9' : '0';

  for (let i = 0; i < 4; i++) {
    const el = [E.oc1, E.oc2, E.oc3, E.oc4][i];
    const start = 4.8 + i * 0.13;
    const p = seg(t, start, start + 0.45);
    const a = eoc(p);
    const o = smooth(seg(t, start, start + 0.2));
    tf(el, {
      x: Math.sin(t * 1.3 + i * 2.1) * 6,
      y: (1 - a) * 26 + Math.sin(t * 2 + i * 1.7) * 9,
      s: 0.6 + 0.4 * eob(p, 1.8),
      r: Math.sin(t * 1.4 + i) * 2.5 + (1 - a) * (i % 2 ? 10 : -10),
      o,
    });
  }

  // install steps
  const stepEls = [E.step1, E.step2, E.step3];
  const stepStarts = [5.55, 5.85, 6.15];
  const activeIdx = t < 5.85 ? 0 : t < 6.15 ? 1 : 2;
  stepEls.forEach((el, i) => {
    const p = seg(t, stepStarts[i], stepStarts[i] + 0.4);
    const a = eoc(p);
    const isActive = i === activeIdx && t >= stepStarts[i] && t < 7.7;
    el.style.opacity = smooth(seg(t, stepStarts[i], stepStarts[i] + 0.18)).toFixed(3);
    el.style.transform = `translate3d(0, ${(30 * (1 - a)).toFixed(2)}px, 0) scale(${(0.86 + 0.14 * eob(p)).toFixed(4)})`;
    if (isActive) {
      const pl = 0.75 + 0.25 * Math.sin(t * 7);
      el.style.borderColor = 'rgba(125, 211, 252, 0.8)';
      el.style.boxShadow = `0 0 ${(22 + 10 * pl).toFixed(0)}px rgba(56, 189, 248, 0.35), inset 0 0 0 1px rgba(125, 211, 252, 0.28)`;
      el.style.background = 'rgba(14, 38, 74, 0.9)';
    } else if (t >= 6.5 && t >= stepStarts[i]) {
      el.style.borderColor = 'rgba(52, 211, 153, 0.42)';
      el.style.boxShadow = 'none';
      el.style.background = 'rgba(9, 38, 40, 0.72)';
    } else {
      el.style.borderColor = 'rgba(125, 211, 252, 0.22)';
      el.style.boxShadow = 'none';
      el.style.background = 'rgba(13, 25, 50, 0.74)';
    }
  });
  const arrows = E.installSteps.querySelectorAll('.step-arrow');
  arrows[0].style.opacity = appear(t, 5.76, 0.25).toFixed(3);
  arrows[1].style.opacity = appear(t, 6.06, 0.25).toFixed(3);

  const dp = seg(t, 6.5, 6.95);
  E.installDone.style.opacity = smooth(seg(t, 6.5, 6.72)).toFixed(3);
  E.installDone.style.transform = `translate3d(0, ${(18 * (1 - eoc(dp))).toFixed(2)}px, 0) scale(${(0.75 + 0.25 * eob(dp)).toFixed(4)})`;

  const fp = appear(t, 6.78, 0.55);
  E.zipFoot.style.opacity = fp.toFixed(3);
  E.zipFoot.style.letterSpacing = `${lerp(14, 6, fp).toFixed(2)}px`;
}

// ---------- camera helpers ----------
function applyCamera(img, viewport, cam, opacity = 1) {
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  const imgH = w * (960 / 1440);
  const s = cam.s;
  let tx = w / 2 - cam.u * w * s;
  let ty = h / 2 - cam.v * imgH * s;
  tx = clamp(tx, w - w * s, 0);
  ty = clamp(ty, h - imgH * s, 0);
  img.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
  img.style.opacity = clamp01(opacity).toFixed(3);
  return { tx, ty, s, w, h, imgH };
}

function mapViewPoint(cam, viewport, u, v, frameLeft, viewTop) {
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  const imgH = w * (960 / 1440);
  const s = cam.s;
  const tx = clamp(w / 2 - cam.u * w * s, w - w * s, 0);
  const ty = clamp(h / 2 - cam.v * imgH * s, h - imgH * s, 0);
  return { x: frameLeft + tx + u * w * s, y: viewTop + ty + v * imgH * s };
}

// ---------- scene 3: dashboard ----------
const TICKER_WORDS = [
  'milvus', 'database', 'vector', 'qdrant', 'tuning', 'mcp', 'agent', 'tool', 'context', 'model',
  'web', 'performance', 'optimization', 'core', 'vitals', 'design', 'system', 'ui', 'launch', 'product', 'stripe', 'posthog',
];
let tickerHalf = 0;

function buildTicker() {
  for (let rep = 0; rep < 2; rep++) {
    TICKER_WORDS.forEach((word, i) => {
      const span = document.createElement('span');
      span.className = 'tick-item' + (i < 5 || i === 11 ? ' hot' : '');
      span.textContent = word;
      E.tickerTrack.appendChild(span);
    });
  }
  tickerHalf = E.tickerTrack.scrollWidth / 2;
}

function renderDash(t) {
  const eb = appear(t, 8.04, 0.4);
  E.dashEyebrow.style.opacity = eb.toFixed(3);
  E.dashEyebrow.style.transform = `translate3d(${(-24 * (1 - eb)).toFixed(1)}px, 0, 0)`;
  maskIn(E.dashL1, t, 8.06, 0.5);
  maskIn(E.dashL2, t, 8.18, 0.52);

  const fp = seg(t, 8.22, 8.86);
  const fa = eoc(fp);
  tf(E.dashFrame, {
    y: 130 * (1 - fa),
    s: 0.86 + 0.14 * eob(fp, 1.2),
    rx: 24 * (1 - fa) + 1.5 * Math.sin((t - 8) * 0.8),
    ry: -10 * (1 - fa) + 1.2 * Math.sin((t - 8) * 0.6 + 1),
    blur: 12 * (1 - fa),
    o: smooth(seg(t, 8.22, 8.55)),
  });

  // camera A -> camera B crossfade
  const pa = smooth(seg(t, 8.45, 12.1));
  const camA = { u: lerp(0.60, 0.596, pa), v: lerp(0.41, 0.585, pa), s: lerp(1.22, 1.25, pa) };
  const pb = smooth(seg(t, 11.95, 14.95));
  const camB = { u: lerp(0.60, 0.588, pb), v: lerp(0.48, 0.515, pb), s: lerp(1.22, 1.25, pb) };
  const oA = applyCamera(E.dashImgA, E.dashViewport, camA, 1 - smooth(seg(t, 11.9, 12.15)));
  applyCamera(E.dashImgB, E.dashViewport, camB, smooth(seg(t, 11.9, 12.15)));

  // badges
  const bA = seg(t, 8.88, 9.32);
  E.badgeAI.style.opacity = smooth(seg(t, 8.88, 9.08)).toFixed(3);
  E.badgeAI.style.transform = `translate3d(0, ${((1 - eoc(bA)) * 22 + Math.sin(t * 2) * 6).toFixed(2)}px, 0) scale(${(0.62 + 0.38 * eob(bA, 1.8)).toFixed(4)})`;

  const bU = seg(t, 12.78, 13.24);
  E.badgeUnresolved.style.opacity = smooth(seg(t, 12.78, 12.98)).toFixed(3);
  E.badgeUnresolved.style.transform = `translate3d(0, ${((1 - eoc(bU)) * 22 + Math.sin(t * 2.3 + 1) * 6).toFixed(2)}px, 0) rotate(${(Math.sin(t * 2.6) * 1.4).toFixed(2)}deg) scale(${(0.62 + 0.38 * eob(bU, 1.9) + 0.025 * Math.sin((t - 12.8) * 5)).toFixed(4)})`;
  E.badgeUnresolved.style.boxShadow = `0 18px 50px rgba(2, 8, 23, 0.6), 0 0 ${(30 + 14 * Math.sin((t - 12.8) * 4.5)).toFixed(0)}px rgba(251, 191, 36, 0.24)`;

  // stats
  const statStarts = [9.15, 9.35, 9.55];
  const statEls = [E.dashStat1, E.dashStat2, E.dashStat3];
  statEls.forEach((el, i) => {
    const p = seg(t, statStarts[i], statStarts[i] + 0.5);
    el.style.opacity = smooth(seg(t, statStarts[i], statStarts[i] + 0.22)).toFixed(3);
    el.style.transform = `translate3d(0, ${(46 * (1 - eoc(p))).toFixed(2)}px, 0) scale(${(0.86 + 0.14 * eob(p, 1.6)).toFixed(4)})`;
  });
  E.statNum1.textContent = String(Math.round(180 * eoc(seg(t, 9.22, 10.22))));
  E.statNum2.textContent = String(Math.round(5 * eoc(seg(t, 9.42, 10.32))));
  E.statNum3.textContent = String(Math.round(88 * eoc(seg(t, 9.62, 10.6))));

  // ticker
  if (tickerHalf <= 0) {
    const half = E.tickerTrack.scrollWidth / 2;
    if (half > 0) tickerHalf = half;
  }
  E.tickerWrap.style.opacity = smooth(seg(t, 10.0, 10.5)).toFixed(3);
  if (tickerHalf > 0) {
    const dx = -(((Math.max(0, t - 9.9) * 92) % tickerHalf) || 0);
    E.tickerTrack.style.transform = `translate3d(${dx.toFixed(2)}px, 0, 0)`;
  }

  const mp = appear(t, 12.95, 0.5);
  E.dashMicro.style.opacity = mp.toFixed(3);
  E.dashMicro.style.transform = `translate3d(0, ${(16 * (1 - mp)).toFixed(2)}px, 0)`;

  // cursor
  const camFinal = { u: 0.588, v: 0.515, s: 1.25 };
  const target = mapViewPoint(camFinal, E.dashViewport, 0.40, 0.39, 65, 501.5);
  const cp = seg(t, 13.95, 15.32);
  const cpE = smooth(cp);
  const arc = Math.sin(cp * Math.PI);
  let cx = lerp(900, target.x, cpE) - arc * 40;
  let cy = lerp(1680, target.y, cpE) + arc * 30;
  if (cp >= 1) {
    const dt = t - 15.32;
    const dec = Math.exp(-dt * 3);
    cx += Math.sin(dt * 11) * 2.2 * dec;
    cy += Math.cos(dt * 13) * 2.0 * dec;
  }
  const press = Math.max(0, Math.sin(clamp01((t - 15.36) / 0.2) * Math.PI));
  E.dashCursor.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) scale(${(1 - 0.16 * press).toFixed(3)})`;
  E.dashCursor.style.opacity = (smooth(seg(t, 13.95, 14.15)) * (1 - smooth(seg(t, 15.68, 15.94)))).toFixed(3);
  const rp = seg(t, 15.38, 15.86);
  E.dashCursorRing.style.transform = `scale(${(0.5 + rp * 2.4).toFixed(3)})`;
  E.dashCursorRing.style.opacity = rp > 0 && rp < 1 ? ((1 - rp) * 0.95).toFixed(3) : '0';
}

// ---------- scene 4: topic / history ----------
function renderTopic(t) {
  const eb = appear(t, 16.04, 0.4);
  E.topicEyebrow.style.opacity = eb.toFixed(3);
  E.topicEyebrow.style.transform = `translate3d(${(-24 * (1 - eb)).toFixed(1)}px, 0, 0)`;
  maskIn(E.topicL1, t, 16.06, 0.5);
  maskIn(E.topicL2, t, 16.18, 0.52);

  // frame A (topic detail)
  const ap = seg(t, 16.2, 16.82);
  const aa = eoc(ap);
  const outA = eic(seg(t, 19.52, 19.92));
  const oA = smooth(seg(t, 16.2, 16.52)) * (1 - smooth(seg(t, 19.6, 19.92)));
  tf(E.topicFrameA, {
    x: -160 * outA,
    y: 120 * (1 - aa),
    s: 0.86 + 0.14 * eob(ap, 1.2),
    rx: 20 * (1 - aa) + 1.2 * Math.sin((t - 16) * 0.8),
    ry: -9 * (1 - aa) - 14 * outA + 1.2 * Math.sin((t - 16) * 0.6 + 1),
    blur: 10 * (1 - aa),
    o: oA,
  });
  const pA = smooth(seg(t, 16.45, 19.45));
  applyCamera(E.topicImgA, E.topicViewportA, {
    u: lerp(0.5, 0.52, pA),
    v: lerp(0.48, 0.52, pA),
    s: lerp(1.16, 1.27, pA),
  }, 1);

  // frame B (history aggregation)
  if (t >= 19.65) {
    const bp = seg(t, 19.72, 20.3);
    const ba = eoc(bp);
    tf(E.topicFrameB, {
      x: 180 * (1 - ba),
      y: 40 * (1 - ba),
      s: 0.9 + 0.1 * eob(bp, 1.2),
      rx: 10 * (1 - ba),
      ry: 24 * (1 - ba) + 1.2 * Math.sin((t - 20) * 0.6 + 1),
      blur: 10 * (1 - ba),
      o: smooth(seg(t, 19.72, 20.0)),
    });
    const pB = smooth(seg(t, 20.0, 23.7));
    applyCamera(E.topicImgB, E.topicViewportB, {
      u: lerp(0.60, 0.59, pB),
      v: lerp(0.36, 0.50, pB),
      s: lerp(1.22, 1.24, pB),
    }, 1);
  } else {
    E.topicFrameB.style.opacity = '0';
  }

  // badges
  const dIn = seg(t, 16.95, 17.4);
  const dOut = 1 - smooth(seg(t, 19.52, 19.78));
  E.badgeDwell.style.opacity = (smooth(seg(t, 16.95, 17.15)) * dOut).toFixed(3);
  E.badgeDwell.style.transform = `translate3d(0, ${((1 - eoc(dIn)) * 22 + Math.sin(t * 2) * 6).toFixed(2)}px, 0) scale(${(0.62 + 0.38 * eob(dIn, 1.8)).toFixed(4)})`;

  const sIn = seg(t, 17.95, 18.42);
  const sOut = 1 - smooth(seg(t, 19.52, 19.78));
  E.badgeSearch.style.opacity = (smooth(seg(t, 17.95, 18.15)) * sOut).toFixed(3);
  E.badgeSearch.style.transform = `translate3d(0, ${((1 - eoc(sIn)) * 22 + Math.sin(t * 2.2 + 1) * 6).toFixed(2)}px, 0) rotate(${(Math.sin(t * 2.5) * 1.3).toFixed(2)}deg) scale(${(0.62 + 0.38 * eob(sIn, 1.9) + 0.02 * Math.sin((t - 18) * 5)).toFixed(4)})`;

  const aIn = seg(t, 20.35, 20.82);
  E.badgeAgg.style.opacity = smooth(seg(t, 20.35, 20.55)).toFixed(3);
  E.badgeAgg.style.transform = `translate3d(0, ${((1 - eoc(aIn)) * 22 + Math.sin(t * 2) * 6).toFixed(2)}px, 0) scale(${(0.62 + 0.38 * eob(aIn, 1.8)).toFixed(4)})`;

  // captions
  const capCfg = [[E.capLine1, 16.9], [E.capLine2, 18.2], [E.capLine3, 20.45]];
  capCfg.forEach(([el, start]) => {
    const p = seg(t, start, start + 0.45);
    el.style.opacity = smooth(seg(t, start, start + 0.22)).toFixed(3);
    el.style.transform = `translate3d(${(-24 * (1 - eoc(p))).toFixed(1)}px, 0, 0)`;
  });

  // search chip
  const sc = seg(t, 21.4, 21.92);
  const sa = eoc(sc);
  E.searchChip.style.opacity = smooth(seg(t, 21.4, 21.62)).toFixed(3);
  E.searchChip.style.transform = `translate3d(0, ${((1 - sa) * 26 + Math.sin(t * 2) * 5).toFixed(2)}px, 0) scale(${(0.74 + 0.26 * eob(sc, 1.7) + 0.012 * Math.sin(t * 5)).toFixed(4)})`;
  const ms = 19.4 * eoc(seg(t, 21.62, 22.35));
  const bEl = E.searchChip.querySelector('b');
  if (bEl) bEl.textContent = `${ms.toFixed(1)} ms`;
}

// ---------- scene 5: privacy / backup ----------
function renderPrivacy(t) {
  const eb = appear(t, 24.04, 0.4);
  E.privacyEyebrow.style.opacity = eb.toFixed(3);
  E.privacyEyebrow.style.transform = `translate3d(${(-24 * (1 - eb)).toFixed(1)}px, 0, 0)`;
  maskIn(E.privL1, t, 24.06, 0.5);
  maskIn(E.privL2, t, 24.18, 0.52);

  // shield
  const sp = seg(t, 24.25, 24.75);
  const sa = eoc(sp);
  E.privacyShield.style.opacity = smooth(seg(t, 24.25, 24.45)).toFixed(3);
  E.privacyShield.style.transform = `translate3d(0, ${((1 - sa) * 20).toFixed(2)}px, 0) scale(${(0.45 + 0.55 * eob(sp, 1.8) + 0.035 * Math.sin((t - 24.5) * 2.6)).toFixed(4)})`;
  E.privacyShield.style.boxShadow = `0 0 ${(46 + 18 * Math.sin(t * 2.4)).toFixed(0)}px rgba(52, 211, 153, ${(0.2 + 0.08 * Math.sin(t * 2.4)).toFixed(2)}), inset 0 1px 0 rgba(255,255,255,.12)`;
  E.sr1.style.transform = `rotate(${(t * 24).toFixed(2)}deg) scale(${(0.9 + 0.1 * sa + 0.04 * Math.sin(t * 2.2)).toFixed(3)})`;
  E.sr1.style.opacity = sa.toFixed(3);
  E.sr2.style.transform = `rotate(${(-t * 14).toFixed(2)}deg) scale(${(0.9 + 0.1 * sa + 0.05 * Math.sin(t * 1.8 + 1)).toFixed(3)})`;
  E.sr2.style.opacity = (sa * 0.9).toFixed(3);

  // settings frame
  const fp = seg(t, 24.34, 24.98);
  const fa = eoc(fp);
  tf(E.settingsFrame, {
    x: -140 * (1 - fa),
    y: 80 * (1 - fa),
    s: 0.88 + 0.12 * eob(fp, 1.2),
    rx: 12 * (1 - fa) + 1.0 * Math.sin((t - 24) * 0.7),
    ry: 14 * (1 - fa) + 1.0 * Math.sin((t - 24) * 0.5 + 1),
    blur: 10 * (1 - fa),
    o: smooth(seg(t, 24.34, 24.66)),
  });
  const pS = smooth(seg(t, 24.6, 28.6));
  applyCamera(E.settingsImg, E.settingsViewport, {
    u: 0.60,
    v: lerp(0.36, 0.50, pS),
    s: lerp(1.22, 1.26, pS),
  }, 1);

  // backup frame
  const bp = seg(t, 25.95, 26.58);
  const ba = eoc(bp);
  tf(E.backupFrame, {
    x: 80 * (1 - ba),
    y: 100 * (1 - ba) + 6 * Math.sin(t * 1.5),
    s: 0.86 + 0.14 * eob(bp, 1.2),
    r: -1.2 + 2 * (1 - ba),
    rx: 14 * (1 - ba),
    blur: 10 * (1 - ba),
    o: smooth(seg(t, 25.95, 26.28)),
  });
  const pB = smooth(seg(t, 26.2, 28.9));
  applyCamera(E.backupImg, E.backupViewport, {
    u: 0.61,
    v: lerp(0.42, 0.515, pB),
    s: lerp(1.22, 1.26, pB),
  }, 1);

  // trust chips
  const trustEls = [E.trust1, E.trust2, E.trust3, E.trust4];
  const trustStarts = [26.35, 26.6, 26.85, 27.1];
  trustEls.forEach((el, i) => {
    const p = seg(t, trustStarts[i], trustStarts[i] + 0.42);
    const a = eoc(p);
    el.style.opacity = smooth(seg(t, trustStarts[i], trustStarts[i] + 0.18)).toFixed(3);
    el.style.transform = `translate3d(0, ${(26 * (1 - a)).toFixed(2)}px, 0) scale(${(0.86 + 0.14 * eob(p, 1.6)).toFixed(4)})`;
  });

  const np = appear(t, 27.35, 0.5);
  E.privacyNote.style.opacity = np.toFixed(3);

  // bridge overlay
  if (t >= 28.7) {
    const bIn = smooth(seg(t, 28.72, 29.08));
    E.bridgeOverlay.style.opacity = bIn.toFixed(3);
    E.bridgeOverlay.style.display = 'flex';
    const l1p = seg(t, 28.75, 29.4);
    const l1a = eoc(l1p);
    E.bridgeL1.style.opacity = smooth(seg(t, 28.75, 28.95)).toFixed(3);
    E.bridgeL1.style.transform = `translate3d(0, ${(24 * (1 - l1a)).toFixed(2)}px, 0) scale(${(1.14 - 0.14 * l1a).toFixed(4)})`;
    E.bridgeL1.style.filter = `blur(${(12 * (1 - l1a)).toFixed(2)}px)`;
    const l2p = appear(t, 29.12, 0.42);
    E.bridgeL2.style.opacity = l2p.toFixed(3);
    E.bridgeL2.style.transform = `translate3d(0, ${(18 * (1 - l2p)).toFixed(2)}px, 0)`;
    const barP = eoc(seg(t, 29.1, 29.88));
    E.bridgeBar.style.transform = `scaleX(${barP.toFixed(3)})`;
    E.bridgeBar.style.opacity = (0.4 + 0.6 * barP).toFixed(3);
  } else {
    E.bridgeOverlay.style.display = 'none';
  }
}

// ---------- scene 6: engineering ----------
function renderEngineering(t) {
  const eb = appear(t, 30.04, 0.4);
  E.engEyebrow.style.opacity = eb.toFixed(3);
  E.engEyebrow.style.transform = `translate3d(${(-24 * (1 - eb)).toFixed(1)}px, 0, 0)`;
  maskIn(E.engL1, t, 30.06, 0.5);
  maskIn(E.engL2, t, 30.18, 0.52);

  // terminal
  const tp = seg(t, 30.2, 30.82);
  const ta = eoc(tp);
  const tPulse = pulseAt(t, 34.05, 0.22);
  tf(E.terminal, {
    y: 80 * (1 - ta),
    s: (0.9 + 0.1 * eob(tp, 1.2)) * (1 + 0.012 * tPulse),
    rx: 14 * (1 - ta),
    blur: 10 * (1 - ta),
    o: smooth(seg(t, 30.2, 30.48)),
  });
  E.terminal.style.boxShadow = `0 34px 90px rgba(2, 8, 23, 0.72), 0 0 ${(50 + 55 * tPulse + 10 * Math.sin(t * 2)).toFixed(0)}px rgba(56, 189, 248, ${(0.14 + 0.22 * tPulse).toFixed(2)}), inset 0 1px 0 rgba(255, 255, 255, 0.06)`;
  E.termBadge.style.opacity = (0.72 + 0.28 * Math.sin(t * 6)).toFixed(2);

  typeCmd(E.tc1, '$ npm test', t, 30.45, 34);
  showOut(E.to1, t, 30.84);
  showOut(E.to2, t, 31.02, 0.24, true);
  typeCmd(E.tc2, '$ npm run test:e2e', t, 31.55, 42);
  showOut(E.to3, t, 32.1);
  showOut(E.to4, t, 32.42);
  typeCmd(E.tc3, '$ npm run release', t, 32.95, 42);
  showOut(E.to5, t, 33.5, 0.24, true);
  showOut(E.to6, t, 33.78);

  // stat tiles
  const tileEls = [E.tile1, E.tile2, E.tile3, E.tile4];
  const tileStarts = [30.55, 30.7, 30.85, 31.0];
  tileEls.forEach((el, i) => {
    const p = seg(t, tileStarts[i], tileStarts[i] + 0.5);
    el.style.opacity = smooth(seg(t, tileStarts[i], tileStarts[i] + 0.2)).toFixed(3);
    el.style.transform = `translate3d(0, ${(44 * (1 - eoc(p))).toFixed(2)}px, 0) scale(${(0.88 + 0.12 * eob(p, 1.5)).toFixed(4)})`;
  });
  const pc = eoc(seg(t, 31.0, 33.0));
  E.numCode.textContent = Math.round(8212 * pc).toLocaleString('en-US');
  E.bar1.style.width = `${(pc * 100).toFixed(2)}%`;
  const pt = eoc(seg(t, 31.05, 32.15));
  E.numTests.textContent = String(Math.round(46 * pt));
  E.bar2.style.width = `${(pt * 100).toFixed(2)}%`;
  const pb = eoc(seg(t, 32.2, 33.15));
  E.numBrowsers.textContent = String(Math.round(2 * pb));
  E.bar3.style.width = `${(pb * 100).toFixed(2)}%`;
  const pe = eoc(seg(t, 33.0, 33.4));
  E.numErrors.textContent = '0';
  E.bar4.style.width = `${(pe * 100).toFixed(2)}%`;
  const ePulse = pulseAt(t, 34.05, 0.25);
  E.tile4.style.boxShadow = `0 20px 50px rgba(2, 8, 23, 0.5), 0 0 ${(24 + 40 * ePulse).toFixed(0)}px rgba(52, 211, 153, ${(0.12 + 0.24 * ePulse).toFixed(2)}), inset 0 1px 0 rgba(255, 255, 255, 0.06)`;

  // chips
  const chipEls = [E.chip1, E.chip2, E.chip3, E.chip4, E.chip5, E.chip6];
  chipEls.forEach((el, i) => {
    const start = 34.55 + i * 0.14;
    const p = seg(t, start, start + 0.42);
    const a = eoc(p);
    el.style.opacity = smooth(seg(t, start, start + 0.18)).toFixed(3);
    el.style.transform = `translate3d(0, ${(26 * (1 - a)).toFixed(2)}px, 0) rotate(${((i % 2 ? 2 : -2) * (1 - a)).toFixed(2)}deg) scale(${(0.7 + 0.3 * eob(p, 1.9)).toFixed(4)})`;
  });

  // flow
  const flowP = appear(t, 35.75, 0.5);
  E.engFlow.style.opacity = flowP.toFixed(3);
  E.engFlow.style.transform = `translate3d(0, ${(24 * (1 - flowP)).toFixed(2)}px, 0)`;
  const aiTag = E.engFlow.querySelector('.ai-tag');
  if (aiTag) aiTag.style.transform = `scale(${(1 + 0.05 * Math.sin(t * 4)).toFixed(4)})`;
}

// ---------- scene 7: outro ----------
function renderOutro(t) {
  const b = eoc(seg(t, 38.0, 39.0));
  const burst = pulseAt(t, 42.0, 0.45);
  const ringBase = 0.82 + 0.18 * b;
  E.or1.style.transform = `translate(-50%, -50%) rotate(${(t * 16).toFixed(2)}deg) scale(${(ringBase + 0.06 * burst).toFixed(3)})`;
  E.or1.style.opacity = (b * 0.95).toFixed(3);
  E.or2.style.transform = `translate(-50%, -50%) rotate(${(-t * 10).toFixed(2)}deg) scale(${(ringBase + 0.08 * burst).toFixed(3)})`;
  E.or2.style.opacity = (b * 0.85).toFixed(3);
  E.or3.style.transform = `translate(-50%, -50%) rotate(${(t * 6).toFixed(2)}deg) scale(${(ringBase + 0.1 * burst).toFixed(3)})`;
  E.or3.style.opacity = (b * 0.75).toFixed(3);
  E.outroGlow.style.opacity = (0.45 + 0.4 * b + 0.35 * burst).toFixed(3);
  E.outroGlow.style.transform = `scale(${(0.85 + 0.15 * b + 0.12 * burst + 0.02 * Math.sin(t * 2.4)).toFixed(3)})`;

  const ip = seg(t, 38.1, 38.64);
  const ia = eoc(ip);
  E.outroIcon.style.transform = `translate3d(0, ${(26 * (1 - ia) + Math.sin(t * 1.8) * 6).toFixed(2)}px, 0) rotate(${(-8 * (1 - ia)).toFixed(2)}deg) scale(${(0.38 + 0.62 * eob(ip, 1.5) + 0.05 * burst).toFixed(4)})`;
  E.outroIcon.style.opacity = smooth(seg(t, 38.1, 38.34)).toFixed(3);
  E.outroIcon.style.boxShadow = `0 30px 80px rgba(2, 8, 23, 0.7), 0 0 ${(60 + 50 * burst + 10 * Math.sin(t * 2)).toFixed(0)}px rgba(56, 189, 248, ${(0.35 + 0.35 * burst).toFixed(2)}), 0 0 0 1.5px rgba(125, 211, 252, 0.5)`;

  const np = seg(t, 38.32, 38.84);
  const na = eoc(np);
  E.outroName.style.transform = `translate3d(0, ${(30 * (1 - na)).toFixed(2)}px, 0) scale(${(0.9 + 0.1 * eob(np)).toFixed(4)})`;
  E.outroName.style.opacity = smooth(seg(t, 38.32, 38.55)).toFixed(3);

  const t1p = seg(t, 38.52, 39.0);
  const t1a = eoc(t1p);
  E.outroTag1.style.transform = `translate3d(${(-50 * (1 - t1a)).toFixed(2)}px, 0, 0)`;
  E.outroTag1.style.opacity = smooth(seg(t, 38.52, 38.78)).toFixed(3);

  const t2p = seg(t, 38.72, 39.14);
  const t2a = eoc(t2p);
  E.outroTag2.style.transform = `translate3d(0, ${(54 * (1 - t2a)).toFixed(2)}px, 0) scale(${(1.12 - 0.12 * t2a + 0.04 * burst).toFixed(4)})`;
  E.outroTag2.style.opacity = smooth(seg(t, 38.72, 38.9)).toFixed(3);
  E.outroTag2.style.filter = `blur(${(8 * (1 - t2a)).toFixed(2)}px) drop-shadow(0 0 ${(26 + 30 * burst + 8 * Math.sin(t * 2)).toFixed(0)}px rgba(56, 189, 248, 0.42))`;

  const zp = seg(t, 39.08, 39.52);
  const za = eoc(zp);
  E.outroZip.style.transform = `translate3d(0, ${(22 * (1 - za) + Math.sin(t * 1.6 + 1) * 4).toFixed(2)}px, 0) scale(${(0.7 + 0.3 * eob(zp)).toFixed(4)})`;
  E.outroZip.style.opacity = smooth(seg(t, 39.08, 39.3)).toFixed(3);

  const sp = appear(t, 39.34, 0.45);
  E.outroSub.style.transform = `translate3d(0, ${(14 * (1 - sp)).toFixed(2)}px, 0)`;
  E.outroSub.style.opacity = sp.toFixed(3);

  const cp = appear(t, 39.62, 0.5);
  E.outroCredit.style.opacity = cp.toFixed(3);
  E.outroCredit.style.transform = `translate3d(0, ${(10 * (1 - cp)).toFixed(2)}px, 0)`;
}

// ---------- scene orchestration ----------
const SCENES = [
  { id: 'scene-hook', start: 0, end: 4, fn: renderHook, idx: '00', push: false },
  { id: 'scene-zip', start: 4, end: 8, fn: renderZip, idx: '01', push: true },
  { id: 'scene-dash', start: 8, end: 16, fn: renderDash, idx: '02', push: true },
  { id: 'scene-topic', start: 16, end: 24, fn: renderTopic, idx: '03', push: true },
  { id: 'scene-privacy', start: 24, end: 30, fn: renderPrivacy, idx: '04', push: true },
  { id: 'scene-eng', start: 30, end: 38, fn: renderEngineering, idx: '05', push: true },
  { id: 'scene-outro', start: 38, end: 44, fn: renderOutro, idx: '06', push: false },
];

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function render(rawT) {
  const t = clamp(rawT, 0, DURATION);
  drawBg(t);

  let activeIdx = '00';
  for (const sc of SCENES) {
    const sceneEl = E[sc.id];
    const active = t >= sc.start && t < sc.end;
    if (active) {
      sceneEl.style.display = 'block';
      activeIdx = sc.idx;
      sc.fn(t);
      if (sc.push) {
        const p = eic(seg(t, sc.end - 0.36, sc.end));
        sceneEl.style.transform = p > 0 ? `scale(${(1 + 0.04 * p).toFixed(4)})` : '';
        sceneEl.style.opacity = p > 0 ? (1 - 0.5 * p).toFixed(3) : '1';
      } else {
        sceneEl.style.transform = '';
        sceneEl.style.opacity = '1';
      }
    } else {
      sceneEl.style.display = 'none';
      sceneEl.style.transform = '';
      sceneEl.style.opacity = '1';
    }
  }

  // header
  const bbO = smooth(seg(t, 0.05, 0.5)) * (1 - smooth(seg(t, 37.82, 38.1)));
  E.brandbar.style.opacity = bbO.toFixed(3);
  E.sceneIdx.textContent = activeIdx;

  // flash
  let fo = 0;
  for (const [ti, strength] of IMPACTS) {
    const dt = t - ti;
    if (dt >= 0 && dt < 0.6) fo = Math.max(fo, strength * Math.exp(-dt * 8.5));
  }
  E.flash.style.opacity = clamp01(fo).toFixed(3);

  // end fade
  E.endFade.style.opacity = smooth(seg(t, 43.05, 44)).toFixed(3);

  // footer
  E.progressFill.style.width = `${((t / DURATION) * 100).toFixed(2)}%`;
  E.timecode.textContent = `${formatTime(t)} / 00:44`;
}

// ---------- init ----------
buildFlood();
buildTicker();
render(0);

window.__DURATION = DURATION;
window.__FPS = 30;
window.__render = render;
window.__ready = (async () => {
  if (document.fonts && document.fonts.ready) {
    try { await document.fonts.ready; } catch { /* ignore */ }
  }
  const imgs = Array.from(document.images);
  await Promise.all(imgs.map((img) => (img.complete ? Promise.resolve() : new Promise((res) => {
    img.addEventListener('load', res, { once: true });
    img.addEventListener('error', res, { once: true });
  }))));
  await Promise.all(imgs.map((img) => (img.decode ? img.decode().catch(() => undefined) : Promise.resolve())));
  const oldHalf = tickerHalf;
  tickerHalf = E.tickerTrack.scrollWidth / 2 || oldHalf;
  render(0);
  return {
    tickerHalf,
    images: imgs.length,
    incomplete: imgs.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src),
  };
})();
