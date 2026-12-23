import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createEngine, DEFAULTS, clamp } from './engine.js';

const $ = i => document.getElementById(i), KEY = 'eldreda-v1';

/* ---------- controls ---------- */
// [key, label, min, max]; ±100 is a believable person, beyond that is fantasy
const FIG = [
  ['Загалом', ['height', 'Зріст', -100, 200], ['mass', 'Повнота', -150], ['muscle', 'М’язи', 0], ['harmony', 'Природність', 0, 100]],
  ['Верх', ['head', 'Голова', -120, 100], ['neck', 'Шия', -100], ['shoulders', 'Плечі'], ['chest', 'Груди'], ['arms', 'Об’єм рук'], ['armLen', 'Довжина рук', -100]],
  ['Середина', ['torso', 'Довжина торса', -100], ['waist', 'Талія'], ['belly', 'Живіт', 0]],
  ['Низ', ['hips', 'Таз'], ['glutes', 'Сідниці'], ['thighs', 'Стегна'], ['calves', 'Литки'], ['legLen', 'Довжина ніг', -100]],
];
const WALK = [['', ['tempo', 'Темп', 0, 100], ['stride', 'Довжина кроку', 0, 100], ['line', 'Стопи в лінію', 0, 100], ['sway', 'Рух таза', 0, 100], ['swing', 'Розмах рук', 0, 100], ['bounce', 'Пружність', 0, 100], ['posture', 'Постава', 0, 100]]];
const PHYS = [
  ['М’які тканини', ['soft', 'М’якість', 0, 100], ['amp', 'Амплітуда', 0, 100], ['damp', 'Згасання', 0, 100]],
  ['Волосся і плащ', ['cloth', 'Легкість', 0, 100], ['wind', 'Вітер', 0, 100]],
];
const TABS = { fig: ['Фігура', FIG], walk: ['Хода', WALK], phys: ['Фізика', PHYS], cam: ['Вигляд', []] };
const PRESETS = {
  fig: [
    ['Оригінал', {}],
    ['Атлетична', { muscle: 75, shoulders: 25, waist: -15, thighs: 15, calves: 10, belly: 0 }],
    ['Струнка', { mass: -70, height: 15, legLen: 20, chest: -35, hips: -20 }],
    ['Повна', { mass: 80, belly: 45, arms: 15 }],
    ['Кремезна', { mass: 35, muscle: 100, shoulders: 60, height: 40, arms: 30, neck: -15 }],
    ['Велетка', { height: 170, legLen: 90, shoulders: 80, muscle: 90, arms: 30, head: -70, calves: 30 }],
    ['Комікс', { shoulders: 150, muscle: 180, waist: -70, legLen: 70, armLen: 30, head: -50, height: 60 }],
    ['Ескіз моди', { legLen: 190, height: 40, neck: 90, armLen: 70, head: -40, thighs: -50, shoulders: 20, mass: -40 }],
    ['Монумент', { mass: 170, muscle: 90, shoulders: 60, height: 70, belly: 40, calves: 40 }],
    ['Мініатюрна', { height: -80, mass: -25, head: 25, legLen: -15, armLen: -10, chest: -25 }],
  ],
  walk: [
    ['Sunbringer', {}],
    ['Звичайна', { tempo: 50, stride: 50, line: 45, sway: 45, swing: 50, bounce: 45, posture: 50 }],
    ['Прогулянка', { tempo: 22, stride: 32, sway: 40, swing: 35, bounce: 35, posture: 45 }],
    ['Подіум', { tempo: 48, stride: 72, sway: 78, swing: 42, bounce: 40, posture: 78 }],
    ['Марш', { tempo: 78, stride: 70, sway: 18, swing: 88, bounce: 55, posture: 85 }],
    ['Втома', { tempo: 12, stride: 18, sway: 55, swing: 22, bounce: 25, posture: 8 }],
  ],
  phys: [
    ['Природна', {}],
    ['Пружна', { soft: 20, amp: 35, damp: 65 }],
    ['М’яка', { soft: 72, amp: 68, damp: 32 }],
    ['Без руху', { amp: 0 }],
  ],
};
// Suit colours: [name, dark cloth, its lift, blue cloth, red accents]; null keeps the painted original
const SUITS = [
  ['Оригінал', null],
  ['Світанок', '#f4ead8', .62, '#f0902c', '#c81f3a'],
  ['Багрянець', '#8f2331', .22, '#d8344a', '#f2b33c'],
  ['Полярна ніч', '#3d5599', .22, '#8fdcf0', '#b57bff'],
  ['Смарагд', '#2c6b58', .20, '#35c08c', '#f2c14a'],
  ['Денім', '#4f7f92', .30, '#e9e6de', '#d8a03a'],
];
const keysOf = t => TABS[t][1].flatMap(g => g.slice(1).map(r => r[0]));
const VIEWS = [['Спереду', .0], ['Три чверті', .62], ['Збоку', Math.PI / 2], ['Ззаду', Math.PI]];

