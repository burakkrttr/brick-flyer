/* Brick Flyer 3D: hangar screen with the 3D brick editor (Agent C). Global: BF.ui */
window.BF = window.BF || {};
(function () {
  'use strict';

  var C, R;                       // BF.core, BF.render (resolved at init)
  var KEY = 'brickflyer.v3';
  var HIST_MAX = 200;
  var GX, GY, GZ, CZ, CELL;
  var LY = 1, BS = 1;            // v5: height of one grid layer in view units (1/3 = a plate), layers per brick; an older core has no LY: 1 and 1
  var ROLE_COL = { wing: '#1c6fd0', tail: '#8a4fd6', elevator: '#f08a1c', aileron: '#e0559a', fin: '#12a6a6', rudder: '#0f8f5c', canard: '#f08a1c' };
  var TOOLS = [
    { id: 'place', name: 'Place', key: 'B', n: '1' },
    { id: 'erase', name: 'Erase', key: 'E', n: '2' },
    { id: 'pick',  name: 'Pick',  key: 'I', n: '3' },
    { id: 'paint', name: 'Colour', key: 'P', n: '4' }
  ];
  var TOOL_SVG = (function () {
    var o = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
    return {
      place: o + '<rect x="1.5" y="6" width="13" height="7.5" rx="1"/><rect x="3.5" y="3" width="3" height="3"/><rect x="9.5" y="3" width="3" height="3"/></svg>',
      erase: o + '<path d="M9.5 2.5l4 4-7 7H3.5l-1.5-1.5z"/><path d="M6 6l4 4M8 13.5h6"/></svg>',
      pick:  o + '<path d="M10.5 2.5l3 3-1.5 1.5-3-3z"/><path d="M9.5 5.5L3 12v1.5h1.5L11 7"/></svg>',
      paint: o + '<path d="M3 13.5c2 0 3-1 3-2.5a1.7 1.7 0 0 0-3.2-.8C2.3 11.3 2.5 13 1.5 13.5z"/><path d="M5.5 9.5L13 2l1 1-7.5 7.5"/></svg>'
    };
  })();
  var TURN_NAMES = ['Nose', 'Right', 'Tail', 'Left'];
  var TURN_LONG = ['Points to the nose', 'Points to the right wing', 'Points to the tail', 'Points to the left wing'];
  // kinds whose Turn cycles r WITHOUT swapping sx/sz (the footprint corner or the rise direction changes, the box does not)
  var NOSWAP = { wedge: 4, corner: 4, brace: 2 };
  var CORNER_NAMES = ['Tail L', 'Tail R', 'Nose R', 'Nose L'];
  var TURN_TXT = {
    wedge: { n: CORNER_NAMES, l: ['Square corner at the tail, left side', 'Square corner at the tail, right side', 'Square corner at the nose, right side', 'Square corner at the nose, left side'] },
    corner: { n: CORNER_NAMES, l: ['Square corner at the tail, left side', 'Square corner at the tail, right side', 'Square corner at the nose, right side', 'Square corner at the nose, left side'] },
    brace: { n: ['Up right', 'Up left'], l: ['Rises toward the right wing', 'Rises toward the left wing'] },
    bracket: { n: TURN_NAMES, l: ['Side stud faces the nose', 'Side stud faces the right wing', 'Side stud faces the tail', 'Side stud faces the left wing'] }
  };
  // core may say it itself (K.rot = number of r values, K.swap = Turn swaps sx/sz); otherwise the table above
  function rotN(K) {
    if (!K) return 0;
    if (typeof K.rot === 'number') return K.rot > 1 ? K.rot : 0;
    if (NOSWAP[K.id]) return NOSWAP[K.id];
    return K.turn ? 4 : 0;
  }
  function swaps(K) {
    if (!K) return false;
    if (typeof K.swap === 'boolean') return K.swap && rotN(K) > 0;
    return !NOSWAP[K.id] && !!K.turn;
  }
  function turnName(K, r) { var t = TURN_TXT[K.id]; return t ? t.n[r] : TURN_NAMES[r]; }
  function turnLong(K, r) { var t = TURN_TXT[K.id]; return t ? t.l[r] : TURN_LONG[r]; }

  var state = null, stats = null;
  var undoStack = [], redoStack = [];
  var sel = { tool: 'place', k: 'brick', r: 0, u: 0, c: 0, sizeIdx: {}, rk: {}, uk: {} };
  var view = { showLift: false, showDrag: false, showWeak: true, showJoints: false, layer: 0, paintTouch: false, tab: null };
  var dirty = { stats: true, plane: true, overlay: true, hover: true, render: true, guides: true };
  var buildVer = 1, planeVer = 0;
  var occ = null, occVer = 0;
  var rafId = 0, saveTimer = 0, statusTimer = 0;
  var el = {};
  var dbg = { renders: 0, rebuilds: 0, analyzes: 0 };

  // 3D
  var gl = null;                  // { renderer, scene, camera, ... } or null when WebGL is missing
  var cam = { yaw: 0.7, pitch: 0.5, dist: 60, tx: 18, ty: 2, tz: 14.5, anim: null, name: '3d' };
  var hover = null;               // { T (target), g (ghost piece), gm (mirror ghost), ok, okm, pi (piece index), pm (mirror index) }
  var pointer = { x: 0, y: 0, inside: false, type: 'mouse' };
  var gesture = null;
  var touches = {};

  // ---------------------------------------------------------------- helpers
  function $(id) { return document.getElementById(id); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function mk(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  function btn(id, cls, txt) { var b = mk('button', cls, txt); b.type = 'button'; if (id) b.id = id; return b; }
  function kind(k) { return C.KINDS[k]; }
  function colHex(i) { var c = C.COLORS[i] || C.COLORS[0]; return c.hex; }
  function fmt(n, d) { return (n == null || !isFinite(n)) ? '-' : Number(n).toFixed(d || 0); }
  function isOwned(k) { var K = kind(k); return !!K && (!(K.cost > 0) || state.owned.indexOf(k) >= 0 || lent(k)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  // heights in words a player understands: "2×4 brick", "2×8 plate", "1×1 tall ×2"
  function hWord(sy) {
    if (BS === 1) return sy > 1 ? 'tall ×' + sy : '';
    if (sy === 1) return 'plate';
    if (sy === BS) return 'brick';
    if (sy % BS === 0) return 'tall ×' + (sy / BS);
    return sy + ' plates tall';
  }
  function hLong(sy) {
    if (BS === 1) return sy + (sy === 1 ? ' brick' : ' bricks') + ' tall';
    if (sy % BS === 0) return (sy / BS) + (sy === BS ? ' brick' : ' bricks') + ' tall';
    return sy + (sy === 1 ? ' plate' : ' plates') + ' tall';
  }
  function footLabel(s) { return s[0] + '×' + s[2]; }
  function sizeLabel(s) { var h = hWord(s[1]); return footLabel(s) + (h ? ' ' + h : ''); }
  // a height in layers as bricks + plates ("1 brick 2 plates")
  function levelText(l) {
    if (!l) return 'on the plate';
    if (BS === 1) return fmt(l * CELL, 1) + ' m up';
    var b = Math.floor(l / BS), q = l % BS, t = [];
    if (b) t.push(b + (b === 1 ? ' brick' : ' bricks'));
    if (q) t.push(q + (q === 1 ? ' plate' : ' plates'));
    return t.join(' ');
  }
  function vy(y) { return y * LY; }   // grid layers -> view units (1 unit = one horizontal cell)
  function samePiece(a, b) { return a.k === b.k && a.x === b.x && a.y === b.y && a.z === b.z && a.sx === b.sx && a.sy === b.sy && a.sz === b.sz; }
  // occupied cells of a piece: core is the single source of truth (wedge, corner, arch and brace do not fill their boxes)
  function cellsOf(p) {
    try { var c = C.pieceCells(p); if (c && c.length) return c; } catch (e) {}
    var o = [];
    for (var x = p.x; x < p.x + p.sx; x++) for (var y = p.y; y < p.y + p.sy; y++) for (var z = p.z; z < p.z + p.sz; z++) o.push({ x: x, y: y, z: z });
    return o;
  }
  // would this piece hold (stud rule)? an older core without attaches(): assume yes
  function holds(pieces, p) {
    if (typeof C.attaches !== 'function') return true;
    try { return !!C.attaches(pieces, p); } catch (e) { return true; }
  }
  function looseList(s) { return s && Array.isArray(s.loose) ? s.loose : []; }

  function defaultSizeIdx(K) {
    var best = 0, bw = -1, minH = Infinity;
    K.sizes.forEach(function (s) { if (s[1] < minH) minH = s[1]; });
    K.sizes.forEach(function (s, i) {
      if (K.id === 'plate' && s[0] === 2 && s[1] === 1 && s[2] === 6) { bw = 99; best = i; }
      if (s[1] === minH && s[2] === 1 && s[0] <= 4 && s[0] > bw) { bw = s[0]; best = i; }
    });
    return best;
  }
  function baseSize() {
    var K = kind(sel.k), i = sel.sizeIdx[sel.k];
    if (i == null || !K.sizes[i]) i = sel.sizeIdx[sel.k] = defaultSizeIdx(K);
    return K.sizes[i];
  }
  function curRot() { var n = rotN(kind(sel.k)); return n ? ((sel.r % n) + n) % n : 0; }
  function curFlip() { return kind(sel.k).flip ? sel.u : 0; }
  function curColor() { return kind(sel.k).colorable ? sel.c : 0; }
  function orientK(K, s, r) { return (swaps(K) && (r & 1)) ? [s[2], s[1], s[0]] : [s[0], s[1], s[2]]; }
  function orient(s, r) { return orientK(kind(sel.k), s, r); }
  function curSize() { return orient(baseSize(), curRot()); }

  // ---------------------------------------------------------------- sound (BF.sound from sound.js; every call is optional and safe)
  var sndLast = {}, sndAny = 0;
  function snd(name, gap) {
    var S = BF.sound;
    if (!S || typeof S.play !== 'function' || (state && state.sound === false)) return;
    var now = Date.now();
    if (gap && sndLast[name] && now - sndLast[name] < gap) return;   // a dragged row must not machine-gun
    sndLast[name] = now; sndAny = now;
    try { S.play(name); } catch (e) {}
  }
  var sndUnlocked = false;
  function soundUnlock() {
    if (sndUnlocked) return;
    var S = BF.sound; if (!S) return;
    sndUnlocked = true;
    try { if (typeof S.unlock === 'function') S.unlock(); } catch (e) {}
    soundApply();
  }
  function soundApply() {
    var S = BF.sound;
    try { if (S && typeof S.setEnabled === 'function') S.setEnabled(state.sound !== false); } catch (e) {}
    if (el.soundBtn) {
      var on = state.sound !== false;
      el.soundBtn.setAttribute('aria-pressed', String(on));
      el.soundBtn.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
      el.soundBtn.title = on ? 'Sound is on: click to mute' : 'Sound is off: click to turn it on';
      el.soundBtn.classList.toggle('off', !on);
      el.soundBtn.hidden = !BF.sound;
    }
  }
  function toggleSound() {
    state.sound = state.sound === false;
    soundUnlock(); soundApply(); saveNow();
    if (state.sound) snd('click');
    setStatus(state.sound ? 'Sound on.' : 'Sound off.');
  }

  // ---------------------------------------------------------------- graphics setting (BF.render.setQuality, state.gfx)
  function applyGfx(fromUser) {
    try { if (R && typeof R.setQuality === 'function') R.setQuality(state.gfx || 'auto'); } catch (e) {}
    ['auto', 'low', 'high'].forEach(function (q) {
      var b = $('gfx-' + q); if (!b) return;
      b.setAttribute('aria-checked', String(state.gfx === q)); b.tabIndex = state.gfx === q ? 0 : -1;
    });
    if (el.gfxBox) el.gfxBox.hidden = !(R && typeof R.setQuality === 'function');
    applyPixelRatio();
    if (fromUser) setStatus(state.gfx === 'low' ? 'Graphics: low (smoothest).' : state.gfx === 'high' ? 'Graphics: high (prettiest).' : 'Graphics: auto (adjusts in flight).');
  }
  function setGfx(q) { state.gfx = q; saveNow(); applyGfx(true); }

  function setStatus(msg, bad) {
    el.status.textContent = msg || '';
    el.status.classList.toggle('bad', !!bad);
    clearTimeout(statusTimer);
    if (msg) statusTimer = setTimeout(function () { el.status.textContent = ''; }, 3500);
  }

  // ---------------------------------------------------------------- storage
  function load() {
    var s = null, rawObj = null;
    try {
      var raw = window.localStorage.getItem(KEY);
      if (raw) { rawObj = JSON.parse(raw); s = C.sanitize(JSON.parse(raw)); }
    } catch (e) { s = null; }
    // editor-only settings: keep them if a core's sanitize does not know them (yet)
    if (s && rawObj && typeof rawObj === 'object') ['tutorial', 'tutorialStep', 'sound', 'gfx'].forEach(function (k) {
      if (s[k] === undefined && rawObj[k] !== undefined) s[k] = rawObj[k];
    });
    if (!s) { try { s = C.defaultState(); } catch (e2) { s = null; } }
    state = s || { v: 3, coins: 0, best: 0, ramp: 0, owned: [], pieces: [], slots: [null, null, null, null], mirror: true, assist: true };
    if (!Array.isArray(state.owned)) state.owned = [];
    if (!Array.isArray(state.pieces)) state.pieces = [];
    if (!Array.isArray(state.slots)) state.slots = [null, null, null, null];
    if (state.mirror == null) state.mirror = true;
    if (state.assist == null) state.assist = true;
    if (typeof state.sound !== 'boolean') state.sound = true;
    if (state.gfx !== 'low' && state.gfx !== 'high') state.gfx = 'auto';
    if (state.challenge && !challengeById(state.challenge)) state.challenge = null;
    ensureWeather();
  }
  // the forecast for the next flight: roll one (and save) if the saved state has none
  function ensureWeather() {
    if (state.weather && typeof state.weather === 'object') return;
    if (typeof C.rollWeather !== 'function') return;
    try { var w = C.rollWeather(state); if (w && typeof w === 'object') { state.weather = w; saveNow(); } } catch (e) { /* older core: no weather */ }
  }
  function saveNow() {
    clearTimeout(saveTimer); saveTimer = 0;
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage blocked: play on */ }
  }
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 400); }

  // ---------------------------------------------------------------- history
  function snapshot() { return clone(state.pieces); }
  function commit(before) {
    if (JSON.stringify(before) === JSON.stringify(state.pieces)) return false;
    undoStack.push(before);
    if (undoStack.length > HIST_MAX) undoStack.shift();
    redoStack.length = 0;
    updateUndoBtns();
    return true;
  }
  function undo() {
    if (gesture && gesture.kind === 'stroke') return;
    if (!undoStack.length) { setStatus('Nothing to undo.'); return; }
    redoStack.push(snapshot());
    state.pieces = undoStack.pop();
    buildChanged(); setStatus('Undone.');
  }
  function redo() {
    if (gesture && gesture.kind === 'stroke') return;
    if (!redoStack.length) { setStatus('Nothing to redo.'); return; }
    undoStack.push(snapshot());
    state.pieces = redoStack.pop();
    buildChanged(); setStatus('Redone.');
  }
  function updateUndoBtns() { el.undo.disabled = !undoStack.length; el.redo.disabled = !redoStack.length; }
  function edit(fn) { var before = snapshot(); fn(); if (commit(before)) buildChanged(); }

  // pieces changed: rebuild meshes, re-analyze, save
  function buildChanged() { buildChangedLive(); updateUndoBtns(); saveSoon(); }
  function buildChangedLive() { buildVer++; dirty.stats = dirty.plane = dirty.hover = dirty.render = true; schedule(); }

  function getOcc() {
    if (!occ || occVer !== buildVer) {
      try { occ = C.occupancy(state.pieces); } catch (e) { occ = new Int16Array(GX * GY * GZ).fill(-1); }
      occVer = buildVer;
    }
    return occ;
  }
  function occAt(x, y, z) {
    if (x < 0 || y < 0 || z < 0 || x >= GX || y >= GY || z >= GZ) return -1;
    return getOcc()[x + GX * (y + GY * z)];
  }

  // ---------------------------------------------------------------- 3D setup
  function initGL() {
    if (typeof THREE === 'undefined') return false;
    var renderer;
    try {
      var test = document.createElement('canvas');
      if (!(test.getContext('webgl') || test.getContext('experimental-webgl'))) return false;
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' });
    } catch (e) { return false; }
    renderer.setPixelRatio(hangarPixelRatio());
    renderer.setClearColor(0xcfe0f0, 1);
    el.view3d.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-hidden', 'true');

    var scene = new THREE.Scene();
    scene.background = new THREE.Color(0xcfe0f0);
    var camera = new THREE.PerspectiveCamera(34, 1.6, 0.5, 600);
    try { R.makeLights(scene); } catch (e) {
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.9));
      var dl = new THREE.DirectionalLight(0xffffff, 0.6); dl.position.set(20, 40, 30); scene.add(dl);
    }
    gl = { renderer: renderer, scene: scene, camera: camera, handle: null, w: 0, h: 0,
      root: new THREE.Group(), guides: new THREE.Group(), overlay: new THREE.Group(), markers: new THREE.Group(),
      hl: new THREE.Group(), ghost: new THREE.Group(), ghostM: new THREE.Group(), shadow: null, ghostCache: {}, layerGrid: null, mirrorPlane: null };
    scene.add(gl.root, gl.guides, gl.overlay, gl.markers, gl.hl, gl.ghost, gl.ghostM);

    var base = null;
    try { base = R.makeBaseplate(); } catch (e) { base = null; }
    if (!base) {
      base = new THREE.Mesh(new THREE.BoxGeometry(GX, 0.3, GZ), new THREE.MeshLambertMaterial({ color: 0x3aa655 }));
      base.position.set(GX / 2, -0.15, GZ / 2);
    }
    scene.add(base);
    buildGuides();
    buildHighlightParts();
    return true;
  }

  // the hangar renderer follows the graphics setting (BF.render.quality), never above 1.5 or the screen's own ratio
  function hangarPixelRatio() {
    var dpr = window.devicePixelRatio || 1, pr = Math.min(1.5, dpr);
    try {
      if (R && typeof R.quality === 'function') {
        var q = R.quality();
        if (q && q.pixelRatio > 0) pr = Math.min(1.5, dpr, q.pixelRatio);
      }
    } catch (e) {}
    return Math.max(0.5, pr);
  }
  function applyPixelRatio() {
    if (!gl) return;
    var pr = hangarPixelRatio();
    if (Math.abs(gl.renderer.getPixelRatio() - pr) < 1e-3) return;
    gl.renderer.setPixelRatio(pr);
    gl.w = gl.h = -1; resize();
    dirty.render = true; schedule();
  }

  // simple materials owned by the editor
  function basicMat(hex, opacity, opts) {
    opts = opts || {};
    var m = new THREE.MeshBasicMaterial({ color: hex, transparent: opacity < 1, opacity: opacity, depthWrite: opacity >= 1 && !opts.noDepthWrite,
      side: opts.side || THREE.FrontSide, depthTest: opts.depthTest !== false });
    return m;
  }
  function lineMat(hex, opacity, opts) {
    opts = opts || {};
    return new THREE.LineBasicMaterial({ color: hex, transparent: opacity < 1, opacity: opacity, depthTest: opts.depthTest !== false, depthWrite: false });
  }
  function segs(arr, mat) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    return new THREE.LineSegments(g, mat);
  }
  function boxEdges(x0, y0, z0, x1, y1, z1, out) {
    var p = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    var e = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
    for (var i = 0; i < e.length; i++) out.push(p[e[i]][0], p[e[i]][1], p[e[i]][2]);
    return out;
  }
  function disposeTree(o) {
    o.traverse(function (n) {
      if (n.geometry) n.geometry.dispose();
      if (n.material) {
        var ms = Array.isArray(n.material) ? n.material : [n.material];
        ms.forEach(function (m) { if (m.map) m.map.dispose(); m.dispose(); });
      }
    });
  }
  function clearGroup(g) {
    for (var i = g.children.length - 1; i >= 0; i--) { var c = g.children[i]; g.remove(c); disposeTree(c); }
  }

  // text label sprite (canvas texture); h = height in cells
  function label(text, opts) {
    opts = opts || {};
    var fs = 44, pad = 14;
    var cv = document.createElement('canvas');
    var ctx = cv.getContext('2d');
    var font = '800 ' + fs + 'px Nunito, "Segoe UI", sans-serif';
    ctx.font = font;
    var w = Math.ceil(ctx.measureText(text).width) + pad * 2, h = fs + pad * 1.4;
    cv.width = w; cv.height = Math.ceil(h);
    ctx.font = font;
    ctx.fillStyle = opts.bg || 'rgba(255,255,255,.92)';
    var r = cv.height / 2;
    ctx.beginPath(); ctx.moveTo(r, 0); ctx.lineTo(w - r, 0); ctx.arc(w - r, r, r, -Math.PI / 2, Math.PI / 2); ctx.lineTo(r, cv.height); ctx.arc(r, r, r, Math.PI / 2, Math.PI * 1.5); ctx.fill();
    ctx.fillStyle = opts.color || '#18202e'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, cv.height / 2 + 2);
    var tex = new THREE.CanvasTexture(cv);
    tex.minFilter = THREE.LinearFilter;
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: opts.depthTest === true, depthWrite: false, transparent: true }));
    var hh = opts.h || 1.2;
    sp.scale.set(hh * w / cv.height, hh, 1);
    sp.renderOrder = 20;
    return sp;
  }

  function buildGuides() {
    var g = gl.guides;
    // hangar floor around the plate
    var floor = new THREE.Mesh(new THREE.CircleGeometry(90, 48), basicMat(0xbfd0e2, 1));
    floor.rotation.x = -Math.PI / 2; floor.position.set(GX / 2, -0.42, GZ / 2);
    g.add(floor);
    // build volume
    var GH = GY * LY;   // build volume height in view units
    g.add(segs(boxEdges(0, 0, 0, GX, GH, GZ, []), lineMat(0x4f6e95, 0.35)));
    // centreline on the plate
    var cz = CZ + 0.5, cl = [];
    for (var x = 0; x < GX; x += 1) cl.push(x + 0.1, 0.04, cz, x + 0.6, 0.04, cz);
    g.add(segs(cl, lineMat(0x1c6fd0, 0.9)));
    // mirror plane
    var mp = new THREE.Group();
    var pl = new THREE.Mesh(new THREE.PlaneGeometry(GX, GH), basicMat(0x1c6fd0, 0.07, { side: THREE.DoubleSide, noDepthWrite: true }));
    pl.position.set(GX / 2, GH / 2, cz);
    mp.add(pl);
    mp.add(segs(boxEdges(0, 0, cz, GX, GH, cz, []), lineMat(0x1c6fd0, 0.45)));
    gl.mirrorPlane = mp; g.add(mp);
    // nose arrow on the floor in front of the plate
    var sh = new THREE.Shape();
    sh.moveTo(0, -0.9); sh.lineTo(2.2, -0.9); sh.lineTo(2.2, -2); sh.lineTo(4.4, 0); sh.lineTo(2.2, 2); sh.lineTo(2.2, 0.9); sh.lineTo(0, 0.9); sh.lineTo(0, -0.9);
    var ar = new THREE.Mesh(new THREE.ShapeGeometry(sh), basicMat(0xd9291c, 1, { side: THREE.DoubleSide }));
    ar.rotation.x = -Math.PI / 2; ar.position.set(GX + 0.8, -0.3, cz);
    g.add(ar);
    // "Nose", "Left wing", "Right wing" (and the wind) are HTML labels pinned to 3D points and kept inside the view: never clipped
    vlabel('nose', 'Nose', [GX + 3, 1.6, cz]);
    vlabel('lw', 'Left wing', [GX / 2, 0.6, -1.8]);
    vlabel('rw', 'Right wing', [GX / 2, 0.6, GZ + 1.8]);
    // metre ticks along the left edge of the plate (every 2 cells = 1 m)
    var tk = [];
    for (var z = 0; z <= GZ; z += 2) tk.push(GX + 0.05, 0.03, z, GX + 0.6, 0.03, z);
    for (var xx = 0; xx <= GX; xx += 2) tk.push(xx, 0.03, GZ + 0.05, xx, 0.03, GZ + 0.6);
    g.add(segs(tk, lineMat(0x18202e, 0.5)));
    // work layer grid (shown when the build height is above the plate)
    var lg = new THREE.Group(), gl2 = [];
    for (var i = 0; i <= GX; i++) gl2.push(i, 0, 0, i, 0, GZ);
    for (var j = 0; j <= GZ; j++) gl2.push(0, 0, j, GX, 0, j);
    lg.add(segs(gl2, lineMat(0x1c6fd0, 0.28)));
    var lf = new THREE.Mesh(new THREE.PlaneGeometry(GX, GZ), basicMat(0x1c6fd0, 0.08, { side: THREE.DoubleSide, noDepthWrite: true }));
    lf.rotation.x = -Math.PI / 2; lf.position.set(GX / 2, 0, GZ / 2); lg.add(lf);
    lg.add(segs(boxEdges(0, 0, 0, GX, 0, GZ, []), lineMat(0x1c6fd0, 0.9)));
    lg.visible = false;
    gl.layerGrid = lg; g.add(lg);
  }

  // ---- labels pinned to 3D points, drawn as HTML and clamped inside the build view
  var vlabels = {};
  function vlabel(id, text, at) {
    var L = vlabels[id];
    if (!L) {
      var e = mk('span', 'vlab vlab-' + id); e.id = 'vlab-' + id; e.setAttribute('aria-hidden', 'true');
      el.vlabels.appendChild(e);
      L = vlabels[id] = { el: e, at: null, on: true, w: 0, h: 0 };
    }
    if (L.el.textContent !== text) { L.el.textContent = text; L.w = 0; }
    L.at = at; L.on = !!at;
    return L;
  }
  var _lv = null;
  function placeLabels() {
    if (!gl || !gl.w || gl.w < 0) return;
    if (!_lv) _lv = new THREE.Vector3();
    var W = gl.w, H = gl.h, top = 44, bot = 48, side = 8, placed = [];
    Object.keys(vlabels).forEach(function (id) {
      var L = vlabels[id], e = L.el;
      if (!L.on || !L.at) { e.hidden = true; return; }
      _lv.set(L.at[0], L.at[1], L.at[2]).project(gl.camera);
      if (!(_lv.z < 1) || !isFinite(_lv.x)) { e.hidden = true; return; }
      e.hidden = false;
      if (!L.w) { L.w = e.offsetWidth; L.h = e.offsetHeight; }
      var x = (_lv.x + 1) / 2 * W - L.w / 2, y = (1 - _lv.y) / 2 * H - L.h / 2;
      var cx = clamp(x, side, Math.max(side, W - L.w - side)), cy = clamp(y, top, Math.max(top, H - L.h - bot));
      // never on top of a label already placed: step clear of it (below, or above when there is no room below)
      for (var k = 0, guard = 0; k < placed.length && guard < 12; k++) {
        var o = placed[k];
        if (cx < o[0] + o[2] + 4 && o[0] < cx + L.w + 4 && cy < o[1] + o[3] + 3 && o[1] < cy + L.h + 3) {
          var dn = o[1] + o[3] + 4, up = o[1] - L.h - 4;
          cy = dn + L.h <= H - bot ? dn : Math.max(top, up);
          k = -1; guard++;   // check again against all
        }
      }
      placed.push([cx, cy, L.w, L.h]);
      e.classList.toggle('edge', Math.abs(cx - x) > 1 || Math.abs(cy - y) > 1);
      e.style.transform = 'translate(' + Math.round(cx) + 'px,' + Math.round(cy) + 'px)';
    });
  }

  var unitEdges = null;
  function buildHighlightParts() {
    unitEdges = new THREE.BufferGeometry();
    unitEdges.setAttribute('position', new THREE.Float32BufferAttribute(boxEdges(0, 0, 0, 1, 1, 1, []), 3));
    var H = gl.hl;
    // face quad (unit square in XY, normal +Z) with outline
    var fq = new THREE.Group();
    var q = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), basicMat(0xffffff, 0.55, { side: THREE.DoubleSide, noDepthWrite: true }));
    fq.add(q);
    var ol = segs([-.5, -.5, 0, .5, -.5, 0, .5, -.5, 0, .5, .5, 0, .5, .5, 0, -.5, .5, 0, -.5, .5, 0, -.5, -.5, 0], lineMat(0x1c6fd0, 1));
    fq.add(ol);
    fq.userData = { quad: q, line: ol };
    gl.faceHL = fq; H.add(fq);
    // box highlights (piece under the pointer, mirror twin)
    function boxHL() {
      var b = new THREE.Group();
      var fill = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(.5, .5, .5), basicMat(0xd9291c, 0.34, { noDepthWrite: true }));
      var ln = new THREE.LineSegments(unitEdges, lineMat(0xd9291c, 1));
      b.add(fill, ln); b.userData = { fill: fill, line: ln };
      return b;
    }
    gl.boxHL = boxHL(); gl.boxHL2 = boxHL(); H.add(gl.boxHL, gl.boxHL2);
    // ghost outlines
    gl.ghostBox = boxHL(); gl.ghostBoxM = boxHL();
    gl.ghostBox.userData.fill.material.opacity = gl.ghostBoxM.userData.fill.material.opacity = 0.22;
    H.add(gl.ghostBox, gl.ghostBoxM);
    H.children.forEach(function (c) { c.visible = false; });
  }

  // ---------------------------------------------------------------- camera
  function camBasis(yaw, pitch) {
    var o = new THREE.Vector3(Math.cos(pitch) * Math.cos(yaw), Math.sin(pitch), Math.cos(pitch) * Math.sin(yaw));
    var f = o.clone().negate();
    var r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
    var u = new THREE.Vector3().crossVectors(r, f).normalize();
    return { o: o, r: r, u: u };
  }
  function planeBox() {
    var b = null;
    state.pieces.forEach(function (p) {
      var y0 = vy(p.y), y1 = vy(p.y + p.sy);
      if (!b) b = [p.x, y0, p.z, p.x + p.sx, y1, p.z + p.sz];
      else { b[0] = Math.min(b[0], p.x); b[1] = Math.min(b[1], y0); b[2] = Math.min(b[2], p.z); b[3] = Math.max(b[3], p.x + p.sx); b[4] = Math.max(b[4], y1); b[5] = Math.max(b[5], p.z + p.sz); }
    });
    return b;
  }
  // NOTE: planeBox is in view units (y converted with LY), like everything handed to the camera
  // camera pose that frames a box [x0,y0,z0,x1,y1,z1] from (yaw,pitch)
  function fitPose(yaw, pitch, box) {
    var tx = (box[0] + box[3]) / 2, ty = (box[1] + box[4]) / 2, tz = (box[2] + box[5]) / 2;
    var B = camBasis(yaw, pitch);
    var aspect = gl ? gl.camera.aspect : 1.6;
    var tv = Math.tan(THREE.MathUtils.degToRad(gl ? gl.camera.fov : 34) / 2), th = tv * aspect;
    var d = 5;
    for (var i = 0; i < 8; i++) {
      var p = new THREE.Vector3(i & 1 ? box[3] : box[0], i & 2 ? box[4] : box[1], i & 4 ? box[5] : box[2]).sub(new THREE.Vector3(tx, ty, tz));
      var depth = p.dot(B.o);
      d = Math.max(d, depth + Math.abs(p.dot(B.r)) / th, depth + Math.abs(p.dot(B.u)) / tv);
    }
    return { yaw: yaw, pitch: pitch, dist: d * 1.06, tx: tx, ty: ty, tz: tz };
  }
  function nearBox() {
    var pb = planeBox();
    if (!pb) return [0, 0, -1, GX + 2, 2, GZ + 1];
    // frame the plane with some room around it
    var cx = (pb[0] + pb[3]) / 2, cz = (pb[2] + pb[5]) / 2, hx = Math.max(6, (pb[3] - pb[0]) / 2 + 1.5), hz = Math.max(6, (pb[5] - pb[2]) / 2 + 1.5);
    return [cx - hx, 0, cz - hz, cx + hx, Math.max(4, pb[4] + 1), cz + hz];
  }
  function viewPose(name) {
    var vol = [-0.5, 0, -2.5, GX + 4.5, GY * LY, GZ + 2.5];
    var near = nearBox();
    var wide = gl && gl.camera.aspect > 1.15;
    switch (name) {
      case 'front': return fitPose(0, 0.08, [near[0], 0, Math.min(near[2], -1.5), near[3], Math.max(5, near[4]), Math.max(near[5], GZ + 1.5)]);
      case 'side': return fitPose(Math.PI / 2, 0.08, [Math.min(near[0], -0.5), 0, near[2], Math.max(near[3], GX + 4.5), Math.max(5, near[4]), near[5]]);
      case 'top': return fitPose(wide ? Math.PI / 2 : Math.PI, 1.5605, vol);
      default: return fitPose(0.7, 0.5, near);   // front-right three-quarter view: the nose faces the player
    }
  }
  function setView(name, instant) {
    cam.name = name;
    var to = viewPose(name);
    ['viewFront', 'viewSide', 'viewTop', 'view3dBtn'].forEach(function (id, i) {
      el[id].setAttribute('aria-pressed', String(['front', 'side', 'top', '3d'][i] === name));
    });
    animateTo(to, instant);
  }
  function animateTo(to, instant) {
    if (instant || !gl || reduceMotion()) { Object.assign(cam, to); cam.anim = null; }
    else {
      var dy = to.yaw - cam.yaw;
      while (dy > Math.PI) dy -= 2 * Math.PI;
      while (dy < -Math.PI) dy += 2 * Math.PI;
      to.yaw = cam.yaw + dy;
      cam.anim = { from: { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist, tx: cam.tx, ty: cam.ty, tz: cam.tz }, to: to, t0: performance.now(), dur: 520 };
    }
    hideHover(); dirty.render = true; schedule();
  }
  // "Fit": frame the whole plane again, keeping the current viewing angle
  function fitView(instant) {
    if (!gl) return;
    if (cam.name) { setView(cam.name, instant); return; }
    animateTo(fitPose(cam.yaw, cam.pitch, nearBox()), instant);
  }
  // true when any corner of these pieces is outside the visible frame (or behind the camera)
  function offFrame(list) {
    if (!gl || !list || !list.length || !gl.w) return false;
    applyCamera();
    var v = new THREE.Vector3(), M = 0.94;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      for (var c = 0; c < 8; c++) {
        v.set(c & 1 ? p.x + p.sx : p.x, vy(c & 2 ? p.y + p.sy : p.y), c & 4 ? p.z + p.sz : p.z).project(gl.camera);
        if (!(v.z < 1) || Math.abs(v.x) > M || Math.abs(v.y) > M) return true;
      }
    }
    return false;
  }
  function refitIfOff(list) { if (!cam.anim && offFrame(list)) { fitView(false); return true; } return false; }
  function reduceMotion() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
  function stepAnim(now) {
    var a = cam.anim; if (!a) return false;
    var t = clamp((now - a.t0) / a.dur, 0, 1);
    var e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    ['yaw', 'pitch', 'dist', 'tx', 'ty', 'tz'].forEach(function (k) { cam[k] = a.from[k] + (a.to[k] - a.from[k]) * e; });
    if (t >= 1) { cam.anim = null; dirty.hover = true; }
    return true;
  }
  function viewUserMoved() {
    if (guide.on) guideEvent('view');
    if (cam.name) {
      cam.name = null;
      ['viewFront', 'viewSide', 'viewTop', 'view3dBtn'].forEach(function (id) { el[id].setAttribute('aria-pressed', 'false'); });
    }
    cam.anim = null;
  }
  function applyCamera() {
    var c = gl.camera, cp = Math.cos(cam.pitch);
    c.position.set(cam.tx + cam.dist * cp * Math.cos(cam.yaw), cam.ty + cam.dist * Math.sin(cam.pitch), cam.tz + cam.dist * cp * Math.sin(cam.yaw));
    c.up.set(0, 1, 0);
    c.lookAt(cam.tx, cam.ty, cam.tz);
    c.near = Math.max(0.3, cam.dist * 0.02); c.far = cam.dist + 400;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  function resize() {
    if (!gl || el.hangar.hidden) return;
    var w = el.view3d.clientWidth, h = el.view3d.clientHeight;
    if (!w || !h) return;
    if (w === gl.w && h === gl.h) return;
    var first = !gl.w;
    gl.w = w; gl.h = h;
    gl.renderer.setSize(w, h, false);
    gl.camera.aspect = w / h;
    gl.camera.updateProjectionMatrix();
    if (first) setView('3d', true);
    else if (cam.name && !cam.anim) setView(cam.name, true);
    dirty.render = true; schedule();
  }

  // ---------------------------------------------------------------- frame loop (render on demand)
  function schedule() { if (!rafId) rafId = requestAnimationFrame(frame); }
  function frame(now) {
    rafId = 0;
    now = now || performance.now();
    if (dirty.stats) { dirty.stats = false; runAnalyze(); dirty.overlay = true; }
    if (!gl) return;
    if (dirty.plane || planeVer !== buildVer) { dirty.plane = false; rebuildPlane(); dirty.render = true; }
    if (dirty.overlay) { dirty.overlay = false; rebuildOverlays(); dirty.render = true; }
    if (dirty.guides) { dirty.guides = false; updateGuides(); dirty.render = true; }
    var moving = stepAnim(now);
    if (moving) dirty.render = true;
    if (dirty.hover && !moving && !(gesture && (gesture.kind === 'orbit' || gesture.kind === 'pan' || gesture.kind === 'two'))) {
      dirty.hover = false; applyCamera(); updateHover(); dirty.render = true;
    }
    if (dirty.render) {
      dirty.render = false;
      applyCamera();
      gl.renderer.render(gl.scene, gl.camera);
      placeLabels();
      dbg.renders++;
    }
    if (moving) schedule();
  }

  function rebuildPlane() {
    planeVer = buildVer;
    if (gl.handle) {
      gl.root.remove(gl.handle.group);
      try { gl.handle.dispose(); } catch (e) {}
      gl.handle = null;
    }
    try {
      gl.handle = R.buildPlane(state.pieces, { shadows: false, stats: stats });
      gl.root.add(gl.handle.group);
      try { gl.handle.update(null, 0); } catch (e) {}
    } catch (e) { if (window.console) console.error(e); }
    dbg.rebuilds++;
    // footprint "shadow" on the plate and red boxes for engines not bought yet
    if (gl.shadow) { gl.root.remove(gl.shadow); disposeTree(gl.shadow); gl.shadow = null; }
    var grp = new THREE.Group();
    var cols = {}, n = 0, keys = [];
    state.pieces.forEach(function (p) {
      cellsOf(p).forEach(function (c) { var k = c.x + ',' + c.z; if (!cols[k]) { cols[k] = 1; keys.push([c.x, c.z]); n++; } });
    });
    if (n) {
      var im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), basicMat(0x0b2a14, 0.22, { noDepthWrite: true }), n);
      var m4 = new THREE.Matrix4();
      keys.forEach(function (k, i) { m4.makeTranslation(k[0] + 0.5, 0.025, k[1] + 0.5); im.setMatrixAt(i, m4); });
      im.renderOrder = 1;
      grp.add(im);
    }
    var bad = [];
    state.pieces.forEach(function (p) { if (!isOwned(p.k)) boxEdges(p.x - .04, vy(p.y) - .04, p.z - .04, p.x + p.sx + .04, vy(p.y + p.sy) + .04, p.z + p.sz + .04, bad); });
    if (bad.length) grp.add(segs(bad, lineMat(0xd9291c, 1, { depthTest: false })));
    gl.shadow = grp; gl.root.add(grp);
  }

  function updateGuides() {
    gl.mirrorPlane.visible = !!state.mirror;
    gl.layerGrid.visible = view.layer > 0;
    gl.layerGrid.position.y = vy(view.layer);
  }

  // ---------------------------------------------------------------- overlays + markers
  function discTexture(kindName) {
    var cv = document.createElement('canvas'); cv.width = cv.height = 64;
    var x = cv.getContext('2d');
    if (kindName === 'bal') {
      x.beginPath(); x.arc(32, 32, 29, 0, Math.PI * 2); x.fillStyle = '#18202e'; x.fill();
      x.lineWidth = 4; x.strokeStyle = '#fff'; x.stroke();
      x.fillStyle = '#f7c614';
      x.beginPath(); x.moveTo(32, 32); x.arc(32, 32, 24, -Math.PI / 2, 0); x.closePath(); x.fill();
      x.beginPath(); x.moveTo(32, 32); x.arc(32, 32, 24, Math.PI / 2, Math.PI); x.closePath(); x.fill();
    } else {
      x.beginPath(); x.moveTo(32, 4); x.lineTo(60, 56); x.lineTo(4, 56); x.closePath();
      x.fillStyle = '#1c6fd0'; x.fill(); x.lineWidth = 4; x.strokeStyle = '#fff'; x.stroke();
    }
    var t = new THREE.CanvasTexture(cv); t.minFilter = THREE.LinearFilter; return t;
  }
  function markerSprite(kindName, size) {
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: discTexture(kindName), depthTest: false, depthWrite: false, transparent: true }));
    sp.scale.set(size, size, 1); sp.renderOrder = 30;
    return sp;
  }
  var arrowGeo = null;
  function getArrowGeo() {
    if (arrowGeo) return arrowGeo;
    var shaft = new THREE.CylinderGeometry(0.07, 0.07, 0.7, 6).translate(0, 0.35, 0);
    var head = new THREE.ConeGeometry(0.22, 0.4, 8).translate(0, 0.9, 0);
    arrowGeo = mergeGeos([shaft, head]);
    return arrowGeo;
  }
  function mergeGeos(list) {
    var pos = [], idx = [], off = 0;
    list.forEach(function (g) {
      var gi = g.index ? g : g;
      var p = gi.getAttribute('position');
      for (var i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i));
      if (gi.index) for (var j = 0; j < gi.index.count; j++) idx.push(gi.index.getX(j) + off);
      else for (var k = 0; k < p.count; k++) idx.push(k + off);
      off += p.count;
    });
    var out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setIndex(idx);
    return out;
  }
  function instBoxes(boxes, hex, opacity) {
    if (!boxes.length) return null;
    var im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(.5, .5, .5), basicMat(hex, opacity, { noDepthWrite: true }), boxes.length);
    var m4 = new THREE.Matrix4();
    boxes.forEach(function (b, i) { m4.makeScale(b[3], b[4], b[5]); m4.setPosition(b[0], b[1], b[2]); im.setMatrixAt(i, m4); });
    im.renderOrder = 5;
    return im;
  }

  var HORIZ = { wing: 1, tail: 1, elevator: 1, aileron: 1, canard: 1 };
  function rebuildOverlays() {
    vlabel('air', '', null); vlabel('span', '', null);
    clearGroup(gl.overlay); clearGroup(gl.markers);
    var s = stats;
    updateLegend(s);
    if (!s || !s.n) return;
    var O = gl.overlay;
    // ---- lift surfaces by role, lift arrows, span ruler
    if (view.showLift && s.surfaces && s.surfaces.length) {
      var byRole = {};
      s.surfaces.forEach(function (b) { (byRole[b.role] = byRole[b.role] || []).push(b); });
      Object.keys(byRole).forEach(function (role) {
        var col = ROLE_COL[role] || ROLE_COL.wing, boxes = [], edges = [], arrows = [];
        byRole[role].forEach(function (b) {
          var bx, by = vy(b.y), bh = vy(b.sy), th = Math.min(bh, 0.42);
          if (HORIZ[role] || !(role === 'fin' || role === 'rudder')) bx = [b.x - .03, by - .03, b.z - .03, b.sx + .06, th + .06, b.sz + .06];
          else bx = [b.x - .03, by - .03, b.z + b.sz / 2 - 0.24, b.sx + .06, bh + .06, 0.48];
          boxes.push(bx);
          boxEdges(bx[0], bx[1], bx[2], bx[0] + bx[3], bx[1] + bx[4], bx[2] + bx[5], edges);
          if (role !== 'fin' && role !== 'rudder') {
            for (var x = 0; x < b.sx; x += 2) for (var z = 0; z < b.sz; z += 2)
              arrows.push([b.x + x + Math.min(2, b.sx - x) / 2, by + th + 0.04, b.z + z + Math.min(2, b.sz - z) / 2]);
          }
        });
        O.add(instBoxes(boxes, col, 0.42));
        var ln = segs(edges, lineMat(col, 1)); ln.renderOrder = 6; O.add(ln);
        if (arrows.length) {
          var im = new THREE.InstancedMesh(getArrowGeo(), basicMat(col, 1), arrows.length);
          var m4 = new THREE.Matrix4();
          arrows.forEach(function (a, i) { m4.makeTranslation(a[0], a[1], a[2]); im.setMatrixAt(i, m4); });
          O.add(im);
        }
      });
      addSpanRuler(O, s);
    }
    // ---- air drag on exposed front faces
    if (view.showDrag && s.dragCells && s.dragCells.length) {
      var max = 0;
      s.dragCells.forEach(function (d) { if (d.cd > max) max = d.cd; });
      if (max > 0) {
        var lv = [[], [], []], streak = [];
        s.dragCells.forEach(function (d) {
          var a = d.cd / max, b = a > 0.66 ? 2 : a > 0.33 ? 1 : 0;
          lv[b].push(d);
          var L = 0.6 + 1.6 * a;
          var ya = vy(d.y + 0.3), yb = vy(d.y + 0.7);
          if (BS > 1) streak.push(d.x + 1.08, vy(d.y + 0.5), d.z + 0.5, d.x + 1.08 + L, vy(d.y + 0.5), d.z + 0.5);   // one streak per thin layer
          else streak.push(d.x + 1.08, ya, d.z + 0.5, d.x + 1.08 + L, ya, d.z + 0.5, d.x + 1.08, yb, d.z + 0.5, d.x + 1.08 + L * 0.7, yb, d.z + 0.5);
        });
        var quad = new THREE.PlaneGeometry(0.92, 0.92).rotateY(Math.PI / 2);
        [0.35, 0.6, 0.9].forEach(function (op, b) {
          if (!lv[b].length) return;
          var im = new THREE.InstancedMesh(quad.clone(), basicMat(0xe8331f, op, { noDepthWrite: true, side: THREE.DoubleSide }), lv[b].length);
          var m4 = new THREE.Matrix4();
          lv[b].forEach(function (d, i) { m4.makeScale(1, LY, 1); m4.setPosition(d.x + 1.03, vy(d.y + 0.5), d.z + 0.5); im.setMatrixAt(i, m4); });
          im.renderOrder = 7; O.add(im);
        });
        quad.dispose();
        var sl = segs(streak, lineMat(0xffffff, 0.95)); O.add(sl);
        var bb = planeBox();
        if (bb) vlabel('air', 'Air hits the red faces', [Math.min(GX + 2, bb[3] + 2), bb[4] + 2.5, bb[2] - 1]);
      }
    }
    // ---- weak spots
    if (view.showWeak && s.weak && s.weak.length) {
      var we = [], wb = [];
      s.weak.forEach(function (w) {
        var wy0 = vy(w.y) - .04, wy1 = BS > 1 ? vy(w.y + 1) + .04 : w.y + .5;
        boxEdges(w.x + .04, wy0, w.z + .04, w.x + .96, wy1, w.z + .96, we); wb.push([w.x + .04, wy0, w.z + .04, .92, wy1 - wy0, .92]);
      });
      O.add(instBoxes(wb, 0xb43be0, 0.3));   // violet: orange already means "loose"
      var wl = segs(we, lineMat(0x8e24c4, 1)); wl.renderOrder = 8; O.add(wl);
    }
    addLooseMarks(O, s);
    if (view.showJoints) addJoints(O, s);
    updateLegend(s);
    addMarkers(s);
  }

  // loose pieces (stud rule): orange cells, an outline that shows through, and a "Loose" tag
  function addLooseMarks(O, s) {
    var L = looseList(s); if (!L.length) return;
    var fills = [], edges = [], tags = 0;
    L.forEach(function (i) {
      var p = state.pieces[i]; if (!p) return;
      // one box per column of the piece (thin layers would stack many see-through boxes)
      var colsY = {};
      cellsOf(p).forEach(function (c) {
        var k = c.x + ',' + c.z, q = colsY[k];
        if (!q) colsY[k] = [c.x, c.y, c.y + 1, c.z]; else { q[1] = Math.min(q[1], c.y); q[2] = Math.max(q[2], c.y + 1); }
      });
      Object.keys(colsY).forEach(function (k) { var q = colsY[k]; fills.push([q[0] - .05, vy(q[1]) - .05, q[3] - .05, 1.1, vy(q[2] - q[1]) + .1, 1.1]); });
      boxEdges(p.x - .07, vy(p.y) - .07, p.z - .07, p.x + p.sx + .07, vy(p.y + p.sy) + .07, p.z + p.sz + .07, edges);
      if (tags < 8) {
        tags++;
        var t = label('Loose', { h: 0.9, color: '#fff', bg: 'rgba(222,110,0,.95)' });
        t.position.set(p.x + p.sx / 2, vy(p.y + p.sy) + 0.75, p.z + p.sz / 2); t.renderOrder = 26;
        O.add(t);
      }
    });
    var im = instBoxes(fills, 0xff7a00, 0.5); if (im) { im.renderOrder = 9; O.add(im); }
    var ln = segs(edges, lineMat(0xe06a00, 0.95, { depthTest: false })); ln.renderOrder = 27; O.add(ln);
  }
  // joints overlay: a green dot where two pieces hold each other, bigger for more studs or clips
  var dotGeo = null;
  function addJoints(O, s) {
    var J = s && Array.isArray(s.joints) ? s.joints : [];
    if (!J.length) return;
    if (!dotGeo) dotGeo = new THREE.SphereGeometry(1, 10, 8);
    var g = dotGeo.clone();   // the overlay group disposes its geometries: give it its own copy
    var inner = new THREE.InstancedMesh(g, basicMat(0x23a047, 1, { depthTest: false }), J.length);
    var outer = new THREE.InstancedMesh(g, basicMat(0xffffff, 1, { depthTest: false }), J.length);
    var m4 = new THREE.Matrix4();
    J.forEach(function (j, i) {
      var r = 0.17 + 0.05 * Math.min(8, Math.max(1, j.n | 0));
      m4.makeScale(r, r, r); m4.setPosition(j.x, vy(j.y), j.z); inner.setMatrixAt(i, m4);
      m4.makeScale(r + 0.08, r + 0.08, r + 0.08); m4.setPosition(j.x, vy(j.y), j.z); outer.setMatrixAt(i, m4);
    });
    outer.renderOrder = 28; inner.renderOrder = 29;
    O.add(outer, inner);
  }
  function updateLegend(s) {
    if (el.legLoose) { var n = looseList(s).length; el.legLoose.hidden = !n; el.legLoose.lastChild.textContent = ' Loose (' + n + ')'; }
    if (el.legJoint) el.legJoint.hidden = !view.showJoints;
    var lw = document.getElementById('legWeak');
    if (lw) lw.hidden = !(view.showWeak && s && s.weak && s.weak.length);
  }

  function addSpanRuler(O, s) {
    var ws = (s.surfaces || []).filter(function (b) { return b.role === 'wing'; });
    if (!ws.length) ws = (s.surfaces || []).filter(function (b) { return HORIZ[b.role]; });
    if (!ws.length) return;
    var z0 = Infinity, z1 = -Infinity, x1 = -Infinity, ytop = 0, zl = null, zr = null;
    ws.forEach(function (b) {
      if (b.z < z0) { z0 = b.z; zl = b; }
      if (b.z + b.sz > z1) { z1 = b.z + b.sz; zr = b; }
      x1 = Math.max(x1, b.x + b.sx);
    });
    var xr = Math.min(GX + 1.5, x1 + 0.9), y = 0.08;
    // flat bars on the plate: the ruler, end stops and a tick every metre
    var bars = [[xr - 0.12, y, z0, 0.24, 0.06, z1 - z0], [xr - 0.6, y, z0 - 0.1, 1.2, 0.06, 0.2], [xr - 0.6, y, z1 - 0.1, 1.2, 0.06, 0.2]];
    for (var z = z0 + 2; z < z1 - 0.01; z += 2) bars.push([xr - 0.35, y, z - 0.06, 0.7, 0.06, 0.12]);
    var rm = instBoxes(bars, 0x18202e, 1); rm.material.depthTest = false; rm.material.transparent = true; rm.renderOrder = 24; O.add(rm);
    // dashed drop lines from the wing tips down to the ruler ends
    var L = [];
    [[zl, z0], [zr, z1]].forEach(function (t) {
      var b = t[0], ax = b.x + b.sx / 2, ay = vy(b.y) + 0.1;
      for (var k = 0; k < 10; k += 2) L.push(ax + (xr - ax) * k / 10, ay + (y - ay) * k / 10, t[1], ax + (xr - ax) * (k + 1) / 10, ay + (y - ay) * (k + 1) / 10, t[1]);
    });
    var ln = segs(L, lineMat(0x18202e, 1, { depthTest: false })); ln.renderOrder = 25; O.add(ln);
    var span = (s.span != null && isFinite(s.span)) ? s.span : (z1 - z0) * CELL;
    vlabel('span', 'Wingspan ' + fmt(span, 1) + ' m', [xr, 0.9, z1 + 2.2]);   // HTML label kept inside the view (a 3D sprite got cut off at the edge)
  }

  function addMarkers(s) {
    var M = gl.markers, drop = [];
    if (s.com && isFinite(s.com.x)) {
      var b = markerSprite('bal', 1.5); b.position.set(s.com.x, vy(s.com.y), s.com.z); M.add(b);
      drop.push(s.com.x, vy(s.com.y), s.com.z, s.com.x, 0.05, s.com.z);
      var d = new THREE.Mesh(new THREE.CircleGeometry(0.45, 20).rotateX(-Math.PI / 2), basicMat(0x18202e, 0.85, { noDepthWrite: true }));
      d.position.set(s.com.x, 0.05, s.com.z); d.renderOrder = 3; M.add(d);
    }
    if (s.lift && isFinite(s.lift.x)) {
      var l = markerSprite('lift', 1.4); l.position.set(s.lift.x, vy(s.lift.y) + 0.2, s.lift.z); M.add(l);
      drop.push(s.lift.x, vy(s.lift.y), s.lift.z, s.lift.x, 0.05, s.lift.z);
      var d2 = new THREE.Mesh(new THREE.CircleGeometry(0.4, 3).rotateX(-Math.PI / 2), basicMat(0x1c6fd0, 0.9, { noDepthWrite: true }));
      d2.position.set(s.lift.x, 0.05, s.lift.z); d2.renderOrder = 3; M.add(d2);
      if (s.com && isFinite(s.com.x)) drop.push(s.com.x, 0.05, s.com.z, s.lift.x, 0.05, s.lift.z);
    }
    if (drop.length) M.add(segs(drop, lineMat(0x18202e, 0.6)));
  }

  // ---------------------------------------------------------------- ray march through the cell grid
  // returns { type:'piece'|'plate'|'layer', idx, cell:[x,y,z]|null, n:[..], adj:[..], point:[..] } or null
  function rayAt(cx, cy) {
    var rect = el.view3d.getBoundingClientRect();
    var nx = ((cx - rect.left) / rect.width) * 2 - 1, ny = -((cy - rect.top) / rect.height) * 2 + 1;
    applyCamera();
    var rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(nx, ny), gl.camera);
    return rc.ray;
  }
  // the ray is first taken into grid space (x cells, y layers, z cells): there every cell is a unit cube and the same t
  // parameter names the same point, so the classic DDA below works unchanged on the 1 x LY x 1 cell boxes of the view
  function gridRay(ray) {
    return { o: [ray.origin.x, ray.origin.y / LY, ray.origin.z], d: [ray.direction.x, ray.direction.y / LY, ray.direction.z] };
  }
  function march(ray, opts) {
    var gr = gridRay(ray), o = gr.o, d = gr.d;
    var vo = [ray.origin.x, ray.origin.y, ray.origin.z], vd = [ray.direction.x, ray.direction.y, ray.direction.z];
    var G = [GX, GY, GZ];
    var best = null;
    function planeHit(yv, type) {
      if (Math.abs(d[1]) < 1e-9) return;
      var t = (yv - o[1]) / d[1];
      if (t <= 0) return;
      var px = o[0] + d[0] * t, pz = o[2] + d[2] * t;
      if (px < 0 || pz < 0 || px >= GX || pz >= GZ) return;
      if (!best || t < best.t) best = { type: type, t: t, idx: -1, cell: null, n: [0, 1, 0], adj: [Math.floor(px), yv, Math.floor(pz)], point: [px, yv, pz] };
    }
    if (opts.plate && o[1] > 0) planeHit(0, 'plate');
    if (opts.layer > 0) planeHit(opts.layer, 'layer');

    // slab test against the build volume
    var t0 = 0, t1 = Infinity, ax0 = -1, miss = false;
    for (var a = 0; a < 3; a++) {
      if (Math.abs(d[a]) < 1e-12) { if (o[a] < 0 || o[a] > G[a]) miss = true; continue; }
      var ta = (0 - o[a]) / d[a], tb = (G[a] - o[a]) / d[a];
      if (ta > tb) { var tt = ta; ta = tb; tb = tt; }
      if (ta > t0) { t0 = ta; ax0 = a; }
      if (tb < t1) t1 = tb;
    }
    if (!miss && t0 <= t1) {
      var cell = [], step = [], tMax = [], tDelta = [];
      for (a = 0; a < 3; a++) {
        cell[a] = clamp(Math.floor(o[a] + d[a] * (t0 + 1e-7)), 0, G[a] - 1);
        step[a] = d[a] > 0 ? 1 : d[a] < 0 ? -1 : 0;
        if (step[a] > 0) tMax[a] = (cell[a] + 1 - o[a]) / d[a];
        else if (step[a] < 0) tMax[a] = (cell[a] - o[a]) / d[a];
        else tMax[a] = Infinity;
        tDelta[a] = step[a] ? Math.abs(1 / d[a]) : Infinity;
      }
      var axis = ax0, t = t0, O2 = getOcc();
      for (var n = 0; n < 200; n++) {
        if (best && t > best.t + 1e-6) break;
        var idx = O2[cell[0] + GX * (cell[1] + GY * cell[2])];
        if (idx >= 0 && axis >= 0) {
          var nn = [0, 0, 0]; nn[axis] = -step[axis];
          best = { type: 'piece', t: t, idx: idx, py: state.pieces[idx] ? state.pieces[idx].y : cell[1], cell: cell.slice(), n: nn, adj: [cell[0] + nn[0], cell[1] + nn[1], cell[2] + nn[2]],
                   point: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t] };
          break;
        }
        var m = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
        t = tMax[m];
        if (t > t1) break;
        cell[m] += step[m];
        if (cell[m] < 0 || cell[m] >= G[m]) break;
        tMax[m] += tDelta[m];
        axis = m;
      }
    }
    // erase / pick / colour: a brace fills only its two end cells, but its rod can be clicked anywhere along its length
    if (!opts.plate) {
      var ps = state.pieces;
      for (var bi = 0; bi < ps.length; bi++) {
        var bp = ps[bi]; if (!bp || bp.k !== 'brace') continue;
        // the rod runs between the centres of its two end blocks (one brick tall each), measured in view space
        var r1 = bp.r & 1, zl = r1 ? bp.sz - 0.5 : 0.5, zh = r1 ? 0.5 : bp.sz - 0.5, eh = Math.min(bp.sy, BS) / 2;
        var hit = raySeg(vo, vd, [bp.x + 0.5, vy(bp.y + eh), bp.z + zl], [bp.x + 0.5, vy(bp.y + bp.sy - eh), bp.z + zh]);
        if (hit && hit.dist < 0.32 && (!best || best.type !== 'piece' || hit.t < best.t - 1e-6)) {
          var hz = r1 ? (hit.s < 0.5 ? bp.z + bp.sz - 1 : bp.z) : (hit.s < 0.5 ? bp.z : bp.z + bp.sz - 1);
          var ec = hit.s < 0.5 ? [bp.x, bp.y, hz] : [bp.x, bp.y + bp.sy - 1, hz];
          best = { type: 'piece', t: hit.t, idx: bi, py: bp.y, cell: ec, n: [0, 1, 0], adj: [ec[0], ec[1] + 1, ec[2]], point: [hit.p[0], hit.p[1] / LY, hit.p[2]] };
        }
      }
    }
    if (best && best.type !== 'piece' && !opts.plate && !opts.layer) return null;
    return best;
  }
  // closest approach of a ray (o + t d, |d| = 1) and a segment a-b: { t, s (0..1 along the segment), dist, p (point on the ray) } or null
  function raySeg(o, d, a, b) {
    var u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
    var A = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], B = d[0] * u[0] + d[1] * u[1] + d[2] * u[2], Cc = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
    var D = d[0] * w[0] + d[1] * w[1] + d[2] * w[2], E = u[0] * w[0] + u[1] * w[1] + u[2] * w[2], den = A * Cc - B * B;
    var s = den > 1e-12 ? clamp((A * E - B * D) / den, 0, 1) : 0;
    var t = (B * s - D) / A;
    if (t <= 0) return null;
    var p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], q = [a[0] + u[0] * s, a[1] + u[1] * s, a[2] + u[2] * s];
    return { t: t, s: s, dist: Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), p: p };
  }

  // height (layers) of a piece placed against a SIDE face: its bottom lines up with the layer the pointer is on; a piece that is
  // a whole number of bricks tall snaps to the brick rows of the neighbour it touches (so bricks beside bricks sit level)
  function sideY(T, sy) {
    var y = T.adj[1];
    if (BS > 1 && sy % BS === 0) {
      var base = T.py != null ? T.py : y;
      y = base + BS * Math.floor((y - base) / BS);
    }
    return y;
  }
  // the ghost piece for a target: touches the hovered face and grows away from it; centred on the other axes (on a side face the
  // height follows sideY); clamped into the volume
  function ghostFor(T) {
    var s = curSize(), G = [GX, GY, GZ], mn = [];
    var side = !T.n[1];
    for (var a = 0; a < 3; a++) {
      if (T.n[a] > 0) mn[a] = T.adj[a];
      else if (T.n[a] < 0) mn[a] = T.adj[a] - s[a] + 1;
      else if (a === 1) mn[a] = sideY(T, s[1]);
      else mn[a] = T.adj[a] - Math.floor((s[a] - 1) / 2);
      mn[a] = clamp(mn[a], 0, G[a] - s[a]);
    }
    var g = { k: sel.k, x: mn[0], y: mn[1], z: mn[2], sx: s[0], sy: s[1], sz: s[2], r: curRot(), u: curFlip(), c: curColor() };
    if (T.snap) g = snapGhost(T, g);
    if (state.mirror && !T.n[2] && !SLIDE[g.k]) centreSnap(g);
    // wedge, corner and arch leave part of their box empty: snap to the box of a neighbour of the same shape when the hovered
    // cell is in its empty part (two wedges completing one rectangle), and when the centred box does not fit, slide it
    // (still covering the hovered cell) to where it fits
    if (SLIDE[g.k]) {
      var ps = state.pieces;
      for (var j = 0; j < ps.length; j++) {
        var q = ps[j];
        if (!SLIDE[q.k] || q.sx !== g.sx || q.sy !== g.sy || q.sz !== g.sz) continue;
        var inside = true;
        for (a = 0; a < 3; a++) { var qa = [q.x, q.y, q.z][a]; if (T.n[a] ? qa !== mn[a] : (T.adj[a] < qa || T.adj[a] >= qa + s[a])) inside = false; }
        if (!inside) continue;
        var tq = clone(g); tq.x = q.x; tq.y = q.y; tq.z = q.z;
        if (C.canPlace(ps, tq)) return tq;
      }
    }
    // any kind: when the ghost collides, slide it within the plane of the hovered face, away from the obstacle, by the smallest
    // shift that fits while it still covers the cell under the pointer (or, failing that, stays right beside it); at equal shift
    // a spot that holds by studs wins. Mirror twins follow, since they are made from this ghost.
    if (!C.canPlace(state.pieces, g)) {
      var cand = [], keys = ['x', 'y', 'z'], base = [g.x, g.y, g.z];
      var lo = [], hi = [];
      for (a = 0; a < 3; a++) {
        if (T.n[a] || (a === 1 && side)) { lo[a] = hi[a] = base[a]; continue; }
        lo[a] = Math.max(0, T.adj[a] - s[a]); hi[a] = Math.min(G[a] - s[a], T.adj[a] + 1);
      }
      for (var x = lo[0]; x <= hi[0]; x++) for (var y = lo[1]; y <= hi[1]; y++) for (var z = lo[2]; z <= hi[2]; z++) {
        var pos = [x, y, z], beside = 0;
        for (a = 0; a < 3; a++) if (lo[a] !== hi[a] && (T.adj[a] < pos[a] || T.adj[a] >= pos[a] + s[a])) beside++;
        if (beside > 1) continue;
        cand.push([Math.abs(x - base[0]) + Math.abs(y - base[1]) + Math.abs(z - base[2]) + beside * 100, x, y, z]);
      }
      cand.sort(function (p, q) { return p[0] - q[0]; });
      var firstFit = null;
      for (var i = 0; i < cand.length; i++) {
        if (firstFit && cand[i][0] > firstFit[0]) break;
        var t = clone(g); t[keys[0]] = cand[i][1]; t[keys[1]] = cand[i][2]; t[keys[2]] = cand[i][3];
        if (!C.canPlace(state.pieces, t)) continue;
        if (holds(state.pieces, t)) return t;
        if (!firstFit) firstFit = [cand[i][0], t];
      }
      if (firstFit) return firstFit[1];
    }
    return g;
  }
  var SLIDE = { wedge: 1, corner: 1, arch: 1 };
  // Mirror on: a piece that would sit across the centre line lop-sided (no twin, plane out of balance) snaps to the nearest symmetric
  // spot: centred on the line (odd width) or just beside it with its twin on the other side (ties go beside: that covers a seam).
  // An even width cannot be centred: it stays where it is, as one piece without a twin (straddlesEven tells the hint).
  function crossesCentre(p) { var mz = 2 * CZ + 1 - p.z - p.sz; return p.z < mz + p.sz && mz < p.z + p.sz; }
  function straddlesEven(p) { return !!(state.mirror && p && p.sz % 2 === 0 && crossesCentre(p)); }
  function centreSnap(g) {
    if (g.sz % 2 === 0 || !crossesCentre(g)) return;
    var zc = CZ - (g.sz - 1) / 2;
    if (g.z === zc) return;
    var zo = g.z > zc ? CZ + 1 : CZ - g.sz;
    var order = Math.abs(g.z - zc) < Math.abs(g.z - zo) ? [zc, zo] : [zo, zc];
    var fit = null;   // first that fits, but one that also holds by studs wins
    for (var i = 0; i < 2; i++) {
      var z = order[i]; if (z < 0 || z + g.sz > GZ) continue;
      var t = clone(g); t.z = z;
      if (!C.canPlace(state.pieces, t)) continue;
      if (holds(state.pieces, t)) { g.z = z; return; }
      if (fit === null) fit = z;
    }
    if (fit !== null && !holds(state.pieces, g)) g.z = fit;
  }
  function mirrorOf(p) { if (!state.mirror) return null; try { return C.mirrorPiece(p); } catch (e) { return null; } }
  function findMirrorIdx(i) {
    var p = state.pieces[i], m = mirrorOf(p);
    if (!m) return -1;
    var loose = -1;
    for (var j = 0; j < state.pieces.length; j++) if (j !== i && samePiece(state.pieces[j], m)) {
      if ((state.pieces[j].r | 0) === (m.r | 0) && (state.pieces[j].u | 0) === (m.u | 0)) return j;
      if (loose < 0) loose = j;
    }
    return loose;
  }

  // ---------------------------------------------------------------- hover (ghost + highlight)
  function hideHover() {
    hover = null;
    setHint();   // a hover message must not outlive the hover
    if (!gl) return;
    gl.hl.children.forEach(function (c) { c.visible = false; });
    gl.ghost.visible = gl.ghostM.visible = false;
    dirty.render = true; schedule();
  }
  function currentTool() { return sel.tool; }
  function targetAt(cx, cy, tool) {
    var ray = rayAt(cx, cy);
    var T = march(ray, tool === 'place' ? { plate: true, layer: view.layer } : { plate: false, layer: 0 });
    // pointing into the air just beside a raised piece (a thin plate's side face is a third of a cell tall and easy to miss):
    // place beside it at its height instead of dropping to the build plate far below
    if (tool === 'place' && (!T || T.type === 'plate')) { var E = edgeSnap(ray); if (E) T = E; }
    return T;
  }
  // the raised piece whose edge the ray passes closest to (within ~1 cell, measured at that piece's mid-height), as a side-face target
  function edgeSnap(ray) {
    var gr = gridRay(ray), o = gr.o, d = gr.d, ps = state.pieces, best = null;
    if (Math.abs(d[1]) < 1e-9) return null;
    var O2 = getOcc();
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i]; if (!p || p.y <= 0) continue;
      var yc = p.y + p.sy / 2, t = (yc - o[1]) / d[1];
      if (!(t > 0)) continue;
      var px = o[0] + d[0] * t, pz = o[2] + d[2] * t;
      var dx = Math.max(p.x - px, 0, px - (p.x + p.sx)), dz = Math.max(p.z - pz, 0, pz - (p.z + p.sz));
      var dist = Math.max(dx, dz);
      if (dist <= 0 || dist > 0.9) continue;
      var n = [0, 0, 0], ax = dx >= dz ? 0 : 2;
      if (ax === 0) n[0] = px < p.x ? -1 : 1; else n[2] = pz < p.z ? -1 : 1;
      var ec = [clamp(Math.floor(px), p.x, p.x + p.sx - 1), p.y, clamp(Math.floor(pz), p.z, p.z + p.sz - 1)];
      var adj = [ec[0] + n[0], p.y, ec[2] + n[2]];
      if (adj[0] < 0 || adj[2] < 0 || adj[0] >= GX || adj[2] >= GZ) continue;
      if (O2[adj[0] + GX * (adj[1] + GY * adj[2])] >= 0) continue;   // something is already there: the ray would have hit it
      var score = dist + t * 1e-4;
      if (!best || score < best.score) best = { score: score, T: { type: 'piece', snap: true, t: t, idx: i, py: p.y, cell: ec, n: n, adj: adj, point: [px, yc, pz] } };
    }
    return best ? best.T : null;
  }
  // ghost for an edge-snap target: beside the piece at its height when that holds; otherwise overlapping its edge by one cell
  // in the other wing layer (above it if something already sits on it, else below), so the new plate grips it by studs
  function snapGhost(T, g) {
    var p = state.pieces[T.idx]; if (!p) return g;
    var a = T.n[0] ? 0 : 2, key = a ? 'z' : 'x', base = g[key];
    // along the edge: stay within the neighbour's span, so a plate the same width lines up with it
    var bk = a ? 'x' : 'z', bs = a ? 'sx' : 'sz';
    if (g[bs] <= p[bs]) g[bk] = clamp(g[bk], p[bk], p[bk] + p[bs] - g[bs]);
    function layerUsed(y) {
      if (y < 0 || y >= GY) return false;
      var O2 = getOcc();
      for (var x = p.x; x < p.x + p.sx; x++) for (var z = p.z; z < p.z + p.sz; z++) { var j = O2[x + GX * (y + GY * z)]; if (j >= 0 && j !== T.idx) return true; }
      return false;
    }
    var up = p.y + p.sy, dn = p.y - g.sy;
    var above = layerUsed(up), below = layerUsed(p.y - 1);
    var order = [[p.y, 0]];
    // the guide's "edge to edge is loose" lesson wants the plain side-by-side spot
    if (guide.on && guide.mode === 'step' && GUIDE[guide.step].id === 'loose') { var b0 = clone(g); b0.y = p.y; if (C.canPlace(state.pieces, b0)) return b0; }
    var ov = [[up, 1], [dn, 1]];
    if (!above && below) ov.reverse();
    order = order.concat(ov);
    var fit = null;
    for (var i = 0; i < order.length; i++) {
      var y = order[i][0]; if (y < 0 || y + g.sy > GY) continue;
      var t = clone(g); t.y = y;
      if (order[i][1]) t[key] = clamp(base - T.n[a], 0, (a ? GZ - g.sz : GX - g.sx));
      if (!C.canPlace(state.pieces, t)) continue;
      if (holds(state.pieces, t)) return t;
      if (!fit) fit = t;
    }
    return fit || g;
  }
  function updateHover() {
    if (!gl) return;
    if (!pointer.inside || (gesture && gesture.kind === 'stroke' && gesture.type === 'place' && false)) { hideHover(); return; }
    var tool = gesture && gesture.kind === 'stroke' ? gesture.type : (gesture && gesture.kind === 'rclick' ? 'erase' : currentTool());
    var T;
    if (gesture && gesture.kind === 'stroke' && gesture.type === 'place') T = gesture.lastT;
    else T = targetAt(pointer.x, pointer.y, tool);
    showHover(T, tool);
  }
  function showHover(T, tool) {
    gl.hl.children.forEach(function (c) { c.visible = false; });
    gl.ghost.visible = gl.ghostM.visible = false;
    hover = null;
    if (!T) { setHint(); return; }
    hover = { T: T, tool: tool };
    if (tool === 'place') {
      var g = ghostFor(T);
      var own = isOwned(g.k);
      var ok = own && C.canPlace(state.pieces, g);
      var gm = mirrorOf(g), okm = false;
      if (gm && gm.z < g.z + g.sz && g.z < gm.z + gm.sz) gm = null;   // straddles the centreline: no separate twin
      var withG = ok ? state.pieces.concat([g]) : state.pieces;
      if (gm) okm = own && C.canPlace(withG, gm);
      // stud rule: will it hold here? (asked of core; placing a loose piece is still allowed). Only pieces that hold to the
      // plane count: a piece clipped onto a loose piece is loose too, so the tag must not say "Holds" there
      var lz = looseList(stats), body = state.pieces;
      if (lz.length) { var lset = {}; lz.forEach(function (i) { lset[i] = 1; }); body = state.pieces.filter(function (q, i) { return !lset[i]; }); }
      var att = ok && holds(body, g);
      var attm = gm && okm ? holds(att ? body.concat([g]) : body, gm) : false;
      hover.g = g; hover.ok = ok; hover.gm = gm; hover.okm = okm; hover.att = att; hover.attm = attm;
      var mode = !ok ? 'bad' : att ? 'hold' : 'loose';
      setGhost(gl.ghost, gl.ghostBox, g, mode);
      if (gm) setGhost(gl.ghostM, gl.ghostBoxM, gm, !okm ? 'bad' : attm ? 'hold' : 'loose');
      showFace(T, mode);
      showGhostTag(g, own ? mode : 'buy');
      if (!own) setHint('Buy the ' + kind(g.k).name + ' first.', 'bad');
      else if (!ok) setHint('No room here.', 'bad');
      else if (!att) setHint(body !== state.pieces && holds(state.pieces, g) ? 'Loose here: it holds only to an orange piece, which is loose itself. Lock that one to the plane first.'
        : heightMismatch(g) || 'Loose here: it only touches side by side. Put it on top of or under a piece, or lock it with the next one.', 'warn');
      else if (straddlesEven(g)) setHint('Even width across the centre line: one piece, no mirror twin, half a stud off-centre. An odd width (1, 3, 5) sits centred.', 'warn');
      else if (T.snap) setHint('Holds: placed at the height of the piece beside it. Point further away to build on the plate.', 'good');
      else setHint(state.pieces.length ? 'Holds: studs lock it on.' : 'First piece: build the rest onto it.', 'good');
      return;
    }
    var i = T.idx, p = state.pieces[i];
    if (!p) return;
    hover.pi = i; hover.pm = (tool === 'erase' || tool === 'paint') ? findMirrorIdx(i) : -1;
    var col = tool === 'erase' ? 0xd9291c : tool === 'pick' ? 0x1c6fd0 : (kind(p.k).colorable ? new THREE.Color(colHex(sel.c)).getHex() : 0x888888);
    setBoxHL(gl.boxHL, p, col);
    if (hover.pm >= 0) setBoxHL(gl.boxHL2, state.pieces[hover.pm], col);
    var isLoose = looseList(stats).indexOf(i) >= 0;
    if (tool === 'paint' && !kind(p.k).colorable) setHint('This piece keeps its own colour.');
    else if (isLoose) setHint('This piece is loose: nothing holds it by studs.', 'warn');
    else setHint('');
  }
  // a loose ghost beside a plate whose top is at another height: one plate on top cannot lock both, so say so
  function heightMismatch(g) {
    var top = g.y + g.sy, ps = state.pieces;
    for (var i = 0; i < ps.length; i++) {
      var q = ps[i]; if (!q || PLATEK.indexOf(q.k) < 0) continue;
      if (q.y >= top || g.y >= q.y + q.sy) continue;   // no side contact at all
      var tx = (q.x + q.sx === g.x || g.x + g.sx === q.x) && q.z < g.z + g.sz && g.z < q.z + q.sz;
      var tz = (q.z + q.sz === g.z || g.z + g.sz === q.z) && q.x < g.x + g.sx && g.x < q.x + q.sx;
      if (!tx && !tz) continue;
      var dt = (q.y + q.sy) - top;
      if (!dt) continue;
      var n = Math.abs(dt);
      return 'Loose here: the plate next to it is ' + n + (n === 1 ? ' layer ' : ' layers ') + (dt > 0 ? 'higher' : 'lower') + ' on top, so one plate across the seam cannot lock both.' +
        (q.sy > 1 ? ' Old thick plates: try "Slim old plates".' : ' Put it at the same height.');
    }
    return '';
  }
  function setBoxHL(b, p, col) {
    b.visible = true;
    b.position.set(p.x - .03, vy(p.y) - .03, p.z - .03);
    b.scale.set(p.sx + .06, vy(p.sy) + .06, p.sz + .06);
    b.userData.fill.material.color.setHex(col);
    b.userData.line.material.color.setHex(col);
  }
  var GHOST_COL = { hold: [0xffffff, 0x1c6fd0], loose: [0xff8a00, 0xf07800], bad: [0xd9291c, 0xd9291c] };
  function setGhost(group, box, p, mode) {
    var ok = mode !== 'bad';
    var key = [p.k, p.sx, p.sy, p.sz, p.r, p.u, p.c, ok ? 1 : 0].join(',');
    var obj = gl.ghostCache[key];
    if (!obj) {
      try { obj = R.makePiece(p, { ghost: true, bad: !ok }); } catch (e) { obj = null; }
      if (!obj) obj = new THREE.Mesh(new THREE.BoxGeometry(p.sx, vy(p.sy), p.sz).translate(p.sx / 2, vy(p.sy) / 2, p.sz / 2), basicMat(ok ? 0xffffff : 0xd9291c, 0.5));
      gl.ghostCache[key] = obj;
    }
    if (group.children[0] !== obj) { while (group.children.length) group.remove(group.children[0]); group.add(obj); }
    group.position.set(p.x, vy(p.y), p.z);
    group.visible = true;
    box.visible = true;
    box.position.set(p.x - .02, vy(p.y) - .02, p.z - .02);
    box.scale.set(p.sx + .04, vy(p.sy) + .04, p.sz + .04);
    var gc = GHOST_COL[mode] || GHOST_COL.hold;
    box.userData.fill.material.color.setHex(gc[0]);
    box.userData.fill.material.opacity = mode === 'loose' ? 0.34 : 0.22;
    box.userData.line.material.color.setHex(gc[1]);
  }
  // a short word above the ghost: "Holds" / "Loose here" / "No room" (not colour alone)
  var TAGS = { hold: ['Holds', '#fff', 'rgba(28,111,208,.95)'], loose: ['Loose here', '#fff', 'rgba(222,110,0,.97)'],
               bad: ['No room', '#fff', 'rgba(217,41,28,.95)'], buy: ['Buy first', '#18202e', 'rgba(247,198,20,.97)'] };
  function showGhostTag(p, mode) {
    gl.tags = gl.tags || {};
    Object.keys(gl.tags).forEach(function (k) { gl.tags[k].visible = false; });
    var t = TAGS[mode]; if (!t) return;
    var sp = gl.tags[mode];
    if (!sp) { sp = gl.tags[mode] = label(t[0], { h: 1.05, color: t[1], bg: t[2] }); sp.renderOrder = 40; gl.hl.add(sp); }
    if (!sp.userData.base) sp.userData.base = [sp.scale.x, sp.scale.y];
    var f = clamp(cam.dist / 45, 1, 2.2);   // keep the word readable when the camera is far away
    sp.scale.set(sp.userData.base[0] * f, sp.userData.base[1] * f, 1);
    sp.position.set(p.x + p.sx / 2, vy(p.y + p.sy) + 0.5 + 0.45 * f, p.z + p.sz / 2);
    sp.visible = true;
  }
  function showFace(T, mode) {
    var ok = mode !== 'bad';
    var f = gl.faceHL;
    f.visible = true;
    var a = T.n[0] ? 0 : T.n[1] ? 1 : 2, c;
    if (T.type === 'piece') {
      var tc = T.cell || [T.adj[0] - T.n[0], T.adj[1] - T.n[1], T.adj[2] - T.n[2]];   // during a dragged row only adj is known
      c = [tc[0] + .5, vy(tc[1] + .5), tc[2] + .5];
      c[a] = (a === 1 ? vy(tc[1] + (T.n[1] > 0 ? 1 : 0)) : tc[a] + (T.n[a] > 0 ? 1 : 0)) + T.n[a] * 0.02;
    } else c = [T.adj[0] + .5, vy(T.adj[1]) + 0.02, T.adj[2] + .5];
    f.position.set(c[0], c[1], c[2]);
    f.scale.set(1, a === 1 ? 1 : LY, 1);   // a side face of a cell is one layer tall
    f.rotation.set(0, 0, 0);
    if (a === 0) f.rotation.y = Math.PI / 2; else if (a === 1) f.rotation.x = -Math.PI / 2;
    f.userData.quad.material.color.setHex(!ok ? 0xffb0a8 : mode === 'loose' ? 0xffd29a : 0xffffff);
    f.userData.line.material.color.setHex(!ok ? 0xd9291c : mode === 'loose' ? 0xf07800 : 0x1c6fd0);
  }

  var hintBase = '';
  function setHint(extra, cls) {
    if (!el.hint) return;
    el.hint.textContent = extra || hintBase;
    var c = extra ? (cls || 'bad') : '';
    ['bad', 'warn', 'good'].forEach(function (k) { el.hint.classList.toggle(k, c === k); });
  }
  function updateHintBase() {
    var touch = pointer.type === 'touch' || isNarrow();
    var t = sel.tool;
    if (touch) {
      hintBase = t === 'place' ? (view.paintTouch ? 'Tap or drag to place. Two fingers turn the view.' : 'Tap to place. Drag to turn the view.')
        : t === 'erase' ? 'Tap a piece to erase it.' : t === 'pick' ? 'Tap a piece to copy it.' : 'Tap a piece to colour it.';
    } else {
      hintBase = t === 'place' ? 'Click a face to place. Drag for a row. Right-drag turns the view.'
        : t === 'erase' ? 'Click a piece to erase it. Drag to erase more.' : t === 'pick' ? 'Click a piece to copy it.' : 'Click a piece to colour it.';
    }
    setHint();
  }
  function isNarrow() { try { return window.matchMedia('(max-width:900px)').matches; } catch (e) { return false; } }

  // ---------------------------------------------------------------- applying edits
  function placePiece(g, st) {
    if (!isOwned(g.k)) { st.blocked = 'own'; return false; }
    if (!C.canPlace(state.pieces, g)) { st.blocked = st.blocked || 'spot'; return false; }
    state.pieces.push(clone(g)); st.changed++;
    var m = mirrorOf(g);
    if (m && C.canPlace(state.pieces, m)) { state.pieces.push(m); st.changed++; }
    buildVer++;
    return true;
  }
  function eraseIdx(i, st) {
    if (i < 0 || !state.pieces[i]) return;
    var j = findMirrorIdx(i);
    var rm = [i]; if (j >= 0) rm.push(j);
    rm.sort(function (a, b) { return b - a; }).forEach(function (k) { state.pieces.splice(k, 1); });
    st.changed += rm.length; buildVer++;
  }
  function paintIdx(i, st) {
    var p = state.pieces[i]; if (!p) return;
    if (!kind(p.k).colorable) { st.blocked = 'paint'; return; }
    var j = findMirrorIdx(i);
    [i, j].forEach(function (k) {
      if (k < 0) return;
      var q = state.pieces[k];
      if (kind(q.k).colorable && q.c !== sel.c) { q.c = sel.c; st.changed++; buildVer++; }
    });
  }
  function pickFrom(p) {
    var K = kind(p.k);
    sel.k = p.k;
    var n = rotN(K), r = n ? (((p.r | 0) % n) + n) % n : 0;
    var base = orientK(K, [p.sx, p.sy, p.sz], r);
    var idx = -1;
    K.sizes.forEach(function (s, i) { if (s[0] === base[0] && s[1] === base[1] && s[2] === base[2]) idx = i; });
    if (idx < 0) K.sizes.forEach(function (s, i) { if (s[0] === p.sx && s[1] === p.sy && s[2] === p.sz) idx = i; });
    if (idx >= 0) sel.sizeIdx[p.k] = idx;
    sel.r = r;
    if (K.flip) sel.u = p.u ? 1 : 0;
    showTab(K.group);
    if (K.colorable) sel.c = p.c;
    setTool('place');
    renderSelection(); markPalette(); refreshAllPaletteIcons();
    setStatus('Copied: ' + K.name + '.');
  }

  // one action at a point (tap or click without drag), its own undo step
  function applyOnce(tool, T) {
    if (!T) return;
    var st = { changed: 0, blocked: null }, before = snapshot();
    if (tool === 'place') { placePiece(ghostFor(T), st); if (st.changed) refitIfOff(state.pieces.slice(before.length)); }
    else if (tool === 'erase' && T.type === 'piece') eraseIdx(T.idx, st);
    else if (tool === 'paint' && T.type === 'piece') paintIdx(T.idx, st);
    else if (tool === 'pick' && T.type === 'piece') { pickFrom(state.pieces[T.idx]); snd('click'); return; }
    if (st.changed) snd(tool === 'erase' ? 'erase' : tool === 'paint' ? 'click' : 'place');
    if (commit(before)) buildChanged();
    reportBlocked(st);
  }
  function reportBlocked(st) {
    if (st.changed || !st.blocked) return;
    snd('error');
    if (st.blocked === 'own') setStatus('Buy the ' + kind(sel.k).name + ' in the engine shop first.', true);
    else if (st.blocked === 'spot') setStatus('No room there.', true);
    else if (st.blocked === 'paint') setStatus('That piece keeps its own colour.', true);
  }

  // ---------------------------------------------------------------- strokes (drag to place a row / erase / colour)
  function startStroke(tool, T, e) {
    gesture = { kind: 'stroke', type: tool, id: e.pointerId, before: snapshot(), changed: 0, blocked: null, lastT: T, lastXY: [e.clientX, e.clientY], x0: e.clientX, y0: e.clientY };
    if (tool === 'place') {
      var a = T.n[0] ? 0 : T.n[1] ? 1 : 2;
      gesture.axis = a;
      gesture.planeC = T.type === 'piece' ? T.cell[a] + (T.n[a] > 0 ? 1 : 0) : T.adj[a];
      gesture.lastCell = T.adj.slice();
      gesture.py = T.py;
      placePiece(ghostFor(T), gesture);
    } else if (tool === 'erase') eraseIdx(T.idx, gesture);
    else if (tool === 'paint') paintIdx(T.idx, gesture);
    if (gesture.changed) { buildChangedLive(); strokeSound(tool); }
    dirty.hover = true; schedule();
  }
  function strokeMove(e) {
    var s = gesture;
    if (s.type === 'place') {
      var gr = gridRay(rayAt(e.clientX, e.clientY));
      var a = s.axis, o = gr.o, d = gr.d;
      if (Math.abs(d[a]) < 1e-6) return;
      var t = (s.planeC - o[a]) / d[a];
      if (t <= 0) return;
      var G = [GX, GY, GZ], cell = s.lastCell.slice();
      for (var b = 0; b < 3; b++) if (b !== a) cell[b] = clamp(Math.floor(o[b] + d[b] * t), 0, G[b] - 1);
      var b1 = a === 0 ? 1 : 0, b2 = a === 2 ? 1 : 2;
      if (cell[b1] === s.lastCell[b1] && cell[b2] === s.lastCell[b2]) return;
      var line = lineCells([s.lastCell[b1], s.lastCell[b2]], [cell[b1], cell[b2]]);
      var n0 = s.changed;
      for (var i = 1; i < line.length; i++) {
        var c = s.lastCell.slice(); c[b1] = line[i][0]; c[b2] = line[i][1];
        s.lastT = { type: s.lastT.type, n: s.lastT.n, adj: c, cell: null, idx: -1, py: s.py };
        placePiece(ghostFor(s.lastT), s);
      }
      s.lastCell = cell;
      if (s.changed !== n0) { buildChangedLive(); strokeSound('place'); }
      dirty.hover = true; schedule();
      return;
    }
    // erase / colour: sample the pointer path every few pixels
    var lx = s.lastXY[0], ly = s.lastXY[1], dx = e.clientX - lx, dy = e.clientY - ly;
    var steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 5));
    var n1 = s.changed;
    for (var k = 1; k <= steps; k++) {
      var T = targetAt(lx + dx * k / steps, ly + dy * k / steps, s.type);
      if (!T || T.type !== 'piece') continue;
      if (s.type === 'erase') eraseIdx(T.idx, s); else paintIdx(T.idx, s);
    }
    s.lastXY = [e.clientX, e.clientY];
    if (s.changed !== n1) { buildChangedLive(); strokeSound(s.type); }
    dirty.hover = true; schedule();
  }
  function endStroke(cancel) {
    var s = gesture; if (!s || s.kind !== 'stroke') return;
    gesture = null;
    if (cancel) { state.pieces = s.before; buildChangedLive(); dirty.hover = true; schedule(); return; }
    if (commit(s.before)) { buildChanged(); if (s.type === 'place') refitIfOff(state.pieces.slice(s.before.length)); }
    reportBlocked(s);
    dirty.hover = true; schedule();
  }
  function strokeSound(tool) { snd(tool === 'erase' ? 'erase' : tool === 'paint' ? 'click' : 'place', 45); }
  function lineCells(a, b) {
    var out = [], x = a[0], y = a[1], dx = Math.abs(b[0] - a[0]), dy = -Math.abs(b[1] - a[1]);
    var sx = a[0] < b[0] ? 1 : -1, sy = a[1] < b[1] ? 1 : -1, err = dx + dy;
    for (var n = 0; n < 400; n++) {
      out.push([x, y]);
      if (x === b[0] && y === b[1]) break;
      var e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
    return out;
  }

  // ---------------------------------------------------------------- pointer input
  function orbitBy(dx, dy) {
    viewUserMoved();
    cam.yaw += dx * 0.008;
    cam.pitch = clamp(cam.pitch + dy * 0.008, -0.25, 1.5605);
    dirty.render = true; schedule();
  }
  function zoomBy(f) {
    viewUserMoved();
    cam.dist = clamp(cam.dist * f, 6, 180);
    dirty.render = true; dirty.hover = true; schedule();
  }
  function panBy(dx, dy) {
    viewUserMoved();
    var B = camBasis(cam.yaw, cam.pitch), k = cam.dist * 0.0016;
    cam.tx += (-B.r.x * dx + B.u.x * dy) * k;
    cam.ty = clamp(cam.ty + (-B.r.y * dx + B.u.y * dy) * k, -5, GY * LY + 5);
    cam.tz += (-B.r.z * dx + B.u.z * dy) * k;
    cam.tx = clamp(cam.tx, -10, GX + 10); cam.tz = clamp(cam.tz, -10, GZ + 10);
    dirty.render = true; schedule();
  }
  function setPointer(e) {
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.inside = true;
    if (pointer.type !== e.pointerType) { pointer.type = e.pointerType; updateHintBase(); }
  }
  function capture(e) { try { el.view3d.setPointerCapture(e.pointerId); } catch (er) {} }
  function touchCount() { return Object.keys(touches).length; }

  function onDown(e) {
    if (!gl) return;
    setPointer(e);
    if (e.pointerType === 'touch') { onTouchDown(e); return; }
    if (gesture) return;
    e.preventDefault();
    try { el.view3d.focus({ preventScroll: true }); } catch (er) {}
    if (e.button === 2) { gesture = { kind: 'rclick', id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY }; capture(e); return; }
    if (e.button === 1) { gesture = { kind: 'pan', id: e.pointerId, lx: e.clientX, ly: e.clientY }; capture(e); el.view3d.classList.add('orbiting'); return; }
    if (e.button !== 0) return;
    if (e.altKey) { startOrbit(e); return; }
    var tool = sel.tool, T = targetAt(e.clientX, e.clientY, tool);
    if (!T || (tool !== 'place' && T.type !== 'piece')) { startOrbit(e); return; }   // empty space: drag turns the view
    capture(e);
    if (tool === 'pick') { pickFrom(state.pieces[T.idx]); gesture = { kind: 'done', id: e.pointerId }; return; }
    startStroke(tool, T, e);
  }
  function startOrbit(e) {
    gesture = { kind: 'orbit', id: e.pointerId, lx: e.clientX, ly: e.clientY };
    capture(e); el.view3d.classList.add('orbiting');
    hideHover();
  }
  function onMove(e) {
    if (!gl) return;
    if (e.pointerType === 'touch') { onTouchMove(e); return; }
    setPointer(e);
    var g = gesture;
    if (g && g.id === e.pointerId) {
      if (g.kind === 'rclick') {
        if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 4) { g.kind = 'orbit'; el.view3d.classList.add('orbiting'); hideHover(); orbitBy(e.clientX - g.lx, e.clientY - g.ly); }
        g.lx = e.clientX; g.ly = e.clientY; return;
      }
      if (g.kind === 'orbit') { orbitBy(e.clientX - g.lx, e.clientY - g.ly); g.lx = e.clientX; g.ly = e.clientY; return; }
      if (g.kind === 'pan') { panBy(e.clientX - g.lx, e.clientY - g.ly); g.lx = e.clientX; g.ly = e.clientY; return; }
      if (g.kind === 'stroke') { strokeMove(e); return; }
      return;
    }
    if (!g) { dirty.hover = true; schedule(); }
  }
  function onUp(e) {
    if (!gl) return;
    if (e.pointerType === 'touch') { onTouchUp(e, false); return; }
    var g = gesture;
    if (!g || g.id !== e.pointerId) return;
    if (g.kind === 'stroke') { endStroke(false); return; }
    gesture = null;
    el.view3d.classList.remove('orbiting');
    if (g.kind === 'rclick') {   // right-click without drag: erase the piece under the pointer
      var T = targetAt(e.clientX, e.clientY, 'erase');
      if (T && T.type === 'piece') applyOnce('erase', T);
    }
    dirty.hover = true; schedule();
  }
  function onCancel(e) {
    if (e.pointerType === 'touch') { onTouchUp(e, true); return; }
    var g = gesture;
    if (!g || g.id !== e.pointerId) return;
    if (g.kind === 'stroke') endStroke(false);
    gesture = null; el.view3d.classList.remove('orbiting');
  }
  function onLeave(e) {
    if (e.pointerType === 'mouse' && !gesture) { pointer.inside = false; hideHover(); }
  }
  function onWheel(e) {
    if (!gl) return;
    e.preventDefault();
    var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    zoomBy(Math.exp(clamp(dy, -300, 300) * 0.0012));
  }

  // touch: one finger taps (or paints when "Paint" is on, otherwise turns the view), two fingers turn and zoom
  function onTouchDown(e) {
    e.preventDefault();
    touches[e.pointerId] = { x: e.clientX, y: e.clientY };
    capture(e);
    var n = touchCount();
    if (n === 1) {
      if (gesture) return;
      var tool = sel.tool, T = targetAt(e.clientX, e.clientY, tool);
      var usable = T && (tool === 'place' || T.type === 'piece');
      if (view.paintTouch && usable && tool !== 'pick') { startStroke(tool, T, e); return; }
      gesture = { kind: 'pending', id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, T: usable ? T : null, tool: tool };
      dirty.hover = true; schedule();
    } else if (n === 2) {
      if (gesture && gesture.kind === 'stroke') endStroke(true);   // second finger: undo what the first finger just did
      var ids = Object.keys(touches), a = touches[ids[0]], b = touches[ids[1]];
      gesture = { kind: 'two', mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
      hideHover();
    }
  }
  function onTouchMove(e) {
    var tp = touches[e.pointerId]; if (!tp) return;
    tp.x = e.clientX; tp.y = e.clientY;
    var g = gesture; if (!g) return;
    if (g.kind === 'two') {
      var ids = Object.keys(touches); if (ids.length < 2) return;
      var a = touches[ids[0]], b = touches[ids[1]];
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      orbitBy(mx - g.mx, my - g.my);
      if (Math.abs(d / g.d - 1) > 0.002) zoomBy(g.d / d);
      g.mx = mx; g.my = my; g.d = d;
      return;
    }
    if (g.id !== e.pointerId) return;
    setPointer(e);
    if (g.kind === 'pending') {
      if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 9) { g.kind = 'orbit'; hideHover(); }
      else return;
    }
    if (g.kind === 'orbit') { orbitBy(e.clientX - g.lx, e.clientY - g.ly); g.lx = e.clientX; g.ly = e.clientY; return; }
    if (g.kind === 'stroke') strokeMove(e);
  }
  function onTouchUp(e, cancel) {
    delete touches[e.pointerId];
    var g = gesture; if (!g) return;
    if (g.kind === 'two') { if (!touchCount()) { gesture = null; dirty.hover = true; schedule(); } else gesture = { kind: 'ignore' }; return; }
    if (g.kind === 'ignore') { if (!touchCount()) gesture = null; return; }
    if (g.id !== e.pointerId) return;
    if (g.kind === 'stroke') { endStroke(cancel); return; }
    gesture = null;
    if (g.kind === 'pending' && !cancel && g.T) {
      if (g.tool === 'pick') pickFrom(state.pieces[g.T.idx]);
      else applyOnce(g.tool, g.T);
    }
    pointer.inside = true; dirty.hover = true; schedule();
  }

  // ---------------------------------------------------------------- analyze + stats panel
  function runAnalyze() {
    try { stats = C.analyze(state.pieces, state); } catch (e) { stats = null; if (window.console) console.error(e); }
    dbg.analyzes++;
    renderStats();
  }
  function unownedPlaced() {
    for (var i = 0; i < state.pieces.length; i++) if (!isOwned(state.pieces[i].k)) return state.pieces[i].k;
    return null;
  }
  function renderStats() {
    var s = stats, dl = el.stats; dl.textContent = '';
    function row(label, val, cls) { dl.appendChild(mk('dt', cls, label)); dl.appendChild(mk('dd', cls, val)); }
    if (!s) { row('Stats', 'not ready'); el.launch.disabled = true; el.spanVal.textContent = '-'; setWhy('Stats are not ready.'); return; }
    var loose = looseList(s);
    el.spanVal.textContent = s.span > 0 ? fmt(s.span, 1) + ' m' : 'no wing';
    var run = s.burnTime > 0 ? fmt(s.burnTime, 1) + ' s' : (s.thrust > 0 ? 'short burst' : 'no engine');
    row('Pieces', String(s.n));
    row('Loose pieces', loose.length ? String(loose.length) : 'none', loose.length ? 'bad' : 'good');
    row('Weight', fmt(s.mass, 1) + ' kg');
    row('Wing area', fmt(s.wingArea, 2) + ' m²');
    row('Wing shape', s.aspect > 0 ? fmt(s.aspect, 1) + (s.aspect >= 6 ? ' long' : s.aspect >= 3 ? ' medium' : ' stubby') : '-');
    row('Thrust', fmt(s.thrust, 0) + ' N');
    row('Engine run', run);
    row('Air drag', fmt(s.cda, 2));
    row('Launch speed', fmt(s.launchSpeed, 1) + ' m/s');

    el.ctrls.textContent = '';
    [['hasElevator', 'Elevator'], ['hasAileron', 'Ailerons'], ['hasRudder', 'Rudder']].forEach(function (c) {
      var on = !!s[c[0]];
      var sp = mk('span', on ? 'yes' : '', (on ? '✓ ' : '✗ ') + c[1]);
      sp.title = on ? c[1] + ': yes' : c[1] + ': none';
      el.ctrls.appendChild(sp);
    });

    var bal = el.balMark.parentNode;
    var ws = s.warnings || [], tailW = false, noseW = false;
    ws.forEach(function (w) { if (/tail-heavy/i.test(w)) tailW = true; if (/nose-heavy/i.test(w)) noseW = true; });
    if (s.margin == null || !isFinite(s.margin)) {
      bal.classList.add('none');
      el.balNow.textContent = s.n ? 'No wing: no lift centre yet.' : '';
      el.balNow.style.color = 'var(--muted)';
    } else {
      bal.classList.remove('none');
      var pct = clamp((s.margin + 3) / 9 * 100, 2, 98);
      if (s.margin < 0) tailW = true;
      if (tailW) pct = Math.min(pct, 28); else if (noseW) pct = Math.max(pct, 75); else pct = clamp(pct, 34, 69);
      el.balMark.style.left = pct + '%';
      var txt, col;
      if (tailW) { txt = 'Tail-heavy: it will flip. Move the wing back or add weight at the nose.'; col = 'var(--red)'; }
      else if (noseW) { txt = 'Nose-heavy: it will dive. Move the wing forward.'; col = '#b86e00'; }
      else { txt = 'Balanced front to back.'; col = 'var(--green)'; }
      el.balNow.textContent = txt; el.balNow.style.color = col;
    }
    var sb = s.sideBalance, side = el.sideMark.parentNode;
    if (!s.n || sb == null || !isFinite(sb)) { side.classList.add('none'); el.sideNow.textContent = ''; }
    else {
      side.classList.remove('none');
      el.sideMark.style.left = clamp(50 + sb / 2 * 40, 2, 98) + '%';
      if (Math.abs(sb) < 0.25) { el.sideNow.textContent = 'Even left to right.'; el.sideNow.style.color = 'var(--green)'; }
      else { el.sideNow.textContent = (sb < 0 ? 'Left' : 'Right') + ' side is heavier: it will roll.'; el.sideNow.style.color = '#b86e00'; }
    }

    var warn = ws.slice();
    var looseMsg = loose.length + (loose.length === 1 ? ' piece is' : ' pieces are') + ' loose (orange). Bricks hold only through studs: put a brick or plate above or below the joint.';
    if (loose.length && !ws.some(function (w) { return /loose/i.test(w); })) warn.unshift(looseMsg);
    var bad = unownedPlaced();
    if (bad) warn.unshift('Buy the ' + kind(bad).name + ' before you launch, or erase it.');
    el.warn.textContent = '';
    if (!warn.length) el.warn.appendChild(mk('li', 'ok', 'Ready to fly.'));
    warn.forEach(function (w) { el.warn.appendChild(mk('li', /loose/i.test(w) ? 'loose' : null, w)); });
    var nOld = legacyPlates().length;
    if (nOld) {
      var li = mk('li', 'oldplates', nOld + (nOld === 1 ? ' old thick plate' : ' old thick plates') + ' (from an earlier version) sit 2 layers taller than new thin plates, so thin plates beside them cannot be locked. ');
      var ob = btn('slimOld', 'btn sm', 'Slim old plates');
      ob.title = 'Make every old thick plate thin, keeping as many joints as possible (one undo step)';
      ob.addEventListener('click', slimOldPlates);
      li.appendChild(ob);
      el.warn.insertBefore(li, el.warn.firstChild);
    }
    var ch = activeChallenge(), chk = checkChallenge(ch);
    el.launch.disabled = !s.canFly || !!bad || !gl || loose.length > 0 || !chk.ok;
    var why = '';
    if (!gl) why = '3D is off.';
    else if (!s.n) why = 'Build a plane first.';
    else if (bad) why = 'Buy the ' + kind(bad).name + ' first.';
    else if (loose.length) why = loose.length + (loose.length === 1 ? ' loose piece' : ' loose pieces');
    else if (!s.canFly) why = 'See the warnings.';
    else if (!chk.ok) why = chk.reasons[0] || 'Does not fit the challenge.';
    setWhy(why);
    if (el.launchLt) el.launchLt.textContent = ch ? 'Launch challenge' : 'Launch';
    el.launch.title = el.launch.disabled ? 'Cannot launch: ' + (s.canFly && !bad && !loose.length && !chk.ok ? chk.reasons.join(' ') : why)
      : ch ? 'Fly the challenge: ' + ch.name : 'Launch your plane';
    renderMode();
    if (el.chPanel && !el.chPanel.hidden) renderChDetail();
    guideTick();
  }
  function setWhy(t) {
    if (!el.launchWhy) return;
    el.launchWhy.textContent = t || '';
    el.launchWhy.hidden = !t;
  }

  // ---------------------------------------------------------------- tools + selection
  function setTool(t) {
    sel.tool = t;
    TOOLS.forEach(function (T) {
      var b = $('tool-' + T.id);
      b.setAttribute('aria-pressed', String(T.id === t));
      b.classList.toggle('on', T.id === t);
    });
    el.view3d.className = 'view3d t-' + t;
    updateHintBase();
    dirty.hover = true; schedule();
  }
  function selectKind(k) {
    sel.rk[sel.k] = sel.r; sel.uk[sel.k] = sel.u;   // each kind keeps its own turn and flip
    sel.k = k; sel.r = sel.rk[k] || 0; sel.u = sel.uk[k] || 0;
    showTab(kind(k).group);
    if (sel.tool !== 'place') setTool('place');
    renderSelection(); markPalette();
    if (!isOwned(k)) setStatus(kind(k).name + ' is locked. Buy it to place it.', true);
    dirty.hover = true; schedule();
  }
  function setSize(i) { sel.sizeIdx[sel.k] = i; renderSelection(); refreshPaletteIcon(sel.k); dirty.hover = true; schedule(); }
  function stepSize(d) {
    var K = kind(sel.k), n = K.sizes.length; if (n < 2) { setStatus(K.name + ' has one size.'); return; }
    baseSize();
    setSize((sel.sizeIdx[sel.k] + d + n) % n);
    setStatus('Size ' + sizeLabel(curSize()) + '.');
  }
  function setRot(r) { var n = rotN(kind(sel.k)) || 4; sel.r = ((r % n) + n) % n; renderSelection(); refreshPaletteIcon(sel.k); dirty.hover = true; schedule(); }
  function rotate(d) {
    var K = kind(sel.k);
    if (rotN(K)) { setRot(curRot() + d); setStatus(turnLong(K, sel.r) + '.'); }
    else setStatus(K.name + ' does not turn.');
  }
  function flip() {
    var K = kind(sel.k);
    if (!K.flip) { setStatus(K.name + ' does not flip.'); return; }
    sel.u = sel.u ? 0 : 1;
    renderSelection(); refreshPaletteIcon(sel.k);
    setStatus(sel.u ? 'Upside down.' : 'Right way up.');
    dirty.hover = true; schedule();
  }
  function setColor(i) {
    sel.c = (i + C.COLORS.length) % C.COLORS.length;
    renderSelection(); refreshAllPaletteIcons();
    if (!kind(sel.k).colorable && sel.tool === 'place') setStatus(kind(sel.k).name + ' keeps its own colour.');
    dirty.hover = true; schedule();
  }
  function setMirror(on) {
    state.mirror = !!on;
    el.mirror.setAttribute('aria-pressed', String(state.mirror));
    el.mirrorTxt.textContent = state.mirror ? 'on' : 'off';
    saveSoon();
    dirty.guides = dirty.hover = true; schedule();
  }
  function setLayer(v) {
    view.layer = clamp(v | 0, 0, GY - 1);
    el.layer.value = String(view.layer);
    el.layerTxt.textContent = levelText(view.layer);
    el.layerTxt.title = fmt(view.layer * CELL * LY, 2) + ' m above the plate';
    el.layer.setAttribute('aria-valuetext', levelText(view.layer));
    el.layerBox.classList.toggle('up', view.layer > 0);
    dirty.guides = dirty.hover = true; schedule();
  }
  // one step of the build height / "Move all" up-down: one layer (a plate), or one brick with the brick step on;
  // brick steps land on whole-brick levels
  function stepLayers() { return view.brickStep && BS > 1 ? BS : 1; }
  function layerStep(dir) {
    var n = stepLayers();
    if (n === 1) { setLayer(view.layer + dir); return; }
    setLayer(dir > 0 ? (Math.floor(view.layer / n) + 1) * n : (Math.ceil(view.layer / n) - 1) * n);
  }
  function setBrickStep(on) {
    view.brickStep = !!on && BS > 1;
    if (!el.layerStep) return;
    el.layerStep.setAttribute('aria-pressed', String(view.brickStep));
    el.layerStep.textContent = view.brickStep ? 'Step: brick' : 'Step: plate';
    el.layerStep.title = view.brickStep ? 'Height and Up/Down move a whole brick (3 plates). Click for plate steps.' : 'Height and Up/Down move one plate. Click for brick steps.';
    el.layerStep.hidden = BS <= 1;
  }

  function iconCanvas(w, h) { var cv = document.createElement('canvas'); var d = Math.min(2, window.devicePixelRatio || 1); cv.width = w * d; cv.height = h * d; return cv; }
  function icon(cv, k, size, r, u) {
    var hex = kind(k).colorable ? colHex(sel.c) : colHex(0);
    try { R.drawIcon(cv, k, hex, size, r || 0, u || 0); } catch (e) {}
  }
  // palette: one tab per group (7 groups, 38 kinds), so it stays a short scannable list
  function groupIds(g) { return C.KIND_ORDER.filter(function (k) { return kind(k) && kind(k).group === g; }); }
  function showTab(g) {
    if (!g || !el.palTabs) return;
    view.tab = g;
    var tabs = el.palTabs.children;
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-g') === g;
      tabs[i].setAttribute('aria-selected', String(on));
      tabs[i].tabIndex = on ? 0 : -1;
    }
    var panes = el.palette.querySelectorAll('.tiles');
    for (var j = 0; j < panes.length; j++) panes[j].hidden = panes[j].getAttribute('data-g') !== g;
    if (el.palTitle) el.palTitle.textContent = g;
  }
  function buildPalette() {
    var root = el.palette; root.textContent = '';
    var tabs = el.palTabs; tabs.textContent = '';
    var groups = C.GROUPS.filter(function (g) { return groupIds(g).length; });
    groups.forEach(function (g, gi) {
      var ids = groupIds(g);
      var t = btn('tab-' + gi, 'ptab', g);
      t.setAttribute('role', 'tab'); t.setAttribute('data-g', g);
      t.setAttribute('aria-controls', 'pane-' + gi);
      t.title = g + ' (' + ids.length + ')';
      t.addEventListener('click', function () { showTab(g); });
      t.addEventListener('keydown', function (e) {
        var d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!d) return;
        e.preventDefault(); e.stopPropagation();
        var ng = groups[(gi + d + groups.length) % groups.length]; showTab(ng);
        var nb = tabs.querySelector('[data-g="' + ng + '"]'); if (nb) nb.focus();
      });
      tabs.appendChild(t);
      var grid = mk('div', 'tiles');
      grid.id = 'pane-' + gi; grid.setAttribute('role', 'tabpanel'); grid.setAttribute('data-g', g); grid.setAttribute('aria-label', g);
      ids.forEach(function (k) {
        var K = kind(k);
        var b = btn('kind-' + k, 'tile');
        b.setAttribute('aria-pressed', 'false');
        b.title = K.name + (K.desc ? ': ' + K.desc : '');
        b.appendChild(iconCanvas(48, 26));
        b.appendChild(mk('span', null, K.name));
        if (K.cost > 0) b.appendChild(mk('em', 'price', String(K.cost)));
        b.addEventListener('click', function () { selectKind(k); });
        grid.appendChild(b);
      });
      root.appendChild(grid);
    });
    showTab(view.tab && groups.indexOf(view.tab) >= 0 ? view.tab : (kind(sel.k) ? kind(sel.k).group : groups[0]));
    refreshAllPaletteIcons(); markPalette();
  }
  function refreshPaletteIcon(k) {
    var b = $('kind-' + k); if (!b) return;
    var K = kind(k), cv = b.querySelector('canvas');
    var s = K.sizes[sel.sizeIdx[k] != null ? sel.sizeIdx[k] : defaultSizeIdx(K)];
    var r = k === sel.k ? curRot() : 0;
    icon(cv, k, orientK(K, s, r), r, K.flip && k === sel.k ? sel.u : 0);
  }
  function refreshAllPaletteIcons() { C.KIND_ORDER.forEach(refreshPaletteIcon); }
  function markPalette() {
    C.KIND_ORDER.forEach(function (k) {
      var b = $('kind-' + k); if (!b) return;
      b.setAttribute('aria-pressed', String(k === sel.k));
      var own = isOwned(k);
      b.classList.toggle('locked', !own);
      var pr = b.querySelector('.price'); if (pr) pr.hidden = own;
      b.setAttribute('aria-label', kind(k).name + (own ? '' : ', locked, ' + kind(k).cost + ' coins'));
    });
    if (el.palTabs) {
      var g = kind(sel.k) ? kind(sel.k).group : null, tabs = el.palTabs.children;
      for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('has', tabs[i].getAttribute('data-g') === g);
    }
  }
  function renderSelection() {
    var K = kind(sel.k), s = curSize();
    icon(el.selIcon, sel.k, s, curRot(), curFlip());
    el.selName.textContent = K.name + ' · ' + sizeLabel(baseSize());
    el.selName.title = K.name + ', ' + baseSize()[0] + ' long, ' + baseSize()[2] + ' wide, ' + hLong(baseSize()[1]);
    el.selDesc.textContent = K.desc || '';
    el.selBuy.textContent = '';
    if (!isOwned(sel.k)) el.selBuy.appendChild(buyButton('selbuy-' + sel.k, sel.k));

    el.sizes.textContent = '';
    var many = K.sizes.length > 8;   // many sizes: compact text chips so the picker stays two rows
    el.sizes.classList.toggle('many', many);
    // heights are spelled out ("brick", "plate", "tall ×2") when this kind comes in more than one height
    var mixed = K.sizes.some(function (z) { return z[1] !== K.sizes[0][1]; });
    K.sizes.forEach(function (z, i) {
      var b = btn('size-' + i, 'chipbtn');
      b.setAttribute('aria-pressed', String(i === sel.sizeIdx[sel.k]));
      b.setAttribute('aria-label', 'Size ' + z[0] + ' long, ' + z[2] + ' wide, ' + hLong(z[1]));
      b.title = sizeLabel(z);
      if (!many) { var cv = iconCanvas(34, 20); b.appendChild(cv); icon(cv, sel.k, orient(z, curRot()), curRot(), curFlip()); }
      b.appendChild(mk('span', null, footLabel(z)));
      if (mixed && hWord(z[1])) b.appendChild(mk('small', 'hw', hWord(z[1])));
      b.addEventListener('click', function () { setSize(i); });
      el.sizes.appendChild(b);
    });

    el.turns.textContent = '';
    var nr = rotN(K), cr = curRot();
    el.turns.hidden = !nr;
    el.noTurn.hidden = !!nr;
    for (var r = 0; r < nr; r++) (function (r) {
      var b = btn('turn-' + r, 'chipbtn');
      b.setAttribute('aria-pressed', String(r === cr));
      b.setAttribute('aria-label', turnLong(K, r));
      b.title = turnLong(K, r);
      var cv = iconCanvas(28, 22); b.appendChild(cv);
      icon(cv, sel.k, orient(baseSize(), r), r, curFlip());
      b.appendChild(mk('span', null, turnName(K, r)));
      b.addEventListener('click', function () { setRot(r); });
      el.turns.appendChild(b);
    })(r);
    el.flip.hidden = !K.flip;
    el.flip.setAttribute('aria-pressed', String(!!(K.flip && sel.u)));

    el.colors.classList.toggle('off', !K.colorable);
    C.COLORS.forEach(function (c, i) { var b = $('col-' + i); if (b) b.setAttribute('aria-pressed', String(i === sel.c)); });
    el.colName.textContent = K.colorable ? (C.COLORS[sel.c] || {}).name || '' : '(fixed)';
  }
  function buildColors() {
    el.colors.textContent = '';
    C.COLORS.forEach(function (c, i) {
      var b = btn('col-' + i, 'sw');
      b.style.background = c.hex; b.title = c.name;
      b.setAttribute('aria-label', c.name);
      b.addEventListener('click', function () { setColor(i); });
      el.colors.appendChild(b);
    });
  }
  function buildTools() {
    el.tools.textContent = '';
    TOOLS.forEach(function (T) {
      var b = btn('tool-' + T.id, 'btn tool');
      b.setAttribute('aria-pressed', 'false');
      b.title = T.name + ' (' + T.key + ' or ' + T.n + ')';
      var ic = mk('span', 'ti'); ic.innerHTML = TOOL_SVG[T.id]; ic.setAttribute('aria-hidden', 'true');
      b.setAttribute('aria-label', T.name);
      b.appendChild(ic); b.appendChild(mk('span', 'tl', T.name)); b.appendChild(mk('kbd', null, T.key));
      b.addEventListener('click', function () { setTool(T.id); });
      el.tools.appendChild(b);
    });
  }

  // ---------------------------------------------------------------- shops
  function buyButton(id, k) {
    var K = kind(k), need = K.cost - state.coins;
    var wrap = mk('span', 'buywrap');
    var b = btn(id, 'btn buy sm', 'Buy · ' + K.cost);
    b.disabled = need > 0;
    b.setAttribute('aria-label', 'Buy ' + K.name + ' for ' + K.cost + ' coins');
    b.addEventListener('click', function () { buyEngine(k); });
    wrap.appendChild(b);
    if (need > 0) wrap.appendChild(mk('span', 'need', ' You need ' + need + ' more coins.'));
    return wrap;
  }
  function buyEngine(k) {
    var K = kind(k);
    if (isOwned(k)) return;
    if (state.coins < K.cost) { snd('error'); setStatus('You need ' + (K.cost - state.coins) + ' more coins.', true); return; }
    state.coins -= K.cost; state.owned.push(k);
    snd('buy');
    saveNow();
    setStatus(K.name + ' bought. Place it on your plane.');
    refreshMeta(true);
    buildChangedLive();
  }
  function buyRamp() {
    var next = state.ramp + 1, R0 = C.RAMPS[next];
    if (!R0) return;
    if (state.coins < R0.cost) { snd('error'); setStatus('You need ' + (R0.cost - state.coins) + ' more coins.', true); return; }
    state.coins -= R0.cost; state.ramp = next;
    snd('buy');
    saveNow();
    setStatus('Ramp raised to ' + fmt(R0.h, 0) + ' m.');
    refreshMeta(true);
    dirty.stats = true; schedule();
  }
  function shopRow(cv, name, desc, buyId, cost, onBuy, ownedTxt) {
    var row = mk('div', 'shoprow' + (cv ? '' : ' noic'));
    if (cv) row.appendChild(cv);
    row.appendChild(mk('div', 'nm', name));
    var bt = mk('div', 'bt'), ds = mk('div', 'ds', desc);
    if (ownedTxt) bt.appendChild(mk('span', 'owned', ownedTxt));
    else {
      var need = cost - state.coins;
      var b = btn(buyId, 'btn buy sm', 'Buy · ' + cost);
      b.disabled = need > 0;
      b.setAttribute('aria-label', 'Buy ' + name + ' for ' + cost + ' coins');
      b.addEventListener('click', onBuy);
      bt.appendChild(b);
      if (need > 0) { ds.appendChild(document.createTextNode(desc ? ' ' : '')); ds.appendChild(mk('span', 'need', 'You need ' + need + ' more coins.')); }
    }
    row.appendChild(bt); row.appendChild(ds);
    return row;
  }
  function renderRampShop() {
    var root = el.rampShop; root.textContent = '';
    var bars = mk('div', 'ramps'); bars.setAttribute('aria-hidden', 'true');
    var maxH = C.RAMPS[C.RAMPS.length - 1].h || 1;
    C.RAMPS.forEach(function (r, i) { var b = mk('i', i <= state.ramp ? 'have' : ''); b.style.height = Math.max(12, r.h / maxH * 100) + '%'; bars.appendChild(b); });
    root.appendChild(bars);
    var cur = C.RAMPS[state.ramp] || C.RAMPS[0];
    root.appendChild(mk('p', 'ramptxt', 'Level ' + (state.ramp + 1) + ' of ' + C.RAMPS.length + ': ' + fmt(cur.h, 0) + ' m tall, push ' + fmt(cur.v, 0) + ' m/s.'));
    var nx = C.RAMPS[state.ramp + 1];
    if (!nx) { root.appendChild(mk('p', 'owned', 'Top ramp reached.')); return; }
    root.appendChild(shopRow(null, 'Next: ' + fmt(nx.h, 0) + ' m tall', 'Push ' + fmt(nx.v, 0) + ' m/s.', 'buyRamp', nx.cost, buyRamp, null));
  }
  function renderEngineShop() {
    var root = el.engineShop; root.textContent = '';
    C.KIND_ORDER.filter(function (k) { return kind(k).cost > 0; }).forEach(function (k) {
      var K = kind(k), cv = iconCanvas(46, 28); icon(cv, k, K.sizes[0], 0, 0);
      root.appendChild(shopRow(cv, K.name, K.desc || '', 'buy-' + k, K.cost, function () { buyEngine(k); }, isOwned(k) ? 'Owned' : null));
    });
  }

  // ---------------------------------------------------------------- slots + examples
  // top-down thumbnail, nose to the right, right wing at the bottom
  function thumb(cv, pieces) {
    var ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    if (!pieces || !pieces.length) return;
    var x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    pieces.forEach(function (p) { x0 = Math.min(x0, p.x); z0 = Math.min(z0, p.z); x1 = Math.max(x1, p.x + p.sx); z1 = Math.max(z1, p.z + p.sz); });
    var c = Math.min((cv.width - 6) / (x1 - x0), (cv.height - 6) / (z1 - z0));
    var ox = (cv.width - (x1 - x0) * c) / 2, oy = (cv.height - (z1 - z0) * c) / 2;
    pieces.slice().sort(function (a, b) { return a.y - b.y; }).forEach(function (p) {
      if (!kind(p.k)) return;
      ctx.fillStyle = kind(p.k).colorable ? colHex(p.c) : '#7b8594';
      var seen = {};
      cellsOf(p).forEach(function (q) {
        var key = q.x + ',' + q.z; if (seen[key]) return; seen[key] = 1;
        ctx.fillRect(ox + (q.x - x0) * c, oy + (z1 - q.z - 1) * c, Math.ceil(c), Math.ceil(c));
      });
    });
  }
  var armed = {};
  function armOr(b, armedLabel, normalLabel, action) {
    if (armed[b.id]) {
      clearTimeout(armed[b.id]); delete armed[b.id];
      b.classList.remove('arm'); b.textContent = normalLabel;
      action(); return;
    }
    armed[b.id] = setTimeout(function () { delete armed[b.id]; b.classList.remove('arm'); b.textContent = normalLabel; }, 4000);
    b.classList.add('arm'); b.textContent = armedLabel;
  }
  function renderSlots() {
    var root = el.slots; root.textContent = '';
    for (var i = 0; i < 4; i++) (function (i) {
      var s = state.slots[i];
      var row = mk('div', 'slot');
      var cv = iconCanvas(64, 35); if (!s) cv.className = 'empty';
      row.appendChild(cv);
      var t = mk('div', 'txt', 'Slot ' + (i + 1));
      t.appendChild(mk('small', null, s ? s.pieces.length + ' pieces' : 'Empty'));
      row.appendChild(t);
      if (s) {
        var lb = btn('slotLoad-' + i, 'btn', 'Load');
        lb.addEventListener('click', function () { loadPieces(s.pieces, 'Slot ' + (i + 1) + ' loaded.'); });
        row.appendChild(lb);
      }
      var sb = btn('slotSave-' + i, 'btn', 'Save');
      sb.addEventListener('click', function () {
        if (!state.pieces.length) { setStatus('Nothing to save yet.', true); return; }
        var doSave = function () {
          state.slots[i] = { name: 'Slot ' + (i + 1), pieces: clone(state.pieces) };
          saveNow(); renderSlots(); setStatus('Saved to slot ' + (i + 1) + '.');
          var nb = $('slotSave-' + i); if (nb) nb.focus();
        };
        if (s) armOr(sb, 'Overwrite?', 'Save', doSave); else doSave();
      });
      row.appendChild(sb);
      root.appendChild(row);
      thumb(cv, s && s.pieces);
    })(i);
  }
  function renderExamples() {
    var root = el.examples; root.textContent = '';
    (C.TEMPLATES || []).forEach(function (t, i) {
      var b = btn('example-' + i, 'btn sm', t.name);
      if (t.desc) b.title = t.desc;
      b.addEventListener('click', function () { loadPieces(t.pieces, t.name + ' loaded.'); });
      root.appendChild(b);
    });
  }
  function loadPieces(pieces, msg) {
    edit(function () {
      var out = [];
      (pieces || []).forEach(function (p) { var q = clone(p); if (kind(q.k) && C.canPlace(out, q)) out.push(q); });
      state.pieces = out;
    });
    refitIfOff(state.pieces);
    var nl = 0;
    try { nl = looseList(C.analyze(state.pieces, state)).length; } catch (e) {}
    setStatus(msg + (nl ? ' ' + nl + (nl === 1 ? ' piece is' : ' pieces are') + ' loose: lock them before you launch.' : ''), nl > 0);
  }

  // ---------------------------------------------------------------- shift + clear + reset
  function shift(dx, dy, dz) {
    if (!state.pieces.length) return;
    var ok = state.pieces.every(function (p) {
      return p.x + dx >= 0 && p.y + dy >= 0 && p.z + dz >= 0 && p.x + p.sx + dx <= GX && p.y + p.sy + dy <= GY && p.z + p.sz + dz <= GZ;
    });
    if (!ok) { setStatus('The plane is at the edge.', true); return; }
    edit(function () { state.pieces.forEach(function (p) { p.x += dx; p.y += dy; p.z += dz; }); });
  }
  function clearAll() {
    if (!state.pieces.length) { setStatus('Nothing to clear.'); return; }
    armOr(el.clear, 'Click again to clear', 'Clear all', function () {
      edit(function () { state.pieces = []; });
      setStatus('Cleared. Undo brings it back.');
    });
  }
  function resetAll() {
    armOr(el.resetAll, 'Click again: erase coins, ramps, engines and saves', 'Reset all progress', function () {
      state = C.defaultState();
      ensureWeather();
      undoStack.length = 0; redoStack.length = 0;
      saveNow();
      sel.c = 0;
      setMirror(state.mirror !== false);
      refreshAll();
      setStatus('Progress reset.');
    });
  }

  // ---------------------------------------------------------------- weather forecast (state.weather, rolled by core)
  var SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, parent) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(e);
    return e;
  }
  function windOf(w) {
    var x = w && w.wind ? +w.wind.x || 0 : 0, z = w && w.wind ? +w.wind.z || 0 : 0;
    return { x: x, z: z, v: Math.sqrt(x * x + z * z) };
  }
  function windSpeed(W) { return W.v < 1 ? fmt(W.v, 1) : fmt(W.v, 0); }
  // where the wind comes FROM, relative to the nose. wind.x > 0 blows toward +X (a tailwind), wind.z > 0 pushes toward the right wing
  function windFrom(W) {
    if (W.v < 0.5) return 'calm';
    var a = Math.atan2(-W.z, -W.x) * 180 / Math.PI;   // 0 = from ahead, +90 = from the right
    var names = ['from ahead (headwind)', 'from ahead-right', 'from the right', 'from behind-right', 'from behind (tailwind)', 'from behind-left', 'from the left', 'from ahead-left'];
    var i = Math.round(((a + 360) % 360) / 45) % 8;
    return names[i];
  }
  var WX_ICON = {
    gust: '<path d="M2 6h8a2.5 2.5 0 1 0-2.5-2.5M2 10h11a2.5 2.5 0 1 1-2.5 2.5"/>',
    lift: '<path d="M8 15V5M4.5 8.5L8 5l3.5 3.5"/><path d="M3 4.5a3 2 0 0 1 5-1.5 3 2 0 0 1 5 1.5"/>',
    rain: '<path d="M3.5 8a3.5 3 0 0 1 4-4.5 3.5 3 0 0 1 5.5 2.5 2 2 0 0 1 0 4H4a2 2 0 0 1-.5-2z"/><path d="M5 12.5l-1 2M8.5 12.5l-1 2M12 12.5l-1 2"/>',
    fog: '<path d="M2 5h12M3.5 8h10M2 11h12M4 14h8"/>',
    night: '<path d="M12.5 10.5A5.5 5.5 0 0 1 6 3a5.5 5.5 0 1 0 6.5 7.5z"/>',
    storm: '<path d="M9.5 1.5L4 9h4l-1.5 5.5L12 7H8z"/>',
    calm: '<circle cx="8" cy="8" r="5.5"/><path d="M5.5 8h5"/>'
  };
  function wxChip(id, text, title, cls) {
    var c = mk('span', 'wxchip ' + (cls || id));
    c.title = title || text;
    var ic = mk('span', 'wi'); ic.setAttribute('aria-hidden', 'true');
    ic.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + WX_ICON[id] + '</svg>';
    c.appendChild(ic); c.appendChild(mk('span', null, text));
    return c;
  }
  // top-down card picture: a small plane with its nose up, and the wind arrow across it
  function windPicture(W) {
    var svg = svgEl('svg', { viewBox: '0 0 64 64', width: '64', height: '64', class: 'wxpic', role: 'img',
      'aria-label': W.v < 0.5 ? 'No wind' : 'Wind ' + windSpeed(W) + ' metres per second ' + windFrom(W) });
    svgEl('circle', { cx: 32, cy: 32, r: 30, fill: '#eef4fb', stroke: '#c5d0de', 'stroke-width': 2 }, svg);
    // plane silhouette (nose = up = +X, right wing = right = +Z)
    svgEl('path', { d: 'M32 12c2 0 2.6 3 2.6 6v8l14 6v4l-14-2.5v9l5 3.5v3l-7.6-2-7.6 2v-3l5-3.5v-9L15.4 36v-4l14-6v-8c0-3 .6-6 2.6-6z', fill: '#9aa3ad' }, svg);
    var tx = svgEl('text', { x: 32, y: 9, 'text-anchor': 'middle', 'font-size': 7, 'font-weight': 800, fill: '#d9291c' }, svg); tx.textContent = 'NOSE';
    if (W.v >= 0.5) {
      var dx = W.z / W.v, dy = -W.x / W.v, L = 22;
      var x0 = 32 - dx * L, y0 = 32 - dy * L, x1 = 32 + dx * L, y1 = 32 + dy * L;
      var hx = x1 - dx * 8, hy = y1 - dy * 8, px = -dy * 5.5, py = dx * 5.5;
      svgEl('line', { x1: x0, y1: y0, x2: hx, y2: hy, stroke: '#1c6fd0', 'stroke-width': 4.5, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M' + x1 + ' ' + y1 + 'L' + (hx + px) + ' ' + (hy + py) + 'L' + (hx - px) + ' ' + (hy - py) + 'Z', fill: '#1c6fd0' }, svg);
    }
    return svg;
  }
  function renderForecast() {
    var root = el.forecast; if (!root) return;
    var ch = activeChallenge();
    var w = ch ? challengeWeather(ch) : state.weather;
    root.textContent = '';
    root.classList.toggle('chal', !!ch);
    if (!w || typeof w !== 'object') { root.hidden = true; updateWindArrow(null); return; }
    root.hidden = false;
    var W = windOf(w);
    var head = mk('div', 'fchead');
    head.appendChild(mk('h3', null, ch ? 'Challenge weather' : 'Next flight'));
    var bonus = +w.bonus || 1;
    var bz = mk('span', 'fcbonus' + (ch ? ' fixed' : bonus > 1 ? ' up' : ''), ch ? 'Same every try' : 'Coins ×' + (Math.round(bonus * 100) / 100));
    bz.id = 'fcBonus';
    bz.title = ch ? 'Challenge weather does not change between tries.' : bonus > 1 ? 'This weather pays ' + Math.round((bonus - 1) * 100) + '% more coins.' : 'Normal coins.';
    head.appendChild(bz);
    root.appendChild(head);
    var row = mk('div', 'fcrow');
    row.appendChild(windPicture(W));
    var txt = mk('div', 'fctxt');
    var nm = mk('b', null, w.name || 'Clear'); nm.id = 'fcName';
    txt.appendChild(nm);
    if (w.desc) txt.appendChild(mk('span', 'fcdesc', w.desc));
    var wt = mk('span', 'fcwind', W.v < 0.5 ? 'No wind' : 'Wind ' + windSpeed(W) + ' m/s ' + windFrom(W));
    wt.id = 'fcWind';
    txt.appendChild(wt);
    row.appendChild(txt);
    root.appendChild(row);
    var chips = mk('div', 'fcchips'); chips.id = 'fcChips';
    var g = +w.gust || 0, lf = +w.lift || 0, rn = +w.rain || 0, fg = +w.fog || 0;
    if (w.storm) chips.appendChild(wxChip('storm', 'Storm', 'Storm: strong gusts and lightning'));
    if (g >= 0.5) chips.appendChild(wxChip('gust', g >= 3 ? 'Strong gusts' : 'Gusts', 'Gusts up to about ' + fmt(g, 0) + ' m/s'));
    if (lf > 0.05) chips.appendChild(wxChip('lift', lf > 0.5 ? 'Strong rising air' : 'Rising air', 'Rising air under the clouds: steer for them'));
    if (rn > 0.05) chips.appendChild(wxChip('rain', rn > 0.6 ? 'Heavy rain' : 'Rain', 'Rain: a wet plane is heavier and lifts a little less'));
    if (fg > 0.05) chips.appendChild(wxChip('fog', fg > 0.5 ? 'Thick fog' : 'Fog', 'Fog: you cannot see far'));
    if (w.night) chips.appendChild(wxChip('night', 'Night', 'Night: lamps glow, runway lights show the way'));
    if (!chips.children.length) chips.appendChild(wxChip('calm', 'Calm air', 'No gusts, no rain, no fog'));
    root.appendChild(chips);
    var tips = Array.isArray(w.tips) ? w.tips.filter(function (t) { return typeof t === 'string' && t; }).slice(0, 2) : [];
    if (tips.length) {
      var ul = mk('ul', 'fctips'); ul.id = 'fcTips';
      tips.forEach(function (t) { ul.appendChild(mk('li', null, t)); });
      root.appendChild(ul);
    }
    updateWindArrow(w);
  }
  // optional: the wind as a big flat arrow on the hangar floor, in front of the nose
  function updateWindArrow(w) {
    if (!gl) return;
    if (gl.wind) { gl.guides.remove(gl.wind); disposeTree(gl.wind); gl.wind = null; }
    vlabel('wind', '', null);
    var W = windOf(w);
    if (!w || W.v < 0.5) { dirty.render = true; schedule(); return; }
    var L = clamp(3 + W.v * 0.5, 3.5, 8), sh = new THREE.Shape();
    sh.moveTo(-L / 2, -0.45); sh.lineTo(L / 2 - 1.6, -0.45); sh.lineTo(L / 2 - 1.6, -1.2); sh.lineTo(L / 2, 0);
    sh.lineTo(L / 2 - 1.6, 1.2); sh.lineTo(L / 2 - 1.6, 0.45); sh.lineTo(-L / 2, 0.45); sh.lineTo(-L / 2, -0.45);
    var grp = new THREE.Group();
    var m = new THREE.Mesh(new THREE.ShapeGeometry(sh), basicMat(0x1c6fd0, 0.75, { side: THREE.DoubleSide, noDepthWrite: true }));
    m.rotation.x = -Math.PI / 2;            // shape x -> world x, shape y -> world -z
    var holder = new THREE.Group(); holder.add(m);
    holder.rotation.y = Math.atan2(-W.z, W.x);   // point along the wind (world x,z)
    grp.add(holder);
    grp.position.set(GX + 6, -0.36, 4);
    vlabel('wind', 'Wind ' + windSpeed(W) + ' m/s', [GX + 6, 0.9, 4]);
    gl.wind = grp; gl.guides.add(grp);
    dirty.render = true; schedule();
  }

  // ---------------------------------------------------------------- challenges (BF.core.CHALLENGES, challengeCheck; state.challenge, medals)
  function challenges() { return C && Array.isArray(C.CHALLENGES) ? C.CHALLENGES : []; }
  function challengeById(id) {
    if (!id) return null;
    var L = challenges();
    for (var i = 0; i < L.length; i++) if (L[i] && L[i].id === id) return L[i];
    return null;
  }
  function activeChallenge() { return state && state.challenge ? challengeById(state.challenge) : null; }
  function medalOf(id) { var m = state && state.medals ? state.medals[id] : 0; return clamp(m | 0, 0, 3); }
  function medalTotal() { return challenges().reduce(function (a, c) { return a + medalOf(c.id); }, 0); }
  function isLocked(ch) { return (ch.need | 0) > medalTotal(); }
  var chWeather = {};
  function challengeWeather(ch) {
    if (!ch || !ch.weather) return null;
    if (!chWeather[ch.id]) {
      var w = null;
      try { if (typeof C.makeWeather === 'function') w = ch.seed != null ? C.makeWeather(ch.weather, ch.seed) : C.makeWeather(ch.weather); } catch (e) { w = null; }
      if (!w || typeof w !== 'object') w = (C.WEATHERS || []).filter(function (x) { return x.id === ch.weather; })[0] || { id: ch.weather, name: ch.weather };
      chWeather[ch.id] = w;
    }
    return chWeather[ch.id];
  }
  function checkChallenge(ch) {
    if (!ch || typeof C.challengeCheck !== 'function') return { ok: true, reasons: [] };
    try {
      var r = C.challengeCheck(ch, stats, state);
      if (r && typeof r === 'object') return { ok: !!r.ok, reasons: Array.isArray(r.reasons) ? r.reasons.filter(function (x) { return typeof x === 'string' && x; }) : [] };
    } catch (e) {}
    return { ok: true, reasons: [] };
  }
  var GOAL_TXT = { distance: 'Fly as far as you can.', airtime: 'Stay in the air as long as you can.', altitude: 'Climb as high as you can above the ramp.',
                   landing: 'Land as close as you can to the target line.', speed: 'Reach the highest top speed.' };
  var GOAL_UNIT = { distance: 'm', airtime: 's', altitude: 'm', landing: 'm', speed: 'km/h' };
  var MEDAL_NAMES = ['No medal', 'Bronze', 'Silver', 'Gold'];
  function goalText(ch) {
    if (ch.goal === 'landing' && ch.target) return 'Land as close as you can to the line at ' + fmt(ch.target, 0) + ' m.';
    return GOAL_TXT[ch.goal] || 'Fly!';
  }
  function unitOf(ch) { return ch.unit || GOAL_UNIT[ch.goal] || ''; }
  function valText(ch, v) {
    if (v == null || !isFinite(v)) return '-';
    var d = ch.goal === 'airtime' || (ch.goal === 'landing' && Math.abs(v) < 10) ? 1 : 0;
    return fmt(v, d) + ' ' + unitOf(ch);
  }
  function needText(ch, i) { var v = (ch.medals || [])[i]; return ch.goal === 'landing' ? 'within ' + valText(ch, v) : valText(ch, v); }
  function kindNames(list) { return list.map(function (k) { return kind(k) ? kind(k).name : k; }).join(', '); }
  function limitTexts(ch) {
    var L = ch.limits || {}, out = [];
    if (L.maxPieces) out.push('At most ' + L.maxPieces + ' pieces');
    if (L.maxMass) out.push('Weight at most ' + L.maxMass + ' kg');
    if (L.minSpan) out.push('Wingspan at least ' + L.minSpan + ' m');
    if (L.maxSpan) out.push('Wingspan at most ' + L.maxSpan + ' m');
    if (L.noEngine) out.push('No engines: glide only');
    if (Array.isArray(L.engineOnly) && L.engineOnly.length) out.push('Engines: only ' + kindNames(L.engineOnly) + ' (lent to you here)');
    if (L.needPilot) out.push('A pilot on board');
    if (L.softLanding) out.push('Medals count only after a soft landing');
    if (Array.isArray(L.required) && L.required.length) out.push('Must have: ' + kindNames(L.required));
    if (Array.isArray(L.banned) && L.banned.length) out.push('Not allowed: ' + kindNames(L.banned));
    if (L.assistOff) out.push('Flight assist off');
    return out;
  }
  // kinds lent for the selected challenge (limits.engineOnly) can be placed without buying them
  function lent(k) { var ch = activeChallenge(); var L = ch && ch.limits; return !!(L && Array.isArray(L.engineOnly) && L.engineOnly.indexOf(k) >= 0); }
  function medalIcon(m, extra) { var e = mk('span', 'medal m' + clamp(m | 0, 0, 3) + (extra ? ' ' + extra : '')); e.setAttribute('aria-hidden', 'true'); return e; }
  function rampText(i) { var r = C.RAMPS[i | 0] || C.RAMPS[0]; return 'Level ' + ((i | 0) + 1) + ': ' + fmt(r.h, 0) + ' m tall'; }

  function renderMedalCount() {
    if (!el.medalsBtn) return;
    var L = challenges();
    el.medalsBtn.hidden = !L.length;
    el.medalCount.textContent = medalTotal() + '/' + L.length * 3;
    el.medalsBtn.title = 'Challenges: ' + medalTotal() + ' of ' + L.length * 3 + ' medals won';
  }
  // the side card: free flight or the selected challenge with its live entry check
  function renderMode() {
    var root = el.modeBox; if (!root) return;
    var L = challenges();
    root.hidden = !L.length;
    if (!L.length) return;
    root.textContent = '';
    var ch = activeChallenge();
    root.classList.toggle('on', !!ch);
    var head = mk('div', 'modehead');
    head.appendChild(mk('h3', null, ch ? 'Challenge' : 'Free flight'));
    var ob = btn('modeOpen', 'btn sm', ch ? 'All challenges' : 'Challenges');
    ob.addEventListener('click', function () { openChallenges(); });
    head.appendChild(ob);
    root.appendChild(head);
    if (!ch) {
      root.appendChild(mk('p', 'modetxt', 'Fly as far as you can in the forecast weather. Win medals in challenges: ' + medalTotal() + ' of ' + L.length * 3 + ' so far.'));
      return;
    }
    var nm = mk('div', 'modename');
    nm.appendChild(medalIcon(medalOf(ch.id)));
    nm.appendChild(mk('b', null, ch.name));
    root.appendChild(nm);
    root.appendChild(mk('p', 'modetxt', goalText(ch)));
    root.appendChild(medalRow(ch));
    var chk = checkChallenge(ch);
    root.appendChild(checkBox(chk, 'modeCheck'));
    var fb = btn('modeFree', 'btn sm', 'Back to free flight');
    fb.addEventListener('click', function () { selectChallenge(null); });
    root.appendChild(fb);
  }
  function medalRow(ch) {
    var row = mk('div', 'medalrow'), got = medalOf(ch.id);
    [0, 1, 2].forEach(function (i) {
      var c = mk('span', 'mstep' + (got > i ? ' got' : ''));
      c.appendChild(medalIcon(i + 1, got > i ? '' : 'dim'));
      c.appendChild(mk('span', null, needText(ch, i)));
      var rw = ch.reward && ch.reward[i];
      if (rw) c.title = MEDAL_NAMES[i + 1] + ': ' + needText(ch, i) + ', pays ' + rw + ' coins';
      row.appendChild(c);
    });
    return row;
  }
  function checkBox(chk, id) {
    var b = mk('div', 'chcheck ' + (chk.ok ? 'ok' : 'bad')); b.id = id;
    b.appendChild(mk('b', null, chk.ok ? '✓ Your plane can enter.' : '✗ Your plane cannot enter yet:'));
    if (!chk.ok) {
      var ul = mk('ul');
      chk.reasons.slice(0, 5).forEach(function (r) { ul.appendChild(mk('li', null, r)); });
      b.appendChild(ul);
    }
    return b;
  }
  function selectChallenge(id) {
    var ch = id ? challengeById(id) : null;
    if (ch && isLocked(ch)) {
      snd('error');
      view.chPreview = ch.id; renderChPanel();
      setStatus('Locked: win ' + ((ch.need | 0) - medalTotal()) + ' more ' + ((ch.need | 0) - medalTotal() === 1 ? 'medal' : 'medals') + ' first.', true);
      return;
    }
    state.challenge = ch ? ch.id : null;
    view.chPreview = state.challenge;
    saveNow();
    setStatus(ch ? 'Challenge: ' + ch.name + '. Launch when your plane can enter.' : 'Free flight.');
    renderForecast(); markPalette(); renderSelection();
    buildChangedLive();   // lent engines change the red "buy first" boxes; stats and the launch check refresh
    renderMode(); renderChPanel();
  }
  function openChallenges() {
    if (!el.chPanel) return;
    view.chPreview = state.challenge || view.chPreview || null;
    el.chPanel.hidden = false;
    if (el.medalsBtn) el.medalsBtn.setAttribute('aria-expanded', 'true');
    renderChPanel();
    var cur = el.chList.querySelector('[aria-pressed="true"]') || el.chList.querySelector('button');
    try { if (cur) cur.focus({ preventScroll: false }); } catch (e) {}
  }
  function closeChallenges() {
    if (!el.chPanel || el.chPanel.hidden) return;
    el.chPanel.hidden = true;
    if (el.medalsBtn) el.medalsBtn.setAttribute('aria-expanded', 'false');
    try { (el.medalsBtn || el.launch).focus({ preventScroll: true }); } catch (e) {}
  }
  function renderChPanel() {
    if (!el.chPanel || el.chPanel.hidden) return;
    var L = challenges(), total = medalTotal(), list = el.chList;
    el.chTotal.textContent = total + ' of ' + L.length * 3 + ' medals';
    list.textContent = '';
    var free = btn('ch-free', 'chitem free');
    free.setAttribute('aria-pressed', String(!state.challenge));
    free.appendChild(mk('span', 'chic', '∞'));
    var ft = mk('span', 'chtx'); ft.appendChild(mk('b', null, 'Free flight')); ft.appendChild(mk('small', null, 'As far as you can, forecast weather'));
    free.appendChild(ft);
    free.addEventListener('click', function () { selectChallenge(null); });
    list.appendChild(mk('li')).appendChild(free);
    L.forEach(function (ch) {
      var locked = isLocked(ch), m = medalOf(ch.id);
      var b = btn('ch-' + ch.id, 'chitem' + (locked ? ' locked' : ''));
      b.setAttribute('aria-pressed', String(state.challenge === ch.id));
      if (view.chPreview === ch.id) b.classList.add('peek');
      b.appendChild(locked ? mk('span', 'chic lock', '🔒') : medalIcon(m, 'chic'));
      var tx = mk('span', 'chtx');
      tx.appendChild(mk('b', null, ch.name));
      tx.appendChild(mk('small', null, locked ? 'Needs ' + (ch.need | 0) + ((ch.need | 0) === 1 ? ' medal' : ' medals') + ' (you have ' + total + ')' : (m ? MEDAL_NAMES[m] : 'No medal yet') + ' · ' + (GOAL_UNIT[ch.goal] ? ch.goal : '')));
      b.appendChild(tx);
      b.setAttribute('aria-label', ch.name + (locked ? ', locked, needs ' + (ch.need | 0) + ' medals' : ', ' + MEDAL_NAMES[m]));
      b.addEventListener('click', function () { selectChallenge(ch.id); });
      list.appendChild(mk('li')).appendChild(b);
    });
    renderChDetail();
  }
  function renderChDetail() {
    var root = el.chDetail; root.textContent = '';
    var ch = challengeById(view.chPreview);
    if (!ch) {
      root.appendChild(mk('h3', null, 'Free flight'));
      root.appendChild(mk('p', null, 'Fly as far as you can. The weather changes after every free flight, and distance pays coins for taller ramps and stronger engines.'));
      root.appendChild(mk('p', 'muted', 'Pick a challenge on the left to win medals. Each one fixes the ramp and the weather and may limit what you build.'));
      return;
    }
    var locked = isLocked(ch), m = medalOf(ch.id);
    var h = mk('div', 'chdhead'); h.appendChild(medalIcon(m, 'big')); h.appendChild(mk('h3', null, ch.name)); root.appendChild(h);
    var gt = goalText(ch);
    if (ch.desc) root.appendChild(mk('p', null, ch.desc));
    if (!ch.desc || ch.desc.indexOf(gt.replace(/\.$/, '')) < 0) root.appendChild(mk('p', 'goal', gt));
    root.appendChild(medalRow(ch));
    var best = state.medalBest ? state.medalBest[ch.id] : null;
    if (best != null && isFinite(best)) root.appendChild(mk('p', 'muted', 'Your best: ' + valText(ch, best) + (m ? ' (' + MEDAL_NAMES[m] + ')' : '')));
    var dl = mk('dl', 'chfacts');
    function fact(k, v) { dl.appendChild(mk('dt', null, k)); var dd = mk('dd'); if (typeof v === 'string') dd.textContent = v; else dd.appendChild(v); dl.appendChild(dd); }
    fact('Ramp', rampText(ch.ramp));
    var w = challengeWeather(ch);
    if (w) {
      var wv = mk('span', 'chwx'); wv.appendChild(mk('b', null, w.name || 'Clear'));
      var W = windOf(w); wv.appendChild(document.createTextNode(W.v < 0.5 ? ', no wind' : ', wind ' + windSpeed(W) + ' m/s ' + windFrom(W)));
      fact('Weather', wv);
    }
    var lim = limitTexts(ch);
    if (lim.length) { var ul = mk('ul', 'chlim'); lim.forEach(function (t) { ul.appendChild(mk('li', null, t)); }); fact('Rules', ul); }
    else fact('Rules', 'None: any plane');
    root.appendChild(dl);
    if (locked) {
      var more = (ch.need | 0) - medalTotal();
      root.appendChild(mk('p', 'chlocked', 'Locked: win ' + more + (more === 1 ? ' more medal' : ' more medals') + ' in other challenges to open it.'));
      return;
    }
    root.appendChild(checkBox(checkChallenge(ch), 'chCheck'));
    var row = mk('div', 'chbtns');
    if (state.challenge === ch.id) {
      var go = btn('chGo', 'btn go sm', 'Build and launch');
      go.title = 'Close this list and go to the hangar';
      go.addEventListener('click', closeChallenges);
      row.appendChild(go);
    }
    root.appendChild(row);
  }

  // ---------------------------------------------------------------- old thick plates (v4 saves: plates 3 layers tall)
  function legacyPlates() { var out = []; state.pieces.forEach(function (p, i) { if (p.k === 'plate' && p.sy > 1) out.push(i); }); return out; }
  // each old plate becomes one thin layer inside its old box: per plate the layer that leaves the fewest loose pieces (ties: its top
  // layer when nothing hangs under it, else its bottom layer); a plate still loose may move a few layers further to find a hold, and a
  // piece that sat on a slimmed plate and now floats comes down one or two layers onto it. One undo step.
  function slimOldPlates() {
    var idx = legacyPlates(); if (!idx.length) return;
    var ps = clone(state.pieces), st0 = state;
    function looseOf(list) { try { return C.analyze(list, st0).loose || []; } catch (e) { return null; } }
    function looseN(list) { var l = looseOf(list); return l ? l.length : 1e9; }
    function fits(list, i) { return C.canPlace(list.filter(function (q, j) { return j !== i; }), list[i]); }
    function tryY(i, p, ys, keep) {
      var bY = keep, bN = Infinity;
      if (keep != null) { bN = looseN(ps); }
      ys.forEach(function (y) {
        var t = ps.slice(); t[i] = Object.assign({}, p, { y: y });
        if (y < 0 || y + t[i].sy > GY || !fits(t, i)) return;
        var n = looseN(t); if (n < bN) { bN = n; bY = y; }
      });
      return bY;
    }
    var old = idx.map(function (i) { return clone(ps[i]); });
    idx.forEach(function (i, k) {
      var p = old[k], thin = Object.assign({}, p, { sy: 1 });
      var under = ps.some(function (q, j) { return j !== i && q.y + q.sy === p.y && q.x < p.x + p.sx && p.x < q.x + q.sx && q.z < p.z + p.sz && p.z < q.z + q.sz; });
      var ys = []; for (var y = p.y; y < p.y + p.sy; y++) ys.push(y);
      if (!under) ys.reverse();
      var bY = tryY(i, thin, ys, null);
      ps[i] = Object.assign(thin, { y: bY == null ? (under ? p.y : p.y + p.sy - 1) : bY });
    });
    for (var it = 0; it < 2; it++) {
      var lz = looseOf(ps) || []; if (!lz.length) break;
      idx.forEach(function (i, k) {
        if (lz.indexOf(i) < 0) return;
        var p = old[k], ys = [];
        for (var y = Math.max(0, p.y - 3); y <= p.y + p.sy + 2; y++) ys.push(y);
        ps[i] = Object.assign({}, ps[i], { y: tryY(i, ps[i], ys, ps[i].y) });
        lz = looseOf(ps) || [];
      });
    }
    (looseOf(ps) || []).slice().forEach(function (i) {
      if (idx.indexOf(i) >= 0) return;
      var p = ps[i];
      ps[i] = Object.assign({}, p, { y: tryY(i, p, [p.y - 1, p.y - 2], p.y) });
    });
    var lzN = looseN(ps);
    edit(function () { state.pieces = ps; });
    setStatus(idx.length + (idx.length === 1 ? ' plate' : ' plates') + ' slimmed. ' + (lzN ? lzN + (lzN === 1 ? ' piece is' : ' pieces are') + ' loose now (orange): lock ' + (lzN === 1 ? 'it' : 'them') + ' with a plate across the seam. ' : 'Nothing came loose. ') + 'Undo puts them back.', !!lzN);
  }

  // ---------------------------------------------------------------- guided first build (state.tutorial, state.tutorialStep)
  var NOSEK = { slope: 1, curve: 1, cone: 1, round: 1 };
  var PLATEK = ['plate', 'wedge'];
  var NOT_BODY = { plate: 1, wedge: 1, ctrl: 1, fin: 1, rudder: 1, tile: 1, antenna: 1, lamp: 1, pilot: 1, strut: 1, brace: 1 };
  function countK(list) { var n = 0; state.pieces.forEach(function (p) { if (list.indexOf(p.k) >= 0) n++; }); return n; }
  function bodyExtent() {
    var x0 = Infinity, x1 = -Infinity, lz = looseList(stats);
    state.pieces.forEach(function (p, i) { if (NOT_BODY[p.k] || !kind(p.k) || lz.indexOf(i) >= 0) return; x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x + p.sx); });
    return x1 > x0 ? [x0, x1] : null;
  }
  function looseBody() { return looseList(stats).some(function (i) { var p = state.pieces[i]; return p && !NOT_BODY[p.k]; }); }
  function hasNose() {
    var e = bodyExtent(); if (!e) return false;
    var lz = looseList(stats);
    return state.pieces.some(function (p, i) { return NOSEK[p.k] && (p.r | 0) === 0 && p.x + p.sx >= e[1] && lz.indexOf(i) < 0; });
  }
  var GUIDE = [
    { id: 'view', title: 'Turn the view',
      text: function () { return pointer.type === 'touch' || isNarrow() ? 'Drag one finger across the build area to turn the view, or tap Front, Side or Top.' : 'Right-drag in the build area to turn the view (wheel zooms), or press Front, Side or Top.'; },
      hl: ['.views'], check: function () { return !!guide.ev.view; } },
    { id: 'brick', title: 'Place a brick', tab: 'Bricks',
      text: 'Pick Brick, then click the green plate on the blue centre line. Mirror builds both sides at once.',
      hl: ['#kind-brick'], check: function () { return countK(['brick']) > guide.base.brick; } },
    { id: 'body', title: 'Build a short body', tab: 'Bricks',
      text: 'Make the body about 10 studs long along the blue line (room for a wing and a tail): pick a longer size (10×1 or 12×1), or lay a second row on top that covers the joints. Bricks only side by side are loose. The red arrow shows where the nose goes.',
      hl: ['#kind-brick', '.sizegrp'], check: function () { var e = bodyExtent(); return !!e && e[1] - e[0] >= 10 && !looseBody(); } },
    { id: 'nose', title: 'Add a nose', tab: 'Shapes',
      text: 'Open Shapes, pick Slope (or Cone) with Turn on "Nose", and put it on top of the front end of the body so its studs hold (stuck on the front face it is loose). A pointed nose cuts air drag.',
      hl: ['#kind-slope', '#kind-cone'], check: hasNose },
    { id: 'loose', title: 'Wing plates hold by studs', tab: 'Wing plates',
      text: 'I picked a 3×6 wing plate, turned Right, for you (3 wide, so it sits square on the centre line). Put it on top of the body, a little behind its middle, then click the side of its tip to lay a second one edge to edge. It turns orange: Loose.',
      prep: function () { pickGuidePlate(); },
      hl: ['#kind-plate'], check: function () { return looseList(stats).some(function (i) { var p = state.pieces[i]; return p && PLATEK.indexOf(p.k) >= 0; }); } },
    { id: 'lock', title: 'Lock it with a second layer', tab: 'Wing plates',
      text: 'Now put one more plate on top so it covers the seam between the two. Its studs grip both, and the orange goes away. Every good wing is two thin layers; more strips outward, laid the same way, make it longer and glide further.',
      prep: function () { if (sel.k !== 'plate') pickGuidePlate(); },
      hl: ['#kind-plate'], check: function () { return !looseList(stats).length && countK(PLATEK) > guide.base.plates; } },
    { id: 'tail', title: 'Add a tail', tab: 'Wing plates',
      text: 'At the back of the body add a small plate wing (the tailplane), a Fin standing on it and Control plates clipped to its back edge (the elevator).',
      hl: ['#kind-plate', '#kind-fin', '#kind-ctrl'], action: { label: 'Do this step for me', fn: function () { autoTail(); } },
      check: function () { return !!(stats && stats.hasElevator) && countK(['fin', 'rudder']) > 0; } },
    { id: 'balance', title: 'Read the balance bar',
      text: function () {
        return 'Under Your plane, the balance bar should sit in the green: the balance point (black and yellow disc) a little ahead of the lift centre (blue triangle). ' +
          (el.balNow && el.balNow.textContent ? 'Now: ' + el.balNow.textContent : '');
      },
      hl: ['.bal:not(.side2)', '#balNow'], next: 'Got it',
      action: { label: 'Balance it for me', when: function () { return /heavy/i.test(el.balNow ? el.balNow.textContent : ''); }, fn: function () { guideBalance(); } } },
    { id: 'launch', title: 'Launch!',
      text: function () { var w = el.launch.disabled ? ' First fix: ' + (el.launchWhy.textContent || 'see the warnings') + '.' : ''; return 'Press Launch. In flight W and S move the nose, A and D roll the wings.' + w; },
      hl: ['#launch'], check: function () { return !!guide.ev.launch; } }
  ];
  var guide = { on: false, step: 0, base: null, ev: {}, mode: null, doneT: 0, hl: [] };
  function guideBase() { guide.base = { brick: countK(['brick']), plates: countK(PLATEK) }; guide.ev = {}; }
  function guideGo(i, back) {
    guide.on = true; guide.mode = 'step';
    guide.step = clamp(i, 0, GUIDE.length - 1);
    guide.doneT = 0;
    guide.hold = back ? buildVer : 0;   // after Back: stay on this step until the player builds something (or presses Next)
    state.tutorialStep = guide.step; saveNow();
    guideBase();
    var S = GUIDE[guide.step];
    if (S.prep) { try { S.prep(); } catch (e) {} }
    renderCoach();
    guideTick();   // already done (e.g. resumed after a reload)? then it moves on by itself
  }
  // wing plates with an odd width centre on the body, so Mirror keeps both wing halves touching the middle
  function pickGuidePlate() {
    var K = kind('plate'); if (!K) return;
    var i = -1;
    K.sizes.forEach(function (z, j) { if (i < 0 && z[0] === 3 && z[1] === 1 && z[2] === 6) i = j; });
    selectKind('plate');
    if (i >= 0) { setSize(i); setRot(1); }
  }
  function guideOffer(fromButton) {
    guide.on = false; guide.mode = fromButton ? 'ask' : 'offer';
    renderCoach();
  }
  function guideStart() {
    if (state.pieces.length) {
      edit(function () { state.pieces = []; });
      setStatus('Plate cleared for the guide. Undo brings your plane back.');
    }
    setMirror(true);
    guideGo(0);
  }
  function guideEnd(how) {
    guide.on = false; guide.mode = null; guide.doneT = 0;
    if (how) state.tutorial = how;
    delete state.tutorialStep;
    saveNow();
    renderCoach();
  }
  function guideEvent(name) {
    if (!guide.on) return;
    guide.ev[name] = true;
    guideTick();
  }
  // after every edit / camera move: has the player done what this step asks?
  function guideTick() {
    if (!guide.on || guide.mode !== 'step') return;
    var S = GUIDE[guide.step];
    if (guide.hold && guide.hold !== buildVer) { guide.hold = 0; renderCoach(); }
    if (!guide.doneT && S.check && !guide.hold && S.check()) {
      guide.doneT = Date.now();
      renderCoach();
      if (S.id === 'launch') { guideEnd('done'); return; }
      setTimeout(function () { if (guide.on && guide.doneT) guideGo(guide.step + 1); }, 900);
      return;
    }
    if (S.text && typeof S.text === 'function' && !guide.doneT) setCoachText(S);
    if (S.action && S.action.when && !guide.doneT && !!S.action.when() !== !!document.getElementById('coachDo')) renderCoach();
  }
  function setCoachText(S) {
    if (!el.coachText) return;
    var t = typeof S.text === 'function' ? S.text() : S.text;
    if (el.coachText.textContent !== t) { el.coachText.textContent = t; placeHintBelowCoach(); }
  }
  function setGuideHL(list) {
    guide.hl.forEach(function (e) { e.classList.remove('coach-hl'); });
    guide.hl = [];
    (list || []).forEach(function (sel0) {
      var nodes = document.querySelectorAll(sel0);
      for (var i = 0; i < nodes.length; i++) { nodes[i].classList.add('coach-hl'); guide.hl.push(nodes[i]); }
    });
  }
  function guideHighlights() {
    if (!guide.on || guide.mode !== 'step') { setGuideHL([]); return; }
    var S = GUIDE[guide.step], list = (S.hl || []).slice();
    // the piece lives on another palette tab: point at the tab first
    if (S.tab && view.tab !== S.tab) list = list.filter(function (q) { return q.indexOf('#kind-') !== 0; }).concat(['.ptab[data-g="' + S.tab + '"]']);
    setGuideHL(list);
  }
  function renderCoach() {
    var c = el.coach; if (!c) return;
    el.wrap.classList.toggle('coaching', !!guide.mode);
    if (!guide.mode) { c.hidden = true; setGuideHL([]); el.hint.style.top = el.hint.style.bottom = ''; return; }
    c.hidden = false;
    requestAnimationFrame(placeHintBelowCoach);
    var bx = el.coachBtns; bx.textContent = '';
    if (guide.mode === 'offer' || guide.mode === 'ask') {
      el.coachStep.textContent = 'Guide';
      el.coachTitle.textContent = guide.mode === 'offer' ? 'New here? Build your first plane with me.' : 'Start the guide?';
      el.coachText.textContent = 'About 9 short steps: you build, I point the way. You can keep building normally and stop any time.' +
        (state.pieces.length ? ' It starts on an empty plate; Undo brings your current plane back.' : '');
      el.coachSkip.hidden = true;
      var go = btn('coachStart', 'btn go sm', 'Start guide');
      go.addEventListener('click', function () {
        if (state.pieces.length) armOr(go, 'Click again: clear the plate', 'Start guide', guideStart);
        else guideStart();
      });
      var no = btn('coachNo', 'btn sm', guide.mode === 'offer' ? 'No thanks' : 'Not now');
      no.addEventListener('click', function () { if (guide.mode === 'offer') guideEnd('skipped'); else guideEnd(null); });
      bx.appendChild(go); bx.appendChild(no);
      setGuideHL([]);
      return;
    }
    var S = GUIDE[guide.step];
    el.coachSkip.hidden = false;
    el.coachStep.textContent = 'Guide · step ' + (guide.step + 1) + ' of ' + GUIDE.length;
    el.coachTitle.textContent = (guide.doneT ? '✓ ' : '') + S.title;
    c.classList.toggle('done', !!guide.doneT);
    if (guide.doneT) el.coachText.textContent = S.id === 'launch' ? 'Have a good flight!' : 'Well done!';
    else setCoachText(S);
    var back = btn('coachBack', 'btn sm', 'Back');
    back.disabled = guide.step === 0;
    back.addEventListener('click', function () { guideGo(guide.step - 1, true); });
    bx.appendChild(back);
    if (S.action && !guide.doneT && (!S.action.when || S.action.when())) {
      var a = btn('coachDo', 'btn sm do', S.action.label);
      a.addEventListener('click', S.action.fn);
      bx.appendChild(a);
    }
    var held = guide.hold && !S.next && S.check && S.check();
    if ((S.next || held) && !guide.doneT) {
      var nx = btn('coachNext', 'btn go sm', S.next || 'Next');
      nx.addEventListener('click', function () { guideGo(guide.step + 1); });
      bx.appendChild(nx);
    }
    guideHighlights();
  }
  // the hover hint sits just below the coach card so neither covers the other
  function placeHintBelowCoach() {
    if (!el.coach || el.coach.hidden) { el.hint.style.top = el.hint.style.bottom = ''; return; }
    el.hint.style.top = (el.coach.offsetTop + el.coach.offsetHeight + 6) + 'px';
    el.hint.style.bottom = 'auto';
  }
  // "Move the wing for me" (balance step): slide the wing (plates and their flaps ahead of the tail) back or forward, a stud at a time,
  // to the nearest spot where the plane balances and nothing comes loose
  function guideBalance() {
    if (!/heavy/i.test(el.balNow ? el.balNow.textContent : '')) return;
    var e = bodyExtent(); if (!e || !stats || stats.margin == null) { snd('error'); return; }
    var cut = e[0] + (e[1] - e[0]) * 0.35, wing = [], rest = [];
    state.pieces.forEach(function (p) { ((PLATEK.indexOf(p.k) >= 0 || p.k === 'ctrl') && p.x + p.sx / 2 >= cut ? wing : rest).push(p); });
    if (!wing.length) { snd('error'); return; }
    var dir = stats.margin < 0.2 ? -1 : 1, found = null;
    for (var d = 1; d <= 10 && !found; d++) {
      var acc = rest.slice(), okAll = true;
      for (var i = 0; i < wing.length && okAll; i++) { var q = clone(wing[i]); q.x += dir * d; if (q.x < 0 || q.x + q.sx > GX || !C.canPlace(acc, q)) okAll = false; else acc.push(q); }
      if (!okAll) continue;
      var st; try { st = C.analyze(acc, state); } catch (er) { continue; }
      if (st && !(st.loose || []).length && st.margin != null && st.margin >= 0.2 && !(st.warnings || []).some(function (w) { return /heavy/i.test(w); })) found = acc;
    }
    var added = 0;
    if (!found && dir < 0) {
      // not enough room to slide it all the way: slide it as far as it goes, then add small ballast bricks on top of the nose end
      var bestM = -Infinity, bestL = null;
      for (var d2 = 0; d2 <= 10; d2++) {
        var acc2 = rest.slice(), ok2 = true;
        for (var j = 0; j < wing.length && ok2; j++) { var q2 = clone(wing[j]); q2.x -= d2; if (q2.x < 0 || !C.canPlace(acc2, q2)) ok2 = false; else acc2.push(q2); }
        if (!ok2) continue;
        var s2; try { s2 = C.analyze(acc2, state); } catch (er2) { continue; }
        if (s2 && !(s2.loose || []).length && s2.margin != null && s2.margin > bestM) { bestM = s2.margin; bestL = acc2; }
      }
      if (bestL && kind('metal')) {
        var cur = bestL;
        for (var n = 0; n < 4 && !found; n++) {
          var put = null;
          for (var x = e[1] - 1; x >= e[0] && !put; x--) for (var y = 0; y + 3 <= GY && !put; y++) {
            var m = { k: 'metal', x: x, y: y, z: CZ, sx: 1, sy: 3, sz: 1, r: 0, u: 0, c: 0 };
            if (C.canPlace(cur, m) && holds(cur, m)) put = m;
          }
          if (!put) break;
          cur = cur.concat([put]); added++;
          var s3; try { s3 = C.analyze(cur, state); } catch (er3) { break; }
          if (s3 && !(s3.loose || []).length && s3.margin != null && s3.margin >= 0.2 && !(s3.warnings || []).some(function (w) { return /heavy/i.test(w); })) found = cur;
        }
      }
    }
    if (!found) { snd('error'); setStatus('No spot balances it: add a brick at the nose or a bigger tail.', true); return; }
    edit(function () { state.pieces = found; });
    setStatus((added ? 'Wing moved back and ' + added + ' small ballast ' + (added === 1 ? 'brick' : 'bricks') + ' added at the nose.' : 'Wing moved.') + ' Undo puts it back.');
  }
  // "Do this step for me": a stud-legal tailplane (two thin layers), a fin on it, flaps behind it (elevator) and a rudder behind the fin
  function sizeOf(k, want) {
    var K = kind(k); if (!K) return null;
    for (var i = 0; i < K.sizes.length; i++) { var s = K.sizes[i]; if (s[0] === want[0] && s[1] === want[1] && s[2] === want[2]) return s; }
    return null;
  }
  // the tail sits on a short boom behind the body (so it never fights the wing for room):
  //   boom brick behind the rearmost body piece, a bridge plate locking boom to body, tailplane = centre plate + two halves,
  //   a 6x3 plate across them (second layer), a fin on that, a rudder clipped behind the fin, flaps clipped behind the halves
  function autoTail() {
    var e = bodyExtent();
    if (!e) { snd('error'); setStatus('Build a body first.', true); return; }
    var placed = 0, want = 0;
    edit(function () {
      var ps = state.pieces;
      var onLine = function (p) { return !NOT_BODY[p.k] && kind(p.k) && p.z <= CZ && p.z + p.sz > CZ; };
      var x0 = Infinity;
      ps.forEach(function (p) { if (onLine(p)) x0 = Math.min(x0, p.x); });
      if (!isFinite(x0)) return;
      var need = 7 - x0;   // room for boom (4), lock overhang (2) and the flaps (1)
      if (need > 0 && ps.every(function (p) { return p.x + p.sx + need <= GX; })) { ps.forEach(function (p) { p.x += need; }); x0 += need; }
      var top = 0;
      ps.forEach(function (p) { if (onLine(p) && p.x === x0) top = Math.max(top, p.y + p.sy); });
      var tx = x0 - 4, c3 = C.COLORS.length > 2 ? 2 : 0;
      var add = function (q) { want++; if (q && q.x >= 0 && kind(q.k) && C.canPlace(state.pieces, q)) { state.pieces.push(q); placed++; return true; } return false; };
      var P = function (k, x, y, z, s, r, c) { return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r || 0, u: 0, c: c || 0 }; };
      var boom = sizeOf('brick', [4, BS, 1]);
      if (boom && top >= BS) add(P('brick', tx, top - BS, CZ, boom, 0, 0));
      var s21 = sizeOf('plate', [2, 1, 1]), s24 = sizeOf('plate', [2, 1, 4]) || sizeOf('plate', [2, 1, 2]);
      if (s21) {
        // bridge boom and body with a plate over the joint, or under it when the wing sits on top there
        var br = P('plate', x0 - 1, top, CZ, s21, 0, c3), bu = P('plate', x0 - 1, top - BS - 1, CZ, s21, 0, c3);
        if (C.canPlace(state.pieces, br)) add(br); else if (bu.y >= 0) add(bu);
        add(P('plate', tx, top, CZ, s21, 0, c3));
      }
      if (s24) { add(P('plate', tx, top, CZ - s24[2], s24, 0, c3)); add(P('plate', tx, top, CZ + 1, s24, 0, c3)); }
      var s36 = sizeOf('plate', [3, 1, 6]), lock = null;
      if (s36) [tx - 2, tx - 1, tx, tx - 3, tx - 4].forEach(function (lx) { if (!lock) { var q = P('plate', lx, top + 1, CZ - 1, [s36[2], 1, s36[0]], 1, c3); if (lx >= 0 && C.canPlace(state.pieces, q)) { add(q); lock = q; } } });
      var fs = null, fk = kind('fin');
      if (fk) fk.sizes.forEach(function (s) { if (s[0] === 2 && s[2] === 1 && s[1] <= 3 * BS && (!fs || s[1] > fs[1])) fs = s; });
      var fin = null;
      if (fs && lock) { fin = P('fin', tx, top + 2, CZ, fs, 0, 0); if (!add(fin)) fin = null; }
      var rk = kind('rudder'), rs = null;
      if (rk && fin) rk.sizes.forEach(function (s) { if (s[0] === 1 && s[2] === 1 && s[1] <= fin.sy && (!rs || s[1] > rs[1])) rs = s; });
      if (rs) add(P('rudder', tx - 1, top + 2, CZ, rs, 0, 0));
      var cs = sizeOf('ctrl', [1, 1, 4]) || sizeOf('ctrl', [1, 1, 3]);
      if (cs && s24) { add(P('ctrl', tx - 1, top, CZ - cs[2], cs, 0, 6)); add(P('ctrl', tx - 1, top, CZ + 1, cs, 0, 6)); }
    });
    if (placed) { snd('place'); setStatus('Tail added (' + placed + ' pieces). Undo takes it away.'); refitIfOff(state.pieces); }
    else { snd('error'); setStatus('No room for a tail behind the body.', true); }
  }


  // ---------------------------------------------------------------- meta + refresh
  var lastCoins = null;
  function bumpCoins() { var chip = el.coins.parentNode; chip.classList.remove('bump'); void chip.offsetWidth; chip.classList.add('bump'); }
  function refreshMeta(bump) {
    el.best.textContent = (state.best | 0) + ' m';
    el.coins.textContent = String(state.coins | 0);
    if (bump && lastCoins !== null && lastCoins !== state.coins) bumpCoins();
    lastCoins = state.coins;
    renderRampShop(); renderEngineShop(); markPalette(); renderSelection();
  }
  function refreshAll() {
    if (state.challenge && !challengeById(state.challenge)) state.challenge = null;
    refreshMeta(false);
    renderSlots(); renderExamples(); renderForecast();
    renderMedalCount(); renderMode(); renderChPanel(); soundApply(); applyGfx(false);
    updateUndoBtns();
    el.assist.checked = state.assist !== false;
    el.mirror.setAttribute('aria-pressed', String(!!state.mirror));
    el.mirrorTxt.textContent = state.mirror ? 'on' : 'off';
    buildChangedLive();
    dirty.guides = true;
    resize(); schedule();
  }

  // ---------------------------------------------------------------- launch
  function launch() {
    if (gesture && gesture.kind === 'stroke') endStroke(false);
    if (dirty.stats) { dirty.stats = false; runAnalyze(); }
    if (!stats || !stats.canFly || unownedPlaced() || looseList(stats).length) { snd('error'); return; }
    if (!checkChallenge(activeChallenge()).ok) { snd('error'); return; }
    closeChallenges();
    if (guide.on) guideEvent('launch');
    saveNow();
    gesture = null;
    el.hangar.hidden = true;
    el.flight.hidden = false;
    document.body.classList.add('flying');
    try {
      BF.flight.start({ container: el.flight, pieces: clone(state.pieces), state: state, save: saveNow, onExit: backToHangar });
    } catch (e) {
      if (window.console) console.error(e);
      backToHangar();
      setStatus('The flight could not start.', true);
    }
  }
  function backToHangar() {
    try { if (BF.flight && BF.flight.stop) BF.flight.stop(); } catch (e) {}
    el.flight.hidden = true;
    el.hangar.hidden = false;
    document.body.classList.remove('flying');
    var prevCoins = lastCoins;
    if (gl) gl.w = gl.h = -1;   // force a resize now that the view is visible again
    refreshAll();
    if (prevCoins !== null && state.coins !== prevCoins) bumpCoins();
    if (gl) { var keep = cam.name; resize(); if (keep) setView(keep, true); }
    dirty.render = true; schedule();
    try { el.launch.focus({ preventScroll: true }); } catch (e2) {}
  }

  // ---------------------------------------------------------------- keyboard
  function onKey(e) {
    if (el.hangar.hidden) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (tag === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox') return;
    var k = e.key, low = k.length === 1 ? k.toLowerCase() : k;
    var mod = e.ctrlKey || e.metaKey;
    if (mod) {
      if (low === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (low === 'y' || (low === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
      return;
    }
    if (e.altKey) return;
    if (k === 'PageUp') { e.preventDefault(); layerStep(1); return; }
    if (k === 'PageDown') { e.preventDefault(); layerStep(-1); return; }
    if (e.shiftKey && k.indexOf('Arrow') === 0) {
      e.preventDefault();
      shift(k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0, k === 'ArrowUp' ? stepLayers() : k === 'ArrowDown' ? -stepLayers() : 0, 0);
      return;
    }
    if (tag === 'INPUT') return;
    if (k === 'Escape' && gesture && gesture.kind === 'stroke') { endStroke(true); return; }
    if (k === 'Escape' && el.chPanel && !el.chPanel.hidden) { closeChallenges(); return; }
    var handled = true;
    switch (low) {
      case 'b': case '1': setTool('place'); break;
      case 'e': case '2': setTool('erase'); break;
      case 'i': case '3': setTool('pick'); break;
      case 'p': case '4': setTool('paint'); break;
      case 'r': rotate(e.shiftKey ? -1 : 1); break;
      case 'f': flip(); break;
      case '[': stepSize(-1); break;
      case ']': stepSize(1); break;
      case 'c': setColor(sel.c + (e.shiftKey ? -1 : 1)); break;
      case 'x': setMirror(!state.mirror); setStatus(state.mirror ? 'Mirror on: both sides at once.' : 'Mirror off.'); break;
      case 'l': toggleOverlay('lift'); break;
      case 'd': toggleOverlay('drag'); break;
      case 'k': toggleOverlay('weak'); break;
      case 'j': toggleOverlay('joints'); break;
      default: handled = false;
    }
    if (handled) e.preventDefault();
  }
  function toggleOverlay(which) {
    if (which === 'lift') view.showLift = !view.showLift;
    else if (which === 'drag') view.showDrag = !view.showDrag;
    else if (which === 'joints') view.showJoints = !view.showJoints;
    else view.showWeak = !view.showWeak;
    if (el.showJoints) el.showJoints.setAttribute('aria-pressed', String(view.showJoints));
    el.showLift.setAttribute('aria-pressed', String(view.showLift));
    el.showDrag.setAttribute('aria-pressed', String(view.showDrag));
    el.showWeak.setAttribute('aria-pressed', String(view.showWeak));
    dirty.overlay = true; schedule();
  }

  // ---------------------------------------------------------------- init
  function init() {
    if (BF.ui._ready) return;
    C = BF.core; R = BF.render;
    if (!C || !R) { if (window.console) console.error('Brick Flyer: core.js or render.js missing'); return; }
    BF.ui._ready = true;
    GX = C.GX; GY = C.GY; GZ = C.GZ; CZ = C.CZ; CELL = C.CELL;
    LY = (typeof C.LY === 'number' && C.LY > 0 && C.LY <= 1) ? C.LY : 1;   // an older core has no layers: one layer = one brick
    BS = Math.max(1, Math.round(1 / LY));

    ['hangar', 'best', 'coins', 'palette', 'tools', 'undo', 'redo', 'mirror', 'mirrorTxt', 'paintTog', 'showLift', 'showDrag', 'showWeak',
     'launch', 'view3d', 'status', 'hint', 'noGl', 'layer', 'layerTxt', 'layerBox', 'layerUp', 'layerDown', 'clear', 'noTurn', 'flip',
     'selIcon', 'selName', 'selDesc', 'selBuy', 'sizes', 'turns', 'colors', 'colName', 'stats', 'ctrls', 'spanVal',
     'balMark', 'balNow', 'sideMark', 'sideNow', 'warn', 'rampShop', 'engineShop', 'slots', 'examples', 'assist', 'resetAll',
     'viewFront', 'viewSide', 'viewTop', 'view3dBtn', 'viewFit', 'showJoints', 'launchWhy', 'forecast', 'legLoose', 'legJoint', 'palTabs', 'palTitle',
     'medalsBtn', 'medalCount', 'guideBtn', 'soundBtn', 'modeBox', 'chPanel', 'chList', 'chDetail', 'chTotal', 'chClose', 'coach', 'coachStep',
     'coachTitle', 'coachText', 'coachBtns', 'coachSkip', 'gfxBox', 'layerStep', 'vlabels'
    ].forEach(function (id) { el[id] = $(id); });
    el.launchLt = el.launch.querySelector('.lt');
    if (!el.vlabels) { el.vlabels = mk('div', 'vlabels'); $('viewWrap').appendChild(el.vlabels); }
    el.wrap = $('viewWrap');
    el.flight = $('flightView');
    el.layer.max = String(GY - 1);

    load();
    var d = Math.min(2, window.devicePixelRatio || 1);
    el.selIcon.width = 84 * d; el.selIcon.height = 48 * d;

    buildTools(); buildColors(); buildPalette();
    setTool('place');

    if (!initGL()) {
      gl = null;
      el.noGl.hidden = false;
      el.launch.disabled = true;
    } else {
      var v = el.view3d;
      v.tabIndex = -1;
      v.addEventListener('pointerdown', onDown);
      v.addEventListener('pointermove', onMove);
      v.addEventListener('pointerup', onUp);
      v.addEventListener('pointercancel', onCancel);
      v.addEventListener('lostpointercapture', function (e) {
        if (e.pointerType === 'touch') return;
        if (gesture && gesture.id === e.pointerId) { if (gesture.kind === 'stroke') endStroke(false); gesture = null; v.classList.remove('orbiting'); }
      });
      v.addEventListener('pointerleave', onLeave);
      v.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      v.addEventListener('wheel', onWheel, { passive: false });
    }
    window.addEventListener('keydown', onKey);

    el.undo.addEventListener('click', undo);
    el.redo.addEventListener('click', redo);
    el.mirror.addEventListener('click', function () { setMirror(!state.mirror); setStatus(state.mirror ? 'Mirror on: both sides at once.' : 'Mirror off.'); });
    el.paintTog.addEventListener('click', function () {
      view.paintTouch = !view.paintTouch;
      el.paintTog.setAttribute('aria-pressed', String(view.paintTouch));
      updateHintBase();
      setStatus(view.paintTouch ? 'Paint on: drag one finger to place a row.' : 'Paint off: drag one finger to turn the view.');
    });
    el.showLift.addEventListener('click', function () { toggleOverlay('lift'); });
    el.showDrag.addEventListener('click', function () { toggleOverlay('drag'); });
    el.showWeak.addEventListener('click', function () { toggleOverlay('weak'); });
    if (el.showJoints) el.showJoints.addEventListener('click', function () { toggleOverlay('joints'); });
    if (el.viewFit) el.viewFit.addEventListener('click', function () { fitView(false); });
    el.flip.addEventListener('click', flip);
    el.launch.addEventListener('click', launch);
    el.clear.addEventListener('click', clearAll);
    el.resetAll.addEventListener('click', resetAll);
    el.assist.addEventListener('change', function () { state.assist = !!el.assist.checked; saveNow(); dirty.stats = true; schedule(); });
    el.layer.addEventListener('input', function () { setLayer(+el.layer.value); });
    el.layerUp.addEventListener('click', function () { layerStep(1); });
    el.layerDown.addEventListener('click', function () { layerStep(-1); });
    if (el.layerStep) el.layerStep.addEventListener('click', function () { setBrickStep(!view.brickStep); });
    el.viewFront.addEventListener('click', function () { setView('front'); guideEvent('view'); });
    el.viewSide.addEventListener('click', function () { setView('side'); guideEvent('view'); });
    el.viewTop.addEventListener('click', function () { setView('top'); guideEvent('view'); });
    el.view3dBtn.addEventListener('click', function () { setView('3d'); guideEvent('view'); });
    // v5: sound, graphics, challenges, guide
    document.addEventListener('pointerdown', soundUnlock, true);
    document.addEventListener('keydown', soundUnlock, true);
    document.addEventListener('click', function (e) {   // a soft click for every hangar button that has no sound of its own
      var b = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!b || b.disabled || el.hangar.hidden || !el.hangar.contains(b)) return;
      if (b.classList.contains('buy') || b.id === 'launch' || b.id === 'soundBtn') return;
      if (Date.now() - sndAny < 60) return;
      snd('click');
    });
    if (el.soundBtn) el.soundBtn.addEventListener('click', toggleSound);
    ['auto', 'low', 'high'].forEach(function (q, i, all) {
      var b = $('gfx-' + q); if (!b) return;
      b.addEventListener('click', function () { setGfx(q); });
      b.addEventListener('keydown', function (e) {
        var d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!d) return;
        e.preventDefault(); e.stopPropagation();
        var nq = all[(i + d + all.length) % all.length]; setGfx(nq); var nb = $('gfx-' + nq); if (nb) nb.focus();
      });
    });
    if (el.medalsBtn) el.medalsBtn.addEventListener('click', function () { if (el.chPanel.hidden) openChallenges(); else closeChallenges(); });
    if (el.chClose) el.chClose.addEventListener('click', closeChallenges);
    if (el.guideBtn) el.guideBtn.addEventListener('click', function () {
      if (guide.on) { setStatus('The guide is running: see the card in the build view.'); renderCoach(); return; }
      if (!state.pieces.length) guideStart(); else guideOffer(true);
    });
    if (el.coachSkip) el.coachSkip.addEventListener('click', function () { guideEnd('skipped'); setStatus('Guide closed. The Guide button brings it back.'); });
    [['shiftF', 1, 0, 0], ['shiftB', -1, 0, 0], ['shiftL', 0, 0, -1], ['shiftR', 0, 0, 1], ['shiftU', 0, 1, 0], ['shiftD', 0, -1, 0]].forEach(function (s) {
      $(s[0]).addEventListener('click', function () { var n = s[2] ? stepLayers() : 1; shift(s[1], s[2] * n, s[3]); });
    });

    if (window.ResizeObserver) new ResizeObserver(function () { resize(); }).observe(el.wrap);
    window.addEventListener('resize', resize);
    try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { resize(); }); } catch (e) {}

    setLayer(0);
    setBrickStep(false);
    refreshAll();
    updateHintBase();
    // guided first build: resume a guide left in the middle (reload), or offer it once to a new player
    if (typeof state.tutorialStep === 'number' && isFinite(state.tutorialStep)) guideGo(state.tutorialStep | 0);
    else if (!(state.flights > 0) && !state.tutorial) guideOffer(false);
    frame(performance.now());
  }

  // screen position of a point in grid units: x, z cells and y LAYERS (for tests and tooltips)
  function toScreen(x, y, z) {
    if (!gl) return null;
    applyCamera();
    var v = new THREE.Vector3(x, vy(y), z).project(gl.camera), r = el.view3d.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }

  BF.ui = {
    init: init,
    refresh: function () { if (state) refreshAll(); },
    getState: function () { return state; },
    getStats: function () { return stats; },
    launch: function () { launch(); },
    setView: function (n) { setView(n, true); frame(performance.now()); },
    _toScreen: toScreen,
    _hover: function () { return hover && hover.g ? { g: clone(hover.g), ok: hover.ok, gm: hover.gm ? clone(hover.gm) : null, okm: hover.okm, att: hover.att, attm: hover.attm, T: clone(hover.T) } : (hover ? { pi: hover.pi, pm: hover.pm, T: clone(hover.T) } : null); },
    _cam: function () { return { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist, name: cam.name, anim: !!cam.anim, tx: cam.tx, ty: cam.ty, tz: cam.tz }; },
    _offFrame: function (list) { return offFrame(list || state.pieces); },
    _selK: function () { return sel.k; },
    _selR: function () { return curRot(); },
    _guide: function () { return { on: guide.on, mode: guide.mode, step: guide.step, id: guide.on ? GUIDE[guide.step].id : null, n: GUIDE.length }; },
    _ly: function () { return { LY: LY, BS: BS, layer: view.layer, brickStep: !!view.brickStep }; },
    _pr: function () { return gl ? gl.renderer.getPixelRatio() : null; },
    _dbg: dbg,
    _ready: false
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
