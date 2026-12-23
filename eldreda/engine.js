// Shape, skeleton, gait and soft-body engine. No dependencies.
// Character space: +x = character's left, +y = up, +z = forward. Units ≈ 1.33 per body height.
//
// Every bone stores a *delta* rotation Q from its bind pose and a world position P, so
//   skin(v) = P + Q · S · (v − bindPos)
// where S is the bone's own (non-inherited) stretch. Local bone axes never matter.

import { GAIT } from './gait.js';

/* ---------- small maths ---------- */
const { sin, cos, PI, sqrt, exp, abs, min, max, hypot } = Math;
export const clamp = (x, a, b) => max(a, min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const gauss = (x, c, s) => exp(-(((x - c) / s) ** 2));
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const ID = [0, 0, 0, 1];
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qconj = q => [-q[0], -q[1], -q[2], q[3]];
const qrot = (q, v) => {
  const tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
  return [v[0] + q[3] * tx + q[1] * tz - q[2] * ty, v[1] + q[3] * ty + q[2] * tx - q[0] * tz, v[2] + q[3] * tz + q[0] * ty - q[1] * tx];
};
const qaxis = (a, t) => { const s = sin(t / 2); return [a[0] * s, a[1] * s, a[2] * s, cos(t / 2)]; };
const rx = t => [sin(t / 2), 0, 0, cos(t / 2)], ry = t => [0, sin(t / 2), 0, cos(t / 2)], rz = t => [0, 0, sin(t / 2), cos(t / 2)];
const qnorm = q => { const l = hypot(...q); return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
const nlerp = (a, b, t) => { const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1; return qnorm([0, 1, 2, 3].map(i => lerp(a[i], b[i] * s, t))); };
const qfrom = (a, b) => { const c = cross(a, b), w = 1 + dot(a, b); return w < 1e-6 ? [1, 0, 0, 0] : qnorm([c[0], c[1], c[2], w]); };
// quaternion of the orthonormal basis with columns x, y, z
const qbasis = (x, y, z) => {
  const t = x[0] + y[1] + z[2]; let q;
  if (t > 0) { const s = .5 / sqrt(t + 1); q = [(y[2] - z[1]) * s, (z[0] - x[2]) * s, (x[1] - y[0]) * s, .25 / s]; }
  else if (x[0] > y[1] && x[0] > z[2]) { const s = 2 * sqrt(1 + x[0] - y[1] - z[2]); q = [.25 * s, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s]; }
  else if (y[1] > z[2]) { const s = 2 * sqrt(1 + y[1] - x[0] - z[2]); q = [(y[0] + x[1]) / s, .25 * s, (z[1] + y[2]) / s, (z[0] - x[2]) / s]; }
  else { const s = 2 * sqrt(1 + z[2] - x[0] - y[1]); q = [(z[0] + x[2]) / s, (z[1] + y[2]) / s, .25 * s, (x[1] - y[0]) / s]; }
  return qnorm(q);
};
const limbBasis = (dir, pole) => { const y = norm(dir), x = norm(cross(y, pole)); return qbasis(x, y, cross(x, y)); };

/* ---------- parameters ---------- */
export const DEFAULTS = {
  height: 0, mass: 0, muscle: 0,
  head: 0, neck: 0, shoulders: 0, chest: 0, arms: 0, armLen: 0,
  torso: 0, waist: 0, belly: 0,
  hips: 0, glutes: 0, thighs: 0, calves: 0, legLen: 0,
  harmony: 60,
  walk: 1, tempo: 62, stride: 78, sway: 52, swing: 30, bounce: 36, posture: 62, line: 84,
  soft: 45, amp: 50, damp: 45, cloth: 50, wind: 15,
};

export function createEngine(meta, data) {
  const { bones } = meta, N = bones.length, V = meta.count;
  const id = Object.fromEntries(bones.map((b, i) => [b[0], i]));
  const parent = bones.map(b => b[1]), bind = bones.map(b => b[2]), axisY = bones.map(b => b[3]);
  const kids = bones.map(() => []); parent.forEach((p, i) => p >= 0 && kids[p].push(i));
  const under = root => { const o = [], w = i => { o.push(i); kids[i].forEach(w); }; w(id[root]); return o; };
  const p = { ...DEFAULTS };

  /* ---------- bone groups ---------- */
  const grp = new Array(N).fill('');
  const setG = (list, g) => list.forEach(i => { grp[i] = g; });
  bones.forEach(([n], i) => {
    const s = /_L_|^L_/.test(n) ? 'L' : 'R';
    if (/^(Pelvis|Spine)/.test(n)) grp[i] = 'torso';
    else if (/Pelvis_0/.test(n)) grp[i] = 'torso';
    else if (/Chest_Cj/.test(n)) grp[i] = 'chest' + s;
    else if (n === 'Neck1') grp[i] = 'neck';
    else if (/^[LR]_Thigh$|Thigh_|RouTui/.test(n)) grp[i] = 'thigh' + s;
    else if (/^Skn_Star/.test(n)) grp[i] = 'thighL';
    else if (/^[LR]_Calf$|Calf_/.test(n)) grp[i] = 'calf' + s;
    else if (/^[LR]_UpperArm$|UpArm_/.test(n)) grp[i] = 'uarm' + s;
    else if (/^[LR]_Forearm$|ForeArm_/.test(n)) grp[i] = 'farm' + s;
    else if (/^[LR]_Clavicle$/.test(n)) grp[i] = 'clav' + s;
  });
  setG(under('Head1'), 'head'); setG(under('L_Hand'), 'handL'); setG(under('R_Hand'), 'handR');

  /* ---------- per-vertex region weights ---------- */
  const REG = ['torso', 'thighL', 'thighR', 'calfL', 'calfR', 'uarmL', 'uarmR', 'farmL', 'farmR', 'chestL', 'chestR', 'neck'];
  const rw = {}; REG.forEach(r => { rw[r] = new Float32Array(V); });
  const base = data.pos, out = new Float32Array(base), belly = new Float32Array(V);
  for (let v = 0; v < V; v++) for (let k = 0; k < 4; k++) {
    const w = data.jw[v * 4 + k]; if (!w) continue;
    const a = rw[grp[data.ji[v * 4 + k]]]; if (a) a[v] += w / 255;
  }
  for (let v = 0; v < V; v++) {
    if (data.tag[v] !== 1) continue;
    const [x, y, z] = [base[v * 3], base[v * 3 + 1], base[v * 3 + 2]];
    belly[v] = gauss(x, 0, .065) * gauss(y, .872, .05) * smooth(.005, .05, z) * rw.torso[v];
  }

  /* ---------- shape ---------- */
  const simRoots = new Set();                    // bones driven by the cloth solver, filled below
  const P0 = bind.map(b => [...b]);              // reshaped joint positions
  const S = bones.map(() => [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const off = bones.map(() => [0, 0, 0]);        // joint offset from parent after reshaping
  const mulS = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  const inv3 = m => {
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = 1 / (a * A + b * B + c * C);
    return [A * D, (c * h - b * i) * D, (b * f - c * e) * D, B * D, (a * i - c * g) * D, (c * d - a * f) * D, C * D, (b * g - a * h) * D, (a * e - b * d) * D];
  };
  // position in the reshaped rest pose of a bind-space point carried by vertex v's bones
  const restOf = (v, x, y, z) => {
    let X = 0, Y = 0, Z = 0;
    for (let k = 0; k < 4; k++) {
      const w = data.jw[v * 4 + k] / 255; if (!w) continue;
      const j = data.ji[v * 4 + k], m = S[j], b = bind[j], q = P0[j], dx = x - b[0], dy = y - b[1], dz = z - b[2];
      X += w * (q[0] + m[0] * dx + m[1] * dy + m[2] * dz); Y += w * (q[1] + m[3] * dx + m[4] * dy + m[5] * dz); Z += w * (q[2] + m[6] * dx + m[7] * dy + m[8] * dz);
    }
    return [X, Y, Z];
  };

  // Garment bones: collar, cape and straps. They follow the body surface, not just their parent joint.
  const garment = new Set(['Ctr_L_Clavicle', 'Ctr_R_Clavicle', 'Ctr_L_Collar_A_01', 'Ctr_R_Collar_A_01', 'Ctr_L_Cape_A_01', 'Ctr_R_Cape_A_01', 'Ctr_B_Cape_01'].flatMap(under));
  const isStrap = bones.map(([n]) => /Skn_[LR]_Cape_B/.test(n));

  // Wrap: every garment vertex and garment joint is tied to its nearest patch of body surface.
  const KN = 8, bodyV = []; for (let v = 0; v < V; v++) if (data.tag[v] === 1) bodyV.push(v);
  const wrapV = []; for (let v = 0; v < V; v++) if (data.tag[v] === 2 || data.tag[v] === 4) wrapV.push(v);
  const wrap = (() => {
    const cell = .03, key = (i, j, k) => (i + 64) * 16384 + (j + 8) * 128 + (k + 64), grid = new Map(), c = x => Math.floor(x / cell);
    // identical positions (UV seams) would crowd out real neighbours, so keep one of each
    const seen = new Set();
    for (const v of bodyV) {
      const x = base[v * 3], y = base[v * 3 + 1], z = base[v * 3 + 2], id3 = Math.round(x * 500) + ',' + Math.round(y * 500) + ',' + Math.round(z * 500);
      if (seen.has(id3)) continue; seen.add(id3);
      const k = key(c(x), c(y), c(z)); (grid.get(k) ?? grid.set(k, []).get(k)).push(v);
    }
    const pts = wrapV.length + N, idx = new Int32Array(pts * KN), wt = new Float32Array(pts * KN), hold = new Float32Array(pts);
    const find = (n, x, y, z, near, far) => {
      const ci = c(x), cj = c(y), ck = c(z), best = [];
      for (let R = 0; R <= 5; R++) {
        for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) for (let k = -R; k <= R; k++) {
          if (max(abs(i), abs(j), abs(k)) !== R) continue;
          for (const v of grid.get(key(ci + i, cj + j, ck + k)) ?? []) {
            const d = (base[v * 3] - x) ** 2 + (base[v * 3 + 1] - y) ** 2 + (base[v * 3 + 2] - z) ** 2;
            if (best.length < KN || d < best[KN - 1][0]) { best.push([d, v]); best.sort((a, b) => a[0] - b[0]); if (best.length > KN) best.pop(); }
          }
        }
        if (best.length === KN && best[KN - 1][0] < (R * cell) ** 2) break;
      }
      if (!best.length) return;
      const d0 = best[0][0], h = 2 * max(d0, 1.4e-4); let sum = 0;
      best.forEach(([d], i) => { sum += wt[n * KN + i] = exp(-(d - d0) / h); });
      best.forEach(([, v], i) => { idx[n * KN + i] = v; wt[n * KN + i] /= sum; });
      hold[n] = 1 - smooth(near, far, sqrt(d0));
    };
    wrapV.forEach((v, n) => find(n, base[v * 3], base[v * 3 + 1], base[v * 3 + 2], ...(data.tag[v] === 4 ? [.1, .2] : [.03, .13])));
    for (const j of garment) find(wrapV.length + j, ...bind[j], .03, .13);
    return { idx, wt, hold };
  })();
  const bodyMove = new Float32Array(V * 3);     // how far each skin vertex travelled in the reshaped rest pose
  const moved = v => [base[v * 3] + bodyMove[v * 3], base[v * 3 + 1] + bodyMove[v * 3 + 1], base[v * 3 + 2] + bodyMove[v * 3 + 2]];
  const surfaceMove = n => { const o = [0, 0, 0]; for (let k = n * KN; k < n * KN + KN; k++) { const w = wrap.wt[k], v = wrap.idx[k] * 3; if (w) for (let c = 0; c < 3; c++) o[c] += w * bodyMove[v + c]; } return o; };

  // Measured girths (mean radius of a slice of skin) drive the colliders, the arms and the stance.
  const segs = {}; for (const s of ['L', 'R']) Object.assign(segs, { ['thigh' + s]: [s + '_Thigh', s + '_Calf'], ['calf' + s]: [s + '_Calf', s + '_Foot'], ['uarm' + s]: [s + '_UpperArm', s + '_Forearm'], ['farm' + s]: [s + '_Forearm', s + '_Hand'] });
  const slices = {};
  const slice = (n, w, axis, lo, hi) => { slices[n] = { v: bodyV.filter(v => { if (w[v] < .6) return false; const h = axis(v); return h > lo && h < hi; }), r0: 0, r: 0 }; };
  for (const s of ['L', 'R']) for (const g of ['thigh', 'calf', 'uarm', 'farm']) {
    const [a, b] = segs[g + s].map(n => bind[id[n]]), d = sub(b, a), l2 = dot(d, d);
    slice(g + s, rw[g + s], v => ((base[v * 3] - a[0]) * d[0] + (base[v * 3 + 1] - a[1]) * d[1] + (base[v * 3 + 2] - a[2]) * d[2]) / l2, .18, .45);
    slices[g + s].seg = segs[g + s].map(n => id[n]);
  }
  const trunk = rw.torso.map((x, v) => x + rw.chestL[v] + rw.chestR[v] + rw.thighL[v] + rw.thighR[v]);
  for (const [n, y] of [['hips', .79], ['waist', .925], ['ribs', 1.04]]) slice(n, trunk, v => base[v * 3 + 1], y - .015, y + .015);
  const TRUNK = 14, trunkBin = new Int8Array(V).fill(-1); for (const v of bodyV) if (trunk[v] > .6) trunkBin[v] = clamp(Math.floor((base[v * 3 + 1] - .55) / .045), -1, TRUNK - 1);
  function measure() {
    for (const n in slices) {
      const s = slices[n]; let sum = 0;
      for (const v of s.v) {
        const q = moved(v);
        if (s.seg) { const a = P0[s.seg[0]], d = norm(sub(P0[s.seg[1]], a)), e = sub(q, a), h = dot(e, d); sum += len(sub(e, mul(d, h))); } else sum += hypot(q[0], q[2]);
      }
      s.r = sum / (s.v.length || 1); if (!s.r0) s.r0 = s.r; s.k = s.r / s.r0;
    }
    // how far each arm must hang from the body to clear it, over every height the arm passes
    const wide = new Float32Array(TRUNK), high = new Float32Array(TRUNK).fill(9);
    for (const v of bodyV) { const b = trunkBin[v]; if (b < 0) continue; const q = moved(v); wide[b] = max(wide[b], abs(q[0])); high[b] = min(high[b], q[1]); }
    const sh = P0[id.L_UpperArm], armL = len(sub(P0[id.L_Hand], sh)) + .07, rad = .034 * slices.farmL.k; let ang = -1;
    for (let b = 0; b < TRUNK; b++) { const dy = sh[1] - high[b] - .02; if (dy > .13 && dy < armL) ang = max(ang, Math.atan((wide[b] + rad - sh[0]) / dy)); }
    girth.hang = ang; if (girth0 === null) girth0 = ang;
    girth.down = clamp(.50 - (ang - girth0), -.25, .60);
    const hx = P0[id.L_Thigh][0] - bind[id.L_Thigh][0], rt = slices.thighL;
    girth.apart = max(0, (rt.r - rt.r0) * 1.5 - hx * .8) + max(0, slices.calfL.r - slices.calfL.r0) * .6;
  }
  // Lighting normals follow the new surface. The authored normals are kept and only turned by the change in slope.
  const nor = new Int8Array(data.nor), turnNormals = (() => {
    const tri = []; for (let t = meta.groups[1][0], e = t + meta.groups[1][1]; t < e; t += 3) if (data.tag[data.idx[t]] === 1) tri.push(data.idx[t], data.idx[t + 1], data.idx[t + 2]);
    const T = new Int32Array(tri), at = new Map(), weld = new Int32Array(V), list = [...new Set(tri)]; let n = 0;
    for (const v of list) { const k = [0, 1, 2].map(c => Math.round(base[v * 3 + c] * 1e4)).join(); if (!at.has(k)) at.set(k, n++); weld[v] = at.get(k); }
    const calc = P => {
      const o = new Float32Array(n * 3);
      for (let t = 0; t < T.length; t += 3) {
        const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
        for (let k = 0; k < 3; k++) { const w = weld[T[t + k]] * 3; o[w] += x; o[w + 1] += y; o[w + 2] += z; }
      }
      return o;
    }, N0 = calc(base);
    return () => {
      const N1 = calc(out);
      for (const v of list) {
        const w = weld[v] * 3, o = v * 4, a = norm([N0[w], N0[w + 1], N0[w + 2]]), b = norm([N1[w], N1[w + 1], N1[w + 2]]), r = qrot(qfrom(a, b), [data.nor[o], data.nor[o + 1], data.nor[o + 2]]);
        nor[o] = r[0]; nor[o + 1] = r[1]; nor[o + 2] = r[2];
      }
    };
  })();
  let girth = {}, girth0 = null, rig = {}, scale = 1;

  const REGION = ['shoulders', 'chest', 'arms', 'waist', 'hips', 'glutes', 'thighs', 'calves'];
  function reshape() {
    // past ±100 most sliders accelerate into fantasy proportions
    const FAR = { chest: 1, glutes: 1, hips: 1.4, belly: 1.4, mass: 1.6, head: 1, harmony: 1 };
    const raw = k => { const x = p[k] / 100, a = abs(x); return a <= 1 ? x : Math.sign(x) * (1 + (a - 1) * (FAR[k] ?? 2)); }, E = {}, h = p.harmony / 100;
    for (const k in DEFAULTS) E[k] = raw(k);
    // Bodies change as a whole: each part pulls its neighbours along.
    const R = Object.fromEntries(REGION.map(k => [k, raw(k)]));
    E.hips += h * (.28 * R.thighs + .15 * R.glutes);
    E.thighs += h * (.38 * R.hips + .18 * R.glutes + .22 * R.calves);
    E.glutes += h * (.30 * R.hips + .12 * R.thighs);
    E.calves += h * .34 * R.thighs;
    E.waist += h * (.14 * R.hips + .18 * R.shoulders + .16 * R.chest);
    E.shoulders += h * (.20 * R.arms + .14 * R.chest);
    E.arms += h * .36 * R.shoulders;
    const u = k => E[k], m = u('mass'), mus = u('muscle'), mp = max(m, 0), mn = min(m, 0);
    const cap = x => x < 0 ? -.52 * Math.tanh(-x / .52) : x;       // nothing can shrink to a thread
    scale = 1 + .14 * u('height');
    const g = {
      waist: cap(.20 * u('waist') + .30 * mp + .10 * mn - .04 * mus),
      hips: cap(.15 * u('hips') + .14 * mp + .06 * mn),
      ribs: cap(.10 * mp + .05 * mn + .07 * mus + h * (.08 * R.shoulders + .05 * R.chest + .04 * R.waist)),
      belly: .034 * u('belly') + .034 * mp + .008 * mn,
      glutes: .020 * u('glutes') + .015 * mp + .008 * mn,
      thigh: cap(.22 * u('thighs') + .20 * mp + .10 * mn + .08 * mus),
      calf: cap(.22 * u('calves') + .15 * mp + .08 * mn + .14 * mus),
      uarm: cap(.28 * u('arms') + .32 * mp + .12 * mn + .24 * mus),
      farm: cap(.20 * u('arms') + .16 * mp + .08 * mn + .18 * mus),
      chest: cap(.20 * u('chest') + .08 * mp + .05 * mn),
      neck: cap(.12 * mp + .05 * mn + .14 * mus + h * .12 * R.shoulders - h * .10 * max(raw('neck'), 0)),
    };
    // bone stretches
    const kL = 1 + .13 * u('legLen'), kT = 1 + .12 * u('torso'), kA = 1 + .13 * u('armLen'), kH = 1 + .14 * u('head'),
      kN = 1 + .45 * u('neck'), kS = max(.62, 1 + .20 * u('shoulders') + .08 * mus + .05 * mp), kHand = 1 + .05 * u('armLen') + .04 * mus;
    const diag = (a, b, c) => [a, 0, 0, 0, b, 0, 0, 0, c];
    const along = (a, k) => { const e = k - 1; return [1 + e * a[0] * a[0], e * a[0] * a[1], e * a[0] * a[2], e * a[0] * a[1], 1 + e * a[1] * a[1], e * a[1] * a[2], e * a[0] * a[2], e * a[1] * a[2], 1 + e * a[2] * a[2]]; };
    const armDir = { L: norm(sub(bind[id.L_Hand], bind[id.L_UpperArm])), R: norm(sub(bind[id.R_Hand], bind[id.R_UpperArm])) };
    // the cape is re-cut for the new figure: longer for a taller one, fuller for a wider one
    const top = bind[id.Spine4][1], legs = .659, trunkH = top - legs - .132, cut = (.132 + legs * kL + trunkH * kT) / top, full = 1 + .5 * (kS - 1) + .35 * max(g.hips, 0) + .15 * max(g.ribs, 0);
    const place = (i, q) => {
      const d = mulS(S[q], sub(bind[i], bind[q]));
      if (i === id.L_Thigh || i === id.R_Thigh) d[0] *= 1 + g.hips * .8 + max(g.thigh, 0) * .55;
      off[i] = d; P0[i] = add(P0[q], d);
    };
    for (let i = 0; i < N; i++) {
      const G = grp[i], s = G.slice(-1);
      S[i] = isStrap[i] ? diag(1, kT, 1) : garment.has(i) ? (simRoots.has(i) ? diag(full, cut, full) : diag(1, 1, 1))
        : G === 'head' ? diag(kH, kH, kH) : G === 'torso' ? diag(1, i === id.Pelvis || /Pelvis_0/.test(bones[i][0]) ? 1 : kT, 1) : G === 'neck' ? diag(1, kN, 1)
          : /^(thigh|calf)/.test(G) ? diag(1, kL, 1) : /^(uarm|farm)/.test(G) ? along(armDir[s], kA)
            : /^hand/.test(G) ? diag(kHand, kHand, kHand) : /^clav/.test(G) ? diag(kS, 1, 1) : diag(1, 1, 1);
      if (parent[i] < 0) { P0[i] = [...bind[i]]; off[i] = [...bind[i]]; } else place(i, parent[i]);
    }

    // 1. body surface: moves vertices in bind space, before skinning
    const seg = (a, b) => { const A = bind[id[a]], d = sub(bind[id[b]], A), l = len(d); return { A, d: mul(d, 1 / l), l }; };
    const soften = x => 1 + .35 * smooth(.15, .7, abs(x));         // bigger changes spread wider, so slopes stay gentle
    const limbs = [];
    for (const s of ['L', 'R']) limbs.push(
      [rw['thigh' + s], seg(s + '_Thigh', s + '_Calf'), g.thigh, .30, .42 * soften(g.thigh)], [rw['calf' + s], seg(s + '_Calf', s + '_Foot'), g.calf, .30, .30 * soften(g.calf)],
      [rw['uarm' + s], seg(s + '_UpperArm', s + '_Forearm'), g.uarm, .38, .45 * soften(g.uarm)], [rw['farm' + s], seg(s + '_Forearm', s + '_Hand'), g.farm, .25, .38 * soften(g.farm)]);
    const cc = [[rw.chestL, bind[id.Skn_L_Chest_Cj_01]], [rw.chestR, bind[id.Skn_R_Chest_Cj_01]]];
    const wW = .055 * soften(g.waist), wH = .075 * soften(g.hips), wR = .07 * soften(g.ribs), wB = .05 * (1 + 6 * max(g.belly - .03, 0));
    for (const v of bodyV) {
      const o = v * 3, x0 = base[o], y0 = base[o + 1], z0 = base[o + 2]; let x = x0, y = y0, z = z0;
      const ax = trunk[v];
      if (ax > 0) {
        const e = ax * (g.waist * gauss(y0, .925, wW) + g.hips * gauss(y0, .80, wH) + g.ribs * gauss(y0, 1.04, wR));
        x += x0 * e; z += (z0 - .005) * e * .7;
        if (z0 < 0) { const b = gauss(abs(x0), .062, .05) * gauss(y0, .775, .055) * smooth(0, -.06, z0) * ax; z -= g.glutes * b; x += Math.sign(x0) * g.glutes * .25 * b; }
        if (g.belly) { const b = gauss(x0, 0, wB + .015) * gauss(y0, .872, wB) * smooth(.005, .05, z0) * rw.torso[v]; z += g.belly * b; y -= max(g.belly - .03, 0) * .25 * b; }
      }
      for (const [w, s, a, c, r] of limbs) {
        const k = w[v]; if (k < .004 || !a) continue;
        const dx = x0 - s.A[0], dy = y0 - s.A[1], dz = z0 - s.A[2], h = dx * s.d[0] + dy * s.d[1] + dz * s.d[2], e = a * k * gauss(h / s.l, c, r);
        x += (dx - h * s.d[0]) * e; y += (dy - h * s.d[1]) * e; z += (dz - h * s.d[2]) * e;
      }
      for (const [w, c] of cc) if (w[v] > .004) { const e = w[v] * g.chest; x += (x0 - c[0]) * e * .7; y += (y0 - c[1]) * e; z += (z0 - c[2]) * e; }
      if (rw.neck[v]) { const e = g.neck * rw.neck[v]; x += x0 * e; z += (z0 + .03) * e; }
      out[o] = x; out[o + 1] = y; out[o + 2] = z;
    }
    for (const v of bodyV) { const o = v * 3, q = restOf(v, out[o], out[o + 1], out[o + 2]); bodyMove[o] = q[0] - base[o]; bodyMove[o + 1] = q[1] - base[o + 1]; bodyMove[o + 2] = q[2] - base[o + 2]; }

    // 2. garment joints ride on that surface; far from the body they keep hanging from their parent
    for (let i = 0; i < N; i++) if (garment.has(i)) {
      place(i, parent[i]);
      const n = wrapV.length + i, a = wrap.hold[n]; if (!a) continue;
      P0[i] = mix(P0[i], add(bind[i], surfaceMove(n)), a); off[i] = sub(P0[i], P0[parent[i]]);
    }
    // 3. garment surface: same rule per vertex, solved back through the garment's own bones
    for (let n = 0; n < wrapV.length; n++) {
      const v = wrapV[n], o = v * 3, a = wrap.hold[n], b = [base[o], base[o + 1], base[o + 2]]; let d = [0, 0, 0];
      if (a) {
        const m = surfaceMove(n), r = restOf(v, ...b), A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        for (let k = 0; k < 4; k++) { const w = data.jw[v * 4 + k] / 255; if (w) { const q = S[data.ji[v * 4 + k]]; for (let c = 0; c < 9; c++) A[c] += w * q[c]; } }
        d = mulS(inv3(A), [0, 1, 2].map(c => a * (b[c] + m[c] - r[c])));
      }
      for (let c = 0; c < 3; c++) out[o + c] = b[c] + d[c];
    }
    girth = {}; measure();
    // leg rig numbers used by the gait
    const H = P0[id.L_Thigh], K = P0[id.L_Calf], A = P0[id.L_Foot];
    rig = { l1: len(sub(K, H)), l2: len(sub(A, K)), ankle: bind[id.L_Foot], ballZ: bind[id.L_Toe0][2] + .004, heelZ: -.05, tipZ: bind[id.L_Toe0][2] + .055, lift: (H[1] - A[1]) - (bind[id.L_Thigh][1] - bind[id.L_Foot][1]) };
    solveHeight();
  }

  /* ---------- gait ---------- */
  const BETA = .61, AHEAD = .245, SOLE = .0026;                // stance share of the cycle; sole thickness below y = 0
  const gp = {};                                 // gait parameters in real units
  function readGait() {
    const u = k => p[k] / 100, k = (rig.l1 + rig.l2) / .66;
    gp.L = lerp(.46, .98, u('stride')) * k;
    gp.T = lerp(1.75, .82, u('tempo')) * sqrt(k);
    gp.sway = lerp(.25, 1.9, u('sway')); gp.arm = lerp(.15, 1.75, u('swing')); gp.bob = lerp(.3, 1.9, u('bounce'));
    gp.post = lerp(.075, -.075, u('posture'));
    gp.T *= 1 + .10 * max(p.mass, 0) / 100;       // weight slows the step
    gp.width = lerp(.062, .004, u('line')) + girth.apart;
  }
  // Captured human curves, looked up by gait phase. cur.arm[0](f) is the arm's rotation about x, and so on.
  const TAB = 256, cur = {};
  for (const k in GAIT) if (Array.isArray(GAIT[k])) cur[k] = GAIT[k].map(c => {
    const t = Float32Array.from({ length: TAB + 1 }, (_, i) => { let y = c[0]; for (let h = 1; h * 2 < c.length; h++) y += c[h * 2 - 1] * cos(2 * PI * h * i / TAB) + c[h * 2] * sin(2 * PI * h * i / TAB); return y; });
    return f => { const x = (f - Math.floor(f)) * TAB, i = x | 0; return t[i] + (t[i + 1] - t[i]) * (x - i); };
  });
  const rvec = (v, f, a = 1, b = a, c = a) => { const x = v[0](f) * a, y = v[1](f) * b, z = v[2](f) * c, l = hypot(x, y, z); return l < 1e-7 ? ID : qaxis([x / l, y / l, z / l], l); };
  const strideK = () => gp.L / .9;

  // foot pitch (rad, + = toes up). High heels start already pointed, so both ends of the roll are smaller than barefoot.
  // The capture is a slower, barefoot walk: its stance is a little longer, and heels lift the back foot sooner.
  const warp = f => f + .035 * sin(PI * f) ** 2;
  const pitch = f => {
    f -= Math.floor(f); const t = cur.pitch[0](warp(f)) + .004, k = strideK() ** .5;
    return (t > 0 ? t * .60 * k : t * .80) * k - .20 * k * smooth(.42, .63, f) * (1 - smooth(.56, .80, f));
  };
  function stanceAnkle(f) {
    const th = pitch(f), a = rig.ankle, z = gp.L * (AHEAD - f), pz = th > 0 ? rig.heelZ : rig.ballZ;
    const dy = a[1], dz = a[2] - pz, c = cos(th), s = sin(th);
    return [SOLE + dy * c + dz * s, z + pz + dz * c - dy * s, th];
  }
  // swing: a curve that leaves and meets the ground at walking speed, plus what a real leg does in between
  const E = .004, D = 1 - BETA;
  const span = (at, i, s) => { const a = at(BETA)[i], b = at(1)[i], m0 = (a - at(BETA - E)[i]) / E * D, m1 = (at(1 + E)[i] - b) / E * D, s2 = s * s, s3 = s2 * s; return (2 * s3 - 3 * s2 + 1) * a + (s3 - 2 * s2 + s) * m0 + (3 * s2 - 2 * s3) * b + (s3 - s2) * m1; };
  let lift = 0;                                  // extra swing height that keeps this shoe clear of the floor
  const human = f => [cur.ank[0](warp(f % 1)), cur.ank[1](warp(f % 1))];
  const extra = [0, 1].map(i => Float32Array.from({ length: 65 }, (_, n) => human(BETA + D * n / 64)[i] - span(human, i, n / 64)));
  const more = (i, s) => { const x = clamp(s, 0, 1) * 64, n = min(x | 0, 63); return lerp(extra[i][n], extra[i][n + 1], x - n); };
  function footPath(f) {                         // → [ankle y, ankle z, pitch]
    f -= Math.floor(f);
    if (f <= BETA) return stanceAnkle(f);
    const s = (f - BETA) / D, leg = rig.l1 + rig.l2, at = x => stanceAnkle(x > .9 ? x - 1 : x);
    return [span(at, 0, s) + more(0, s) * leg + lift * sin(PI * s) ** 2, span(at, 1, s) + more(1, s) * leg * lerp(1, .1, smooth(.45, .95, s)), pitch(f)];
  }
  // height of the lowest point of the sole, for a foot path sample
  const soleLow = ([y, , th], roll = 1) => { const a = rig.ankle, c = cos(th), k = sin(th); return y - a[1] * c + min(...[rig.heelZ, lerp(rig.ballZ, rig.tipZ, roll)].map(z => (z - a[2]) * k)); };
  function solveLift() {
    lift = 0; let need = 0;
    for (let i = 6; i <= 16; i++) { const s = i / 20, g = sin(PI * s) ** 2; need = max(need, (SOLE + .013 * g ** .5 - soleLow(footPath(BETA + D * s), smooth(.1, .7, s))) / g); }
    lift = need;
  }
  const legLen = () => rig.l1 + rig.l2;
  const bob = f => cur.pos[1](f) * legLen() * gp.bob;
  const pelvisQ = f => qmul(rvec(cur.pel, f, .8, 1.35 * gp.sway * strideK(), 2.6 * gp.sway), rx(.035));
  const pelvisX = f => cur.pos[0](f) * legLen() * .62 * gp.sway;
  const pelvisZ = f => cur.pos[2](f) * legLen() * .55;
  let walkY = 0, standY = 0;
  // Highest pelvis that lets both legs reach the ground through the whole cycle.
  function solveHeight() {
    readGait(); solveLift();
    const reach = (rig.l1 + rig.l2) * .997, pel = P0[id.Pelvis]; let y = 9;
    for (let i = 0; i < 96; i++) {
      const f = i / 96, q = pelvisQ(f);
      for (const s of [1, -1]) {
        if ((s > 0 ? f : (f + .5) % 1) > BETA) continue;   // the swing leg simply straightens (see leg)
        const h = qrot(q, sub(P0[id[s > 0 ? 'L_Thigh' : 'R_Thigh']], pel)), a = footPath(s > 0 ? f : f + .5);
        const dx = h[0] + pelvisX(f) - s * gp.width, dz = h[2] + pelvisZ(f) - a[1];
        y = min(y, a[0] + sqrt(max(reach * reach - dx * dx - dz * dz, .01)) - h[1] - bob(f));
      }
    }
    walkY = y; standY = pel[1] + rig.lift - .004 + SOLE;
  }

  const Q = bones.map(() => [...ID]), W = bones.map(b => [...b[2]]);
  let phase = .1, time = 0, walkW = 1, speed = 0;
  let turn = 0, plant = 0, plantZ = 0, upper = 1;  // step in or out of the walk: direction, planted foot, its place; upper-body blend
  let plantX = 0, tick = 0;
  // How far each foot still stands from its ideal place. It is only made up while that foot is in the air.
  const off0 = { 1: { x: 0, z: 0, k: 0 }, [-1]: { x: 0, z: 0, k: 0 } };
  let part = .3;                                 // share of a cycle the first or last step takes, so that the planted foot ends in place
  const local = new Array(N).fill(null);
  const animated = [];                           // bones driven by the pose, parents first
  const isSim = new Array(N).fill(false);

  function pose(dt) {
    time += dt; tick = dt; readGait();
    // Starting and stopping are real steps: one foot stays planted while the other swings to its place.
    const before = phase; if (walkW > 0) phase = (phase + dt / gp.T) % 1;
    if (!turn && p.walk && walkW === 0 && upper < .03) { turn = 1; plant = -1; plantZ = 0; plantX = standX(-1) + off0[-1].x; phase = BETA; part = clamp(2 * (AHEAD - BETA + .5 + rig.ankle[2] / gp.L), .2, .4); }
    if (!turn && !p.walk && walkW === 1) for (const [s, at] of [[-1, BETA], [1, BETA - .5]]) if ((phase - at + 1) % 1 < .25 && (before - at + 1) % 1 > .75) { turn = -1; plant = s; plantX = s * gp.width + off0[s].x; plantZ = footPath(s > 0 ? phase : phase + .5)[1]; part = clamp(2 * plantZ / gp.L, .2, .4); }
    if (turn) { walkW = clamp(walkW + turn * dt / (part * gp.T), 0, 1); }
    const w = smooth(0, 1, walkW); speed = gp.L / gp.T * w;
    if (turn) { plantZ -= speed * dt; if (walkW === 0 || walkW === 1) {
      const o = off0[plant], end = footPath(plant > 0 ? phase : phase + .5)[1];
      o.x = plantX - (walkW ? plant * gp.width : standX(plant)); o.z = plantZ - (walkW ? end : 0); o.k = 0; turn = 0;
    } }
    upper += (w - upper) * (1 - exp(-dt * 7)); if (abs(w - upper) < 1e-4) upper = w;
    const f = phase, uw = upper, iw = 1 - uw;
    const br = sin(time * 1.55), sh = sin(time * .55), sh2 = sin(time * .37 + 1);

    // pelvis
    const qi = qmul(ry(.035 * sh2), qmul(rz(.010 + .010 * sh), rx(.012)));
    const px = lerp(.003 + .005 * sh, pelvisX(f), w), py = lerp(standY - .003 + .0008 * br, walkY + bob(f), w), pz = lerp(-.002, pelvisZ(f), w);
    Q[id.Pelvis] = nlerp(qi, pelvisQ(f), uw); W[id.Pelvis] = [px, py, pz];

    // spine: the captured chest-against-pelvis motion, spread over three bones
    const post = gp.post, k = uw * strideK();
    const cx = cur.chest[0](f) * k - iw * .012 * br, cy = cur.chest[1](f) * 1.45 * gp.sway * k - iw * .03 * sh2, cz = cur.chest[2](f) * 2.5 * gp.sway * uw - iw * (.012 + .012 * sh);
    local[id.Spine] = qmul(ry(cy * .25), qmul(rz(cz * .4), rx(-.030 + cx * .3 + post * .3)));
    local[id.Spine2] = qmul(ry(cy * .35), qmul(rz(cz * .35), rx(-.010 + cx * .3 + post * .5)));
    local[id.Spine4] = qmul(ry(cy * .40), qmul(rz(cz * .25), rx(cx * .4 + post * .6)));

    // arms: captured swing with its natural lag; the elbow follows the shoulder, the wrist follows the elbow
    for (const s of [1, -1]) {
      const L = s > 0 ? 'L_' : 'R_', ph = s > 0 ? f : f + .5, A = gp.arm * strideK() ** .5 * uw;
      const side = q => s > 0 ? q : [q[0], -q[1], -q[2], q[3]];   // right arm: mirrored, half a cycle later
      const pose = qmul(rz(-s * girth.down), ry(-s * .12)), rest = qmul(rx(.02 + .10 * uw + iw * (.012 + .010 * br)), pose);
      local[id[L + 'Clavicle']] = qmul(side(rvec(cur.clav, ph, 1.6 * uw)), rz(s * (-.015 + .010 * br * iw)));
      local[id[L + 'UpperArm']] = qmul(side(rvec(cur.arm, ph, 4.2 * A, 1.3 * A, .9 * A)), rest);
      const bend = .15 * iw + .012 * br * iw + uw * .05 + A * (.24 + 1.35 * (cur.elbow[0](ph) - GAIT.elbow[0][0]));
      const hinge = [.75, s * .66, 0];           // elbow axis, perpendicular to the A-pose arm
      local[id[L + 'Forearm']] = qmul(qaxis(hinge, -max(bend, .03)), rz(-s * .05));
      local[id[L + 'Hand']] = qmul(side(rvec(cur.hand, ph, 2 * A)), qmul(rx(-2.2 * A * cur.arm[0](ph - .09)), rz(-s * .04)));
      const loose = .06 * A * cur.elbow[0](ph - .12);
      for (let i = 1; i <= 4; i++) {
        const curl = .12 + i * .035 + loose * (1 + i * .2);
        [`Finger${i}`, `Finger${i}1`, `Finger${i}2`].forEach((n, j) => { local[id[L + n]] = rz(-s * curl * [.8, 1.25, .9][j]); });
      }
      local[id[L + 'Finger01']] = rz(-s * .12); local[id[L + 'Finger02']] = rz(-s * .16);
    }
    // forward kinematics, legs excluded
    for (const i of animated) {
      const q = parent[i];
      if (q < 0 || i === id.Pelvis) continue;
      W[i] = add(W[q], qrot(Q[q], off[i]));
      if (i === id.Neck1) { Q[i] = nlerp(Q[q], [...ID], .55); continue; }
      if (i === id.Head1) {                      // the head stays level and looks ahead
        const look = qmul(rvec(cur.head, f, .9 * uw, .9 * uw, 1.2 * uw), qmul(ry(iw * .06 * sh2), qmul(rz(iw * .015 * sh), rx(.03 + .02 * uw - post * .15))));
        Q[i] = nlerp(Q[q], look, .92); continue;
      }
      if (legSet.has(i)) { if (i === id.L_Thigh) leg(1, w); if (i === id.R_Thigh) leg(-1, w); if (!legDone.has(i)) Q[i] = Q[q]; if (legDone.has(i)) Q[i] = legQ[i]; continue; }
      Q[i] = local[i] ? qmul(Q[q], local[i]) : Q[q];
    }
  }
  const legSet = new Set([...under('L_Thigh'), ...under('R_Thigh')]);
  const legDone = new Set(['L_Thigh', 'L_Calf', 'L_Foot', 'L_Toe0', 'R_Thigh', 'R_Calf', 'R_Foot', 'R_Toe0'].map(n => id[n]));
  const legQ = [];
  const standX = s => s * (.054 + girth.apart * .9 + (P0[id.L_Thigh][0] - bind[id.L_Thigh][0]) * .6);
  function leg(s, w) {
    const L = s > 0 ? 'L_' : 'R_', T = id[L + 'Thigh'], C = id[L + 'Calf'], F = id[L + 'Foot'], O = id[L + 'Toe0'];
    const H = W[T], ph = s > 0 ? phase : phase + .5, a = footPath(ph), f = ph % 1;
    const stand = [standX(s), rig.ankle[1] + SOLE, 0];
    const A = mix(stand, [s * (gp.width + max(.012, .056 - 2 * gp.width) * (f > BETA ? sin(PI * (f - BETA) / (1 - BETA)) ** 2 : 0)), a[0], a[1]], w), th = a[2] * w;
    const o = off0[s];
    if (turn && s === plant) { A[0] = plantX; A[2] = plantZ; }
    else if (turn) { o.x *= exp(-10 * tick); o.z *= exp(-10 * tick); A[1] += .014 * sin(PI * walkW); }
    else if (w && f > BETA) { o.x *= exp(-12 * tick); o.z *= exp(-12 * tick); }
    else if (!w && abs(o.x) + abs(o.z) > .002) {   // after stopping: one small step brings the last foot home
      o.k = min(o.k + tick / .42, 1); A[1] += .014 * sin(PI * smooth(0, 1, o.k)) ** 2;
      const g = 1 - smooth(.1, .9, o.k); A[0] += o.x * g; A[2] += o.z * g; if (o.k === 1) o.x = o.z = o.k = 0;
    }
    if (!turn && w) { A[0] += o.x; A[2] += o.z; }
    if (turn && s !== plant) { A[0] += o.x; A[2] += o.z; }
    const yaw = s * lerp(.07, .07 + (cur.foot[1](ph) - cur.foot[1](.25)) * .6, w), qy = ry(yaw), qf = qmul(qy, rx(-th)), knee = s * (.05 + .45 * w * cur.thigh[1](ph)) + yaw * .5;
    let d = sub(A, H), D = len(d); const R = rig.l1 + rig.l2;
    if (f > BETA && w > 0) {                     // swing: ease into a straight leg instead of snapping to it
      const d0 = R * .975, room = R * .9985 - d0, k = w * sin(PI * (f - BETA) / (1 - BETA)) ** .5;
      if (D > d0) { const n = lerp(D, d0 + room * (1 - exp(-(D - d0) / room)), min(k * 1.6, 1)); d = mul(d, n / D); D = n; }
    }
    if (D > R * .9995) { d = mul(d, R * .9995 / D); D = R * .9995; }
    const u = mul(d, 1 / D), pole = [sin(knee), 0, cos(knee)], x = norm(cross(u, pole)), fw = cross(x, u);
    const ca = clamp((rig.l1 ** 2 + D * D - rig.l2 ** 2) / (2 * rig.l1 * D), -1, 1), sa = sqrt(1 - ca * ca);
    const K = add(H, add(mul(u, rig.l1 * ca), mul(fw, rig.l1 * sa * Math.sign(dot(fw, pole)))));
    const rest1 = limbBasis(sub(P0[C], P0[T]), [0, 0, 1]), rest2 = limbBasis(sub(P0[F], P0[C]), [0, 0, 1]);
    legQ[T] = qmul(limbBasis(sub(K, H), pole), qconj(rest1));
    legQ[C] = qmul(limbBasis(sub(add(H, d), K), pole), qconj(rest2));
    legQ[F] = qf;
    const flat = f <= BETA ? 1 : 1 - smooth(BETA, BETA + .12, f);
    legQ[O] = th < 0 ? nlerp(qf, qy, .85 * flat) : qf;
  }

  /* ---------- soft tissue: damped springs on the flesh bones ---------- */
  const soft = [];
  for (const s of [1, -1]) {
    const L = s > 0 ? 'L' : 'R', B = (...n) => n.map(x => id[`Skn_${L}_${x}`]);
    soft.push(
      { b: B('Chest_Cj_01', 'Chest_Cj_02', 'Chest_Cj_03', 'Chest_Cj_04'), k: [.35, .8, .6, .7], a: 'Spine4', m: [s * .045, 1.04, .08], hz: 3.1, gain: 1, lim: .020 },
      { b: B('Pelvis_03', 'Pelvis_04'), k: [.8, 1], a: 'Pelvis', m: [s * .066, .775, -.085], hz: 4.2, gain: 1, lim: .014, side: s },
      { b: B('RouTui', 'Thigh_Shake'), k: [.6, 1], a: L + '_Thigh', m: [s * .075, .66, -.02], hz: 5, gain: .55, lim: .010, side: s },
      { b: B('Calf_Shake'), k: [1], a: L + '_Calf', m: [s * .1, .33, -.05], hz: 6.5, gain: .5, lim: .007, side: s },
      { b: B('UpArm_Twist02'), k: [1], a: L + '_UpperArm', m: [s * .13, 1.03, -.045], hz: 6, gain: .4, lim: .006 });
  }
  const bellySoft = { b: [], k: [], a: 'Spine', m: [0, .872, .06], hz: 3.8, gain: .8, lim: .012 };
  soft.push(bellySoft);
  soft.forEach(o => { o.x = null; o.v = [0, 0, 0]; o.d = [0, 0, 0]; o.ai = id[o.a]; });
  const softOff = new Map(); soft.forEach(o => o.b.forEach((b, i) => softOff.set(b, [o, o.k[i]])));
  let lastPhase = phase;

  function stepSoft(dt) {
    const u = k => p[k] / 100, looseness = lerp(1.65, .62, u('soft')), zeta = lerp(.10, .55, u('damp')), amp = 2 * u('amp');
    const full = 1 + max(p.mass, 0) / 220;
    // heel strikes send a short jolt up the leg on that side
    const hit = walkW > .5 ? [[1, 0], [-1, .5]].filter(([, h]) => (lastPhase - h + 1) % 1 > .8 && (phase - h + 1) % 1 < .2).map(x => x[0]) : [];
    lastPhase = phase;
    for (const o of soft) {
      const i = o.ai, A = add(W[i], qrot(Q[i], mulS(S[i], sub(o.m, bind[i]))));
      if (!o.x || dt > .12) { o.x = [...A]; o.v = [0, 0, 0]; o.A = A; o.d = [0, 0, 0]; continue; }
      if (hit.length) { const own = !o.side || hit.includes(o.side) ? 1 : .35; o.v[1] -= .10 * own * (gp.L / .75) * gp.bob ** .5; }
      const om = 2 * PI * o.hz * looseness, n = max(1, Math.ceil(dt * 160)), h = dt / n, vA = mul(sub(A, o.A), 1 / dt);
      for (let k = 1; k <= n; k++) {
        const T = mix(o.A, A, k / n);
        for (let c = 0; c < 3; c++) {
          o.v[c] = (o.v[c] + h * (om * om * (T[c] - o.x[c]) + 2 * zeta * om * vA[c])) / (1 + 2 * zeta * om * h);
          o.x[c] += o.v[c] * h;
        }
      }
      o.A = A;
      let d = sub(o.x, A); const l = len(d), M = o.lim * 3;
      if (l > M) { o.x = add(A, mul(d, M / l)); o.v = mix(o.v, vA, .5); d = mul(d, M / l); }
      const e = mul(d, o.gain * amp * full), el = len(e), lim = o.lim * (.5 + amp * .5);
      o.d = el > 1e-9 ? mul(e, lim * Math.tanh(el / lim) / el) : [0, 0, 0];   // soft limit instead of a hard stop
    }
  }

  /* ---------- hair and cape: spring chains with collisions ---------- */
  const sim = [];
  for (const [n] of bones) {
    const i = id[n]; let c = null;
    if (/Hair_D_/.test(n)) c = { k: 30, g: 2.2, drag: 2.2, air: .45, r: .012, col: 1, bend: .85 };
    else if (/B_Hair_D/.test(n)) c = { k: 30, g: 2.2, drag: 2.2, air: .45, r: .012, col: 1, bend: .85 };
    else if (/Hair_/.test(n)) c = { k: 420, g: .8, drag: 7, air: .35, r: 0, col: 0 };
    else if (/_Ear_/.test(n)) c = { k: 90, g: 3, drag: 2, air: .1, r: 0, col: 0, down: 1 };
    else if (/Cape_B_0[1-3]/.test(n) && /Skn/.test(n)) c = { k: 900, g: 0, drag: 12, air: 0, r: 0, col: 0 };
    else if (/Skn_[LR]_Cape_B/.test(n)) c = { k: 45, g: 5, drag: 2.4, air: .25, r: .012, col: 1 };
    else if (/Cape_(C|D|E)|Ctr_B_Cape/.test(n)) c = { k: /_0[12]$/.test(n) && !/_[ABE]_0/.test(n.slice(6)) ? 110 : 62, g: 2.2, drag: 5, air: .3, r: .014, col: 1, inner: 13, bend: .9 };
    if (!c) continue;
    isSim[i] = true;
    const ks = kids[i].filter(k => dot(sub(bind[k], bind[i]), axisY[i]) > .015);
    c.i = i; c.l = ks.length ? max(...ks.map(k => dot(sub(bind[k], bind[i]), axisY[i]))) : /Ear/.test(n) ? .04 : clamp(len(sub(bind[i], bind[parent[i]])), .04, .19);
    c.dir = norm(axisY[i]); c.x = null; c.v = [0, 0, 0];
    if (/_[LR]_Cape_C_01$/.test(n)) c.drop = rz(n.includes('_L_') ? -.07 : .07);   // the cape settles with the lowered arms
    sim.push(c);
  }
  sim.forEach(c => simRoots.add(c.i));
  { const mark = i => { if (simRoots.has(i)) return; animated.push(i); kids[i].forEach(mark); }; mark(0); animated.sort((a, b) => a - b); }
  // rigid bones hanging off simulated ones
  const trailing = []; for (let i = 0; i < N; i++) if (!simRoots.has(i) && !animated.includes(i)) trailing.push(i);

  let caps = [];
  function colliders() {
    const k = n => slices[n].k, a = (n, r) => [W[id[n]], r], C = (A, B) => ({ a: A[0], ra: A[1], b: B[0], rb: B[1] });
    caps = [];
    for (const s of ['L', 'R']) {
      const L = s + '_', knee = .046 * (.5 + .25 * (k('thigh' + s) + k('calf' + s)));
      caps.push(C(a(L + 'Thigh', .076 * (.4 * k('hips') + .6 * k('thigh' + s))), a(L + 'Calf', knee)), C(a(L + 'Calf', .048 * k('calf' + s)), a(L + 'Foot', .036)),
        C(a(L + 'UpperArm', .036 * k('uarm' + s)), a(L + 'Forearm', .032 * k('farm' + s))), C(a(L + 'Forearm', .034 * k('farm' + s)), a(L + 'Hand', .030)));
    }
    const at = (n, v) => add(W[id[n]], qrot(Q[id[n]], v)), kh = k('hips'), kr = k('ribs'), X = P0[id.L_Thigh][0] * .43, SX = P0[id.L_UpperArm][0] * .45;
    caps.push(C([at('Pelvis', [X, -.03, -.025 * kh]), .088 * kh], [at('Pelvis', [-X, -.03, -.025 * kh]), .088 * kh]),
      C([W[id.Spine], .066 * k('waist')], [W[id.Spine4], .070 * kr]), C([at('Spine4', [SX, .07, -.012]), .066 * kr], [at('Spine4', [-SX, .07, -.012]), .066 * kr]));
    for (const o of chestSoft) { const c = add(add(W[o.ai], qrot(Q[o.ai], sub(P0[o.b[0]], P0[o.ai]))), add(qrot(Q[o.ai], [0, -.005, .035 * (1 + g_(o))]), o.d)); caps.push({ a: c, ra: .044 * (1 + g_(o)), b: c, rb: .044 * (1 + g_(o)) }); }
  }
  const chestSoft = soft.slice(0).filter(o => o.a === 'Spine4'), g_ = () => .20 * p.chest / 100;
  function collide(x, r) {
    for (const c of caps) {
      const dx = c.b[0] - c.a[0], dy = c.b[1] - c.a[1], dz = c.b[2] - c.a[2];
      const t = clamp(((x[0] - c.a[0]) * dx + (x[1] - c.a[1]) * dy + (x[2] - c.a[2]) * dz) / (dx * dx + dy * dy + dz * dz || 1), 0, 1);
      const nx = x[0] - c.a[0] - dx * t, ny = x[1] - c.a[1] - dy * t, nz = x[2] - c.a[2] - dz * t, R = c.ra + (c.rb - c.ra) * t + r, d2 = nx * nx + ny * ny + nz * nz;
      if (d2 < R * R && d2 > 1e-10) { const k = R / sqrt(d2) - 1; x[0] += nx * k; x[1] += ny * k; x[2] += nz * k; }
    }
    if (x[1] < .012) x[1] = .012;
  }
  function stepCloth(dt) {
    const reset = dt > .12, n = reset ? 1 : clamp(Math.ceil(dt * 110), 1, 5), h = reset ? .008 : dt / n;
    const loose = lerp(1.9, .45, p.cloth / 100), wind = p.wind / 100;
    colliders();
    for (let k = 0; k < n; k++) {
      const t = time - dt + h * (k + 1), gust = .6 + .4 * sin(t * 1.3) + .25 * sin(t * 3.1 + 1);
      for (const c of sim) {
        const i = c.i, q = parent[i];
        W[i] = add(W[q], qrot(Q[q], off[i]));
        let qp = Q[q]; if (c.drop) qp = qmul(qp, c.drop);
        const sd = mulS(S[i], c.dir), sl = len(sd), l = c.l * sl, rest = qrot(qp, mul(sd, 1 / sl)), tx = add(W[i], mul(rest, l));
        if (!c.x || reset) { c.x = tx; c.v = [0, 0, 0]; c.t = tx; }
        else {
          const air = [wind * gust * .7 * sin(t * .8 + W[i][1] * 5) * c.air, wind * .25 * sin(t * 4 + i) * c.air, -(speed * .55 + wind * 2.6 * gust) * c.air];
          const old = c.x, K = c.k * loose * (c.k > 200 ? 1 / loose : 1), x = [0, 0, 0], inner = c.inner || 9, damp = 1 / (1 + (c.drag + inner) * h);
          for (let a = 0; a < 3; a++) {
            const f = K * (tx[a] - old[a]) + (a === 1 ? -c.g : 0) + c.drag * air[a]
              + inner * clamp((tx[a] - c.t[a]) / h, -2.5, 2.5);   // cloth resists bending: damp towards the parent's motion
            c.v[a] = (c.v[a] + h * f) * damp / (1 + K * h * h * damp); x[a] = old[a] + c.v[a] * h;
          }
          const fit = () => { const d = sub(x, W[i]), s = l / (len(d) || 1); for (let a = 0; a < 3; a++) x[a] = W[i][a] + d[a] * s; };
          fit();
          const dir = mul(sub(x, W[i]), 1 / l), cs = dot(dir, rest), lim = c.bend || .62;   // cosine of the largest bend
          if (cs < lim) { const side = norm(sub(dir, mul(rest, cs))), sn = sqrt(1 - lim * lim); for (let a = 0; a < 3; a++) x[a] = W[i][a] + l * (rest[a] * lim + side[a] * sn); }
          if (c.col) { collide(x, c.r); fit(); }
          for (let a = 0; a < 3; a++) c.v[a] = clamp((x[a] - old[a]) / h, -3, 3);
          c.x = x; c.t = tx;
        }
        Q[i] = qmul(qfrom(rest, norm(sub(c.x, W[i]))), qp);
      }
    }
    for (const i of trailing) { const q = parent[i]; W[i] = add(W[q], qrot(Q[q], off[i])); Q[i] = Q[q]; }
  }

  /* ---------- output ---------- */
  function write(m) {                            // column-major 4×4 per bone
    for (let i = 0; i < N; i++) {
      const [x, y, z, w] = Q[i], s = S[i], b = bind[i], o = i * 16; let P = W[i];
      const so = softOff.get(i); if (so) P = add(P, mul(so[0].d, so[1]));
      const r0 = 1 - 2 * (y * y + z * z), r1 = 2 * (x * y - z * w), r2 = 2 * (x * z + y * w), r3 = 2 * (x * y + z * w), r4 = 1 - 2 * (x * x + z * z), r5 = 2 * (y * z - x * w), r6 = 2 * (x * z - y * w), r7 = 2 * (y * z + x * w), r8 = 1 - 2 * (x * x + y * y);
      for (let c = 0; c < 3; c++) {
        const A = s[c], B = s[3 + c], C = s[6 + c];
        m[o + c * 4] = r0 * A + r1 * B + r2 * C; m[o + c * 4 + 1] = r3 * A + r4 * B + r5 * C; m[o + c * 4 + 2] = r6 * A + r7 * B + r8 * C; m[o + c * 4 + 3] = 0;
      }
      for (let c = 0; c < 3; c++) m[o + 12 + c] = P[c] - (m[o + c] * b[0] + m[o + 4 + c] * b[1] + m[o + 8 + c] * b[2]);
      m[o + 15] = 1;
    }
  }
  const bellyOffset = () => qrot(qconj(Q[id.Spine]), bellySoft.d);

  function step(dt, m) { pose(dt); stepSoft(max(dt, 1e-4)); stepCloth(max(dt, 1e-4)); if (m) write(m); }
  reshape();
  return {
    p, reshape, regait: solveHeight, step, bellyOffset, positions: out, normals: nor, turnNormals, belly, id, W, Q, soft,
    get speed() { return speed; }, get scale() { return scale; }, get phase() { return phase; }, set phase(v) { phase = lastPhase = v; },
    settle(m) { for (let i = 0; i < 90; i++) step(1 / 60, m); },
    get tall() { return (P0[id.Head1][1] + rig.lift + .2 * S[id.Head1][0]) * scale; }, slices, P0, S, get girth() { return girth; }, setWalk(w) { walkW = upper = w; turn = 0; for (const s of [1, -1]) off0[s].x = off0[s].z = off0[s].k = 0; },
  };
}