DEFAULTS.suit = 0;
let state = { ...DEFAULTS }, tab = 'fig', spin = false, paused = false, shade = true;
const saved = window.claude?.hot?.data?.state ?? (() => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } })();
const LIMIT = Object.fromEntries(Object.keys(TABS).flatMap(t => TABS[t][1].flatMap(g => g.slice(1).map(([k, , lo = -200, hi = 200]) => [k, [lo, hi]])))); LIMIT.walk = [0, 1]; LIMIT.suit = [0, SUITS.length - 1];
if (saved) for (const k in DEFAULTS) if (Number.isFinite(saved[k])) state[k] = clamp(saved[k], ...LIMIT[k]);
// a gait saved by an earlier version, never touched, moves on to the new default walk
if (saved) {
  const old = saved.line === undefined ? { tempo: 50, stride: 50, sway: 45, swing: 50, bounce: 45, posture: 50 } : { tempo: 44, stride: 66, sway: 48, swing: 20, bounce: 34, posture: 64, line: 82 };
  if (Object.keys(old).every(k => saved[k] === old[k])) for (const k in old) state[k] = DEFAULTS[k]; else if (saved.line === undefined) state.line = 45;
}
window.claude?.hot?.snapshot?.(() => ({ state }));
let saveT; const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} }, 300); };

let eng = null, onShape = () => {};
function apply(shape = true) { if (!eng) return; Object.assign(eng.p, state); onShape(shape); save(); }

