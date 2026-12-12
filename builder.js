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
    { id: 'paint', name: 'Colour', key: 'P', n: '4' },
    { id: 'move',  name: 'Move',  key: 'M', n: '5' }
  ];
  var TOOL_SVG = (function () {
    var o = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
    return {
      place: o + '<rect x="1.5" y="6" width="13" height="7.5" rx="1"/><rect x="3.5" y="3" width="3" height="3"/><rect x="9.5" y="3" width="3" height="3"/></svg>',
      erase: o + '<path d="M9.5 2.5l4 4-7 7H3.5l-1.5-1.5z"/><path d="M6 6l4 4M8 13.5h6"/></svg>',
      pick:  o + '<path d="M10.5 2.5l3 3-1.5 1.5-3-3z"/><path d="M9.5 5.5L3 12v1.5h1.5L11 7"/></svg>',
      paint: o + '<path d="M3 13.5c2 0 3-1 3-2.5a1.7 1.7 0 0 0-3.2-.8C2.3 11.3 2.5 13 1.5 13.5z"/><path d="M5.5 9.5L13 2l1 1-7.5 7.5"/></svg>',
      move:  o + '<path d="M8 1.5v13M1.5 8h13"/><path d="M6 3.5l2-2 2 2M6 12.5l2 2 2-2M3.5 6l-2 2 2 2M12.5 6l2 2-2 2"/></svg>'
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
  var view = { showLift: false, showDrag: false, showWeak: true, showJoints: false, layer: 0, paintTouch: false, tab: null, layerMode: false };
  // v6: tools registered through BF.ui.api (Quick build), move selection, ghost nudge, preview, change listeners
  var customTools = {}, customOrder = [];
  var readyCbs = [], changeCbs = [], uiReady = false, inChange = false;
  var ghostOff = { x: 0, z: 0 };
  var moveSel = null;             // { i, j, p, q }: selected piece (Move tool) and its mirror twin (j = -1 when none); p/q copies to notice outside changes
  var nudge = null;               // { before, timer }: an open burst of nudges (one undo step)
  var previewReq = null, previewDirty = false;
  var flash = null;               // { boxes, t0 }: brief highlight of plates added by "Lock loose pieces"
  var fixDismissed = '';
  var dirty = { stats: true, plane: true, overlay: true, hover: true, render: true, guides: true };
  var buildVer = 1, planeVer = 0;
  var occ = null, occVer = 0;
  var rafId = 0, saveTimer = 0, statusTimer = 0;
  var el = {};
  var dbg = { renders: 0, rebuilds: 0, analyzes: 0 };

  // 3D
  var gl = null;                  // { renderer, scene, camera, ... } or null when WebGL is missing
  var cam = { yaw: 0.7, pitch: 0.5, dist: 60, tx: 18, ty: 2, tz: 14.5, fov: 34, anim: null, name: '3d' };
  var FOV = 34, FOV_LAYER = 11;   // layer mode looks straight down through a narrow lens: almost flat, so every cell is where it looks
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
    if (s && rawObj && typeof rawObj === 'object') ['tutorial', 'tutorialStep', 'sound', 'gfx', 'groups', 'axis', 'seenStart', 'ui', 'qguide', 'moreOffer'].forEach(function (k) {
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
    state.axis = state.axis === 1 ? 1 : 0;
    if (state.challenge && !challengeById(state.challenge)) state.challenge = null;
    // v7: Simple hangar for a new player (no save, or no flights and the untouched starter); an existing save keeps every tool
    if (state.ui !== 'simple' && state.ui !== 'full') state.ui = (!rawObj || (!(state.flights > 0) && isStarter(state.pieces))) ? 'simple' : 'full';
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
  // one history entry: the pieces and the quick-build group records (state.groups) together
  function snapshot(label) { return { p: clone(state.pieces), g: state.groups ? clone(state.groups) : null, label: label || '' }; }
  function restoreSnap(s) {
    state.pieces = clone(s.p);
    if (s.g) state.groups = clone(s.g); else delete state.groups;
  }
  function sameSnap(s) { return JSON.stringify(s.p) === JSON.stringify(state.pieces) && JSON.stringify(s.g || null) === JSON.stringify(state.groups || null); }
  function commit(before, label) {
    if (sameSnap(before)) return false;
    if (label) before.label = label;
    undoStack.push(before);
    if (undoStack.length > HIST_MAX) undoStack.shift();
    redoStack.length = 0;
    updateUndoBtns();
    return true;
  }
  function undo() {
    if (gesture && (gesture.kind === 'stroke' || gesture.kind === 'move')) return;
    flushNudge();
    if (!undoStack.length) { setStatus('Nothing to undo.'); return; }
    var s = undoStack.pop();
    redoStack.push(snapshot(s.label));
    restoreSnap(s);
    clearMoveSel();
    buildChanged(); setStatus(s.label ? 'Undone: ' + s.label + '.' : 'Undone.');
  }
  function redo() {
    if (gesture && (gesture.kind === 'stroke' || gesture.kind === 'move')) return;
    flushNudge();
    if (!redoStack.length) { setStatus('Nothing to redo.'); return; }
    var s = redoStack.pop();
    undoStack.push(snapshot(s.label));
    restoreSnap(s);
    clearMoveSel();
    buildChanged(); setStatus(s.label ? 'Redone: ' + s.label + '.' : 'Redone.');
  }
  function updateUndoBtns() { el.undo.disabled = !undoStack.length; el.redo.disabled = !redoStack.length; }
  function edit(fn, label) { flushNudge(); var before = snapshot(); fn(); if (commit(before, label)) { clearMoveSel(); buildChanged(); return true; } return false; }

  // pieces changed: rebuild meshes, re-analyze, save; tools registered through the API hear about it
  function buildChanged() { buildChangedLive(); updateUndoBtns(); saveSoon(); fixDismissed = ''; fireChange(); }
  function fireChange() {
    if (inChange || !changeCbs.length) return;
    inChange = true;
    for (var i = 0; i < changeCbs.length; i++) { try { changeCbs[i](); } catch (e) { if (window.console) console.error(e); } }
    inChange = false;
  }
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
      hl: new THREE.Group(), ghost: new THREE.Group(), ghostM: new THREE.Group(), shadow: null, ghostCache: {}, layerGrid: null, mirrorPlane: null,
      layerVis: new THREE.Group(), preview: new THREE.Group(), flashg: new THREE.Group(), selg: new THREE.Group() };
    scene.add(gl.root, gl.guides, gl.overlay, gl.markers, gl.hl, gl.ghost, gl.ghostM, gl.layerVis, gl.preview, gl.flashg, gl.selg);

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
    var mid = new THREE.Group(); mid.add(segs(cl, lineMat(0x1c6fd0, 0.9)));
    gl.midline = mid; g.add(mid);   // v6.1: slides half a stud when the middle line sits between two rows (state.axis)
    // mirror plane
    var mp = new THREE.Group();
    var pl = new THREE.Mesh(new THREE.PlaneGeometry(GX, GH), basicMat(0x1c6fd0, 0.07, { side: THREE.DoubleSide, noDepthWrite: true }));
    pl.position.set(GX / 2, GH / 2, cz);
    mp.add(pl);
    mp.add(segs(boxEdges(0, 0, cz, GX, GH, cz, []), lineMat(0x1c6fd0, 0.45)));
    gl.mirrorPlane = mp; mid.add(mp);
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
    if (view.layerMode && el.layerBox) bot = Math.max(bot, el.layerBox.offsetHeight + 16);
    Object.keys(vlabels).forEach(function (id) {
      var L = vlabels[id], e = L.el;
      if (!L.on || !L.at || (view.layerMode && (id === 'wind' || id === 'air' || id === 'span' || id === 'nose'))) { e.hidden = true; return; }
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
    // Move tool: the selected piece and its twin (outside gl.hl, so hover changes leave them alone)
    gl.selA = boxHL(); gl.selB = boxHL();
    [gl.selA, gl.selB].forEach(function (b) { b.userData.fill.material.opacity = 0.2; b.userData.line.material.depthTest = false; b.renderOrder = 35; b.userData.line.renderOrder = 35; });
    gl.selg.add(gl.selA, gl.selB); gl.selg.visible = false;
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
  function fitPose(yaw, pitch, box, fov) {
    fov = fov || FOV;
    var tx = (box[0] + box[3]) / 2, ty = (box[1] + box[4]) / 2, tz = (box[2] + box[5]) / 2;
    var B = camBasis(yaw, pitch);
    var aspect = gl ? gl.camera.aspect : 1.6;
    var tv = Math.tan(THREE.MathUtils.degToRad(fov) / 2), th = tv * aspect;
    var d = 5;
    for (var i = 0; i < 8; i++) {
      var p = new THREE.Vector3(i & 1 ? box[3] : box[0], i & 2 ? box[4] : box[1], i & 4 ? box[5] : box[2]).sub(new THREE.Vector3(tx, ty, tz));
      var depth = p.dot(B.o);
      d = Math.max(d, depth + Math.abs(p.dot(B.r)) / th, depth + Math.abs(p.dot(B.u)) / tv);
    }
    return { yaw: yaw, pitch: pitch, dist: d * 1.06, tx: tx, ty: ty, tz: tz, fov: fov };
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
      case 'layer': return layerPose();
      default: return fitPose(0.7, 0.5, near);   // front-right three-quarter view: the nose faces the player
    }
  }
  function setView(name, instant) {
    if (name !== 'layer' && view.layerMode) { setLayerMode(false, true); }
    cam.name = name;
    var to = viewPose(name);
    ['viewFront', 'viewSide', 'viewTop', 'view3dBtn'].forEach(function (id, i) {
      el[id].setAttribute('aria-pressed', String(['front', 'side', 'top', '3d'][i] === name));
    });
    animateTo(to, instant);
  }
  function animateTo(to, instant) {
    if (instant || !gl || reduceMotion()) { Object.assign(cam, to); if (to.fov == null) cam.fov = FOV; cam.anim = null; }
    else {
      var dy = to.yaw - cam.yaw;
      while (dy > Math.PI) dy -= 2 * Math.PI;
      while (dy < -Math.PI) dy += 2 * Math.PI;
      to.yaw = cam.yaw + dy;
      if (to.fov == null) to.fov = FOV;
      cam.anim = { from: { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist, tx: cam.tx, ty: cam.ty, tz: cam.tz, fov: cam.fov }, to: to, t0: performance.now(), dur: 520 };
    }
    hideHover(); dirty.render = true; schedule();
  }
  // "Fit": frame the whole plane again, keeping the current viewing angle
  function fitView(instant) {
    if (!gl) return;
    if (view.layerMode) { setView('layer', instant); return; }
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
  function refitIfOff(list) { if (!cam.anim && !view.layerMode && offFrame(list)) { fitView(false); return true; } return false; }
  function reduceMotion() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
  function stepAnim(now) {
    var a = cam.anim; if (!a) return false;
    var t = clamp((now - a.t0) / a.dur, 0, 1);
    var e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    ['yaw', 'pitch', 'dist', 'tx', 'ty', 'tz', 'fov'].forEach(function (k) { cam[k] = a.from[k] + (a.to[k] - a.from[k]) * e; });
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
    c.fov = cam.fov || FOV;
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
    dirty.render = true;
    if (!first) frame(performance.now()); else schedule();   // setSize clears the canvas: draw again now, not one frame later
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
    if (view.layerMode || gl.layerVis.children.length) rebuildLayerVis();
    if (previewDirty) rebuildPreview();
    var flashing = updateFlash(now);
    if (flashing) dirty.render = true;
    var moving = stepAnim(now);
    if (moving) dirty.render = true;
    if (dirty.hover && !moving && !(gesture && (gesture.kind === 'orbit' || gesture.kind === 'pan' || gesture.kind === 'two'))) {
      dirty.hover = false; applyCamera(); updateHover(); dirty.render = true;
    }
    if (dirty.render) {
      dirty.render = false;
      updateSelBoxes();
      applyCamera();
      gl.renderer.render(gl.scene, gl.camera);
      placeLabels();
      dbg.renders++;
    }
    if (moving || flashing) schedule();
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
      applyHidden();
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
    grp.visible = !view.layerMode;
    gl.shadow = grp; gl.root.add(grp);
  }

  function updateGuides() {
    gl.mirrorPlane.visible = !!state.mirror && !view.layerMode;
    gl.midline.position.z = axisZ() - (CZ + 0.5);
    gl.layerGrid.visible = view.layer > 0 || view.layerMode;
    gl.layerGrid.position.y = vy(view.layer) + (view.layerMode ? 0.2 : 0);
    gl.layerGrid.children[1].visible = !view.layerMode;   // the veil replaces the blue tint in layer mode
    gl.overlay.visible = gl.markers.visible = !view.layerMode;
    if (gl.shadow) gl.shadow.visible = !view.layerMode;
    if (!view.layerMode) vlabel('lnose', '', null);
    applyHidden();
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
    var O = gl.overlay, sim = isSimple();
    // ---- lift surfaces by role, lift arrows, span ruler
    if (view.showLift && !sim && s.surfaces && s.surfaces.length) {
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
    if (view.showDrag && !sim && s.dragCells && s.dragCells.length) {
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
    if (view.showWeak && !sim && s.weak && s.weak.length) {
      var we = [], wb = [];
      s.weak.forEach(function (w) {
        var wy0 = vy(w.y) - .04, wy1 = BS > 1 ? vy(w.y + 1) + .04 : w.y + .5;
        boxEdges(w.x + .04, wy0, w.z + .04, w.x + .96, wy1, w.z + .96, we); wb.push([w.x + .04, wy0, w.z + .04, .92, wy1 - wy0, .92]);
      });
      O.add(instBoxes(wb, 0xb43be0, 0.3));   // violet: orange already means "loose"
      var wl = segs(we, lineMat(0x8e24c4, 1)); wl.renderOrder = 8; O.add(wl);
    }
    addLooseMarks(O, s);
    if (view.showJoints && !sim) addJoints(O, s);
    updateLegend(s);
    if (!sim) addMarkers(s);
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
  function ghostFor(T) { return applyGhostOff(T.lm ? layerGhost(T) : ghostBase(T)); }
  function ghostBase(T) {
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
    if (state.mirror && !T.n[2] && !SLIDE[g.k]) centreSnap(g, T);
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
  // v6.1: the plane's middle line: on the stud row CZ (axis 0) or between rows CZ and CZ+1 (axis 1)
  function AX() { return state && state.axis === 1 ? 1 : 0; }
  function axisZ() {
    try { if (typeof C.axisZ === 'function') { var v = C.axisZ(state); if (isFinite(v)) return v; } } catch (e) {}
    return CZ + 0.5 + AX() * 0.5;
  }
  function mirZ(p) { return 2 * CZ + 1 + AX() - p.z - p.sz; }
  function centreZ(sz) { return (2 * CZ + 1 + AX() - sz) / 2; }          // z of a piece centred on the middle line (integer only when it can be centred)
  function centrable(sz) { return (sz + AX()) % 2 === 1; }               // odd widths on a stud row, even widths between two rows
  // the mirror of a piece about the middle line (core's r/u rules; z from the axis even if the core does not know it yet); null if it is its own mirror
  function mir(p) {
    if (!p) return null;
    var m = null;
    try { m = C.mirrorPiece(p, AX()); } catch (e) { m = null; }
    var z2 = mirZ(p);
    if (!m) { if (z2 === p.z) return null; m = clone(p); }
    m.z = z2;
    if (z2 === p.z && (m.r | 0) === (p.r | 0)) return null;
    if (p.g != null && m.g == null) m.g = p.g;
    return m;
  }
  function crossesCentre(p) { var mz = mirZ(p); return p.z < mz + p.sz && mz < p.z + p.sz; }
  function straddlesEven(p) { return !!(state.mirror && p && !centrable(p.sz) && crossesCentre(p)); }
  // wing plates between two rows: pointing to one side of the middle line asks for a pair of plates (this one beside the line, its twin
  // on the other side, each resting on one body row); pointing right at the line still gives one centred plate
  var PAIRY = { plate: 1, tile: 1 };
  function centreSnap(g, T) {
    if (!centrable(g.sz) || !crossesCentre(g)) return;
    var zc = centreZ(g.sz);
    var pz = T && T.point ? +T.point[2] : NaN, line = axisZ();
    if (AX() === 1 && PAIRY[g.k] && g.sz > 1 && isFinite(pz) && Math.abs(pz - line) > 0.3) {
      var t0 = clone(g); t0.z = pz > line ? CZ + 1 : CZ + AX() - g.sz;
      var tm = mir(t0);
      if (t0.z >= 0 && t0.z + t0.sz <= GZ && C.canPlace(state.pieces, t0) && (!tm || C.canPlace(state.pieces.concat([t0]), tm))) { g.z = t0.z; return; }
    }
    if (g.z === zc) return;
    var zo = g.z > zc ? CZ + 1 : CZ + AX() - g.sz;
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
  function mirrorOf(p) { if (!state.mirror) return null; return mir(p); }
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
    if (view.layerMode) return layerTarget(cx, cy, tool);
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
    if (gesture && (gesture.kind === 'move' || gesture.kind === 'tool')) return;
    if (!pointer.inside || customDef()) { hideHover(); return; }   // a registered tool draws its own preview
    if (isSimple() && sel.tool !== 'erase' && !(gesture && gesture.kind === 'stroke')) { hideHover(); return; }   // v7: Simple places nothing by hand
    var tool = gesture && gesture.kind === 'stroke' ? gesture.type : (gesture && gesture.kind === 'rclick' ? 'erase' : currentTool());
    var T;
    if (gesture && gesture.kind === 'stroke' && gesture.type === 'place') T = gesture.lastT;
    else T = targetAt(pointer.x, pointer.y, tool);
    showHover(T, tool);
    if (!T && view.layerMode && tool !== 'place') {
      var L = layerTarget(pointer.x, pointer.y, 'place'), b = L ? pieceBelow(L.adj[0], L.adj[2]) : null;
      if (b) setHint('That piece is on a lower layer (layer ' + (b.y + 1) + '): press PgDn to reach it.', 'warn');
    }
  }
  // a plate beside a body piece on the centre line (side by side, so the studs do not reach)
  function endsAtBody(g) {
    var lz = looseList(stats);
    return state.pieces.some(function (b, i) { return !NOT_BODY[b.k] && kind(b.k) && lz.indexOf(i) < 0 && b.z <= CZ + AX() && b.z + b.sz > CZ && sidesTouch(g, b); });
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
      var ot = offText(), zc = centreZ(g.sz), lop = centrable(g.sz) && crossesCentre(g) && g.z !== zc;
      if (!own) setHint('Buy the ' + kind(g.k).name + ' first.', 'bad');
      else if (!ok) setHint('No room here.' + (state.mirror && crossesCentre(g) && PLATEK.indexOf(g.k) >= 0 ? ' ' + centreTxt() : '') + (ot ? ' ' + ot : ''), 'bad');
      else if (!att) setHint(body !== state.pieces && holds(state.pieces, g) ? 'Loose here: it holds only to an orange piece, which is loose itself. Lock that one to the plane first.'
        : state.mirror && gm && PLATEK.indexOf(g.k) >= 0 && endsAtBody(g) ? 'Loose here: it ends at the body but does not rest on it. Put an odd-width centre plate on the body first and build the wing halves on top (after you place these, one click adds it).'
        : (heightMismatch(g) || 'Loose here: it only touches side by side. Put it on top of or under a piece, or lock it with the next one.') + (ot ? ' ' + ot : ''), 'warn');
      else if (straddlesEven(g)) setHint((AX() ? 'Odd width across the middle line (between two rows): one piece, half a stud off-centre. ' : 'Even width across the centre line: one piece, half a stud off-centre. ') + centreTxt(), 'warn');
      else if (lop) setHint('One stud off the centre line: lopsided. Arrow keys move the ghost one stud' + (ot ? '. ' + ot : '.'), 'warn');
      else if (ot) setHint('Holds. ' + ot, 'good');
      else if (T.snap) setHint('Holds: placed at the height of the piece beside it. Point further away to build on the plate.', 'good');
      else setHint(state.pieces.length ? 'Holds: studs lock it on.' : 'First piece: build the rest onto it.', 'good');
      return;
    }
    var i = T.idx, p = state.pieces[i];
    if (!p) return;
    if (isSimple() && tool === 'erase' && p.g) {   // v7: a whole quick-built part
      hover.pi = i; hover.pm = -1;
      var gb = null;
      state.pieces.forEach(function (q) {
        if (q.g !== p.g) return;
        if (!gb) gb = { x: q.x, y: q.y, z: q.z, x1: q.x + q.sx, y1: q.y + q.sy, z1: q.z + q.sz };
        else { gb.x = Math.min(gb.x, q.x); gb.y = Math.min(gb.y, q.y); gb.z = Math.min(gb.z, q.z); gb.x1 = Math.max(gb.x1, q.x + q.sx); gb.y1 = Math.max(gb.y1, q.y + q.sy); gb.z1 = Math.max(gb.z1, q.z + q.sz); }
      });
      setBoxHL(gl.boxHL, { x: gb.x, y: gb.y, z: gb.z, sx: gb.x1 - gb.x, sy: gb.y1 - gb.y, sz: gb.z1 - gb.z }, 0xd9291c);
      var gt = state.groups && state.groups[p.g] ? state.groups[p.g].type : '';
      setHint('Click to remove the ' + (gt || 'part') + '.', 'warn');
      return;
    }
    hover.pi = i; hover.pm = (tool === 'erase' || tool === 'paint' || tool === 'move') ? findMirrorIdx(i) : -1;
    var col = tool === 'erase' ? 0xd9291c : tool === 'pick' || tool === 'move' ? 0x1c6fd0 : (kind(p.k).colorable ? new THREE.Color(colHex(sel.c)).getHex() : 0x888888);
    setBoxHL(gl.boxHL, p, col);
    if (hover.pm >= 0) setBoxHL(gl.boxHL2, state.pieces[hover.pm], col);
    var isLoose = looseList(stats).indexOf(i) >= 0;
    if (tool === 'paint' && !kind(p.k).colorable) setHint('This piece keeps its own colour.');
    else if (isLoose) setHint('This piece is loose: nothing holds it by studs.' + (tool === 'move' ? ' Drag it onto or under another piece.' : ''), 'warn');
    else if (tool === 'move') setHint(hover.pm >= 0 ? 'Drag to move it with its mirror twin. Click to select, then arrow keys nudge it.' : 'Drag to move it. Click to select, then arrow keys nudge it.', 'good');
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
    var t = sel.tool, cd = customDef();
    if (isSimple()) {   // v7: plain words, no tools to learn
      hintBase = cd ? (touch ? 'Two fingers turn the view.' : 'Right-drag turns the view. Wheel zooms.')
        : t === 'erase' ? (touch ? 'Tap a part to remove it.' : 'Click a part to remove it.')
        : (touch ? 'Drag to turn the view. Pinch to zoom.' : 'Drag to turn the view. Wheel zooms.');
      setHint(); return;
    }
    if (cd) { hintBase = cd.def.title || cd.def.label || ''; setHint(); return; }
    if (t === 'move') {
      hintBase = touch ? 'Drag a piece to move it. Tap to select it.' : 'Drag a piece to move it. Click one, then arrow keys nudge it, PgUp / PgDn lift it, Delete removes it.';
      setHint(); return;
    }
    if (view.layerMode && t === 'place') {
      hintBase = touch ? 'Tap a cell: the piece lands on this layer.' : 'Click a cell: the piece lands on this layer, right there. Drag for a row.';
      setHint(); return;
    }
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
    var g0 = isSimple() ? state.pieces[i].g : null;
    if (g0) {   // v7 Simple: a quick-built part (body, wing, tail) goes as a whole
      var n0 = state.pieces.length;
      state.pieces = state.pieces.filter(function (p) { return p.g !== g0; });
      if (state.groups && state.groups[g0]) delete state.groups[g0];
      st.changed += n0 - state.pieces.length; buildVer++;
      return;
    }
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
    if (tool === 'place') { placePiece(ghostFor(T), st); if (st.changed) { refitIfOff(state.pieces.slice(before.p.length)); resetGhostOff(); } }
    else if (tool === 'erase' && T.type === 'piece') eraseIdx(T.idx, st);
    else if (tool === 'paint' && T.type === 'piece') paintIdx(T.idx, st);
    else if (tool === 'pick' && T.type === 'piece') { pickFrom(state.pieces[T.idx]); snd('click'); return; }
    if (st.changed) snd(tool === 'erase' ? 'erase' : tool === 'paint' ? 'click' : 'place');
    if (commit(before)) { clearMoveSel(); buildChanged(); if (tool === 'erase' && isSimple()) simpleErased(before); }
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
        s.lastT = { type: s.lastT.type, lm: s.lastT.lm, n: s.lastT.n, adj: c, cell: null, idx: -1, py: s.py };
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
    if (cancel) { restoreSnap(s.before); buildChangedLive(); dirty.hover = true; schedule(); return; }
    if (commit(s.before)) { clearMoveSel(); buildChanged(); if (s.type === 'place') { refitIfOff(state.pieces.slice(s.before.p.length)); resetGhostOff(); } if (s.type === 'erase' && isSimple()) simpleErased(s.before); }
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
    if (view.layerMode) { panBy(dx, dy); return; }   // the layer view stays flat: dragging slides it
    viewUserMoved();
    cam.yaw += dx * 0.008;
    cam.pitch = clamp(cam.pitch + dy * 0.008, -0.25, 1.5605);
    dirty.render = true; schedule();
  }
  function zoomBy(f) {
    viewUserMoved();
    cam.dist = clamp(cam.dist * f, 6, view.layerMode ? 900 : 180);
    dirty.render = true; dirty.hover = true; schedule();
  }
  function panBy(dx, dy) {
    viewUserMoved();
    var B = camBasis(cam.yaw, cam.pitch), k = cam.dist * 0.0016;
    if (gl && gl.h > 0) k = 2 * cam.dist * Math.tan(THREE.MathUtils.degToRad(cam.fov || FOV) / 2) / gl.h;   // the grabbed point follows the pointer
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
    flushNudge();
    if (e.button === 2) { gesture = { kind: 'rclick', id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY }; capture(e); return; }
    if (e.button === 1) { gesture = { kind: 'pan', id: e.pointerId, lx: e.clientX, ly: e.clientY }; capture(e); el.view3d.classList.add('orbiting'); return; }
    if (e.button !== 0) return;
    if (e.altKey) { startOrbit(e); return; }
    if (customDef()) {   // a registered tool takes the left button; if it does not want this press, the drag turns the view
      if (callTool('onPointerDown', e) === true) { gesture = { kind: 'tool', id: e.pointerId }; capture(e); return; }
      startOrbit(e); return;
    }
    if (isSimple() && sel.tool !== 'erase') { startOrbit(e); return; }   // v7: Simple: a drag turns the view
    var tool = sel.tool, T = targetAt(e.clientX, e.clientY, tool);
    if (tool === 'move') {
      if (T && T.type === 'piece') { startMove(T, e); return; }
      clearMoveSel(); startOrbit(e); return;
    }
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
      if (g.kind === 'move') { moveDrag(e); return; }
      if (g.kind === 'tool') { callTool('onPointerMove', e); return; }
      return;
    }
    if (!g) { if (customDef()) callTool('onPointerMove', e); dirty.hover = true; schedule(); }
  }
  function onUp(e) {
    if (!gl) return;
    if (e.pointerType === 'touch') { onTouchUp(e, false); return; }
    var g = gesture;
    if (!g || g.id !== e.pointerId) return;
    if (g.kind === 'stroke') { endStroke(false); return; }
    if (g.kind === 'move') { endMove(false); return; }
    gesture = null;
    el.view3d.classList.remove('orbiting');
    if (g.kind === 'tool') { callTool('onPointerUp', e); dirty.hover = true; schedule(); return; }
    if (g.kind === 'rclick' && !customDef() && !isSimple()) {   // right-click without drag: erase the piece under the pointer (not in Simple)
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
    if (g.kind === 'move') { endMove(true); return; }
    if (g.kind === 'tool') callTool('onPointerUp', e);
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
      flushNudge();
      if (customDef()) {
        if (callTool('onPointerDown', e) === true) { gesture = { kind: 'tool', id: e.pointerId }; return; }
        gesture = { kind: 'pending', id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, T: null, tool: sel.tool };
        return;
      }
      var tool = sel.tool, T = targetAt(e.clientX, e.clientY, tool);
      if (isSimple() && tool !== 'erase') T = null;   // v7: Simple: one finger turns the view, a tap does nothing
      if (tool === 'move') {
        if (T && T.type === 'piece') { startMove(T, e); return; }
        clearMoveSel();
      }
      var usable = T && (tool === 'place' || T.type === 'piece');
      if (view.paintTouch && usable && tool !== 'pick') { startStroke(tool, T, e); return; }
      gesture = { kind: 'pending', id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, T: usable ? T : null, tool: tool };
      dirty.hover = true; schedule();
    } else if (n === 2) {
      if (gesture && gesture.kind === 'stroke') endStroke(true);   // second finger: undo what the first finger just did
      if (gesture && gesture.kind === 'move') endMove(true);
      if (gesture && gesture.kind === 'tool') callTool('onPointerUp', e);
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
    if (g.kind === 'move') moveDrag(e);
    if (g.kind === 'tool') callTool('onPointerMove', e);
  }
  function onTouchUp(e, cancel) {
    delete touches[e.pointerId];
    var g = gesture; if (!g) return;
    if (g.kind === 'two') { if (!touchCount()) { gesture = null; dirty.hover = true; schedule(); } else gesture = { kind: 'ignore' }; return; }
    if (g.kind === 'ignore') { if (!touchCount()) gesture = null; return; }
    if (g.id !== e.pointerId) return;
    if (g.kind === 'stroke') { endStroke(cancel); return; }
    if (g.kind === 'move') { endMove(cancel); return; }
    gesture = null;
    if (g.kind === 'tool') { callTool('onPointerUp', e); return; }
    if (g.kind === 'pending' && !cancel && g.T) {
      if (g.tool === 'pick') pickFrom(state.pieces[g.T.idx]);
      else applyOnce(g.tool, g.T);
    }
    pointer.inside = true; dirty.hover = true; schedule();
  }

  // ================================================================ v6: making bricks easy to add
  // ---------------------------------------------------------------- layer mode (key L): one flat layer, a click lands exactly there
  function layerPose() {
    var wide = gl && gl.camera.aspect > 1.15, y = vy(view.layer);
    // room at the screen's bottom edge for the layer bar (wide: screen-down is +z; narrow: screen-down is -x)
    var box = wide ? [-0.6, y, -1.2, GX + 2.4, y + 0.3, GZ + 5.5] : [-5.5, y, -0.8, GX + 1.4, y + 0.3, GZ + 0.8];
    return fitPose(wide ? Math.PI / 2 : Math.PI, 1.5605, box, FOV_LAYER);
  }
  function setLayerMode(on, quiet) {
    on = !!on && !!gl;
    if (on === view.layerMode) return;
    if (gesture && (gesture.kind === 'stroke')) endStroke(false);
    view.layerMode = on;
    if (el.layerMode) { el.layerMode.setAttribute('aria-pressed', String(on)); el.layerMode.title = on ? 'Back to the 3D view (L)' : 'Layer mode: build one flat layer at a time (L)'; }
    if (el.wrap) el.wrap.classList.toggle('layermode', on);
    if (el.layerBack) el.layerBack.hidden = !on;
    hideHover();
    if (on) { setView('layer'); ['viewFront', 'viewSide', 'viewTop', 'view3dBtn'].forEach(function (id) { el[id].setAttribute('aria-pressed', 'false'); }); }
    else if (!quiet) setView('3d');
    applyHidden();
    updateLayerReadout();
    updateHintBase();
    dirty.guides = dirty.hover = dirty.render = true; schedule();
    if (!quiet) setStatus(on ? 'Layer mode: you see one layer from above. Click a cell: the piece lands on this layer. PgUp / PgDn change the layer.' : 'Back to 3D.');
  }
  // pieces the layer view hides: everything that starts above the layer, and tall pieces passing through it (drawn as outlines instead)
  function layerHidden() {
    var o = {}, L = view.layer;
    state.pieces.forEach(function (p, i) { if (p.y > L || (p.y < L && p.y + p.sy > L)) o[i] = true; });
    return o;
  }
  function applyHidden() {
    if (!gl || !gl.handle || typeof gl.handle.setHidden !== 'function') return;
    var h = view.layerMode ? layerHidden() : {};
    if (gesture && gesture.kind === 'move') { h[gesture.i] = true; if (gesture.j >= 0) h[gesture.j] = true; }
    // a quick-build tool re-editing a group: its old pieces hide while the preview shows the new shape
    if (previewReq && previewReq.hide != null) state.pieces.forEach(function (p, i) { if (p.g === previewReq.hide) h[i] = true; });
    try { gl.handle.setHidden(h); } catch (e) {}
    dirty.render = true;
  }
  var layerVisKey = '';
  function rebuildLayerVis() {
    var key = view.layerMode ? buildVer + ':' + view.layer + ':' + (state.mirror ? 1 : 0) + ':' + AX() : '';
    if (key === layerVisKey) return;
    layerVisKey = key;
    var G = gl.layerVis; clearGroup(G);
    G.visible = view.layerMode;
    if (!view.layerMode) return;
    var L = view.layer, y = vy(L), O2 = getOcc();
    // the veil: a light sheet at the bottom of the layer; what is below shows faintly through it
    var veil = new THREE.Mesh(new THREE.PlaneGeometry(GX, GZ).rotateX(-Math.PI / 2), basicMat(0xf4f8fd, 0.7, { noDepthWrite: true, side: THREE.DoubleSide }));
    var SH = 0.19;   // studs of the pieces below stick up about this far: the sheet lies just above them
    veil.position.set(GX / 2, y + SH, GZ / 2); veil.renderOrder = 2; G.add(veil);
    // the centre row: one stud wide
    var az = axisZ(), cw = AX() ? 2 : 1;   // the middle: one stud row, or the two rows either side of the line
    var cs = new THREE.Mesh(new THREE.PlaneGeometry(GX, cw).rotateX(-Math.PI / 2), basicMat(0x1c6fd0, 0.16, { noDepthWrite: true, side: THREE.DoubleSide }));
    cs.position.set(GX / 2, y + SH + 0.004, az); cs.renderOrder = 3; G.add(cs);
    var cl = [];
    for (var x = 0; x < GX; x++) cl.push(x + 0.15, y + SH + 0.01, az, x + 0.85, y + SH + 0.01, az);
    var cln = segs(cl, lineMat(0x1c6fd0, 0.8)); cln.renderOrder = 4; G.add(cln);
    // studs directly below this layer: a piece placed over them holds; squares for pieces directly above (hidden)
    var below = [], above = [], slice = [], sliceE = [];
    for (var z = 0; z < GZ; z++) for (x = 0; x < GX; x++) {
      if (L > 0) { var b = O2[x + GX * (L - 1 + GY * z)]; if (b >= 0 && O2[x + GX * (L + GY * z)] < 0) below.push([x, z]); }
      if (L + 1 < GY) { var a = O2[x + GX * (L + 1 + GY * z)]; if (a >= 0 && O2[x + GX * (L + GY * z)] < 0) above.push([x, z]); }
    }
    if (below.length) {
      var im = new THREE.InstancedMesh(new THREE.CircleGeometry(0.27, 14).rotateX(-Math.PI / 2), basicMat(0x1c6fd0, 0.75, { noDepthWrite: true }), below.length);
      var m4 = new THREE.Matrix4();
      below.forEach(function (c, i) { m4.makeTranslation(c[0] + 0.5, y + SH + 0.012, c[1] + 0.5); im.setMatrixAt(i, m4); });
      im.renderOrder = 5; G.add(im);
    }
    if (above.length) {
      var ae = [];
      above.forEach(function (c) { var x0 = c[0] + 0.12, z0 = c[1] + 0.12, x1 = c[0] + 0.88, z1 = c[1] + 0.88, yy = y + SH + 0.015;
        ae.push(x0, yy, z0, x1, yy, z0, x1, yy, z0, x1, yy, z1, x1, yy, z1, x0, yy, z1, x0, yy, z1, x0, yy, z0); });
      var al = segs(ae, lineMat(0x5b667a, 0.55)); al.renderOrder = 5; G.add(al);
    }
    // tall pieces passing through this layer: their slice as a see-through box with an outline
    state.pieces.forEach(function (p) {
      if (!(p.y < L && p.y + p.sy > L)) return;
      cellsOf(p).forEach(function (c) { if (c.y === L) slice.push([c.x + 0.04, y + 0.02, c.z + 0.04, 0.92, LY * 0.96, 0.92]); });
      boxEdges(p.x + 0.02, y + 0.02, p.z + 0.02, p.x + p.sx - 0.02, y + LY, p.z + p.sz - 0.02, sliceE);
    });
    if (slice.length) { var si = instBoxes(slice, 0x8a95a5, 0.3); si.renderOrder = 6; G.add(si); }
    if (sliceE.length) { var sl = segs(sliceE, lineMat(0x18202e, 0.9)); sl.renderOrder = 7; G.add(sl); }
    vlabel('lnose', 'Nose', [GX + 0.2, y, axisZ()]);
  }
  // the layer in words, relative to the plane ("top of the body"), 1-based for players
  function bodyRange() {
    var lz = looseList(stats), lo = Infinity, hi = -Infinity;
    state.pieces.forEach(function (p, i) {
      if (NOT_BODY[p.k] || !kind(p.k) || lz.indexOf(i) >= 0) return;
      if (!(p.z <= CZ && p.z + p.sz > CZ)) return;
      lo = Math.min(lo, p.y); hi = Math.max(hi, p.y + p.sy);
    });
    return hi > lo ? [lo, hi] : null;
  }
  function layerWords(L) {
    var b = bodyRange(), w;
    if (!b) w = L === 0 ? 'on the build plate' : levelText(L) + ' up';
    else if (L === b[1]) w = 'top of the body';
    else if (L > b[1]) w = (L - b[1]) + (L - b[1] === 1 ? ' plate' : ' plates') + ' above the body';
    else if (L >= b[0]) {
      var k = L - b[0];
      w = BS > 1 && k % BS === 0 ? 'inside the body, brick row ' + (k / BS + 1) : 'inside the body';
    } else if (L === 0) w = 'on the build plate, under the body';
    else w = (b[0] - L) + (b[0] - L === 1 ? ' plate' : ' plates') + ' under the body';
    var plates = 0;
    state.pieces.forEach(function (p) { if (PLATEK.indexOf(p.k) >= 0 && p.y === L) plates++; });
    if (plates && !/body$/.test(w)) w += ', wing layer';
    return w;
  }
  function updateLayerReadout() {
    if (!el.layerTxt) return;
    var L = view.layer, words = layerWords(L);
    el.layerTxt.textContent = 'Layer ' + (L + 1) + ': ' + words;
    el.layerTxt.title = levelText(L) + ', ' + fmt(L * CELL * LY, 2) + ' m above the plate';
    el.layer.setAttribute('aria-valuetext', 'Layer ' + (L + 1) + ', ' + words);
    if (el.layerInfo) {
      if (!view.layerMode) { el.layerInfo.hidden = true; return; }
      var here = 0, up = 0;
      state.pieces.forEach(function (p) { if (p.y > L || (p.y < L && p.y + p.sy > L)) up++; else if (p.y === L) here++; });
      el.layerInfo.hidden = false;
      el.layerInfo.textContent = here + (here === 1 ? ' piece' : ' pieces') + ' on this layer' + (up ? ' · ' + up + ' hidden above' : '');
    }
  }

  // ---------------------------------------------------------------- targets in layer mode: straight down onto the current layer
  function layerTarget(cx, cy, tool) {
    var L = view.layer, gr = gridRay(rayAt(cx, cy)), o = gr.o, d = gr.d;
    if (Math.abs(d[1]) < 1e-9) return null;
    var t = (L - o[1]) / d[1];
    if (!(t > 0)) return null;
    var px = o[0] + d[0] * t, pz = o[2] + d[2] * t;
    if (px < 0 || pz < 0 || px >= GX || pz >= GZ) return null;
    var x = Math.floor(px), z = Math.floor(pz);
    if (tool === 'place') return { type: L ? 'layer' : 'plate', lm: true, t: t, idx: -1, cell: null, n: [0, 1, 0], adj: [x, L, z], point: [px, L, pz] };
    var i = occAt(x, L, z);
    if (i < 0) return null;
    return { type: 'piece', lm: true, t: t, idx: i, py: state.pieces[i].y, cell: [x, L, z], n: [0, 1, 0], adj: [x, L + 1, z], point: [px, L, pz] };
  }
  // the topmost piece below the layer at a cell (for the "it is on a lower layer" hint)
  function pieceBelow(x, z) {
    for (var y = view.layer - 1; y >= 0; y--) { var i = occAt(x, y, z); if (i >= 0) return { i: i, y: y }; }
    return null;
  }
  function layerGhost(T) {
    var s = curSize();
    return { k: sel.k, x: clamp(T.adj[0] - Math.floor((s[0] - 1) / 2), 0, GX - s[0]), y: clamp(view.layer, 0, GY - s[1]),
             z: clamp(T.adj[2] - Math.floor((s[2] - 1) / 2), 0, GZ - s[2]), sx: s[0], sy: s[1], sz: s[2], r: curRot(), u: curFlip(), c: curColor() };
  }
  // ghost nudge: arrow keys shift the ghost from where the pointer put it (reset by the next click or Esc)
  function applyGhostOff(g) {
    if (!ghostOff.x && !ghostOff.z) return g;
    var t = clone(g);
    t.x = clamp(t.x + ghostOff.x, 0, GX - t.sx); t.z = clamp(t.z + ghostOff.z, 0, GZ - t.sz);
    return t;
  }
  function resetGhostOff() { if (ghostOff.x || ghostOff.z) { ghostOff.x = ghostOff.z = 0; dirty.hover = true; schedule(); } }
  function offText() {
    var t = [];
    if (ghostOff.x) t.push(Math.abs(ghostOff.x) + (ghostOff.x > 0 ? ' toward the nose' : ' toward the tail'));
    if (ghostOff.z) t.push(Math.abs(ghostOff.z) + (ghostOff.z > 0 ? ' to the right' : ' to the left'));
    return t.length ? 'Ghost moved ' + t.join(', ') + ' (Esc resets).' : '';
  }
  // arrow keys follow the screen: the grid direction (x or z) that looks most like "up" / "right" from where the camera stands
  function arrowDir(key) {
    var fx = -Math.cos(cam.yaw), fz = -Math.sin(cam.yaw);   // ground direction the camera looks along (screen up)
    var rx = -fz, rz = fx;                                     // screen right
    var vx, vz;
    if (key === 'ArrowUp') { vx = fx; vz = fz; } else if (key === 'ArrowDown') { vx = -fx; vz = -fz; }
    else if (key === 'ArrowRight') { vx = rx; vz = rz; } else { vx = -rx; vz = -rz; }
    return Math.abs(vx) >= Math.abs(vz) ? [vx > 0 ? 1 : -1, 0] : [0, vz > 0 ? 1 : -1];
  }

  // ---------------------------------------------------------------- Move tool (key M): drag a piece (and its mirror twin), nudge with keys
  function clearMoveSel() { moveSel = null; if (gl && gl.selg) gl.selg.visible = false; dirty.render = true; }
  function selectForMove(i) {
    var p = state.pieces[i]; if (!p) { clearMoveSel(); return; }
    var j = findMirrorIdx(i);
    moveSel = { i: i, j: j, p: clone(p), q: j >= 0 ? clone(state.pieces[j]) : null };
    dirty.render = true; schedule();
  }
  function moveSelValid() {
    if (!moveSel) return false;
    var p = state.pieces[moveSel.i];
    if (!p || !samePiece(p, moveSel.p) || (moveSel.j >= 0 && (!state.pieces[moveSel.j] || !samePiece(state.pieces[moveSel.j], moveSel.q)))) { clearMoveSel(); return false; }
    return true;
  }
  function updateSelBoxes() {
    if (!gl || !gl.selg) return;
    var on = sel.tool === 'move' && moveSelValid() && !(gesture && gesture.kind === 'move');
    gl.selg.visible = on;
    if (!on) return;
    setBoxHL(gl.selA, state.pieces[moveSel.i], 0x1c6fd0);
    gl.selB.visible = moveSel.j >= 0;
    if (moveSel.j >= 0) setBoxHL(gl.selB, state.pieces[moveSel.j], 0x1c6fd0);
  }
  // where piece i (and twin j) would be after a shift; validity and hold
  function movedPair(i, j, dx, dy, dz) {
    var p = state.pieces[i], q = j >= 0 ? state.pieces[j] : null;
    var np = clone(p); np.x += dx; np.y += dy; np.z += dz;
    var nq = null;
    if (q) { nq = clone(q); nq.x += dx; nq.y += dy; nq.z -= dz; }
    var others = state.pieces.filter(function (r, k) { return k !== i && k !== j; });
    var ok = C.canPlace(others, np) && (!nq || C.canPlace(others.concat([np]), nq));
    // only pieces that hold to the plane count (a piece clipped to a loose piece is loose too)
    var lz = looseList(stats), lset = {}; lz.forEach(function (k) { lset[k] = 1; });
    var body = state.pieces.filter(function (r, k) { return k !== i && k !== j && !lset[k]; });
    var att = ok && (holds(body, np) || (nq && holds(body, nq) && holds(body.concat([nq]), np)));
    return { np: np, nq: nq, ok: ok, att: !!att };
  }
  function startMove(T, e) {
    var i = T.idx; selectForMove(i);
    var p = state.pieces[i];
    var py = T.point ? T.point[1] : p.y;   // drag across the horizontal plane through the grabbed point
    var P = planeAt(e.clientX, e.clientY, py);
    gesture = { kind: 'move', id: e.pointerId, i: i, j: moveSel.j, py: py, p0: P, dx: 0, dz: 0, moved: false, res: null, x0: e.clientX, y0: e.clientY };
    capture(e);
    hideHover();
    setHint('Drag it to a new spot. Let go on "No room" and it goes back.', 'good');
  }
  function planeAt(cx, cy, yLayer) {
    var gr = gridRay(rayAt(cx, cy)), o = gr.o, d = gr.d;
    if (Math.abs(d[1]) < 1e-9) return null;
    var t = (yLayer - o[1]) / d[1];
    if (!(t > 0)) return null;
    return [o[0] + d[0] * t, o[2] + d[2] * t];
  }
  function moveDrag(e) {
    var g = gesture;
    if (!g.moved && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 4) return;
    var P = planeAt(e.clientX, e.clientY, g.py);
    if (!P || !g.p0) return;
    var p = state.pieces[g.i];
    var dx = clamp(Math.floor(P[0]) - Math.floor(g.p0[0]), -p.x, GX - p.sx - p.x);
    var dz = clamp(Math.floor(P[1]) - Math.floor(g.p0[1]), -p.z, GZ - p.sz - p.z);
    if (g.j >= 0) { var q = state.pieces[g.j]; dz = clamp(dz, q.z + q.sz - GZ, q.z); }
    if (!g.moved) { g.moved = true; applyHidden(); }
    if (dx === g.dx && dz === g.dz && g.res) return;
    g.dx = dx; g.dz = dz;
    var r = g.res = movedPair(g.i, g.j, dx, 0, dz);
    var mode = !r.ok ? 'bad' : r.att ? 'hold' : 'loose';
    if (!dx && !dz) mode = 'hold';
    gl.hl.children.forEach(function (c) { c.visible = false; });
    gl.ghost.visible = gl.ghostM.visible = false;
    setGhost(gl.ghost, gl.ghostBox, r.np, mode);
    if (r.nq) setGhost(gl.ghostM, gl.ghostBoxM, r.nq, mode);
    showGhostTag(r.np, mode);
    setHint(mode === 'bad' ? 'No room here: let go and it goes back.' : mode === 'loose' ? 'Loose here: it would only touch side by side.' : 'Holds here.', mode === 'bad' ? 'bad' : mode === 'loose' ? 'warn' : 'good');
    dirty.render = true; schedule();
  }
  function endMove(cancel) {
    var g = gesture; if (!g || g.kind !== 'move') return;
    gesture = null;
    gl.ghost.visible = gl.ghostM.visible = false;
    gl.hl.children.forEach(function (c) { c.visible = false; });
    applyHidden();
    if (!cancel && g.moved && (g.dx || g.dz)) {
      var r = g.res || movedPair(g.i, g.j, g.dx, 0, g.dz);
      if (!r.ok) { snd('error'); setStatus('No room there: the piece went back.', true); }
      else {
        var before = snapshot();
        var p = state.pieces[g.i]; p.x = r.np.x; p.z = r.np.z;
        if (g.j >= 0 && r.nq) { var q = state.pieces[g.j]; q.x = r.nq.x; q.z = r.nq.z; }
        if (commit(before, 'Move')) { buildChanged(); snd('place'); }
        selectForMove(g.i);
        setStatus(r.att ? 'Moved. It holds.' : 'Moved. It is loose here: lock it with a piece above or below.', !r.att);
      }
    } else if (!g.moved) setStatus('Selected. Arrow keys nudge it, PgUp / PgDn lift it, Delete removes it.');
    dirty.hover = dirty.render = true; schedule();
  }
  // nudges: each burst of key presses is one undo step
  function nudgePiece(dx, dy, dz) {
    if (!moveSelValid()) return false;
    var r = movedPair(moveSel.i, moveSel.j, dx, dy, dz);
    var p = state.pieces[moveSel.i], np = r.np;
    if (np.x < 0 || np.z < 0 || np.y < 0 || np.x + np.sx > GX || np.y + np.sy > GY || np.z + np.sz > GZ || (r.nq && (r.nq.z < 0 || r.nq.z + r.nq.sz > GZ))) {
      snd('error'); setStatus('It is at the edge of the build area.', true); return true;
    }
    if (!r.ok) { snd('error'); setStatus('No room there.', true); return true; }
    if (!nudge) nudge = { before: snapshot(), timer: 0 };
    clearTimeout(nudge.timer);
    nudge.timer = setTimeout(flushNudge, 1100);
    p.x = np.x; p.y = np.y; p.z = np.z;
    if (r.nq) { var q = state.pieces[moveSel.j]; q.x = r.nq.x; q.y = r.nq.y; q.z = r.nq.z; }
    moveSel.p = clone(p); moveSel.q = moveSel.j >= 0 ? clone(state.pieces[moveSel.j]) : null;
    buildChangedLive();
    snd('click', 40);
    setStatus((r.att ? 'Nudged. It holds.' : 'Nudged. Loose here.') + (dy ? ' Bottom on layer ' + (np.y + 1) + '.' : ''), !r.att);
    return true;
  }
  function flushNudge() {
    if (!nudge) return;
    var n = nudge; nudge = null; clearTimeout(n.timer);
    var keep = moveSel;
    if (commit(n.before, 'Nudge')) { buildChanged(); }
    moveSel = keep;
  }
  function deleteSelected() {
    if (!moveSelValid()) return false;
    flushNudge();
    var i = moveSel.i, j = moveSel.j;
    edit(function () { [i, j].filter(function (k) { return k >= 0; }).sort(function (a, b) { return b - a; }).forEach(function (k) { state.pieces.splice(k, 1); }); }, 'Delete');
    snd('erase'); setStatus(j >= 0 ? 'Removed both mirror pieces. Undo brings them back.' : 'Removed. Undo brings it back.');
    clearMoveSel();
    return true;
  }

  // ---------------------------------------------------------------- centre line help
  var CENTRE_TXT = 'The centre line is one stud wide: use an odd width here, or put an odd-width centre plate on the body first and build the wing halves on top.';
  function centreTxt() { return AX() ? 'The middle line runs between two rows: use an even width here, or put an even-width centre plate on the body first and build the wing halves on top.' : CENTRE_TXT; }
  // an odd-width piece one stud off the centre line with nothing to balance it: "Centre it" moves it onto the line
  function offCentre(i) {
    var p = state.pieces[i]; if (!p || !centrable(p.sz)) return false;
    var zc = centreZ(p.sz);
    if (Math.abs(p.z - zc) !== 1) return false;
    if (findMirrorIdx(i) >= 0) return false;
    var mz = mirZ(p);   // where its twin would be
    for (var j = 0; j < state.pieces.length; j++) { var q = state.pieces[j]; if (j !== i && q.k === p.k && q.z === mz && q.x === p.x && q.y === p.y && q.sx === p.sx && q.sz === p.sz) return false; }
    var t = clone(p); t.z = zc;
    return C.canPlace(state.pieces.filter(function (q, k) { return k !== i; }), t);
  }
  function centreIt(i) {
    if (!offCentre(i)) return false;
    var p = state.pieces[i], zc = centreZ(p.sz);
    edit(function () { state.pieces[i].z = zc; }, 'Centre it');
    snd('place');
    setStatus('Centred on the centre line.');
    return true;
  }
  // a mirrored pair of plates that end at the body side by side but rest on nothing: raise them one layer above the body top and
  // put an odd-width centre plate on the body under their inner ends, so its studs hold both halves
  function sidesTouch(a, b) {
    if (!(a.y < b.y + b.sy && b.y < a.y + a.sy)) return false;
    var tx = (a.x + a.sx === b.x || b.x + b.sx === a.x) && a.z < b.z + b.sz && b.z < a.z + a.sz;
    var tz = (a.z + a.sz === b.z || b.z + b.sz === a.z) && a.x < b.x + b.sx && b.x < a.x + a.sx;
    return tx || tz;
  }
  function centrePlateFix(i, pieces) {
    pieces = pieces || state.pieces;
    var P = pieces[i]; if (!P || PLATEK.indexOf(P.k) < 0 || !state.mirror) return null;
    var Mi = -1, mp = mir(P);
    if (!mp) return null;
    for (var j = 0; j < pieces.length; j++) if (j !== i && samePiece(pieces[j], mp)) { Mi = j; break; }
    if (Mi < 0) return null;
    var R0 = P.z > CZ ? P : pieces[Mi], k = R0.z - CZ;
    if (k < 1 || k > 3) return null;
    var onMid = function (b) { return b.z <= CZ + AX() && b.z + b.sz > CZ; };
    var others = pieces.filter(function (q, n) { return n !== i && n !== Mi; });
    var st; try { st = C.analyze(others, state); } catch (e) { return null; }
    var lz = {}; (st.loose || []).forEach(function (n) { lz[n] = 1; });
    // body pieces on the centre line beside the pair
    var yT = -1, touch = false;
    others.forEach(function (b, n) {
      if (lz[n] || NOT_BODY[b.k] || !onMid(b)) return;
      if (b.x >= P.x + P.sx || P.x >= b.x + b.sx) return;
      if (sidesTouch(P, b) || sidesTouch(pieces[Mi], b)) touch = true;
      if (b.y <= P.y + P.sy) yT = Math.max(yT, b.y + b.sy);
    });
    if (!touch || yT < 0 || yT + 2 > GY) return null;
    var K = kind('plate'); if (!K) return null;
    var cands = [];
    K.sizes.forEach(function (s) {
      if (s[1] !== 1) return;
      [0, 1].forEach(function (r) {
        var o = orientK(K, s, r);
        var zc0 = centreZ(o[2]);
        if (!centrable(o[2]) || zc0 + o[2] - 1 < R0.z) return;   // centred on the middle line and reaching under the inner ends of the halves
        cands.push({ o: o, r: r, score: o[2] * 100 + Math.abs(o[0] - P.sx) + (o[0] < P.sx ? 50 : 0) });
      });
    });
    cands.sort(function (a, b) { return a.score - b.score; });
    var P2 = clone(P), M2 = clone(pieces[Mi]); P2.y = M2.y = yT + 1;
    for (var c = 0; c < cands.length; c++) {
      var o = cands[c].o, x0 = P.x + Math.floor((P.sx - o[0]) / 2);
      for (var dxx = 0; dxx < 6; dxx++) {
        var xs = [x0 + dxx, x0 - dxx];
        for (var q = 0; q < 2; q++) {
          var cx = clamp(xs[q], 0, GX - o[0]);
          if (cx + o[0] <= P.x || cx >= P.x + P.sx) continue;   // must sit under the halves
          var Cp = { k: 'plate', x: cx, y: yT, z: centreZ(o[2]), sx: o[0], sy: 1, sz: o[2], r: cands[c].r, u: 0, c: P.c };
          if (P.g != null) Cp.g = P.g;
          if (!C.canPlace(others, Cp)) continue;
          var a1 = others.concat([Cp]);
          if (!C.canPlace(a1, P2)) continue;
          var a2 = a1.concat([P2]);
          if (!C.canPlace(a2, M2)) continue;
          var out = a2.concat([M2]), s2;
          try { s2 = C.analyze(out, state); } catch (e) { continue; }
          var n0 = others.length, lz2 = s2.loose || [];
          if (lz2.indexOf(n0) >= 0 || lz2.indexOf(n0 + 1) >= 0 || lz2.indexOf(n0 + 2) >= 0) continue;
          return { pieces: out, centre: Cp };
        }
      }
    }
    return null;
  }
  function applyCentrePlate(i) {
    var f = centrePlateFix(i);
    if (!f) { snd('error'); setStatus('No room for a centre plate there. Try "Lock loose pieces".', true); return false; }
    edit(function () { state.pieces = f.pieces; }, 'Centre plate');
    snd('place');
    flashPieces([f.centre]);
    setStatus('Added a ' + f.centre.sz + '-wide centre plate on the body and set both wing halves on it: they hold now.');
    return true;
  }
  // the first centre-line problem worth a one-click fix, or null
  // the body's width across the middle: an even-width body wants the line between two rows, an odd one a stud row
  function axisOffer() {
    var lz = looseList(stats), z0 = Infinity, z1 = -Infinity;
    state.pieces.forEach(function (b, i) {
      if (NOT_BODY[b.k] || !kind(b.k) || lz.indexOf(i) >= 0 || !(b.z <= CZ + 1 && b.z + b.sz > CZ)) return;
      z0 = Math.min(z0, b.z); z1 = Math.max(z1, b.z + b.sz);
    });
    if (!(z1 > z0)) return null;
    // a body built of side-by-side rows: take in the rows lying right beside the middle ones too (a 3-wide body is not 2 wide)
    for (var grow = true, guard = 0; grow && guard < 8; guard++) {
      grow = false;
      state.pieces.forEach(function (b, i) {
        if (NOT_BODY[b.k] || !kind(b.k) || lz.indexOf(i) >= 0 || b.z > z1 || b.z + b.sz < z0) return;
        if (b.z < z0 || b.z + b.sz > z1) { z0 = Math.min(z0, b.z); z1 = Math.max(z1, b.z + b.sz); grow = true; }
      });
    }
    var w = z1 - z0, mid = (z0 + z1) / 2;
    if (AX() === 0 && w % 2 === 0 && mid === CZ + 1)
      return { id: 'ax1:' + w, text: 'Your body is ' + w + ' studs wide: put the middle line between two rows?', label: 'Between two rows', fn: function () { setAxis(1); } };
    if (AX() === 1 && w % 2 === 1 && mid === CZ + 0.5)
      return { id: 'ax0:' + w, text: 'Your body is ' + w + (w === 1 ? ' stud' : ' studs') + ' wide: put the middle line on its stud row?', label: 'On a stud row', fn: function () { setAxis(0); } };
    return null;
  }
  function centreIssue() {
    if (!stats) return null;
    var ao = axisOffer(); if (ao) return ao;
    var lz = looseList(stats);
    for (var a = 0; a < lz.length; a++) {
      var i = lz[a], p = state.pieces[i];
      if (!p || PLATEK.indexOf(p.k) < 0 || !state.mirror || p.z <= CZ) continue;
      var f = centrePlateFix(i);
      if (f) return { id: 'cp' + i + ':' + buildVer, text: 'These wing plates end at the body but do not rest on it, so they are loose. ' + (AX() ? 'An even-width' : 'An odd-width') + ' centre plate on the body holds both halves.', label: 'Add a centre plate', fn: function () { applyCentrePlate(i); } };
    }
    for (var n = 0; n < state.pieces.length; n++) if (offCentre(n)) {
      var q = state.pieces[n];
      return { id: 'oc' + n + ':' + buildVer, text: 'This ' + q.sx + '×' + q.sz + ' ' + (kind(q.k) ? kind(q.k).name.toLowerCase() : 'piece') + ' is one stud off the middle line, so the plane is lopsided.', label: 'Centre it', idx: n,
               fn: (function (k) { return function () { centreIt(k); }; })(n) };
    }
    return null;
  }
  function renderFixBar() {
    if (isSimple() && el.fixBar) { el.fixBar.hidden = true; return; }
    if (!el.fixBar) return;
    var f = gl ? centreIssue() : null;
    if (!f || fixDismissed === f.id.split(':')[0]) { el.fixBar.hidden = true; el.fixBar._f = null; return; }
    el.fixBar._f = f;
    el.fixTxt.textContent = f.text;
    el.fixBtn.textContent = f.label;
    el.fixBar.hidden = false;
  }

  // ---------------------------------------------------------------- "Lock loose pieces" (BF.core.lockLoose)
  function canLock() { return typeof C.lockLoose === 'function'; }
  function lockLoosePieces() {
    if (!canLock()) { setStatus('This version cannot lock pieces by itself yet: put a plate across each seam.', true); return; }
    var before = looseList(stats).length;
    if (!before) { setStatus('Nothing is loose.'); return; }
    var res = null;
    try { res = C.lockLoose(clone(state.pieces), state); } catch (e) { if (window.console) console.error(e); }
    if (!res || !Array.isArray(res.pieces)) { snd('error'); setStatus('Could not lock them: put a plate across each seam.', true); return; }
    var old = state.pieces, added = Array.isArray(res.added) ? res.added : res.pieces.filter(function (q) { return !old.some(function (o) { return samePiece(o, q); }); });
    edit(function () { state.pieces = res.pieces.filter(function (q) { return q && kind(q.k); }); }, 'Lock loose pieces');
    runAnalyze(); dirty.stats = false; dirty.overlay = true; schedule();
    var left = looseList(stats).length, n = added.length;
    if (n) { snd('place'); flashPieces(added); } else snd('error');
    var msg = 'Added ' + n + (n === 1 ? ' plate.' : ' plates.');
    if (left) msg += ' ' + left + (left === 1 ? ' piece still loose: it touches nothing.' : ' pieces still loose: they touch nothing.');
    else msg += ' Nothing is loose now.';
    setStatus(msg, left > 0);
  }
  function flashPieces(list) {
    if (!gl || !list || !list.length) return;
    flash = { list: clone(list), t0: performance.now() };
    dirty.render = true; schedule();
  }
  function updateFlash(now) {
    var G = gl.flashg;
    if (!flash) { if (G.children.length) clearGroup(G); return false; }
    var t = (now - flash.t0) / 1000;
    if (t > 2.6) { flash = null; clearGroup(G); return false; }
    if (!G.children.length) {
      var e = [], fills = [];
      flash.list.forEach(function (p) {
        boxEdges(p.x - .06, vy(p.y) - .06, p.z - .06, p.x + p.sx + .06, vy(p.y + p.sy) + .06, p.z + p.sz + .06, e);
        fills.push([p.x - .04, vy(p.y) - .04, p.z - .04, p.sx + .08, vy(p.sy) + .08, p.sz + .08]);
      });
      var f = instBoxes(fills, 0xf7c614, 0.5); f.material.depthTest = false; f.renderOrder = 45; G.add(f);
      var ln = segs(e, lineMat(0xb08a00, 1, { depthTest: false })); ln.renderOrder = 46; G.add(ln);
    }
    var k = 0.5 + 0.5 * Math.cos(t * Math.PI * 2.2);
    G.children[0].material.opacity = 0.18 + 0.45 * k * (1 - t / 2.6);
    return true;
  }

  // ---------------------------------------------------------------- tool preview (BF.ui.api.setPreview): translucent pieces, red where bad
  function rebuildPreview() {
    previewDirty = false;
    var G = gl.preview;
    for (var i = G.children.length - 1; i >= 0; i--) {
      var c = G.children[i]; G.remove(c);
      if (c.userData && c.userData.own) disposeTree(c);   // clones share the cached geometry; only the outline is ours
    }
    var R0 = previewReq;
    if (!R0 || !R0.list.length) { dirty.render = true; return; }
    if (!gl.prevCache || gl.prevN > 400) {
      if (gl.prevCache) Object.keys(gl.prevCache).forEach(function (k) { disposeTree(gl.prevCache[k]); });
      gl.prevCache = {}; gl.prevN = 0;
    }
    var badSet = {}; (R0.bad || []).forEach(function (k) { badSet[k] = 1; });
    var good = [], bad = [];
    R0.list.forEach(function (p, n) {
      if (!p || !kind(p.k)) return;
      var b = !!badSet[n], key = [p.k, p.sx, p.sy, p.sz, p.r | 0, p.u | 0, p.c | 0, b ? 1 : 0].join(',');
      var proto = gl.prevCache[key];
      if (!proto) {
        try { proto = R.makePiece(p, { ghost: true, bad: b }); } catch (e) { proto = null; }
        if (!proto) proto = new THREE.Mesh(new THREE.BoxGeometry(p.sx, vy(p.sy), p.sz).translate(p.sx / 2, vy(p.sy) / 2, p.sz / 2), basicMat(b ? 0xd9291c : 0xffffff, 0.5));
        gl.prevCache[key] = proto; gl.prevN++;
      }
      var o = proto.clone();
      o.position.set(p.x, vy(p.y), p.z);
      G.add(o);
      boxEdges(p.x - .02, vy(p.y) - .02, p.z - .02, p.x + p.sx + .02, vy(p.y + p.sy) + .02, p.z + p.sz + .02, b ? bad : good);
    });
    if (good.length) { var lg = segs(good, lineMat(0x1c6fd0, 0.55)); lg.userData.own = true; lg.renderOrder = 30; G.add(lg); }
    if (bad.length) { var lb = segs(bad, lineMat(0xd9291c, 1, { depthTest: false })); lb.userData.own = true; lb.renderOrder = 31; G.add(lb); }
    dirty.render = true;
  }

  // ---------------------------------------------------------------- tools registered through the API (Quick build)
  function isCustom(id) { return !!customTools[id]; }
  function customDef() { return customTools[sel.tool] || null; }
  function registerTool(def) {
    if (!def || typeof def.id !== 'string' || !def.id) return false;
    var id = def.id;
    if (TOOLS.some(function (T) { return T.id === id; })) { if (window.console) console.error('Brick Flyer: tool id "' + id + '" is taken'); return false; }
    if (!uiReady) { readyCbs.push(function () { registerTool(def); }); return true; }
    var old = customTools[id];
    if (old) { if (old.btn && old.btn.parentNode) old.btn.parentNode.removeChild(old.btn); if (old.wrap && old.wrap.parentNode) old.wrap.parentNode.removeChild(old.wrap); }
    else customOrder.push(id);
    var T = { def: def, btn: null, wrap: null };
    var b = btn('tool-' + id, 'btn tool qtool');
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', def.label || id);
    b.title = def.title || def.label || id;
    var ic = mk('span', 'ti'); ic.setAttribute('aria-hidden', 'true');
    if (def.icon) ic.innerHTML = def.icon;
    if (def.icon) b.appendChild(ic);
    b.appendChild(mk('span', 'tl', def.label || id));
    b.addEventListener('click', function () { if (sel.tool === id) setTool('place'); else setTool(id); });
    el.qbTools.appendChild(b);
    T.btn = b;
    var wrap = mk('div', 'toolpanel'); wrap.id = 'toolPanel-' + id; wrap.hidden = true;
    if (def.panel && def.panel.nodeType === 1) wrap.appendChild(def.panel);
    el.toolPanels.appendChild(wrap);
    T.wrap = wrap;
    customTools[id] = T;
    el.qbGroup.hidden = false;
    if (sel.tool === id) setTool(id);
    return true;
  }
  function callTool(name, arg) {
    var T = customDef(); if (!T || typeof T.def[name] !== 'function') return undefined;
    try { return T.def[name](arg); } catch (e) { if (window.console) console.error(e); return undefined; }
  }

  // ---------------------------------------------------------------- the API other modules (shapes.js) build on
  function freshStats() { if (dirty.stats) { dirty.stats = false; runAnalyze(); dirty.overlay = true; schedule(); } return stats; }
  function apiEdit(fn, label) {
    if (typeof fn !== 'function') return false;
    if (gesture && (gesture.kind === 'stroke')) endStroke(false);
    flushNudge();
    var before = snapshot();
    try { fn(state); }
    catch (e) { restoreSnap(before); if (window.console) console.error(e); setStatus('That change could not be made.', true); return false; }
    if (!Array.isArray(state.pieces)) state.pieces = clone(before.p);
    state.pieces = state.pieces.filter(function (p) { return p && kind(p.k); });
    if (state.groups != null && (typeof state.groups !== 'object' || Array.isArray(state.groups))) { if (before.g) state.groups = clone(before.g); else delete state.groups; }
    if (!commit(before, label || 'Edit')) return false;
    clearMoveSel();
    buildChangedLive(); updateUndoBtns(); fixDismissed = '';
    dirty.stats = false; runAnalyze(); dirty.overlay = true;
    saveNow();
    fireChange();
    schedule();
    return true;
  }
  function canPlaceAll(list, ignoreGroup) {
    var bad = [];
    if (!Array.isArray(list)) return { ok: false, bad: [] };
    var base = ignoreGroup == null ? state.pieces : state.pieces.filter(function (p) { return p.g !== ignoreGroup; });
    var O; try { O = C.occupancy(base); } catch (e) { O = null; }
    var mine = {}, badSet = {};
    list.forEach(function (p, n) {
      if (!p || !kind(p.k) || p.x < 0 || p.y < 0 || p.z < 0 || p.x + p.sx > GX || p.y + p.sy > GY || p.z + p.sz > GZ) { badSet[n] = 1; return; }
      var cells = cellsOf(p);
      for (var c = 0; c < cells.length; c++) {
        var q = cells[c];
        if (q.x < 0 || q.y < 0 || q.z < 0 || q.x >= GX || q.y >= GY || q.z >= GZ) { badSet[n] = 1; continue; }
        var key = q.x + GX * (q.y + GY * q.z);
        if (O ? O[key] >= 0 : !C.canPlace(base, p)) badSet[n] = 1;
        if (mine[key] != null && mine[key] !== n) { badSet[n] = 1; badSet[mine[key]] = 1; }
        else mine[key] = n;
      }
    });
    Object.keys(badSet).forEach(function (k) { bad.push(+k); });
    bad.sort(function (a, b) { return a - b; });
    return { ok: !bad.length, bad: bad };
  }
  function previewStats(list, ignoreGroup) {
    var base = ignoreGroup == null ? state.pieces : state.pieces.filter(function (p) { return p.g !== ignoreGroup; });
    try { return C.analyze(base.concat(Array.isArray(list) ? list : []), state); } catch (e) { if (window.console) console.error(e); return null; }
  }
  function setPreview(list, opts) {
    var oldHide = previewReq ? previewReq.hide : null;
    previewReq = Array.isArray(list) && list.length ? { list: clone(list), bad: opts && Array.isArray(opts.bad) ? opts.bad.slice() : [], hide: opts && opts.hideGroup != null ? opts.hideGroup : null } : null;
    if ((previewReq ? previewReq.hide : null) !== oldHide) applyHidden();
    previewDirty = true; schedule();
    if (isSimple() && el.sNext) renderSimple();   // v7b: the next-step sentence follows the open part's panel
  }
  function apiPick(evt) {
    var none = { type: null, cell: null, face: null, pieceIndex: -1, point: null };
    if (!gl || !evt) return none;
    if (view.layerMode) {
      var T = layerTarget(evt.clientX, evt.clientY, 'place');
      if (!T) return none;
      var x = T.adj[0], z = T.adj[2], L = view.layer, i = occAt(x, L, z);
      if (i >= 0) return { type: 'piece', cell: [x, L, z], face: [0, 1, 0], pieceIndex: i, point: T.point.slice() };
      var b = pieceBelow(x, z);
      if (b) return { type: 'piece', cell: [x, b.y, z], face: [0, 1, 0], pieceIndex: b.i, point: [T.point[0], b.y + 1, T.point[2]] };
      return { type: L ? 'layer' : 'plate', cell: [x, L, z], face: [0, 1, 0], pieceIndex: -1, point: T.point.slice() };
    }
    var ray = rayAt(evt.clientX, evt.clientY);
    var M = march(ray, { plate: false, layer: 0 });   // a piece under the pointer wins over the work layer floating above it
    if (!M || M.type !== 'piece') M = march(ray, { plate: true, layer: view.layer });
    if (!M) return none;
    if (M.type === 'piece') return { type: 'piece', cell: M.cell.slice(), face: M.n.slice(), pieceIndex: M.idx, point: M.point.slice() };
    return { type: M.type, cell: M.adj.slice(), face: [0, 1, 0], pieceIndex: -1, point: M.point.slice() };
  }
  function apiPlanePoint(evt, yLayer) {
    if (!gl || !evt) return null;
    return planeAt(evt.clientX, evt.clientY, +yLayer || 0);
  }
  var api = {
    getState: function () { return state; },
    getPieces: function () { return state.pieces; },
    getStats: function () { return freshStats(); },
    edit: apiEdit,
    canPlaceAll: canPlaceAll,
    setPreview: setPreview,
    previewStats: previewStats,
    pick: apiPick,
    planePoint: apiPlanePoint,
    toScreen: function (x, y, z) { return toScreen(x, y, z); },
    requestRender: function () { dirty.render = true; schedule(); },
    registerTool: registerTool,
    activateTool: function (id) { if (id === sel.tool) return true; if (!isCustom(id) && !TOOLS.some(function (T) { return T.id === id; })) return false; setTool(id); return true; },
    activeTool: function () { return sel.tool; },
    setStatus: function (t, bad) { setStatus(t, bad); },
    sound: function (name) { snd(name); },
    selectedColor: function () { return sel.c; },
    onChange: function (cb) { if (typeof cb === 'function') changeCbs.push(cb); }
  };
  function whenReady(cb) {
    if (typeof cb !== 'function') return;
    if (uiReady) { try { cb(); } catch (e) { if (window.console) console.error(e); } }
    else readyCbs.push(cb);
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
    var rt = (s.runTime != null && isFinite(s.runTime)) ? s.runTime : s.burnTime;   // v6.2: the longest any engine runs (fuel, battery or its own)
    var run = rt > 0 ? fmt(rt, 1) + ' s' : (s.thrust > 0 ? 'short burst' : 'no engine');
    row('Pieces', String(s.n));
    row('Loose pieces', loose.length ? String(loose.length) : 'none', loose.length ? 'bad' : 'good');
    row('Weight', fmt(s.mass, 1) + ' kg');
    row('Wing area', fmt(s.wingArea, 2) + ' m²');
    row('Wing shape', s.aspect > 0 ? fmt(s.aspect, 1) + (s.aspect >= 6 ? ' long' : s.aspect >= 3 ? ' medium' : ' stubby') : '-');
    row('Thrust', fmt(s.thrust, 0) + ' N');
    row('Engine run', run);
    var nBat = 0; state.pieces.forEach(function (p) { if (p.k === 'battery') nBat++; });
    if (nBat || s.charge > 0) row('Charge', (s.charge > 0 ? fmt(s.charge, s.charge < 10 ? 1 : 0) : '0') + ' · ' + nBat + (nBat === 1 ? ' battery' : ' batteries'));
    row('Air drag', fmt(s.cda, 2));
    row('Launch speed', fmt(s.launchSpeed, 1) + ' m/s');

    // v6.2: one line per engine (stats.engines), when the core gives them
    if (Array.isArray(s.engines) && s.engines.length) {
      var RUNS = { fuel: 'fuel', battery: 'battery', own: 'own fuel', spring: 'rubber band' };
      s.engines.slice(0, 6).forEach(function (en) {
        var K = kind(en.k), v = fmt(en.thrust, 0) + ' N';
        if (en.runs) v += ' · ' + (RUNS[en.runs] || en.runs);
        if (en.time > 0) v += ' · ' + fmt(en.time, 1) + ' s';
        var blocked = en.blocked > 0.05;
        if (blocked) v += ' · ' + Math.round(en.blocked * 100) + '% blocked';
        row(K ? K.name : en.k, v, blocked ? 'bad eng' : 'eng');
      });
      if (s.engines.length > 6) row('More engines', String(s.engines.length - 6), 'eng');
    }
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
      // one continuous scale, so equal changes move the marker by about the same amount and it never jumps;
      // where "tail-heavy" or "nose-heavy" begins depends on the plane, so the colour borders move to stay true
      if (s.margin < 0) tailW = true;
      var pct = balPct(s.margin), b1 = 31, b2 = 72;
      if (tailW) { if (pct > b1 - 1.5) b1 = Math.min(pct + 1.5, 96); if (b2 < b1) b2 = b1; }
      else if (noseW) { if (pct < b2 + 1.5) b2 = Math.max(pct - 1.5, 4); if (b1 > b2) b1 = b2; }
      else { if (pct < b1 + 1.5) b1 = Math.max(pct - 1.5, 2); if (pct > b2 - 1.5) b2 = Math.min(pct + 1.5, 98); }
      el.balMark.style.left = pct.toFixed(1) + '%';
      bal.style.setProperty('--b1', b1.toFixed(1) + '%'); bal.style.setProperty('--b2', b2.toFixed(1) + '%');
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
    var lockShown = false;
    warn.forEach(function (w) {
      var isL = /loose/i.test(w), li = mk('li', isL ? 'loose' : null, w);
      if (isL && loose.length && canLock() && !lockShown) {
        lockShown = true;
        var lb = btn('lockLooseW', 'btn sm lockbtn', 'Lock loose pieces');
        lb.title = 'Add plates over the seams so loose pieces hold (one undo step)';
        lb.addEventListener('click', lockLoosePieces);
        li.appendChild(document.createTextNode(' ')); li.appendChild(lb);
      }
      el.warn.appendChild(li);
    });
    if (el.lockBtn) el.lockBtn.hidden = !(loose.length && canLock());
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
    else if (loose.length) why = isSimple() ? (loose.length === 1 ? 'A piece is not attached' : loose.length + ' pieces not attached') : loose.length + (loose.length === 1 ? ' loose piece' : ' loose pieces');
    else if (!s.canFly) why = isSimple() ? 'See the note on the right.' : 'See the warnings.';
    else if (!chk.ok) why = chk.reasons[0] || 'Does not fit the challenge.';
    setWhy(why);
    if (el.launchLt) el.launchLt.textContent = ch ? 'Launch challenge' : 'Launch';
    // test flight: same plane rules as a launch, but no challenge check
    if (el.testBtn) {
      el.testBtn.disabled = !s.canFly || !!bad || !gl || loose.length > 0;
      el.testBtn.title = el.testBtn.disabled ? 'Cannot test yet: ' + (why || 'see the warnings')
        : 'Fly in still air: no wind, no weather, no coins, no record. Compare one change at a time.';
      renderTestRamps();
    }
    el.launch.title = el.launch.disabled ? 'Cannot launch: ' + (s.canFly && !bad && !loose.length && !chk.ok ? chk.reasons.join(' ') : why)
      : ch ? 'Fly the challenge: ' + ch.name : 'Launch your plane';
    renderMode();
    if (el.chPanel && !el.chPanel.hidden) renderChDetail();
    updateLayerReadout();
    renderFixBar();
    guideTick();
    renderSimple();
    qgTick();
  }
  function setWhy(t) {
    if (!el.launchWhy) return;
    el.launchWhy.textContent = t || '';
    el.launchWhy.hidden = !t;
  }

  // ---------------------------------------------------------------- tools + selection
  function setTool(t) {
    var was = sel.tool, prev = customDef();
    if (t !== was) {
      flushNudge();
      if (prev) {   // the registered tool leaves: it cleans up, its panel goes, the normal strip comes back
        if (gesture && gesture.kind === 'tool') gesture = null;
        callTool('onDeactivate');
        prev.wrap.hidden = true;
        setPreview(null);
      }
      if (t !== 'move') clearMoveSel();
      if (gesture && gesture.kind === 'move') endMove(true);
    }
    sel.tool = t;
    TOOLS.forEach(function (T) {
      var b = $('tool-' + T.id);
      b.setAttribute('aria-pressed', String(T.id === t));
      b.classList.toggle('on', T.id === t);
    });
    customOrder.forEach(function (id) {
      var b = customTools[id].btn;
      b.setAttribute('aria-pressed', String(id === t));
      b.classList.toggle('on', id === t);
    });
    var cd = customTools[t] || null;
    // the panel takes the strip's place at the same height, so the 3D view does not jump under the pointer
    if (cd && el.selbar && !el.selbar.hidden && el.selbar.offsetHeight && !isNarrow()) el.toolPanels.style.minHeight = el.selbar.offsetHeight + 'px';
    if (el.selbar) el.selbar.hidden = !!cd;
    if (el.toolPanels) el.toolPanels.hidden = !cd;
    if (cd) {
      customOrder.forEach(function (id) { customTools[id].wrap.hidden = id !== t; });
      hideHover();
      // v7b: the simplest-plane guide gives each part its own pleasant colour (blue body, white wing, red tail) unless the player picked one
      if (qg.on && !qg.ownColor && QG_COL[t] != null && t !== was && QG_COL[t] < C.COLORS.length) { sel.c = QG_COL[t]; renderSelection(); }
      if (t !== was || !prev) callTool('onActivate');
    }
    el.view3d.className = 'view3d t-' + (cd ? 'custom' : (isSimple() && t !== 'erase' ? 'look' : t));
    updateHintBase();
    if (qg.on) { if (qg.intro && cd) { qg.intro = false; qgSave(); } renderQg(true); }
    if (isSimple() && el.sNext) renderSimple();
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
  // v6.1: where the plane's middle line runs; never moves pieces
  function setAxis(a, quiet) {
    state.axis = a === 1 ? 1 : 0;
    if (el.axisRow) el.axisRow.setAttribute('aria-pressed', String(state.axis === 0));
    if (el.axisGap) el.axisGap.setAttribute('aria-pressed', String(state.axis === 1));
    saveNow();
    dirty.stats = dirty.guides = dirty.hover = dirty.render = true; schedule();
    if (!quiet) {
      fireChange();
      setStatus(state.axis ? 'Middle line between two rows: Mirror now matches a body 2 (or 4) studs wide. Nothing moved.' : 'Middle line on a stud row: Mirror now matches a body 1 (or 3) studs wide. Nothing moved.');
    }
  }
  function setLayer(v) {
    var old = view.layer;
    view.layer = clamp(v | 0, 0, GY - 1);
    el.layer.value = String(view.layer);
    el.layerBox.classList.toggle('up', view.layer > 0);
    updateLayerReadout();
    if (view.layerMode && gl && old !== view.layer) {   // the flat view follows the layer (keeping any pan)
      var dy = vy(view.layer) - vy(old);
      cam.ty += dy; if (cam.anim) cam.anim.to.ty += dy;
    }
    dirty.guides = dirty.hover = dirty.render = true; schedule();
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
      b.addEventListener('click', function () { if (qg.on) qg.ownColor = true; setColor(i); });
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
      b.addEventListener('click', function () { if (isSimple() && T.id === 'erase' && sel.tool === 'erase') setTool('place'); else setTool(T.id); });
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
      var keepUi = state.ui, keepSeen = state.seenStart;
      if (qg.on) qgEnd(null);
      state = C.defaultState();
      state.ui = keepUi; if (keepSeen) state.seenStart = true;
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
    if (qg.on) qgEnd(null);
    guide.on = false; guide.mode = fromButton ? 'ask' : 'offer';
    renderCoach();
  }
  function guideStart() {
    if (qg.on) qgEnd(null);
    if (isSimple()) setUi('full', true);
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
    if (qg.on) { renderQg(); return; }
    c.classList.remove('qg'); c._qgKey = ''; el.coachSkip.textContent = 'Skip guide';
    el.hangar.classList.remove('qg-calm');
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


  // ================================================================ v7: the first minute (start screen, Simple hangar, "Build the simplest plane")
  // ---------------------------------------------------------------- Simple / All tools (state.ui)
  function isSimple() { return !!state && state.ui === 'simple'; }
  function pieceKey(p) { return [p.k, p.x, p.y, p.z, p.sx, p.sy, p.sz, p.r | 0, p.u | 0, p.c | 0].join(','); }
  function isStarter(list) {
    var t = C.TEMPLATES && C.TEMPLATES[0] ? C.TEMPLATES[0].pieces : null;
    if (!t || !Array.isArray(list) || list.length !== t.length) return false;
    var a = list.map(pieceKey).sort(), b = t.map(pieceKey).sort();
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  function applyUi() {
    var on = isSimple();
    el.hangar.classList.toggle('simple', on);
    if (el.uiSimple) { el.uiSimple.setAttribute('aria-pressed', String(on)); el.uiFull.setAttribute('aria-pressed', String(!on)); }
    if (on) {
      if (view.layerMode) { setLayerMode(false, true); setView('3d'); }
      if (moveSel) { flushNudge(); clearMoveSel(); }
      if (sel.tool === 'pick' || sel.tool === 'paint' || sel.tool === 'move') setTool('place');
      if (view.paintTouch) { view.paintTouch = false; el.paintTog.setAttribute('aria-pressed', 'false'); }
      if (el.fixBar) el.fixBar.hidden = true;
      if (cam.name === 'front' || cam.name === 'side') setView('3d');
    }
    updateHintBase();
    dirty.overlay = dirty.hover = dirty.render = true;
    if (gl) gl.w = gl.h = -1;
    resize(); schedule();
  }
  function setUi(mode, quiet) {
    mode = mode === 'simple' ? 'simple' : 'full';
    if (state.ui === mode) { applyUi(); return; }
    state.ui = mode;
    if (mode === 'simple') {
      if (guide.on || guide.mode) guideEnd(null);   // the brick-by-brick guide needs the brick palette
      if (state.challenge) { state.challenge = null; closeChallenges(); renderForecast(); }
    }
    if (state.moreOffer === 'shown') state.moreOffer = 'done';
    saveNow();
    applyUi();
    dirty.stats = true; runAnalyze(); renderMode();
    if (!quiet) setStatus(mode === 'simple' ? 'Simple: Body, Wing and Tail build the parts for you.' : 'All tools: single bricks, engines, challenges and more.');
  }

  // ---------------------------------------------------------------- the Simple status box: one sentence, four readouts, the forecast
  function partOf(type) { var gs = state.groups || {}; return state.pieces.some(function (p) { return p.g && gs[p.g] && gs[p.g].type === type; }); }
  // would "Lock loose pieces" attach anything? (asked of the core, cached per build)
  var lockMemo = { v: -1, ok: false };
  function lockHelps() {
    if (!canLock()) return false;
    if (lockMemo.v === buildVer) return lockMemo.ok;
    var ok = false;
    try { var r = C.lockLoose(state.pieces, state); ok = !!r && (r.fixed > 0 || (r.added && r.added.length > 0)) && r.left < looseList(stats).length; } catch (e) { ok = false; }
    lockMemo = { v: buildVer, ok: ok };
    return ok;
  }
  function hasWing(s) { return !!s && s.wingArea > 0 && s.span > 1.6; }   // a body alone has a sliver of lift: that is not a wing
  // v7b: a quick-built tailplane alone is not a wing either (Erase took the wing away: the status said "Ready")
  function hasMainWing(s) {
    if (!hasWing(s)) return false;
    if (partOf('wing')) return true;
    var gs = state.groups || {};
    return state.pieces.some(function (p) { var t = p.g && gs[p.g] ? gs[p.g].type : ''; return (p.k === 'plate' || p.k === 'ctrl') && t !== 'tail' && t !== 'body'; });
  }
  function hasTailBits(s) { return !!(s && s.hasElevator) || partOf('tail') || state.pieces.some(function (p) { return p.k === 'fin' || p.k === 'rudder'; }); }
  function heavyWord(s) {
    if (!s || s.margin == null || !isFinite(s.margin)) return '';
    var ws = s.warnings || [];
    if (s.margin < 0 || ws.some(function (w) { return /tail-heavy/i.test(w); })) return 'tail';
    if (ws.some(function (w) { return /nose-heavy/i.test(w); })) return 'nose';
    return '';
  }
  // v7b: Simple: say what Erase did (the status line kept an old message before)
  function simpleErased(before) {
    var n = Math.max(0, ((before && before.p && before.p.length) | 0) - state.pieces.length);
    if (n) setStatus('Removed ' + n + (n === 1 ? ' piece' : ' pieces') + '. Undo brings ' + (n === 1 ? 'it' : 'them') + ' back.');
  }
  var balTried = -1;   // v7b: buildVer right after "Balance it" ran: if the plane is still out of balance, say so instead of offering it again
  var PART_WORD = { body: 'body', wing: 'wing', tail: 'tail' };
  function simplePanelNext() {
    var t = sel.tool; if (!PART_WORD[t] || !customDef() || !BF.shapes || !BF.shapes.session) return null;
    var ss = null; try { ss = BF.shapes.session(t); } catch (e) { ss = null; }
    if (!ss || ss.disabled) return null;
    var w = PART_WORD[t];
    if (ss.editing) return ['Change it with the sliders, then press Build changes. Cancel keeps it as it was.', ''];
    var have = t === 'wing' ? hasMainWing(stats) : t === 'tail' ? hasTailBits(stats) : state.pieces.some(function (p) { return !NOT_BODY[p.k]; });
    if (!ss.placed) return [partOf(t) ? 'Click your ' + w + ' to change it, or press ' + w.charAt(0).toUpperCase() + w.slice(1) + ' again to close.' : 'Click the plane where the ' + w + ' goes, then press Build.', ''];
    if (ss.err || (ss.bad && ss.bad.length)) return ['The ' + w + ' does not fit there (red): press Cancel, or follow the red line below.', ''];
    return [have ? 'Press Build to add a second ' + w + ', or Cancel.' : 'Press Build to add the ' + w + ', or Cancel.', ''];
  }
  // -> [sentence, fixer id or '']
  function simpleNext(s) {
    if (!gl) return ['3D does not work in this browser.', ''];
    var pn = simplePanelNext(); if (pn) return pn;
    if (!s || !s.n) return ['Start with a body: press Body.', ''];
    var loose = looseList(s), bad = unownedPlaced();
    if (bad) return ['This plane needs an engine you have not bought. Load an example, or buy it in All tools.', ''];
    if (loose.length) {
      var lp = (loose.length === 1 ? 'One piece is' : loose.length + ' pieces are') + ' not attached';
      if (lockHelps()) return [lp + ': press Lock loose pieces.', 'lock'];
      if (!state.pieces.some(function (p, i) { return !NOT_BODY[p.k] && loose.indexOf(i) < 0; })) return [lp + '. Add a body under them: press Body.', ''];
      return [lp + ' (orange). Press Erase and click it, or press Undo.', ''];
    }
    if (!state.pieces.some(function (p) { return !NOT_BODY[p.k]; })) return ['Add a body: press Body.', ''];
    if (!hasMainWing(s)) return ['Add a wing: press Wing.', ''];
    if (!hasTailBits(s)) return ['Add a tail: press Tail.', ''];
    if (!s.canFly) return ['It cannot fly yet: ' + (el.launchWhy.textContent || 'try Start over') + '.', ''];
    var hv = heavyWord(s);
    if (hv && balTried === buildVer) return ['Balance it cannot fix this plane. Press Undo, or Start over and build it with the sliders closer to where they began.', ''];
    if (hv === 'tail') return ['The plane is tail-heavy, so it would flip over: press Balance it.', 'bal'];
    if (hv === 'nose') return ['The plane is nose-heavy, so it would dive: press Balance it.', 'bal'];
    if (Math.abs(+s.sideBalance || 0) >= 0.25) return ['One side is heavier, so it would roll: press Start over and build it again with the tools.', ''];
    if (partOf('wing') && s.span > 0 && s.span < 9) return ['Ready: press Launch. Short wings land soon: press Wing, click the wing and move Wingspan to the right to fly further.', ''];
    // v7b: after a flight or two, the next thing to try (the goal is to fly further)
    if ((state.flights | 0) >= 2 && state.best > 0) {
      if (partOf('wing') || partOf('body')) return ['Ready: press Launch. To beat ' + (state.best | 0) + ' m, change a part (press Wing or Body, then click that part) or try an example plane.', ''];
      return ['Ready: press Launch. To beat ' + (state.best | 0) + ' m, try another example plane or build your own (Start over, then Body).', ''];
    }
    return ['Ready: press Launch.', ''];
  }
  function balanceIt() {
    var r = BF.shapes && typeof BF.shapes.balanceWing === 'function' ? BF.shapes.balanceWing() : null;
    if (r && r.moved) { setStatus('Wing moved to where the plane balances. Undo puts it back.'); refitIfOff(state.pieces); balTried = buildVer; return true; }
    var before = state.pieces.length, n0 = undoStack.length;
    guideBalance();
    balTried = buildVer;
    if (undoStack.length !== n0) { refitIfOff(state.pieces); return true; }
    void before;
    return false;
  }
  function plainWeather(w) {
    if (!w || typeof w !== 'object') return 'Next flight: clear, no wind';
    var W = windOf(w), nm = String(w.name || 'Clear').toLowerCase();
    var wind = W.v < 0.5 ? 'no wind' : 'wind ' + windSpeed(W) + ' m/s ' + windFrom(W).replace(/ \(.*\)$/, '');
    return 'Next flight: ' + nm + ', ' + wind + ((+w.bonus || 1) > 1 ? ' · more coins' : '');
  }
  function renderSimple() {
    if (!el.simpleBox || !state) return;
    var s = stats, nx = simpleNext(s);
    el.sNext.textContent = nx[0];
    el.sNextBox.className = 'snext' + (nx[0].indexOf('Ready') === 0 ? ' ok' : nx[1] ? ' fix' : '');
    if (el.sFix._k !== nx[1]) {
      el.sFix._k = nx[1]; el.sFix.textContent = '';
      if (nx[1] === 'lock' && canLock()) { var lb = btn('sLock', 'btn sm lockbtn', 'Lock loose pieces'); lb.addEventListener('click', lockLoosePieces); el.sFix.appendChild(lb); }
      if (nx[1] === 'bal') { var bb = btn('sBalance', 'btn sm sbalbtn', 'Balance it'); bb.addEventListener('click', function () { if (!balanceIt()) { snd('error'); } }); el.sFix.appendChild(bb); }
    }
    el.sFix.hidden = !el.sFix.children.length;
    el.sSpan.textContent = s && s.span > 0 ? fmt(s.span, 1) + ' m' : 'no wing';
    el.sMass.textContent = s && s.n ? fmt(s.mass, 1) + ' kg' : '-';
    var hv = heavyWord(s), bar = el.sBalMark.parentNode;
    if (!s || s.margin == null || !isFinite(s.margin) || !hasMainWing(s)) { el.sBal.textContent = s && s.n ? 'needs a wing' : '-'; el.sBal.className = 'muted'; bar.classList.add('none'); }
    else {
      bar.classList.remove('none');
      el.sBal.textContent = hv === 'tail' ? 'Tail-heavy' : hv === 'nose' ? 'Nose-heavy' : 'Balanced';
      el.sBal.className = hv === 'tail' ? 'bad' : hv === 'nose' ? 'warn' : 'good';
      el.sBalMark.style.left = el.balMark.style.left || '50%';
      var mainBar = el.balMark.parentNode;
      bar.style.setProperty('--b1', mainBar.style.getPropertyValue('--b1') || '31%'); bar.style.setProperty('--b2', mainBar.style.getPropertyValue('--b2') || '72%');
    }
    el.sBest.textContent = (state.best | 0) + ' m';
    el.sFc.textContent = plainWeather(state.weather);
    // the ramp: one button, only when the player can afford the next one
    var nr = C.RAMPS[(state.ramp | 0) + 1], afford = !!nr && state.coins >= nr.cost;
    var rk = afford ? (state.ramp | 0) + ':' + nr.cost : '';
    if (el.sRamp._k !== rk) {
      el.sRamp._k = rk; el.sRamp.textContent = '';
      if (afford) {
        var rb = btn('sRampBuy', 'btn buy sm', 'Upgrade ramp · ' + nr.cost + ' coins');
        rb.title = 'A taller ramp (' + fmt(nr.h, 0) + ' m): your plane starts higher and faster.';
        rb.addEventListener('click', buyRamp);
        el.sRamp.appendChild(rb);
      }
    }
    el.sRamp.hidden = !afford;
    el.sMore.hidden = !(isSimple() && state.moreOffer === 'shown');
  }

  // ---------------------------------------------------------------- the Guide menu (How to play / Build the simplest plane / Brick-by-brick guide)
  function toggleGuideMenu(open) {
    if (!el.guideMenu) return;
    var on = open == null ? el.guideMenu.hidden : !!open;
    el.guideMenu.hidden = !on;
    el.guideBtn.setAttribute('aria-expanded', String(on));
    if (on) { var f = el.guideMenu.querySelector('button'); if (f) try { f.focus({ preventScroll: true }); } catch (e) {} }
  }
  function startBrickGuide() {
    if (qg.on) qgEnd(null);
    if (isSimple()) setUi('full', true);
    if (guide.on) { setStatus('The guide is running: see the card in the build view.'); renderCoach(); return; }
    if (!state.pieces.length) guideStart(); else guideOffer(true);
  }

  // ---------------------------------------------------------------- start screen (state.seenStart)
  function showStart() {
    if (!el.startScreen) return;
    toggleGuideMenu(false);
    el.startScreen.hidden = false;
    try { el.startFly.focus({ preventScroll: true }); } catch (e) {}
  }
  function leaveStart() {
    if (!el.startScreen) return;
    el.startScreen.hidden = true;
    if (!state.seenStart) { state.seenStart = true; saveNow(); }
  }
  // "Fly the example plane": a normal free flight with the starter (coins and record count); the player's own plane stays on the plate
  function flyExample() {
    leaveStart();
    var t = C.TEMPLATES && C.TEMPLATES[0];
    if (!t) return;
    if (state.challenge) { state.challenge = null; renderMode(); renderForecast(); }
    startFlight(clone(t.pieces), {});
  }

  // ---------------------------------------------------------------- "Build the simplest plane": Body, Wing, Tail, Launch (state.qguide)
  var QG = [
    { id: 'body', tool: 'body', title: 'Body',
      pre: 'Press Body.', post: 'The body is ready on the plate. Press Build.', tip: 'Try the Length slider to make it longer, if you like.' },
    { id: 'wing', tool: 'wing', title: 'Wing',
      pre: 'Press Wing.', post: 'The wing sits on the body, balanced. Press Build.', tip: 'The Wingspan slider makes it shorter or longer: long wings glide furthest.' },
    { id: 'tail', tool: 'tail', title: 'Tail',
      pre: 'Press Tail.', post: 'The tail sits at the back. Press Build.', tip: 'The tail keeps the plane steady.' },
    { id: 'launch', title: 'Launch',
      pre: 'Press Launch to fly your plane.', post: '', tip: 'Test flight tries it without counting.' }
  ];
  var QG_COL = { body: 6, wing: 10, tail: 0 };
  var qg = { on: false, ownColor: false, step: 0, intro: false, ask: false, playing: false, hl: [], timers: [], doneT: 0, cb: null };
  function qgSave() {
    if (qg.on) state.qguide = { step: qg.step, intro: !!qg.intro }; else delete state.qguide;
    saveNow();
  }
  // entry points: start screen, first result card, Guide menu
  function qgOffer() {
    leaveStart();
    toggleGuideMenu(false);
    if (guide.on || guide.mode) guideEnd(null);
    if (!isSimple()) setUi('simple', true);
    if (gesture && gesture.kind === 'stroke') endStroke(false);
    var keep = state.pieces.length && !isStarter(state.pieces);
    qg.on = true; qg.playing = false; qg.doneT = 0;
    if (keep) { qg.ask = true; qg.intro = false; qg.step = 0; renderQg(); return; }
    qgBegin();
  }
  function qgBegin() {
    qg.ask = false;
    if (customDef()) setTool('place');
    if (state.pieces.length) {
      edit(function () { state.pieces = []; state.groups = {}; }, 'Start over');
      setStatus('Plate emptied. Undo brings your old plane back.');
    }
    setTool('place');
    setView('3d');
    qg.on = true; qg.step = 0; qg.intro = true; qg.ownColor = false;
    qgSave();
    renderQg();
  }
  function qgEnd(how) {
    qgStopPlay();
    var was = qg.on;
    qg.on = false; qg.ask = false; qg.intro = false; qg.doneT = 0;
    setQgHL([]);
    el.hangar.classList.remove('qg-calm');
    if (how === 'done') state.tutorial = 'done';
    else if (how === 'skipped' && !state.tutorial) state.tutorial = 'skipped';
    qgSave();
    if (was) renderCoach();
  }
  // has the player really done this step?
  function qgDone(i) {
    var S = QG[i]; if (!S) return false;
    if (S.tool) return partOf(S.tool) && !looseList(stats).length;
    return false;
  }
  // after every edit: move on when the step is done (a part built ahead of time counts too)
  function qgTick() {
    if (!qg.on || qg.ask || qg.intro || qg.doneT) return;
    // a part built in an earlier step was taken away (Undo, Erase, Start over): go back to that step
    for (var i = 0; i < qg.step && QG[i].tool; i++) if (!partOf(QG[i].tool)) { qg.step = i; qgSave(); renderQg(); return; }
    var S = QG[qg.step];
    if (S.tool && qgDone(qg.step)) {
      // the tail is the last part: make sure the plane holds together and balances before the launch step
      qg.doneT = Date.now();
      if (S.id === 'tail') qgFinishPlane();
      if (customDef()) setTool('place');   // close the part's panel, so a click in the view cannot add a second one
      renderQg();
      var at = qg.step;
      qgLater(function () {
        if (!qg.on || qg.step !== at) return;
        qg.doneT = 0;
        var n = at + 1;
        while (n < QG.length - 1 && qgDone(n)) n++;
        qg.step = n; qgSave(); renderQg();
        if (qg.cb) { var cb = qg.cb; qg.cb = null; cb(); }
      }, qg.playing ? 350 : 900);
      return;
    }
    renderQg(true);
  }
  // the guide's own safety net: lock anything loose and balance the plane with the tools' own logic
  function qgFinishPlane() {
    if (dirty.stats) { dirty.stats = false; runAnalyze(); }
    if (looseList(stats).length && canLock()) lockLoosePieces();
    if (dirty.stats) { dirty.stats = false; runAnalyze(); }
    if (heavyWord(stats)) balanceIt();
    if (dirty.stats) { dirty.stats = false; runAnalyze(); }
  }
  function qgLater(fn, ms) { var t = setTimeout(function () { qg.timers = qg.timers.filter(function (x) { return x !== t; }); fn(); }, ms); qg.timers.push(t); return t; }
  function qgStopPlay() {
    qg.timers.forEach(clearTimeout); qg.timers = [];
    qg.playing = false; qg.cb = null;
    if (el.qgPointer) el.qgPointer.hidden = true;
  }
  function qgToolBtn(type) { return $('tool-' + type); }
  function qgBuildBtn() { return BF.shapes && BF.shapes.buildButton ? BF.shapes.buildButton() : null; }
  function setQgHL(list) {
    qg.hl.forEach(function (e) { e.classList.remove('coach-hl'); });
    qg.hl = (list || []).filter(Boolean);
    qg.hl.forEach(function (e) { e.classList.add('coach-hl'); });
  }
  // what to point at: the tool button, then (with its panel open) the Build button, then Launch
  function qgTargets() {
    var S = QG[qg.step];
    if (!S.tool) return [el.launch];
    if (sel.tool === S.tool) return [qgBuildBtn()];
    return [qgToolBtn(S.tool)];
  }
  function renderQg(soft) {
    if (!qg.on) { renderCoach(); return; }
    var c = el.coach; if (!c) return;
    // the old guide's card is the same card: the old guide is off while this one runs
    el.wrap.classList.add('coaching');
    c.hidden = false;
    c.classList.add('qg');
    c.classList.toggle('done', !!qg.doneT);
    el.coachSkip.hidden = qg.ask;
    el.coachSkip.textContent = 'Skip';
    var bx = el.coachBtns, S = QG[qg.step];
    var title, text, tip = '';
    if (qg.ask) {
      el.coachStep.textContent = 'Build the simplest plane';
      title = 'Start on an empty plate?';
      text = 'Your plane goes away for now. Undo brings it back.';
    } else if (qg.intro) {
      el.coachStep.textContent = 'Build the simplest plane';
      title = 'Three parts, then fly';
      text = 'Add a body, a wing and a tail. The game builds each part for you.';
    } else {
      el.coachStep.textContent = 'Step ' + (qg.step + 1) + ' of ' + QG.length + ' · ' + S.title;
      if (qg.doneT) { title = '✓ ' + S.title + ' done'; text = 'Well done!'; }
      else if (S.tool) {
        var open = sel.tool === S.tool;
        title = open ? S.post.split('. ').pop().replace(/\.$/, '') : S.pre.replace(/\.$/, '');
        text = open ? S.post.split('. ')[0] + '.' : 'Then press Build.';
        if (open) tip = S.tip;
      } else {
        title = 'Press Launch';
        text = el.launch.disabled ? 'First: ' + (simpleNext(stats)[0]) : 'Your plane is ready. ' + S.tip;
      }
    }
    var key = [qg.ask, qg.intro, qg.step, !!qg.doneT, title, text, tip, qg.playing].join('|');
    if (soft && c._qgKey === key) { qgHighlight(); return; }
    c._qgKey = key;
    el.coachTitle.textContent = title;
    el.coachText.textContent = text;
    if (tip) { var tp = mk('span', 'coachtip', tip); el.coachText.appendChild(document.createTextNode(' ')); el.coachText.appendChild(tp); }
    bx.textContent = '';
    if (qg.ask) {
      var go = btn('qgClear', 'btn go sm', 'Empty the plate');
      go.addEventListener('click', qgBegin);
      var no = btn('qgNo', 'btn sm', 'Not now');
      no.addEventListener('click', function () { qgEnd(null); });
      bx.appendChild(go); bx.appendChild(no);
    } else if (qg.intro) {
      var w = btn('qgWatch', 'btn go sm', 'Watch it being built');
      w.addEventListener('click', function () { qg.intro = false; qgSave(); qgWatchAll(); });
      var me = btn('qgSelf', 'btn sm', "I'll do it myself");
      me.addEventListener('click', function () { qg.intro = false; qgSave(); renderQg(); });
      bx.appendChild(w); bx.appendChild(me);
    } else if (!qg.doneT && S.tool) {
      var sm = btn('qgShow', 'btn sm do', qg.playing ? 'Watch…' : 'Show me');
      sm.disabled = qg.playing;
      sm.addEventListener('click', function () { qgShowMe(); });
      bx.appendChild(sm);
    }
    qgHighlight();
    placeHintBelowCoach();
  }
  function qgHighlight() {
    var calm = qg.on && !qg.ask && !qg.intro && !qg.doneT;
    el.hangar.classList.toggle('qg-calm', calm);
    setQgHL(calm ? qgTargets() : []);
  }
  // ---- "Show me": a visible pointer moves to the button, the panel opens, the preview appears, Build is pressed (about two seconds)
  function qgPointerTo(target, ms, then) {
    var p = el.qgPointer; if (!p || !target) { if (then) then(); return; }
    var r = target.getBoundingClientRect(), hr = el.hangar.getBoundingClientRect();
    if (p.hidden) {
      var vr = el.wrap.getBoundingClientRect();
      p.style.transition = 'none';
      p.style.transform = 'translate(' + Math.round(vr.left + vr.width / 2 - hr.left) + 'px,' + Math.round(vr.top + vr.height / 2 - hr.top) + 'px)';
      p.hidden = false; void p.offsetWidth;
    }
    p.style.transition = 'transform ' + ms + 'ms cubic-bezier(.45,.05,.3,1)';
    p.style.transform = 'translate(' + Math.round(r.left + r.width * 0.55 - hr.left) + 'px,' + Math.round(r.top + r.height * 0.6 - hr.top) + 'px)';
    qgLater(function () {
      p.classList.remove('tap'); void p.offsetWidth; p.classList.add('tap');
      if (then) then();
    }, ms);
  }
  function qgShowMe(next) {
    if (!qg.on || qg.ask || qg.doneT) return;
    var S = QG[qg.step]; if (!S.tool) return;
    qgStopPlay();
    qg.playing = true; qg.intro = false;
    renderQg();
    var openIt = function () {
      if (BF.shapes && BF.shapes.open) BF.shapes.open(S.tool); else api.activateTool(S.tool);
      renderQg();
      qgLater(function () {
        qgPointerTo(qgBuildBtn(), 550, function () {
          var b = qgBuildBtn();
          qg.cb = next || null;
          if (b && !b.disabled) b.click();
          else if (BF.shapes && BF.shapes.build) BF.shapes.build();
          qgLater(function () {
            if (el.qgPointer) el.qgPointer.hidden = true;
            if (!next || !partOf(S.tool)) { qg.playing = false; qg.cb = null; renderQg(); }
          }, 400);
        });
      }, 450);
    };
    if (sel.tool === S.tool) openIt();
    else qgPointerTo(qgToolBtn(S.tool), 600, openIt);
  }
  // "Watch it being built": steps 1 to 3 in a row, then wait on Launch
  function qgWatchAll() {
    var go = function () {
      if (!qg.on) return;
      var S = QG[qg.step];
      if (!S.tool) { qg.playing = false; if (el.qgPointer) el.qgPointer.hidden = true; renderQg(); return; }
      qgShowMe(go);
    };
    go();
  }
  function startFlight(pieces, extra) {
    var first = !(state.flights > 0);
    if (first && (!state.weather || state.weather.id !== 'clear') && typeof C.makeWeather === 'function') {
      try { var cw = C.makeWeather('clear', (state.weather && state.weather.seed) || 1); if (cw) { state.weather = cw; renderForecast(); } } catch (e) {}
    }
    var opts = { container: el.flight, pieces: pieces, state: state, save: saveNow, onExit: backToHangar, simple: isSimple() };
    if (first) { if (isStarter(pieces) && !extra.test) opts.first = true; else opts.firstHint = true; }
    for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) opts[k] = extra[k];
    closeChallenges();
    toggleGuideMenu(false);
    saveNow();
    gesture = null;
    el.hangar.hidden = true;
    el.flight.hidden = false;
    document.body.classList.add('flying');
    try { BF.flight.start(opts); return true; }
    catch (e) {
      if (window.console) console.error(e);
      backToHangar();
      setStatus(extra.test ? 'The test flight could not start.' : 'The flight could not start.', true);
      return false;
    }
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
    setAxis(AX(), true);
    buildChangedLive();
    fireChange();
    dirty.guides = true;
    resize(); schedule();
  }

  // ---------------------------------------------------------------- launch
  function launch() {
    if (gesture && gesture.kind === 'stroke') endStroke(false);
    if (dirty.stats) { dirty.stats = false; runAnalyze(); }
    if (!stats || !stats.canFly || unownedPlaced() || looseList(stats).length) { snd('error'); return; }
    if (!checkChallenge(activeChallenge()).ok) { snd('error'); return; }
    if (guide.on) guideEvent('launch');
    if (qg.on && !qg.ask && QG[qg.step].id === 'launch') qgEnd('done');
    startFlight(clone(state.pieces), {});
  }
  // ---- test flight: still air on an owned ramp, nothing counted (flight.js does the rest)
  var testRampSel = -1;
  function renderTestRamps() {
    if (!el.testRamp) return;
    var owned = Math.max(0, Math.min((C.RAMPS || []).length - 1, state.ramp | 0));
    if (testRampSel < 0 || testRampSel > owned) testRampSel = owned;
    if (el.testRampLbl) el.testRampLbl.hidden = owned < 1;
    var sig = owned + ':' + testRampSel;
    if (el.testRamp._sig === sig) return;
    el.testRamp._sig = sig;
    el.testRamp.textContent = '';
    for (var i = 0; i <= owned; i++) {
      var o = document.createElement('option');
      o.value = String(i); o.textContent = 'Ramp ' + (i + 1) + ' · ' + fmt(C.RAMPS[i].h, 0) + ' m';
      if (i === testRampSel) o.selected = true;
      el.testRamp.appendChild(o);
    }
  }
  // balance margin (studs; 0 = balance point under the lift centre) -> marker position in percent, continuous and monotonic
  function balPct(m) {
    if (m <= 0) return clamp(31 + m / 3 * 29, 2, 31);
    if (m <= 3.5) return 31 + m / 3.5 * 41;
    return clamp(72 + (m - 3.5) / 2.5 * 26, 72, 98);
  }
  function launchTest() {
    if (gesture && gesture.kind === 'stroke') endStroke(false);
    if (dirty.stats) { dirty.stats = false; runAnalyze(); }
    if (!stats || !stats.canFly || unownedPlaced() || looseList(stats).length) { snd('error'); return; }
    startFlight(clone(state.pieces), { test: { ramp: testRampSel < 0 ? state.ramp | 0 : testRampSel } });
  }
  // reason (v7): 'build' = the first result card's "Build my own plane"
  function backToHangar(reason) {
    try { if (BF.flight && BF.flight.stop) BF.flight.stop(); } catch (e) {}
    // v7: after the third flight in Simple, offer All tools once (one hangar visit)
    if (state.moreOffer === 'shown') state.moreOffer = 'done';
    else if (!state.moreOffer && isSimple() && state.flights >= 3) state.moreOffer = 'shown';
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
    saveNow();
    if (reason === 'build') qgOffer();
  }

  // ---------------------------------------------------------------- keyboard
  function onKey(e) {
    if (el.hangar.hidden) return;
    var t = e.target, tag = t && t.tagName;
    var k = e.key, low = k.length === 1 ? k.toLowerCase() : k;
    var mod = e.ctrlKey || e.metaKey;
    var inPanel = !!(el.toolPanels && t && t.nodeType === 1 && el.toolPanels.contains(t));
    // a registered tool hears keys first: Escape always, Enter unless a button or link has focus (it clicks it), other keys unless a form field has focus
    if (customDef() && !mod && !e.altKey) {
      var field = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable);
      var native = tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY';
      var route = k === 'Escape' || (k === 'Enter' ? !native : !field && !inPanel);
      if (route && callTool('onKey', e) === true) { e.preventDefault(); return; }
    }
    if (inPanel && !mod) return;   // keys inside the tool's own panel belong to its controls
    if (tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (tag === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox') return;
    if (mod) {
      if (low === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (low === 'y' || (low === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
      return;
    }
    if (e.altKey) return;
    if (isSimple()) {   // v7: Simple keeps only Erase and Escape; no single bricks, layers or overlays
      if (k === 'Escape') { if (el.guideMenu && !el.guideMenu.hidden) { toggleGuideMenu(false); return; } if (sel.tool === 'erase') setTool('place'); return; }
      if (tag === 'INPUT') return;
      if (low === 'e') { e.preventDefault(); setTool(sel.tool === 'erase' ? 'place' : 'erase'); }
      return;
    }
    var moving = sel.tool === 'move' && moveSelValid();
    if (k === 'PageUp' || k === 'PageDown') {
      e.preventDefault();
      var dir = k === 'PageUp' ? 1 : -1;
      if (moving) nudgePiece(0, dir * (e.shiftKey ? BS : 1), 0);
      else if (e.shiftKey && BS > 1) setLayer(dir > 0 ? (Math.floor(view.layer / BS) + 1) * BS : (Math.ceil(view.layer / BS) - 1) * BS);
      else layerStep(dir);
      return;
    }
    if (e.shiftKey && k.indexOf('Arrow') === 0) {
      e.preventDefault();
      shift(k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0, k === 'ArrowUp' ? stepLayers() : k === 'ArrowDown' ? -stepLayers() : 0, 0);
      return;
    }
    if (tag === 'INPUT') return;
    if (k.indexOf('Arrow') === 0 && !customDef()) {
      var dv = arrowDir(k);
      if (moving) { e.preventDefault(); nudgePiece(dv[0], 0, dv[1]); return; }
      if (sel.tool === 'place') {
        e.preventDefault();
        ghostOff.x = clamp(ghostOff.x + dv[0], -GX, GX); ghostOff.z = clamp(ghostOff.z + dv[1], -GZ, GZ);
        dirty.hover = true; schedule();
        if (!pointer.inside) setStatus(offText() || 'Ghost back where the pointer puts it.');
        return;
      }
    }
    if ((k === 'Delete' || k === 'Backspace') && moving) { e.preventDefault(); deleteSelected(); return; }
    if (k === 'Escape') {
      if (el.guideMenu && !el.guideMenu.hidden) { toggleGuideMenu(false); return; }
      if (gesture && gesture.kind === 'stroke') { endStroke(true); return; }
      if (gesture && gesture.kind === 'move') { endMove(true); return; }
      if (el.chPanel && !el.chPanel.hidden) { closeChallenges(); return; }
      if (ghostOff.x || ghostOff.z) { resetGhostOff(); setStatus('Ghost back where the pointer puts it.'); return; }
      if (moveSel) { flushNudge(); clearMoveSel(); schedule(); return; }
      if (view.layerMode) { setLayerMode(false); return; }
      return;
    }
    var handled = true;
    switch (low) {
      case 'b': case '1': setTool('place'); break;
      case 'e': case '2': setTool('erase'); break;
      case 'i': case '3': setTool('pick'); break;
      case 'p': case '4': setTool('paint'); break;
      case 'm': case '5': setTool('move'); break;
      case 'r': rotate(e.shiftKey ? -1 : 1); break;
      case 'f': flip(); break;
      case '[': stepSize(-1); break;
      case ']': stepSize(1); break;
      case 'c': setColor(sel.c + (e.shiftKey ? -1 : 1)); break;
      case 'x': setMirror(!state.mirror); setStatus(state.mirror ? 'Mirror on: both sides at once.' : 'Mirror off.'); break;
      case 'l': setLayerMode(!view.layerMode); break;
      case 'u': toggleOverlay('lift'); break;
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
     'coachTitle', 'coachText', 'coachBtns', 'coachSkip', 'gfxBox', 'layerStep', 'vlabels',
     'layerMode', 'layerBack', 'layerInfo', 'axisRow', 'axisGap', 'lockBtn', 'fixBar', 'fixTxt', 'fixBtn', 'fixClose', 'qbGroup', 'qbTools', 'toolPanels', 'selbar',
     'testBtn', 'testRamp', 'testRampLbl',
     'uiSimple', 'uiFull', 'guideMenu', 'gmHow', 'gmSimple', 'gmBricks', 'startScreen', 'startFly', 'startBuild', 'startSkip', 'startOver',
     'simpleBox', 'sNext', 'sNextBox', 'sFix', 'sMore', 'sMoreGo', 'sMoreNo', 'sSpan', 'sMass', 'sBal', 'sBalMark', 'sBest', 'sFc', 'sRamp'
    ].forEach(function (id) { el[id] = $(id); });
    // v7: the "Show me" pointer
    el.qgPointer = mk('div', 'qgpointer'); el.qgPointer.hidden = true; el.qgPointer.setAttribute('aria-hidden', 'true');
    el.qgPointer.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 2.5l15 9.2-6.6 1.5 3.9 7.3-3 1.6-3.9-7.4L4.5 19z" fill="#fff" stroke="#18202e" stroke-width="1.8" stroke-linejoin="round"/></svg><i></i>';
    $('hangar').appendChild(el.qgPointer);
    // older page without the v6 containers: make them so tools can still register
    if (!el.qbTools) { el.qbGroup = mk('div', 'seg qb'); el.qbGroup.hidden = true; el.qbTools = mk('span', 'seg'); el.qbGroup.appendChild(el.qbTools); el.tools.parentNode.insertBefore(el.qbGroup, el.tools.nextSibling); }
    if (!el.toolPanels) { el.toolPanels = mk('div', 'toolpanels'); el.toolPanels.hidden = true; el.selbar.parentNode.appendChild(el.toolPanels); }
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
        if (gesture && gesture.id === e.pointerId) {
          if (gesture.kind === 'stroke') endStroke(false);
          else if (gesture.kind === 'move') { endMove(false); return; }
          else if (gesture.kind === 'tool') callTool('onPointerUp', e);
          gesture = null; v.classList.remove('orbiting');
        }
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
    if (el.layerMode) el.layerMode.addEventListener('click', function () { setLayerMode(!view.layerMode); });
    if (el.axisRow) el.axisRow.addEventListener('click', function () { if (AX() !== 0) setAxis(0); });
    if (el.axisGap) el.axisGap.addEventListener('click', function () { if (AX() !== 1) setAxis(1); });
    if (el.layerBack) el.layerBack.addEventListener('click', function () { setLayerMode(false); });
    if (el.lockBtn) el.lockBtn.addEventListener('click', lockLoosePieces);
    if (el.fixBtn) el.fixBtn.addEventListener('click', function () { var f = el.fixBar._f; if (f) f.fn(); });
    if (el.fixClose) el.fixClose.addEventListener('click', function () { var f = el.fixBar._f; if (f) fixDismissed = f.id.split(':')[0]; el.fixBar.hidden = true; });
    el.flip.addEventListener('click', flip);
    el.launch.addEventListener('click', launch);
    if (el.testBtn) el.testBtn.addEventListener('click', launchTest);
    if (el.testRamp) el.testRamp.addEventListener('change', function () { testRampSel = +el.testRamp.value | 0; });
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
    // v7: the Guide button opens a small menu
    if (el.guideBtn) el.guideBtn.addEventListener('click', function (e) { e.stopPropagation(); toggleGuideMenu(); });
    if (el.gmHow) el.gmHow.addEventListener('click', function () { toggleGuideMenu(false); showStart(); });
    if (el.gmSimple) el.gmSimple.addEventListener('click', function () { toggleGuideMenu(false); qgOffer(); });
    if (el.gmBricks) el.gmBricks.addEventListener('click', function () { toggleGuideMenu(false); startBrickGuide(); });
    document.addEventListener('pointerdown', function (e) {
      if (el.guideMenu && !el.guideMenu.hidden && !el.guideMenu.contains(e.target) && e.target !== el.guideBtn) toggleGuideMenu(false);
    });
    if (el.guideMenu) el.guideMenu.addEventListener('keydown', function (e) {
      var items = [].slice.call(el.guideMenu.querySelectorAll('button')), i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); var n = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]; if (n) n.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggleGuideMenu(false); try { el.guideBtn.focus(); } catch (er) {} }
    });
    if (el.coachSkip) el.coachSkip.addEventListener('click', function () {
      if (qg.on) { qgEnd('skipped'); setStatus('Guide closed. The Guide button brings it back.'); return; }
      guideEnd('skipped'); setStatus('Guide closed. The Guide button brings it back.');
    });
    // v7: Simple / All tools, start screen, Start over, the All tools offer
    if (el.uiSimple) el.uiSimple.addEventListener('click', function () { setUi('simple'); });
    if (el.uiFull) el.uiFull.addEventListener('click', function () { setUi('full'); });
    if (el.startFly) el.startFly.addEventListener('click', flyExample);
    if (el.startBuild) el.startBuild.addEventListener('click', function () { leaveStart(); qgOffer(); });
    if (el.startSkip) el.startSkip.addEventListener('click', function () { leaveStart(); setStatus(isSimple() ? 'Press Body to start a plane, or Launch to fly this one.' : ''); });
    if (el.startScreen) el.startScreen.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); leaveStart(); return; }
      if (e.key === 'Tab') {   // keep the focus inside the dialog
        var f = [el.startFly, el.startBuild, el.startSkip], i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    });
    if (el.startOver) el.startOver.addEventListener('click', function () {
      if (!state.pieces.length) { setStatus('The plate is already empty: press Body.'); return; }
      armOr(el.startOver, 'Click again to clear', 'Start over', function () {
        if (customDef()) setTool('place');
        edit(function () { state.pieces = []; state.groups = {}; }, 'Start over');
        setStatus('The plate is empty. Undo brings your plane back.');
      });
    });
    if (el.sMoreGo) el.sMoreGo.addEventListener('click', function () { state.moreOffer = 'done'; setUi('full'); });
    if (el.sMoreNo) el.sMoreNo.addEventListener('click', function () { state.moreOffer = 'done'; saveNow(); renderSimple(); });
    [['shiftF', 1, 0, 0], ['shiftB', -1, 0, 0], ['shiftL', 0, 0, -1], ['shiftR', 0, 0, 1], ['shiftU', 0, 1, 0], ['shiftD', 0, -1, 0]].forEach(function (s) {
      $(s[0]).addEventListener('click', function () { var n = s[2] ? stepLayers() : 1; shift(s[1], s[2] * n, s[3]); });
    });

    if (window.ResizeObserver) new ResizeObserver(function () { resize(); }).observe(el.wrap);
    window.addEventListener('resize', resize);
    try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { resize(); }); } catch (e) {}

    setLayer(0);
    setBrickStep(false);
    applyUi();
    refreshAll();
    updateHintBase();
    // guided builds: resume one left in the middle (reload). v7: the brick-by-brick guide is no longer offered by itself
    var qs = state.qguide;
    if (qs && typeof qs === 'object' && isFinite(+qs.step)) {
      qg.on = true; qg.step = clamp(+qs.step | 0, 0, QG.length - 1); qg.intro = !!qs.intro && qg.step === 0;
      if (!isSimple()) { state.ui = 'simple'; applyUi(); }
      renderQg();
    } else if (typeof state.tutorialStep === 'number' && isFinite(state.tutorialStep)) guideGo(state.tutorialStep | 0);
    // v7: the start screen on a first visit
    if (!(state.flights > 0) && !state.seenStart && !qg.on) showStart();
    frame(performance.now());
    // v6: other modules (shapes.js) that waited for the hangar
    uiReady = true;
    var q = readyCbs; readyCbs = [];
    q.forEach(function (cb) { try { cb(); } catch (e) { if (window.console) console.error(e); } });
    if (qg.on) renderQg();   // v7: the quick-build buttons exist now: point at them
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
    whenReady: whenReady,
    api: api,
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
    _ly: function () { return { LY: LY, BS: BS, layer: view.layer, brickStep: !!view.brickStep, layerMode: view.layerMode }; },
    _moveSel: function () { return moveSelValid() ? { i: moveSel.i, j: moveSel.j } : null; },
    _ghostOff: function () { return { x: ghostOff.x, z: ghostOff.z }; },
    _fix: function () { var f = el.fixBar && !el.fixBar.hidden ? el.fixBar._f : null; return f ? { text: f.text, label: f.label } : null; },
    _preview: function () { return gl ? { n: gl.preview.children.length, req: previewReq ? previewReq.list.length : 0 } : null; },
    _hidden: function () { return view.layerMode ? Object.keys(layerHidden()).map(Number) : []; },
    _flash: function () { return !!flash; },
    _pr: function () { return gl ? gl.renderer.getPixelRatio() : null; },
    _dbg: dbg,
    _ready: false
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
