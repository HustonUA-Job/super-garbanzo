// Shape, skeleton, gait and soft-body engine. No dependencies.
// Character space: +x = character's left, +y = up, +z = forward. Units ≈ 1.33 per body height.
//
// Every bone stores a *delta* rotation Q from its bind pose and a world position P, so
//   skin(v) = P + Q · S · (v − bindPos)
// where S is the bone's own (non-inherited) stretch. Local bone axes never matter.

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
  walk: 1, tempo: 50, stride: 50, sway: 45, swing: 50, bounce: 45, posture: 50,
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
  const P0 = bind.map(b => [...b]);              // reshaped joint positions
  const S = bones.map(() => [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const off = bones.map(() => [0, 0, 0]);        // joint offset from parent after reshaping
  const mulS = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  let girth = {}, rig = {}, scale = 1;

  function reshape() {
    const u = k => p[k] / 100, m = u('mass'), mus = u('muscle'), mp = max(m, 0), mn = min(m, 0);
    scale = 1 + .14 * u('height');
    const g = girth = {
      waist: .20 * u('waist') + .30 * mp + .10 * mn - .04 * mus,
      hips: .15 * u('hips') + .14 * mp + .06 * mn,
      ribs: .10 * mp + .05 * mn + .07 * mus,
      belly: .034 * u('belly') + .034 * mp + .008 * mn,
      glutes: .020 * u('glutes') + .015 * mp + .008 * mn,
      thigh: .22 * u('thighs') + .20 * mp + .10 * mn + .08 * mus,
      calf: .22 * u('calves') + .15 * mp + .08 * mn + .14 * mus,
      uarm: .28 * u('arms') + .32 * mp + .12 * mn + .24 * mus,
      farm: .20 * u('arms') + .16 * mp + .08 * mn + .18 * mus,
      chest: .20 * u('chest') + .08 * mp + .05 * mn,
      neck: .12 * mp + .05 * mn + .14 * mus,
    };
    // bone stretches
    const kL = 1 + .13 * u('legLen'), kT = 1 + .12 * u('torso'), kA = 1 + .13 * u('armLen'), kH = 1 + .14 * u('head'),
      kN = 1 + .45 * u('neck'), kS = 1 + .20 * u('shoulders') + .08 * mus + .05 * mp, kHand = 1 + .05 * u('armLen') + .04 * mus;
    const diag = (a, b, c) => [a, 0, 0, 0, b, 0, 0, 0, c];
    const along = (a, k) => { const e = k - 1; return [1 + e * a[0] * a[0], e * a[0] * a[1], e * a[0] * a[2], e * a[0] * a[1], 1 + e * a[1] * a[1], e * a[1] * a[2], e * a[0] * a[2], e * a[1] * a[2], 1 + e * a[2] * a[2]]; };
    const armDir = { L: norm(sub(bind[id.L_Hand], bind[id.L_UpperArm])), R: norm(sub(bind[id.R_Hand], bind[id.R_UpperArm])) };
    for (let i = 0; i < N; i++) {
      const G = grp[i], s = G.slice(-1);
      S[i] = G === 'head' ? diag(kH, kH, kH) : G === 'torso' ? diag(1, i === id.Pelvis || /Pelvis_0/.test(bones[i][0]) ? 1 : kT, 1) : G === 'neck' ? diag(1, kN, 1)
        : /^(thigh|calf)/.test(G) ? diag(1, kL, 1) : /^(uarm|farm)/.test(G) ? along(armDir[s], kA)
          : /^hand/.test(G) ? diag(kHand, kHand, kHand) : /^clav/.test(G) ? diag(kS, 1, 1) : diag(1, 1, 1);
      const q = parent[i];
      if (q < 0) { P0[i] = [...bind[i]]; off[i] = [...bind[i]]; continue; }
      let d = mulS(S[q], sub(bind[i], bind[q]));
      if (/^[LR]_Thigh$/.test(bones[i][0])) d[0] *= 1 + g.hips * .8 + max(g.thigh, 0) * .55;
      off[i] = d; P0[i] = add(P0[q], d);
    }
    // surface: moves vertices in bind space, before skinning
    const seg = (a, b) => { const A = bind[id[a]], d = sub(bind[id[b]], A), l = len(d); return { A, d: mul(d, 1 / l), l }; };
    const limbs = [];
    for (const s of ['L', 'R']) limbs.push(
      [rw['thigh' + s], seg(s + '_Thigh', s + '_Calf'), g.thigh, .30, .42], [rw['calf' + s], seg(s + '_Calf', s + '_Foot'), g.calf, .30, .30],
      [rw['uarm' + s], seg(s + '_UpperArm', s + '_Forearm'), g.uarm, .38, .45], [rw['farm' + s], seg(s + '_Forearm', s + '_Hand'), g.farm, .25, .38]);
    const cc = [[rw.chestL, bind[id.Skn_L_Chest_Cj_01]], [rw.chestR, bind[id.Skn_R_Chest_Cj_01]]];
    for (let v = 0; v < V; v++) {
      const t = data.tag[v], o = v * 3; let x = base[o], y = base[o + 1], z = base[o + 2];
      if (t === 1 || t === 4) {
        const x0 = x, y0 = y, z0 = z;
        const T = rw.torso[v] + rw.chestL[v] + rw.chestR[v], legs = rw.thighL[v] + rw.thighR[v], ax = T + legs;
        if (ax > 0) {
          const e = ax * (g.waist * gauss(y0, .925, .055) + g.hips * gauss(y0, .80, .075) + g.ribs * gauss(y0, 1.04, .07));
          x += x0 * e; z += (z0 - .005) * e * .7;
          if (z0 < 0) { const b = gauss(abs(x0), .062, .05) * gauss(y0, .775, .055) * smooth(0, -.06, z0) * ax; z -= g.glutes * b; x += Math.sign(x0) * g.glutes * .25 * b; }
          if (t === 1) z += g.belly * belly[v]; 
          else z += g.belly * gauss(x0, 0, .065) * gauss(y0, .872, .05) * smooth(.005, .05, z0) * T;
        }
        for (const [w, s, a, c, r] of limbs) {
          const k = w[v]; if (k < .004 || !a) continue;
          const dx = x0 - s.A[0], dy = y0 - s.A[1], dz = z0 - s.A[2], h = dx * s.d[0] + dy * s.d[1] + dz * s.d[2], e = a * k * gauss(h / s.l, c, r);
          x += (dx - h * s.d[0]) * e; y += (dy - h * s.d[1]) * e; z += (dz - h * s.d[2]) * e;
        }
        for (const [w, c] of cc) if (w[v] > .004) { const e = w[v] * g.chest; x += (x0 - c[0]) * e * .7; y += (y0 - c[1]) * e; z += (z0 - c[2]) * e; }
        if (rw.neck[v]) { const e = g.neck * rw.neck[v]; x += x0 * e; z += (z0 + .03) * e; }
      }
      out[o] = x; out[o + 1] = y; out[o + 2] = z;
    }
    // leg rig numbers used by the gait
    const H = P0[id.L_Thigh], K = P0[id.L_Calf], A = P0[id.L_Foot];
    rig = { l1: len(sub(K, H)), l2: len(sub(A, K)), ankle: bind[id.L_Foot], ballZ: bind[id.L_Toe0][2] + .004, heelZ: -.05, lift: (H[1] - A[1]) - (bind[id.L_Thigh][1] - bind[id.L_Foot][1]) };
    solveHeight();
  }

  /* ---------- gait ---------- */
  const BETA = .61, SOLE = .0026;                // stance share of the cycle; sole thickness below y = 0
  const gp = {};                                 // gait parameters in real units
  function readGait() {
    const u = k => p[k] / 100, k = (rig.l1 + rig.l2) / .66;
    gp.L = lerp(.46, .98, u('stride')) * k;
    gp.T = lerp(1.75, .82, u('tempo')) * sqrt(k);
    gp.sway = lerp(.25, 1.9, u('sway')); gp.arm = lerp(.15, 1.75, u('swing')); gp.bob = lerp(.3, 1.9, u('bounce'));
    gp.post = lerp(.075, -.075, u('posture'));
    gp.width = .036 + max(girth.thigh, 0) * .055 + max(girth.hips, 0) * .03;
  }
  // foot pitch (rad, + = toes up) while on the ground
  const stancePitch = f => .30 * (gp.L / .75) * (1 - smooth(0, .085, f)) - .72 * (gp.L / .75) ** .6 * smooth(.33, .66, f) ** 1.15;
  function stanceAnkle(f) {
    const th = stancePitch(f), a = rig.ankle, z = gp.L * (BETA * .47 - f), pz = th > 0 ? rig.heelZ : rig.ballZ;
    const dy = a[1], dz = a[2] - pz, c = cos(th), s = sin(th);
    return [SOLE + dy * c + dz * s, z + pz + dz * c - dy * s, th];
  }
  function footPath(f) {                         // → [ankle y, ankle z, pitch]
    f -= Math.floor(f);
    if (f <= BETA) return stanceAnkle(f);
    const s = (f - BETA) / (1 - BETA), D = 1 - BETA, e = .004;
    const a = stanceAnkle(BETA), a0 = stanceAnkle(BETA - e), b = stanceAnkle(0), b1 = stanceAnkle(e);
    const h = (i, k = 1) => { const m0 = (a[i] - a0[i]) / e * D * k, m1 = (b1[i] - b[i]) / e * D * k, s2 = s * s, s3 = s2 * s; return (2 * s3 - 3 * s2 + 1) * a[i] + (s3 - 2 * s2 + s) * m0 + (3 * s2 - 2 * s3) * b[i] + (s3 - s2) * m1; };
    const th = lerp(a[2] - .12 * sin(PI * min(s * 2.2, 1)), b[2] + .03, smooth(.08, .92, s));
    return [h(0, .55) + .040 * sin(PI * s ** .62) ** 2, h(1), th];
  }
  const bob = f => -.0105 * gp.bob * cos(4 * PI * (f - .055));    // lowest just after each heel strike
  const pelvisQ = f => {
    const y = -.115 * gp.sway * (gp.L / .75) * cos(2 * PI * f), z = .062 * gp.sway * cos(2 * PI * (f - .25)), x = .045 + .012 * cos(4 * PI * (f - .1));
    return qmul(ry(y), qmul(rz(z), rx(x)));
  };
  const pelvisX = f => .0125 * gp.sway * cos(2 * PI * (f - .29));
  let walkY = 0, standY = 0;
  // Highest pelvis that lets both legs reach the ground through the whole cycle.
  function solveHeight() {
    readGait();
    const reach = (rig.l1 + rig.l2) * .9985, pel = P0[id.Pelvis]; let y = 9;
    for (let i = 0; i < 96; i++) {
      const f = i / 96, q = pelvisQ(f);
      for (const s of [1, -1]) {
        const h = qrot(q, sub(P0[id[s > 0 ? 'L_Thigh' : 'R_Thigh']], pel)), a = footPath(s > 0 ? f : f + .5);
        const dx = h[0] + pelvisX(f) - s * gp.width, dz = h[2] - a[1];
        y = min(y, a[0] + sqrt(max(reach * reach - dx * dx - dz * dz, .01)) - h[1] - bob(f));
      }
    }
    walkY = y; standY = pel[1] + rig.lift - .004 + SOLE;
  }

  const Q = bones.map(() => [...ID]), W = bones.map(b => [...b[2]]);
  let phase = .1, time = 0, walkW = 1, speed = 0;
  const local = new Array(N).fill(null);
  const animated = [];                           // bones driven by the pose, parents first
  const isSim = new Array(N).fill(false);

  function pose(dt) {
    time += dt; readGait();
    walkW = clamp(walkW + (p.walk ? 1 : -1) * dt / .7, 0, 1);
    const w = smooth(0, 1, walkW), iw = 1 - w;
    phase = (phase + dt / gp.T) % 1; speed = gp.L / gp.T * w;
    const f = phase, tau = 2 * PI, c1 = o => cos(tau * (f - o)), c2 = o => cos(2 * tau * (f - o));
    const br = sin(time * 1.55), sh = sin(time * .55), sh2 = sin(time * .37 + 1);

    // pelvis
    const qi = qmul(ry(.05 * sh2), qmul(rz(.035 + .012 * sh), rx(.02)));
    const px = lerp(.012 + .006 * sh, pelvisX(f), w), py = lerp(standY - .006 + .001 * br, walkY + bob(f), w), pz = lerp(-.004, .006 * c2(.18), w);
    Q[id.Pelvis] = nlerp(qi, pelvisQ(f), w); W[id.Pelvis] = [px, py, pz];

    // spine counter-rotation, spread over three bones
    const cy = w * .20 * gp.sway * (gp.L / .75) * c1(.03) + iw * -.04 * sh2, cz = -w * .092 * gp.sway * c1(.27) - iw * (.045 + .014 * sh), post = gp.post;
    const cxw = w * (.012 * c2(.16)) - iw * .012 * br;
    local[id.Spine] = qmul(ry(cy * .25), qmul(rz(cz * .4), rx(-.035 + cxw * .3 + post * .3)));
    local[id.Spine2] = qmul(ry(cy * .35), qmul(rz(cz * .35), rx(-.012 + cxw * .3 + post * .5)));
    local[id.Spine4] = qmul(ry(cy * .40), qmul(rz(cz * .25), rx(cxw * .4 + post * .6)));

    // arms
    for (const s of [1, -1]) {
      const L = s > 0 ? 'L_' : 'R_', c = o => s * c1(o), A = gp.arm * (gp.L / .75) ** .5;
      const down = .50 - max(girth.uarm, 0) * .28 - max(girth.hips, 0) * .55 - max(girth.waist, 0) * .15 - max(girth.ribs, 0) * .5;
      const sw = w * (A * .31 * c(.035) + .035) + iw * (.035 + .012 * br);
      const el = -(w * (.17 + A * (.09 - .12 * c(.11))) + iw * (.17 + .015 * br));
      local[id[L + 'Clavicle']] = qmul(ry(-s * w * .05 * A * c(.03)), rz(s * (-.015 + .012 * br * iw + w * .012 * c2(.1))));
      // the swing acts in the torso frame, on the already lowered arm
      local[id[L + 'UpperArm']] = qmul(rx(sw), qmul(rz(-s * (down + w * .03 * c(.3))), ry(-s * .12)));
      const hinge = [.75, s * .66, 0];           // elbow axis, perpendicular to the A-pose arm
      local[id[L + 'Forearm']] = qmul(qaxis(hinge, el), rz(-s * .05));
      local[id[L + 'Hand']] = qmul(rx(w * .13 * A * c(.17)), rz(-s * (.03 + .03 * w * c(.2))));
      for (let i = 1; i <= 4; i++) {
        const curl = .13 + i * .035;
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
        const look = qmul(ry(iw * .10 * sh2 - w * .025 * c1(.1)), qmul(rz(iw * .03 * sh + w * .015 * c1(.3)), rx(.035 + w * .012 * c2(.2) - post * .15)));
        Q[i] = nlerp(Q[q], look, .92); continue;
      }
      if (legSet.has(i)) { if (i === id.L_Thigh) leg(1, w); if (i === id.R_Thigh) leg(-1, w); if (!legDone.has(i)) Q[i] = Q[q]; if (legDone.has(i)) Q[i] = legQ[i]; continue; }
      Q[i] = local[i] ? qmul(Q[q], local[i]) : Q[q];
    }
  }
  const legSet = new Set([...under('L_Thigh'), ...under('R_Thigh')]);
  const legDone = new Set(['L_Thigh', 'L_Calf', 'L_Foot', 'L_Toe0', 'R_Thigh', 'R_Calf', 'R_Foot', 'R_Toe0'].map(n => id[n]));
  const legQ = [];
  function leg(s, w) {
    const L = s > 0 ? 'L_' : 'R_', T = id[L + 'Thigh'], C = id[L + 'Calf'], F = id[L + 'Foot'], O = id[L + 'Toe0'];
    const H = W[T], ph = s > 0 ? phase : phase + .5, a = footPath(ph), f = ph % 1;
    const stand = [s * (.074 + gp.width * .4 + max(girth.hips, 0) * .05), rig.ankle[1] + SOLE, s > 0 ? .012 : -.03];
    const A = mix(stand, [s * (gp.width + .012 * (f > BETA ? sin(PI * (f - BETA) / (1 - BETA)) : 0)), a[0], a[1]], w), th = a[2] * w;
    const yaw = s * lerp(.16, .07, w), qy = ry(yaw), qf = qmul(qy, rx(-th));
    let d = sub(A, H), D = len(d); const R = rig.l1 + rig.l2;
    if (D > R * .9995) { d = mul(d, R * .9995 / D); D = R * .9995; }
    const u = mul(d, 1 / D), pole = norm([s * (.05 + yaw * .5), 0, 1]), x = norm(cross(u, pole)), fw = cross(x, u);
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
    if (/Hair_D_/.test(n)) c = { k: 30, g: 2.2, drag: 2.2, air: .8, r: .012, col: 1, bend: .85 };
    else if (/B_Hair_D/.test(n)) c = { k: 30, g: 2.2, drag: 2.2, air: .8, r: .012, col: 1, bend: .85 };
    else if (/Hair_/.test(n)) c = { k: 420, g: .8, drag: 7, air: .35, r: 0, col: 0 };
    else if (/_Ear_/.test(n)) c = { k: 90, g: 3, drag: 2, air: .1, r: 0, col: 0, down: 1 };
    else if (/Cape_B_0[1-3]/.test(n) && /Skn/.test(n)) c = { k: 900, g: 0, drag: 12, air: 0, r: 0, col: 0 };
    else if (/Skn_[LR]_Cape_B/.test(n)) c = { k: 45, g: 5, drag: 2.4, air: .25, r: .012, col: 1 };
    else if (/Cape_(C|D|E)|Ctr_B_Cape/.test(n)) c = { k: /_0[12]$/.test(n) && !/_[ABE]_0/.test(n.slice(6)) ? 80 : 40, g: 3, drag: 5, air: .5, r: .014, col: 1, inner: 13, bend: .9 };
    if (!c) continue;
    isSim[i] = true;
    const ks = kids[i].filter(k => dot(sub(bind[k], bind[i]), axisY[i]) > .015);
    c.i = i; c.l = ks.length ? max(...ks.map(k => dot(sub(bind[k], bind[i]), axisY[i]))) : /Ear/.test(n) ? .04 : clamp(len(sub(bind[i], bind[parent[i]])), .04, .19);
    c.dir = norm(axisY[i]); c.x = null; c.v = [0, 0, 0];
    if (/_[LR]_Cape_C_01$/.test(n)) c.drop = rz(n.includes('_L_') ? -.2 : .2);   // the cape settles with the lowered arms
    sim.push(c);
  }
  const simRoots = new Set(sim.map(c => c.i));
  { const mark = i => { if (simRoots.has(i)) return; animated.push(i); kids[i].forEach(mark); }; mark(0); animated.sort((a, b) => a - b); }
  // rigid bones hanging off simulated ones
  const trailing = []; for (let i = 0; i < N; i++) if (!simRoots.has(i) && !animated.includes(i)) trailing.push(i);

  let caps = [];
  function colliders() {
    const g = girth, a = (n, r) => [W[id[n]], r], C = (A, B) => ({ a: A[0], ra: A[1], b: B[0], rb: B[1] });
    caps = [];
    for (const L of ['L_', 'R_']) {
      const th = .064 * (1 + g.thigh), ca = .044 * (1 + g.calf);
      caps.push(C(a(L + 'Thigh', th + .012 + max(g.glutes, 0) * .6), a(L + 'Calf', .046)), C(a(L + 'Calf', ca + .004), a(L + 'Foot', .036)),
        C(a(L + 'UpperArm', .036 * (1 + g.uarm)), a(L + 'Forearm', .032)), C(a(L + 'Forearm', .034), a(L + 'Hand', .030)));
    }
    const pel = a('Pelvis', 0), up = v => qrot(Q[id.Pelvis], v), s4 = W[id.Spine4], q4 = Q[id.Spine4], X = .03 * (1 + g.hips);
    caps.push(C([add(pel[0], up([X, -.03, -.025])), .088 * (1 + g.hips * .6) + g.glutes * .5], [add(pel[0], up([-X, -.03, -.025])), .088 * (1 + g.hips * .6) + g.glutes * .5]),
      C([W[id.Spine], .066 * (1 + g.waist)], [s4, .070 * (1 + g.ribs)]),
      C([add(s4, qrot(q4, [.035, .07, -.012])), .066], [add(s4, qrot(q4, [-.035, .07, -.012])), .066]));
  }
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
    const loose = lerp(1.9, .45, p.cloth / 100), wind = p.wind / 100, headS = S[id.Head1][0];
    colliders();
    for (let k = 0; k < n; k++) {
      const t = time - dt + h * (k + 1), gust = .6 + .4 * sin(t * 1.3) + .25 * sin(t * 3.1 + 1);
      for (const c of sim) {
        const i = c.i, q = parent[i];
        W[i] = add(W[q], qrot(Q[q], off[i]));
        let qp = Q[q]; if (c.drop) qp = qmul(qp, c.drop);
        const l = c.l * (grp[i] === 'head' ? headS : 1), rest = qrot(qp, c.dir), tx = add(W[i], mul(rest, l));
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
    p, reshape, regait: solveHeight, step, bellyOffset, positions: out, belly, id, W, Q, soft,
    get speed() { return speed; }, get scale() { return scale; }, get phase() { return phase; }, set phase(v) { phase = lastPhase = v; },
    settle(m) { for (let i = 0; i < 90; i++) step(1 / 60, m); },
    headY: () => P0[id.Head1][1] + .15, setWalk(w) { walkW = w; },
  };
}