const ICON = { pause: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M4 3h4v14H4zM12 3h4v14h-4z"/></svg>', play: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M5 2.5v15l12-7.5z"/></svg>' };
$('tabs').innerHTML = Object.entries(TABS).map(([k, [n]]) => `<button role="tab" id="t-${k}" data-k="${k}">${n}</button>`).join('') +
  '<button id="fold" aria-label="Згорнути або розгорнути панель"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M4 7l6 6 6-6"/></svg></button>';

const samePreset = (t, v) => keysOf(t).every(k => state[k] === (v[k] ?? DEFAULTS[k]));
function draw() {
  document.querySelectorAll('#tabs [role=tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.k === tab));
  let h = '';
  if (tab === 'walk') h += `<div class="chips" id="mode"><button data-w="1">Іде</button><button data-w="0">Стоїть</button></div>`;
  if (PRESETS[tab]) h += `<div class="chips" id="presets">${PRESETS[tab].map(([n], i) => `<button data-p="${i}">${n}</button>`).join('')}${tab === 'fig' ? '<button id="rnd">Випадкова</button>' : ''}</div>`;
  for (const [n, ...rows] of TABS[tab][1]) h += (n ? `<h2>${n}</h2>` : '') + rows.map(([k, l, lo = -200, hi = 200]) =>
    `<div class="row" data-k="${k}"><label for="s-${k}">${l}</label><input type="range" id="s-${k}" min="${lo}" max="${hi}" step="1"><button aria-label="Скинути: ${l}"></button></div>`).join('');
  if (tab === 'cam') h += `<div class="chips">${VIEWS.map(([n], i) => `<button data-v="${i}">${n}</button>`).join('')}</div>
    <div class="chips"><button id="spin">Обертати</button><button id="shade">М’яке світло</button></div>
    <h2>Кольори костюма</h2><div class="chips" id="suits">${SUITS.map(([n, a, , b, c], i) => `<button data-s="${i}"><i style="background:linear-gradient(90deg,${[a ?? '#33353b', b ?? '#3f5c9c', c ?? '#e23424'].map((x, j) => `${x} ${j * 33}% ${j * 33 + 34}%`).join()})"></i>${n}</button>`).join('')}</div>
    <small>Один палець обертає, два наближають. Кнопка «Порівняти» показує початкову фігуру, поки її тримаєте. До ±100 фігура правдоподібна, далі починається фантазія. «Природність» задає, наскільки сусідні частини тіла підлаштовуються одна під одну. Торкніться числа біля повзунка, щоб скинути його. Налаштування зберігаються на цьому пристрої.</small>
    <small>Хода спирається на записи живої ходи з <a href="https://zenodo.org/records/8127870">100STYLE Dataset</a>, Ian Mason, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>: їх усереднено й стилізовано.</small>
    <small>Модель: <a href="https://sketchfab.com/3d-models/eldreda-sunbringer-zenless-zone-zero-a8c41ff635a44c53acfd77c7db3433a1">Eldreda Sunbringer – Zenless Zone Zero</a>, автор <a href="https://sketchfab.com/rendysix">rendysix</a>, ліцензія <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Змінено: стиснуто текстури, додано анімацію, фізику та зміну пропорцій.</small>`;
  $('body').innerHTML = h; $('body').scrollTop = 0; sync();
}
function sync() {
  document.querySelectorAll('.row').forEach(r => {
    const k = r.dataset.k, i = r.children[1], b = r.children[2], lo = +i.min, hi = +i.max, v = state[k], pc = x => (x - lo) / (hi - lo) * 100, z = lo < 0 ? pc(0) : 0, c = pc(v);
    i.value = v; i.style.setProperty('--a', min2(z, c) + '%'); i.style.setProperty('--b', max2(z, c) + '%');
    b.textContent = lo < 0 && v > 0 ? '+' + v : v < 0 ? '−' + -v : v; r.classList.toggle('on', v !== DEFAULTS[k]);
  });
  document.querySelectorAll('[data-p]').forEach(b => b.setAttribute('aria-pressed', samePreset(tab, PRESETS[tab][b.dataset.p][1])));
  document.querySelectorAll('[data-w]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.w === state.walk));
  document.querySelectorAll('[data-s]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.s === state.suit));
  $('spin')?.setAttribute('aria-pressed', spin); $('shade')?.setAttribute('aria-pressed', shade);
  $('pause').innerHTML = paused ? ICON.play : ICON.pause; $('pause').setAttribute('aria-label', paused ? 'Продовжити' : 'Пауза');
}
const min2 = Math.min, max2 = Math.max;

/* values glide to a preset instead of snapping */
let glide = null;
function goTo(target) { glide = { from: { ...state }, to: { ...state, ...target }, t: 0 }; }
function stepGlide(dt) {
  if (!glide) return;
  glide.t = Math.min(glide.t + dt / .45, 1); const e = 1 - (1 - glide.t) ** 3;
  for (const k in glide.to) state[k] = glide.t === 1 ? glide.to[k] : Math.round(glide.from[k] + (glide.to[k] - glide.from[k]) * e);
  if (glide.t === 1) glide = null;
  apply(); sync();
}
const pick = (t, v) => Object.fromEntries(keysOf(t).map(k => [k, v[k] ?? DEFAULTS[k]]));

$('tabs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'fold') document.body.classList.toggle('closed');
  else { tab = b.dataset.k; document.body.classList.remove('closed'); draw(); }
});
$('body').addEventListener('input', e => { const k = e.target.closest('.row')?.dataset.k; if (!k) return; glide = null; state[k] = +e.target.value; apply(tab === 'fig'); sync(); });
let camGo = null;
$('body').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.p) goTo(pick(tab, PRESETS[tab][d.p][1]));
  else if (d.w) { state.walk = +d.w; apply(false); sync(); }
  else if (d.s) { state.suit = +d.s; dress(); apply(false); sync(); }
  else if (d.v) { camGo = VIEWS[d.v][1]; spin = false; sync(); }
  else if (b.id === 'rnd') { const o = {}; keysOf('fig').forEach(k => { const r = (Math.random() + Math.random() + Math.random()) / 1.5 - 1; o[k] = k === 'harmony' ? state[k] : Math.round(clamp(r * 130, ...LIMIT[k])); }); goTo(o); }
  else if (b.id === 'spin') { spin = !spin; camGo = null; sync(); }
  else if (b.id === 'shade') { shade = !shade; uni.uShade.value = shade ? 1 : 0; sync(); }
  else if (b.parentNode.dataset.k) goTo({ [b.parentNode.dataset.k]: DEFAULTS[b.parentNode.dataset.k] });
});
$('pause').onclick = () => { paused = !paused; sync(); };
{ // hold to compare with the original figure
  let keep = null; const o = $('orig');
  const on = () => { if (keep || !eng) return; glide = null; keep = { ...state }; Object.assign(eng.p, state, pick('fig', {})); onShape(true); };
  const offf = () => { if (!keep) return; keep = null; apply(); };
  o.addEventListener('pointerdown', on); o.addEventListener('contextmenu', e => e.preventDefault());
  for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) o.addEventListener(t, offf);
  o.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') on(); }); o.addEventListener('keyup', offf);
}
draw();

/* ---------- loading ---------- */
const TEX = ['body', 'cape', 'metal', 'face'];
const tick = f => { $('bar').style.width = Math.round(f * 100) + '%'; };
async function loadModel() {
  const meta = await (await fetch('model.json')).json();
  const r = await fetch('model.bin'); if (!r.ok) throw Error('model ' + r.status);
  const S = meta.sections, total = Math.max(...Object.entries(S).map(([k, [o, n]]) => o + n * (/pos|uv|idx/.test(k) ? 4 : 1)));
  const buf = new Uint8Array(total); let n = 0;
  if (r.body?.getReader) { const rd = r.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; buf.set(value, n); n += value.length; tick(n / total * .75); } }
  else buf.set(new Uint8Array(await r.arrayBuffer()));
  const g = (T, k) => new T(buf.buffer, ...S[k]);
  return { meta, pos: g(Float32Array, 'pos'), uv: g(Float32Array, 'uv'), nor: g(Int8Array, 'nor'), ji: g(Uint8Array, 'ji'), jw: g(Uint8Array, 'jw'), tag: g(Uint8Array, 'tag'), idx: g(Uint32Array, 'idx') };
}
let texDone = 0;
const loadTex = n => new Promise((ok, no) => new THREE.TextureLoader().load(n + '.webp', t => { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; tick(.75 + ++texDone / 16); ok(t); }, undefined, () => no(Error(n))));

/* ---------- scene ---------- */
const uni = { uShade: { value: 1 }, uBelly: { value: new THREE.Vector3() }, uSuit: { value: 0 }, uLift: { value: 0 }, uDark: { value: new THREE.Color() }, uBlue: { value: new THREE.Color() }, uRed: { value: new THREE.Color() } };
function dress() {
  const [, a, lift, b, c] = SUITS[state.suit]; uni.uSuit.value = a ? 1 : 0; if (!a) return;
  uni.uLift.value = lift; const set = (u, x) => u.value.setStyle(x, THREE.LinearSRGBColorSpace);   // the mix below works on display values
  set(uni.uDark, a); set(uni.uBlue, b); set(uni.uRed, c);
}
dress();
function material(opts, shadeAmt, dyed) {
  const m = new THREE.MeshBasicMaterial(opts);
  m.customProgramCacheKey = () => 'eldreda' + !!dyed;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, uni, { uAmt: { value: shadeAmt } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aBelly;uniform vec3 uBelly;varying vec3 vN2;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed+=uBelly*aBelly;\nvN2=normalize(transformedNormal);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vN2;uniform float uShade,uAmt,uSuit,uLift;uniform vec3 uDark,uBlue,uRed;')
      .replace('#include <opaque_fragment>', `
        vec3 n2=normalize(vN2);if(!gl_FrontFacing)n2=-n2;
        float l2=smoothstep(-.35,.75,dot(n2,normalize(vec3(-.45,.55,.7))));
        float rim=pow(1.-abs(n2.z),3.)*smoothstep(-.2,.6,n2.y+n2.x*.4);
        outgoingLight=mix(outgoingLight,outgoingLight*mix(vec3(.70,.66,.76),vec3(1.08,1.05,1.),l2)+rim*vec3(.16,.11,.04),uShade*uAmt);
        #include <opaque_fragment>`);
    // dye the cloth by the colour it was painted with; skin and gold match none of the masks
    if (dyed) s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        if(uSuit>.5){vec3 c=pow(diffuseColor.rgb,vec3(.4545));float hi=max(c.r,max(c.g,c.b)),lo=min(c.r,min(c.g,c.b)),y=dot(c,vec3(.3,.59,.11));
          float blue=smoothstep(.05,.14,c.b-c.r),red=smoothstep(.36,.5,c.r-c.g)*smoothstep(.3,.42,c.r-c.b),dark=(1.-smoothstep(.05,.11,hi-lo))*(1.-smoothstep(.5,.66,y))*(1.-blue);
          c=mix(c,uDark*clamp(uLift+y*1.75*(1.-uLift*.55),0.,1.15),dark);c=mix(c,uBlue*clamp(.28+y*1.55,0.,1.2),blue);c=mix(c,uRed*clamp(hi*1.08,0.,1.15),red);
          diffuseColor.rgb=pow(clamp(c,0.,1.),vec3(2.2));}`);
  };
  return m;
}

async function main() {
  const data = await loadModel(), tex = Object.fromEntries((await Promise.all(TEX.map(loadTex))).map((t, i) => [TEX[i], t]));
  eng = createEngine(data.meta, data);
  const canvas = $('view'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(26, 1, .4, 16);

  const geo = new THREE.BufferGeometry(), pos = new THREE.BufferAttribute(eng.positions, 3).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', pos); const nor = new THREE.BufferAttribute(eng.normals, 4, true).setUsage(THREE.DynamicDrawUsage); geo.setAttribute('normal', nor); geo.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(data.ji, 4)); geo.setAttribute('skinWeight', new THREE.BufferAttribute(data.jw, 4, true)); geo.setAttribute('aBelly', new THREE.BufferAttribute(eng.belly, 1));
  geo.setIndex(new THREE.BufferAttribute(data.idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, .7, 0), 2);

  const skel = new THREE.Skeleton(data.meta.bones.map(() => new THREE.Bone())); skel.computeBoneTexture(); skel.update = () => {};
  const who = new THREE.Group(); scene.add(who);
  const mats = [new THREE.MeshBasicMaterial({ color: 0x0b0d10, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 700 }), ...[['body', 1], ['cape', .85], ['metal', .7], ['face', .25]].map(([n, a]) => material({ map: tex[n], side: THREE.DoubleSide }, a, n === 'body' || n === 'cape'))];
  mats[0].onBeforeCompile = s => { s.uniforms.uBelly = uni.uBelly; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aBelly;uniform vec3 uBelly;').replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed+=uBelly*aBelly;'); };
  data.meta.groups.forEach(([start, count], i) => {
    const g = new THREE.BufferGeometry(); for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    g.setIndex(geo.index); g.setDrawRange(start, count); g.boundingSphere = geo.boundingSphere;
    const m = new THREE.SkinnedMesh(g, mats[i]); m.bindMode = THREE.DetachedBindMode; m.bind(skel, new THREE.Matrix4());
    m.boundingSphere = geo.boundingSphere; m.frustumCulled = false; m.castShadow = i > 0; who.add(m);
  });

  // stage: a sun behind her and a treadmill floor that scrolls with the real step length
  const sun = new THREE.Mesh(new THREE.CircleGeometry(1.02, 96), new THREE.MeshBasicMaterial({ color: 0xffd980, depthWrite: false })); sun.renderOrder = -3; scene.add(sun);
  const fc = document.createElement('canvas'); fc.width = fc.height = 256; const fx = fc.getContext('2d');
  fx.fillStyle = '#d98f22'; fx.fillRect(0, 0, 256, 256); fx.fillStyle = '#e6a236'; fx.fillRect(0, 0, 256, 128);
  const star = (x, y, r) => { fx.fillStyle = '#fbd27a'; fx.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, q = i % 2 ? r * .22 : r; fx.lineTo(x + Math.sin(a) * q, y - Math.cos(a) * q); } fx.fill(); };
  star(64, 64, 20); star(192, 192, 20);
  const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace; ft.wrapS = ft.wrapT = THREE.RepeatWrapping; ft.repeat.set(5, 5); ft.anisotropy = 8;
  const disc = new THREE.CircleGeometry(1.15, 96), floor = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ map: ft })); floor.rotation.x = -Math.PI / 2; scene.add(floor);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, .05, 96, 1, true), new THREE.MeshBasicMaterial({ color: 0x8f5510 })); rim.position.y = -.026; scene.add(rim);
  const shadow = new THREE.Mesh(disc, new THREE.ShadowMaterial({ color: 0x3a1c00, opacity: .42 })); shadow.rotation.x = -Math.PI / 2; shadow.position.y = .002; shadow.receiveShadow = true; scene.add(shadow);
  const light = new THREE.DirectionalLight(0xffffff, 1); light.position.set(.9, 3, 1.3); light.castShadow = true; light.shadow.mapSize.set(1024, 1024); light.shadow.radius = 5; light.shadow.bias = -.002;
  Object.assign(light.shadow.camera, { left: -1.2, right: 1.2, top: 1.3, bottom: -1.3, near: .5, far: 6 }); scene.add(light);

  const ctl = new OrbitControls(cam, canvas); Object.assign(ctl, { enableDamping: true, dampingFactor: .08, enablePan: false, minDistance: 1.3, maxDistance: 7, maxPolarAngle: 1.62, minPolarAngle: .35 });
  ctl.target.set(0, .73, 0); let touched = false; ctl.addEventListener('start', () => { touched = true; camGo = null; });
  let fitD = 4;
  const resize = () => {
    const { clientWidth: w = 0, clientHeight: h = 0 } = $('stage') ?? {}; if (!w || !h) return;
    renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
    const t = Math.tan(cam.fov * Math.PI / 360), d = Math.max(.86 / t, .56 / (t * cam.aspect)), dir = cam.position.clone().sub(ctl.target);
    const k = touched ? dir.length() / fitD : 1; fitD = d; if (!dir.lengthSq()) dir.set(Math.sin(.5), .1, Math.cos(.5));
    cam.position.copy(ctl.target).add(dir.setLength(clamp(d * k, 1.3, 7)));
  };
  cam.position.set(Math.sin(.5), .73 + .1, Math.cos(.5));
  let dpr = Math.min(devicePixelRatio || 1, 2); renderer.setPixelRatio(dpr); resize();
  const ro = new ResizeObserver(() => { resize(); }); ro.observe($('stage'));

  let dirty = true, regait = true, normalsDue = 0;
  // on slow phones the lighting normals wait until the slider rests
  const reform = () => { const t = performance.now(); eng.reshape(); pos.needsUpdate = true; if (performance.now() - t < 14) { eng.turnNormals(); nor.needsUpdate = true; normalsDue = 0; } else normalsDue = 8; };
  onShape = shape => { if (shape) dirty = true; else regait = true; };
  Object.assign(eng.p, state); reform(); eng.setWalk(state.walk); eng.settle(skel.boneMatrices); dirty = false;
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) { paused = true; }
  $('load').hidden = true; $('dock').hidden = false; sync();

  const TALL = 1.394; let backNow = 1, lightFor = 1;
  let last = performance.now(), slow = 0, frames = 0; const v = new THREE.Vector3();
  const frame = now => {
    const raw = (now - last) / 1000, dt = Math.min(raw, .05); last = now;
    // quietly lower the resolution on phones that can't hold ~40 fps
    if (raw < .2 && document.visibilityState === 'visible') { frames++; if (raw > .027) slow++; if (frames >= 90) { if (slow > 55 && dpr > 1) { dpr = Math.max(1, dpr - .35); renderer.setPixelRatio(dpr); resize(); } frames = slow = 0; } }
    stepGlide(dt);
    if (dirty) { reform(); dirty = regait = false; } else if (normalsDue && !--normalsDue) { eng.turnNormals(); nor.needsUpdate = true; } else if (regait) { eng.regait(); regait = false; }
    const t = paused ? 0 : dt; 
    if (raw > .5) eng.settle(skel.boneMatrices); else eng.step(t, skel.boneMatrices);
    skel.boneTexture.needsUpdate = true; uni.uBelly.value.set(...eng.bellyOffset());
    who.scale.setScalar(eng.scale); ft.offset.y = (ft.offset.y - eng.speed * eng.scale * t * 5 / 2.3) % 1;
    // tall figures look tall, but the camera steps back before they leave the frame
    const tall = eng.tall / TALL, want = .73 * Math.max(.88, tall), back = Math.max(1, tall / 1.08), ease = 1 - Math.exp(-dt * 6);
    if (Math.abs(back - backNow) > 1e-4) { const nb = backNow + (back - backNow) * ease; v.copy(cam.position).sub(ctl.target).multiplyScalar(nb / backNow); cam.position.copy(ctl.target).add(v); backNow = nb; ctl.maxDistance = 7 * nb; }
    { const d = (want - ctl.target.y) * ease; ctl.target.y += d; cam.position.y += d; }
    if (Math.abs(tall - lightFor) > .02) { lightFor = tall; const m = Math.max(1, tall); Object.assign(light.shadow.camera, { left: -1.2 * m, right: 1.2 * m, top: 1.3 * m, bottom: -1.3 * m, far: 6 * m }); light.position.set(.9, 3, 1.3).multiplyScalar(m); light.shadow.camera.updateProjectionMatrix(); }
    if (camGo !== null) { const a = ctl.getAzimuthalAngle(), d = Math.atan2(Math.sin(camGo - a), Math.cos(camGo - a)); v.copy(cam.position).sub(ctl.target).applyAxisAngle(THREE.Object3D.DEFAULT_UP, d * .14); cam.position.copy(ctl.target).add(v); if (Math.abs(d) < .004) camGo = null; }
    ctl.autoRotate = spin; ctl.autoRotateSpeed = 2.2; ctl.update(dt);
    v.copy(cam.position).sub(ctl.target).setY(0).normalize(); sun.position.set(-v.x * 1.6, .82, -v.z * 1.6); sun.lookAt(cam.position);
    renderer.render(scene, cam);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
main().catch(e => { console.error(e); $('loadt').textContent = 'Не вдалося завантажити модель. Перевірте з’єднання й оновіть сторінку.'; });
