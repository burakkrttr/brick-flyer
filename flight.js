/* Brick Flyer 3D - flight.js (Agent B)
   BF.flight.start({container, pieces, state, save, onExit, test, first, firstHint}) / BF.flight.stop()
   v7: first: true = a player's first flight (big key hint, result card offers "Build my own plane" -> onExit('build')); firstHint: the key hint only
   Builds its own DOM inside the container, runs fixed 1/120 s physics through BF.core.step and draws a three.js scene. */
window.BF = window.BF || {};
(function () {
  'use strict';

  var STEP = 1 / 120;
  var C = function () { return BF.core; };
  var RW = 14;            // runway width (m)

  var dom = null;         // DOM refs (built once per container)
  var W3 = null;          // three.js world (built once, reused between flights)
  var S = null;           // current session
  var reduceMotion = false;
  try { reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}

  /* ---------- utils ---------- */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function hash2(i, j, s) { var h = Math.sin(i * 127.1 + j * 311.7 + (s || 0) * 74.7) * 43758.5453; return h - Math.floor(h); }
  function fmt(n) { n = Math.round(n); return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function el(tag, cls, parent, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function setText(node, t) { if (node.__t !== t) { node.textContent = t; node.__t = t; } }
  function wrapAng(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  function cellM() { return (C() && C().CELL) || 0.5; }
  // layer height in cell units (v5 core: 1/3); an older core without LY counts heights in whole cells
  function LY() { var l = C() && C().LY; return (typeof l === 'number' && l > 0 && l <= 1) ? l : 1; }
  // sound: every call guarded (BF.sound may be missing)
  function snd(fn) { var S = BF.sound; if (!S || typeof S[fn] !== 'function') return; try { S[fn].apply(S, Array.prototype.slice.call(arguments, 1)); } catch (e) {} }
  // graphics quality from render.js (or a fixed default)
  function gq() {
    var R = BF.render;
    if (R && R.quality) { try { var q = R.quality(); if (q) return q; } catch (e) {} }
    return { pixelRatio: Math.min(1.5, window.devicePixelRatio || 1), shadows: true, particles: 1, far: 2600, mode: 'high', level: 0 };
  }
  var DEBUG = false;
  try { DEBUG = !!(BF.debug || /[?&]debug\b/.test(location.search || '') || (window.localStorage && localStorage.getItem('brickflyer.debug'))); } catch (e) {}
  var MEDALS = ['No medal', 'Bronze', 'Silver', 'Gold'];
  function colorIdx(name, fb) {
    var cols = (C() && C().COLORS) || [];
    for (var i = 0; i < cols.length; i++) if (String(cols[i].name).toLowerCase() === name) return i;
    return fb;
  }

  /* ======================================================================
     DOM
     ====================================================================== */
  var ICON = {
    eng: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.6"/><path d="M12 9.4C11 6 11.5 3 13 2.6c1.6-.3 1.6 3.4-1 6.8zM14.3 13.3c3.4-.9 6.4-.4 6.8 1.1.4 1.6-3.3 1.6-6.8-1.1zM9.7 13.3c-2.5 2.4-5.3 3.6-6.4 2.5-1.2-1.1 1.7-3.3 6.4-2.5z"/></svg>',
    cam: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3l2-2h6l2 2h3v12H4z"/><circle cx="12" cy="13" r="3.4" fill="#fff"/></svg>',
    yl: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-8 7 8 7z"/></svg>',
    yr: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l8 7-8 7z"/></svg>',
    snd: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path class="w" d="M16 8.5c1.2 1 1.8 2.2 1.8 3.5s-.6 2.5-1.8 3.5M18.6 6c2 1.6 3 3.6 3 6s-1 4.4-3 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path class="x" d="M16.5 9l5 6m0-6l-5 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>'
  };

  function build(container) {
    container.innerHTML = '';
    var root = el('div', 'bff', container);
    var stage = el('div', 'bff-stage', root);
    var holder = el('div', 'bff-gl', stage);

    var hud = el('div', 'bff-hud', stage);
    hud.setAttribute('aria-live', 'off');
    var main = el('div', 'bff-hud-main', hud);
    el('span', 'bff-lbl', main, 'Distance');
    var dist = el('span', 'bff-dist num', main, '0 m');
    var row = el('div', 'bff-hud-row', hud);
    function stat(label) { var b = el('div', 'bff-stat', row); el('span', 'bff-lbl', b, label); return el('span', 'bff-val num', b, '0'); }
    var alt = stat('Height'), spd = stat('Speed');
    var energy = el('div', 'bff-energy', hud);
    var fuelBox = el('div', 'bff-fuel', energy);
    el('span', 'bff-lbl', fuelBox, 'Fuel');
    var fuelBar = el('div', 'bff-fuel-bar', fuelBox);
    var fuelFill = el('i', '', fuelBar);
    // v6.2: battery charge for electric motors, beside the fuel bar
    var chargeBox = el('div', 'bff-fuel bff-charge', energy);
    el('span', 'bff-lbl', chargeBox, 'Charge');
    var chargeBar = el('div', 'bff-fuel-bar', chargeBox);
    var chargeFill = el('i', '', chargeBar);
    var engState = el('div', 'bff-eng-state', hud, '');
    var airBox = el('div', 'bff-air', hud);
    el('span', 'bff-lbl', airBox, 'Air');
    var airVal = el('span', 'bff-air-val num', airBox, 'still');
    var wxChip = el('div', 'bff-wxchip', hud, 'Clear');
    // challenge: name, goal, live progress
    var chBox = el('div', 'bff-ch', hud);
    chBox.hidden = true;
    var chHead = el('div', 'bff-ch-head', chBox);
    el('span', 'bff-lbl', chHead, 'Challenge');
    var chName = el('b', 'bff-ch-name', chHead, '');
    var chGoal = el('div', 'bff-ch-goal', chBox, '');
    var chLive = el('div', 'bff-ch-live num', chBox, '');
    var chBar = el('div', 'bff-ch-bar', chBox);
    var chFill = el('i', 'bff-ch-fill', chBar);
    var chTicks = [1, 2, 3].map(function (m) { return el('b', 'bff-ch-tick m' + m, chBar); });
    var chLegend = el('div', 'bff-ch-legend', chBox, '');

    var att = el('div', 'bff-att', stage);
    var attCv = el('canvas', 'bff-att-cv', att);
    attCv.width = 96; attCv.height = 96;
    attCv.setAttribute('role', 'img');
    attCv.setAttribute('aria-label', 'Attitude indicator');
    var drift = el('div', 'bff-drift', att);
    el('span', 'bff-lbl', drift, 'Drift');
    var driftBar = el('div', 'bff-drift-bar', drift);
    var driftDot = el('i', '', driftBar);
    var driftVal = el('span', 'bff-drift-val num', drift, '0 m');
    var windBox = el('div', 'bff-wind', att);
    el('span', 'bff-lbl', windBox, 'Wind');
    var windCv = el('canvas', 'bff-wind-cv', windBox);
    windCv.width = 64; windCv.height = 64;
    windCv.setAttribute('role', 'img');
    windCv.setAttribute('aria-label', 'Wind direction relative to the nose');
    var windVal = el('span', 'bff-wind-val num', windBox, 'calm');

    var top = el('div', 'bff-topright', stage);
    var camBtn = el('button', 'btn bff-cambtn', top);
    camBtn.type = 'button';
    camBtn.innerHTML = ICON.cam + '<span>Chase</span>';
    camBtn.setAttribute('aria-label', 'Change camera (C)');
    var muteBtn = el('button', 'btn bff-mute', top);
    muteBtn.type = 'button'; muteBtn.innerHTML = ICON.snd;
    muteBtn.setAttribute('aria-label', 'Sound'); muteBtn.setAttribute('aria-pressed', 'true'); muteBtn.title = 'Sound on/off';
    var endBtn = el('button', 'btn bff-end', top, 'End flight');
    endBtn.type = 'button';
    var dbg = el('div', 'bff-debug num', stage, '');
    dbg.hidden = !DEBUG;
    dbg.setAttribute('aria-hidden', 'true');

    // v7: a big, friendly key hint for a player's first flight (fades on the first key press or after about six seconds)
    var first = el('div', 'bff-first', stage);
    first.hidden = true;
    first.setAttribute('role', 'status');
    var firstT = el('b', 'bff-first-t', first, 'Your plane flies by itself.');
    var firstK = el('div', 'bff-first-k', first, '');

    var toast = el('div', 'bff-toast', stage);
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');

    var pad = el('div', 'bff-pad', stage);
    var stick = el('div', 'bff-stick', pad);
    stick.setAttribute('role', 'slider');
    stick.setAttribute('aria-label', 'Flight stick: up nose up, down nose down, sideways roll');
    var knob = el('div', 'bff-knob', stick);
    el('span', 'bff-stick-up', stick, 'nose up');
    var help = el('div', 'bff-help', pad);
    help.innerHTML = '<kbd>W</kbd><kbd>S</kbd> nose up/down &middot; <kbd>A</kbd><kbd>D</kbd> roll &middot; <kbd>Q</kbd><kbd>E</kbd> turn &middot; <kbd>Space</kbd> engine &middot; <kbd>C</kbd> camera';
    var right = el('div', 'bff-pad-r', pad);
    var yawL = el('button', 'bff-ctl bff-yawl', right);
    yawL.type = 'button'; yawL.setAttribute('aria-label', 'Turn left (hold)'); yawL.innerHTML = ICON.yl + '<span>Turn</span>';
    var yawR = el('button', 'bff-ctl bff-yawr', right);
    yawR.type = 'button'; yawR.setAttribute('aria-label', 'Turn right (hold)'); yawR.innerHTML = '<span>Turn</span>' + ICON.yr;
    var engBtn = el('button', 'bff-ctl bff-engbtn', right);
    engBtn.type = 'button'; engBtn.setAttribute('aria-pressed', 'true'); engBtn.innerHTML = ICON.eng + '<span>Engine</span>';

    var card = el('div', 'bff-result', stage);
    card.hidden = true;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'false');
    card.setAttribute('aria-labelledby', 'bffResTitle');
    var inner = el('div', 'bff-card', card);
    var rTitle = el('h2', 'bff-r-title', inner, 'Landed');
    rTitle.id = 'bffResTitle';
    // challenge result: medal art, the three medal levels, what the next one needs
    var rCh = el('div', 'bff-r-ch', inner);
    rCh.hidden = true;
    var rMedal = el('div', 'bff-medal big', rCh);
    el('span', 'bff-star', rMedal, '\u2605');
    rMedal.setAttribute('role', 'img');
    var rMedalTxt = el('div', 'bff-r-medaltxt', rCh, '');
    var rDist = el('div', 'bff-r-dist num', inner, '0 m');
    var rLevels = el('div', 'bff-r-levels', inner);
    rLevels.hidden = true;
    var rNextM = el('div', 'bff-r-nextm', inner, '');
    rNextM.hidden = true;
    var rTags = el('div', 'bff-r-tags', inner);
    var rCoins = el('div', 'bff-r-coins num', inner, '+0 coins');
    var rFacts = el('div', 'bff-r-facts num', inner, '');
    var rWx = el('div', 'bff-r-wx', inner, '');
    var rNext = el('div', 'bff-r-next', inner, '');
    var rTip = el('p', 'bff-r-tip', inner, '');
    var rBeat = el('p', 'bff-r-beat', inner, '');   // v7: first flight only: what to do next
    rBeat.hidden = true;
    var rBtns = el('div', 'bff-r-btns', inner);
    var buildBtn = el('button', 'btn go bff-build', rBtns, 'Build my own plane');
    buildBtn.type = 'button'; buildBtn.hidden = true;
    var againBtn = el('button', 'btn go bff-again', rBtns, 'Fly again');
    againBtn.type = 'button';
    var backBtn = el('button', 'btn bff-back', rBtns, 'Back to hangar');
    backBtn.type = 'button';

    var fail = el('div', 'bff-fail', stage);
    fail.hidden = true;
    var failCard = el('div', 'bff-card', fail);
    el('h2', 'bff-r-title', failCard, '3D graphics are not available');
    el('p', 'bff-fail-msg', failCard, 'Your browser could not start WebGL, so the flight cannot be shown. Try another browser or turn on hardware acceleration.');
    var failBack = el('button', 'btn bff-back2', failCard, 'Back to hangar');
    failBack.type = 'button';

    dom = {
      container: container, root: root, stage: stage, holder: holder,
      dist: dist, alt: alt, spd: spd, fuelBox: fuelBox, fuelFill: fuelFill, chargeBox: chargeBox, chargeFill: chargeFill, engState: engState,
      attCv: attCv, attCtx: attCv.getContext('2d'), driftDot: driftDot, driftVal: driftVal,
      camBtn: camBtn, endBtn: endBtn, toast: toast, stick: stick, knob: knob, yawL: yawL, yawR: yawR, engBtn: engBtn,
      card: card, rTitle: rTitle, rDist: rDist, rTags: rTags, rCoins: rCoins, rFacts: rFacts, rTip: rTip, rWx: rWx, rNext: rNext,
      rCh: rCh, rMedal: rMedal, rMedalTxt: rMedalTxt, rLevels: rLevels, rNextM: rNextM, muteBtn: muteBtn, dbg: dbg,
      chBox: chBox, chName: chName, chGoal: chGoal, chLive: chLive, chBar: chBar, chFill: chFill, chTicks: chTicks, chLegend: chLegend,
      airBox: airBox, airVal: airVal, wxChip: wxChip, windBox: windBox, windCv: windCv, windCtx: windCv.getContext('2d'), windVal: windVal,
      againBtn: againBtn, backBtn: backBtn, fail: fail, failBack: failBack, w: 0, h: 0,
      first: first, firstT: firstT, firstK: firstK, rBeat: rBeat, buildBtn: buildBtn
    };

    holdButton(yawL, 'yawL');
    holdButton(yawR, 'yawR');
    stickInput(stick, knob);
    engBtn.addEventListener('click', function () { toggleEngine(); });
    camBtn.addEventListener('click', function () { cycleCamera(); snd('play', 'click'); });
    muteBtn.addEventListener('click', function () { toggleSound(); });
    endBtn.addEventListener('click', function () { endEarly(); });
    againBtn.addEventListener('click', function () { snd('unlock'); snd('play', 'click'); if (S) restart(); });
    backBtn.addEventListener('click', function () { exitToHangar(); });
    buildBtn.addEventListener('click', function () { snd('play', 'click'); exitToHangar('build'); });
    failBack.addEventListener('click', function () { exitToHangar(); });
    stage.addEventListener('contextmenu', function (e) { if (!e.target.closest('.bff-card')) e.preventDefault(); });

    if (typeof ResizeObserver !== 'undefined') {
      dom.ro = new ResizeObserver(function () { measure(); });
      dom.ro.observe(stage);
    }
  }

  // reason (v7, optional): 'build' when the player chose "Build my own plane" on the first result card
  function exitToHangar(reason) {
    var s = S, cb = s ? s.onExit : dom && dom.onExit;
    stop();
    if (typeof cb === 'function') { if (reason) cb(reason); else cb(); }
  }

  function measure() {
    if (!dom) return;
    dom.w = dom.stage.clientWidth;
    dom.h = dom.stage.clientHeight;
    if (W3 && dom.w > 0 && dom.h > 0) {
      var pr = W3.q ? W3.q.pixelRatio : Math.min(1.5, window.devicePixelRatio || 1);
      if (W3.renderer.getPixelRatio() !== pr) W3.renderer.setPixelRatio(pr);
      W3.renderer.setSize(dom.w, dom.h, false);
      W3.camera.aspect = dom.w / dom.h;
      W3.camera.updateProjectionMatrix();
      W3.particles.material.uniforms.uScale.value = dom.h * W3.renderer.getPixelRatio() / (2 * Math.tan(W3.camera.fov * Math.PI / 360));
    }
  }

  function holdButton(btn, key) {
    function on(e) {
      e.preventDefault();
      if (!S) return;
      S.touch[key] = 1; btn.classList.add('on');
      try { btn.setPointerCapture(e.pointerId); } catch (er) {}
    }
    function off() { if (S) S.touch[key] = 0; btn.classList.remove('on'); }
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('lostpointercapture', off);
    btn.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && S) { e.preventDefault(); e.stopPropagation(); S.touch[key] = 1; btn.classList.add('on'); }
    });
    btn.addEventListener('keyup', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && S) { e.preventDefault(); e.stopPropagation(); off(); }
    });
  }

  function stickInput(stick, knob) {
    var id = null;
    function set(e) {
      var r = stick.getBoundingClientRect(), R = r.width / 2;
      var dx = (e.clientX - (r.left + R)) / (R * 0.8), dy = (e.clientY - (r.top + R)) / (R * 0.8);
      var m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      if (S) { S.touch.sx = dx; S.touch.sy = -dy; }
      knob.style.transform = 'translate(' + (dx * R * 0.8).toFixed(1) + 'px,' + (dy * R * 0.8).toFixed(1) + 'px)';
    }
    function end() { id = null; if (S) { S.touch.sx = 0; S.touch.sy = 0; } knob.style.transform = ''; stick.classList.remove('on'); }
    stick.addEventListener('pointerdown', function (e) {
      hideFirstHint();
      e.preventDefault(); id = e.pointerId; stick.classList.add('on');
      try { stick.setPointerCapture(e.pointerId); } catch (er) {}
      set(e);
    });
    stick.addEventListener('pointermove', function (e) { if (e.pointerId === id) set(e); });
    stick.addEventListener('pointerup', end);
    stick.addEventListener('pointercancel', end);
    stick.addEventListener('lostpointercapture', end);
  }

  /* ======================================================================
     three.js world (built once)
     ====================================================================== */
  function canvasTex(w, h, draw) {
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    draw(cv.getContext('2d'), w, h);
    var t = new THREE.CanvasTexture(cv);
    t.anisotropy = 4;
    return t;
  }

  var SUN_DIR = new THREE.Vector3(-0.5, 0.8, -0.36).normalize();   // behind-left of the chase camera: lit faces toward the viewer, shadow falls ahead in view
  var SKY_TOP = new THREE.Color('#2f86dd'), SKY_HOR = new THREE.Color('#cdebfb');
  var MOON_DIR = new THREE.Vector3(0.75, 0.42, 0.5).normalize();   // ahead-right of the runway, above the horizon

  function makeWorld() {
    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      if (!renderer.getContext()) throw new Error('no gl');
    } catch (e) { return null; }
    renderer.setPixelRatio(gq().pixelRatio);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.className = 'bff-canvas';
    renderer.domElement.setAttribute('role', 'img');
    renderer.domElement.setAttribute('aria-label', 'Flight view: your brick plane flying over the runway');
    renderer.domElement.tabIndex = -1;
    var scene = new THREE.Scene();
    scene.fog = new THREE.Fog(SKY_HOR.getHex(), 260, 2600);
    var camera = new THREE.PerspectiveCamera(55, 1.6, 0.3, 6000);
    var w = { renderer: renderer, scene: scene, camera: camera };
    var maxAniso = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4;

    // lights
    w.lights = BF.render.makeLights(scene);
    var sun = w.lights.sun;
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 3;
    w.lights.fill.position.set(-30, 18, 40);

    // sky dome (gradient shader) and sun
    var skyGeo = new THREE.SphereGeometry(4500, 32, 16);
    var skyMat = new THREE.ShaderMaterial({
      uniforms: { top: { value: SKY_TOP.clone() }, hor: { value: SKY_HOR.clone() }, low: { value: new THREE.Color(0.62, 0.78, 0.6) }, sunDir: { value: SUN_DIR },
        sunK: { value: 1 }, moonDir: { value: MOON_DIR }, moonK: { value: 0 }, flash: { value: 0 } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 hor; uniform vec3 low; uniform vec3 sunDir; uniform float sunK; uniform vec3 moonDir; uniform float moonK; uniform float flash; varying vec3 vP;' +
        'void main(){ float h = max(vP.y, 0.0); vec3 c = mix(hor, top, pow(h, 0.55));' +
        ' float s = max(dot(vP, sunDir), 0.0); c += vec3(1.0,0.93,0.7) * (pow(s, 600.0) * 1.2 + pow(s, 12.0) * 0.18) * sunK;' +
        ' float m = max(dot(vP, moonDir), 0.0); c = mix(c, vec3(0.93,0.94,0.86), smoothstep(0.99955, 0.9997, m) * moonK); c += vec3(0.5,0.55,0.7) * pow(m, 90.0) * 0.25 * moonK;' +
        ' if (vP.y < 0.0) c = mix(hor, low, min(1.0, -vP.y * 6.0));' +
        ' c += vec3(0.75,0.8,1.0) * flash * (0.4 + 0.6 * h);' +
        ' gl_FragColor = vec4(c, 1.0); }',
      side: THREE.BackSide, depthWrite: false, fog: false
    });
    w.sky = new THREE.Mesh(skyGeo, skyMat);
    w.sky.renderOrder = -10;
    w.sky.frustumCulled = false;
    scene.add(w.sky);

    // ground: a giant green baseplate texture
    var grass = canvasTex(128, 128, function (g, W, H) {
      g.fillStyle = '#5aa85a'; g.fillRect(0, 0, W, H);
      for (var i = 0; i < 2; i++) for (var j = 0; j < 2; j++) {
        var cx = 32 + i * 64, cy = 32 + j * 64;
        g.fillStyle = 'rgba(20,70,30,.16)'; g.beginPath(); g.arc(cx + 2, cy + 3, 18, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#5fae5e'; g.beginPath(); g.arc(cx, cy, 18, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.arc(cx - 4, cy - 4, 8, 0, Math.PI * 2); g.fill();
      }
      for (var k = 0; k < 120; k++) { g.fillStyle = k % 2 ? 'rgba(255,255,255,.04)' : 'rgba(0,40,0,.05)'; g.fillRect(hash2(k, 7) * W, hash2(k, 8) * H, 3, 3); }
    });
    grass.wrapS = grass.wrapT = THREE.RepeatWrapping;
    grass.anisotropy = maxAniso;
    var GS = 8000;
    grass.repeat.set(GS / 4, GS / 4);
    w.ground = new THREE.Mesh(new THREE.PlaneGeometry(GS, GS), new THREE.MeshLambertMaterial({ map: grass }));
    w.ground.rotation.x = -Math.PI / 2;
    w.ground.receiveShadow = true;
    scene.add(w.ground);

    // runway (texture tile = 20 m along X)
    var rwTex = canvasTex(256, 64, function (g, W, H) {
      g.fillStyle = '#6c7380'; g.fillRect(0, 0, W, H);
      for (var i = 0; i < 260; i++) { g.fillStyle = 'rgba(' + (i % 2 ? '255,255,255,.05' : '0,0,0,.06') + ')'; g.fillRect(hash2(i, 1) * W, hash2(i, 2) * H, 2, 2); }
      g.fillStyle = '#f4f6f8';
      g.fillRect(0, 1, W, 3); g.fillRect(0, H - 4, W, 3);        // edge lines
      g.fillRect(0, H / 2 - 2, W * 0.5, 4);                      // centreline dash
    });
    rwTex.wrapS = THREE.RepeatWrapping; rwTex.anisotropy = maxAniso;
    var RL = 2400;
    rwTex.repeat.set(RL / 20, 1);
    var rwGeo = new THREE.PlaneGeometry(RL, RW);
    rwGeo.rotateX(-Math.PI / 2); rwGeo.translate(RL / 2, 0, 0);
    w.runway = new THREE.Mesh(rwGeo, new THREE.MeshLambertMaterial({ map: rwTex, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    w.runway.position.y = 0.02;
    w.runway.receiveShadow = true;
    scene.add(w.runway);
    // start line (checkered)
    var chk = canvasTex(16, 128, function (g, W, H) { for (var y = 0; y < 16; y++) for (var x = 0; x < 2; x++) { g.fillStyle = (x + y) % 2 ? '#18202e' : '#ffffff'; g.fillRect(x * 8, y * 8, 8, 8); } });
    var sl = new THREE.Mesh(new THREE.PlaneGeometry(1.6, RW), new THREE.MeshLambertMaterial({ map: chk, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    sl.rotation.x = -Math.PI / 2; sl.position.set(0.8, 0.03, 0); sl.receiveShadow = true;
    scene.add(sl);

    // distance markers every 100 m (pool)
    w.markers = [];
    // one merged geometry for the 4 posts + 2 board backs, and one for the 2 text faces (facing -X, toward the chase camera)
    function boxTris(list, x0, y0, z0, x1, y1, z1) { var g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed(); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); list.push(g); }
    function merge(list) {
      var n = 0; list.forEach(function (g) { n += g.getAttribute('position').count; });
      var P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), o = 0;
      list.forEach(function (g) { var c = g.getAttribute('position').count; P.set(g.getAttribute('position').array, o * 3); N.set(g.getAttribute('normal').array, o * 3); U.set(g.getAttribute('uv').array, o * 2); o += c; });
      var m = new THREE.BufferGeometry();
      m.setAttribute('position', new THREE.BufferAttribute(P, 3)); m.setAttribute('normal', new THREE.BufferAttribute(N, 3)); m.setAttribute('uv', new THREE.BufferAttribute(U, 2));
      return m;
    }
    var frame = [], faces = [];
    [-1, 1].forEach(function (side) {
      var z = side * (RW / 2 + 5);
      boxTris(frame, -0.17, 0, z - 2.37, 0.17, 3.4, z - 2.03);
      boxTris(frame, -0.17, 0, z + 2.03, 0.17, 3.4, z + 2.37);
      boxTris(frame, -0.1, 3.3, z - 2.8, 0.15, 5.9, z + 2.8);
      var q = new THREE.PlaneGeometry(5.6, 2.6).toNonIndexed(); q.rotateY(-Math.PI / 2); q.translate(-0.11, 4.6, z); faces.push(q);
    });
    var frameGeo = merge(frame), faceGeo = merge(faces);
    var frameMat = new THREE.MeshLambertMaterial({ color: 0x2d333d });
    var lineGeo = new THREE.PlaneGeometry(0.7, RW - 0.6); lineGeo.rotateX(-Math.PI / 2);
    var lineMat = new THREE.MeshLambertMaterial({ color: 0xf4f6f8, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    for (var i = 0; i < 12; i++) {
      var g = new THREE.Group();
      var cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
      var tex = new THREE.CanvasTexture(cv); tex.anisotropy = maxAniso;
      var fr = new THREE.Mesh(frameGeo, frameMat); fr.castShadow = true; g.add(fr);
      g.add(new THREE.Mesh(faceGeo, new THREE.MeshLambertMaterial({ map: tex })));
      var ln = new THREE.Mesh(lineGeo, lineMat); ln.position.y = 0.035; g.add(ln);
      g.userData = { cv: cv, tex: tex, n: -1 };
      scene.add(g);
      w.markers.push(g);
    }

    // instanced scenery: trees, hills, clouds
    var trunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 2.2, 6); trunkGeo.translate(0, 1.1, 0);
    var crownGeo = new THREE.IcosahedronGeometry(1.5, 0); crownGeo.translate(0, 3.2, 0);
    var NT = 900;
    w.trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x8a5a2b }), NT);
    w.crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshPhongMaterial({ flatShading: true, shininess: 0, specular: 0x000000 }), NT);
    var tc = new THREE.Color();
    for (i = 0; i < NT; i++) { tc.set(['#2f9e4d', '#3fae57', '#5bbf4a', '#2a8a45', '#79c043'][i % 5]); w.crowns.setColorAt(i, tc); }
    w.trunks.count = w.crowns.count = 0;
    w.crowns.castShadow = true;
    scene.add(w.trunks); scene.add(w.crowns);
    w.treeKey = '';

    var NH = 160;
    var hillGeo = new THREE.IcosahedronGeometry(1, 1);
    w.hills = new THREE.InstancedMesh(hillGeo, new THREE.MeshPhongMaterial({ flatShading: true, shininess: 0, specular: 0x000000 }), NH);
    for (i = 0; i < NH; i++) { tc.set(['#4fa64f', '#5fb357', '#6fbb60', '#468f4b'][i % 4]); w.hills.setColorAt(i, tc); }
    w.hills.count = 0;
    scene.add(w.hills);
    w.hillKey = '';

    var NC = 700;
    w.clouds = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0x8e9aa8, flatShading: true, shininess: 0, specular: 0x000000 }), NC);
    w.clouds.count = 0;
    scene.add(w.clouds);
    w.cloudKey = '';

    // blob shadow directly below the plane
    var blobTex = canvasTex(64, 64, function (g, W, H) {
      var rg = g.createRadialGradient(32, 32, 2, 32, 32, 31);
      rg.addColorStop(0, 'rgba(10,30,20,.55)'); rg.addColorStop(0.6, 'rgba(10,30,20,.25)'); rg.addColorStop(1, 'rgba(10,30,20,0)');
      g.fillStyle = rg; g.fillRect(0, 0, W, H);
    });
    w.blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
    w.blob.rotation.x = -Math.PI / 2;
    w.blob.renderOrder = 1;
    scene.add(w.blob);

    // best-distance flag
    w.flag = new THREE.Group();
    var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 12, 8), new THREE.MeshLambertMaterial({ color: 0x18202e }));
    pole.position.y = 6; pole.castShadow = true; w.flag.add(pole);
    var ball = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), new THREE.MeshPhongMaterial({ color: 0xf7c614 }));
    ball.position.y = 12.1; w.flag.add(ball);
    var fcv = document.createElement('canvas'); fcv.width = 256; fcv.height = 160;
    w.flagTex = new THREE.CanvasTexture(fcv); w.flagCv = fcv;
    var flagGeo = new THREE.PlaneGeometry(6, 3.6, 12, 1); flagGeo.translate(3, 0, 0);
    w.flagCloth = new THREE.Mesh(flagGeo, new THREE.MeshLambertMaterial({ map: w.flagTex, side: THREE.DoubleSide }));
    w.flagCloth.position.set(0.1, 10, 0); w.flagCloth.rotation.y = -Math.PI / 2 + 0.3; w.flagCloth.castShadow = true;
    w.flag.add(w.flagCloth);
    w.flagBase = flagGeo.getAttribute('position').array.slice(0);
    scene.add(w.flag);

    // parachute canopy
    var cg = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.42).toNonIndexed();
    var cp = cg.getAttribute('position'), cc = [];
    for (i = 0; i < cp.count; i += 3) {
      var ax = Math.atan2(cp.getZ(i) + cp.getZ(i + 1) + cp.getZ(i + 2), cp.getX(i) + cp.getX(i + 1) + cp.getX(i + 2));
      var gore = Math.floor(((ax + Math.PI) / (Math.PI * 2)) * 8) % 2;
      for (var k = 0; k < 3; k++) { if (gore) cc.push(0.96, 0.97, 0.98); else cc.push(0.93, 0.27, 0.48); }
    }
    cg.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
    cg.computeVertexNormals();
    w.canopy = new THREE.Mesh(cg, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    w.canopy.castShadow = true;
    w.canopy.visible = false;
    scene.add(w.canopy);
    var lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(16 * 3), 3));
    w.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x39404c }));
    w.lines.frustumCulled = false; w.lines.visible = false;
    scene.add(w.lines);

    // particles (smoke, dust, sparks, chips) as one point cloud
    var NP = 1400;
    var pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NP * 3), 3));
    pg.setAttribute('pc', new THREE.BufferAttribute(new Float32Array(NP * 4), 4));
    pg.setAttribute('ps', new THREE.BufferAttribute(new Float32Array(NP), 1));
    pg.setDrawRange(0, 0);
    var pm = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } },
      vertexShader: 'attribute vec4 pc; attribute float ps; varying vec4 vC; uniform float uScale;' +
        'void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(ps * uScale / -mv.z, 1.0, 256.0); vC = pc; }',
      fragmentShader: 'varying vec4 vC; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard;' +
        ' float a = vC.a * smoothstep(0.5, 0.18, r); gl_FragColor = vec4(vC.rgb * (1.0 - 0.25 * r), a); }',
      transparent: true, depthWrite: false
    });
    w.particles = new THREE.Points(pg, pm);
    w.particles.frustumCulled = false;
    w.particles.renderOrder = 3;
    scene.add(w.particles);
    w.NP = NP;

    makeWeatherWorld(w);

    // plane root: position = balance point, rotation = f.q, scale = metres per cell
    w.planeRoot = new THREE.Group();
    scene.add(w.planeRoot);
    w.debrisRoot = new THREE.Group();
    scene.add(w.debrisRoot);
    w.towerRoot = new THREE.Group();
    scene.add(w.towerRoot);
    return w;
  }

  /* ---------- weather objects (all pooled; built once) ---------- */
  function makeWeatherWorld(w) {
    var scene = w.scene, i;
    w.base = { hemi: w.lights.hemi.intensity, sun: w.lights.sun.intensity, fill: w.lights.fill.intensity, amb: w.lights.amb.intensity,
      hemiSky: w.lights.hemi.color.clone(), hemiGround: w.lights.hemi.groundColor.clone(), sunCol: w.lights.sun.color.clone() };
    // stars: on the sky dome, follow the camera with it
    var NS = 700, sp = new Float32Array(NS * 3);
    for (i = 0; i < NS; i++) {
      var u = hash2(i, 1, 91), v = hash2(i, 2, 92), th = u * Math.PI * 2, el = Math.asin(0.06 + 0.94 * Math.pow(v, 0.8));
      sp[i * 3] = Math.cos(th) * Math.cos(el) * 4000; sp[i * 3 + 1] = Math.sin(el) * 4000; sp[i * 3 + 2] = Math.sin(th) * Math.cos(el) * 4000;
    }
    var sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    w.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85, depthWrite: false }));
    w.stars.renderOrder = -9; w.stars.frustumCulled = false; w.stars.visible = false;
    w.sky.add(w.stars);

    // rain + wind streaks: one pool of line segments (2 vertices each), positions written every frame
    var NW = 1800, lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NW * 6), 3));
    lg.setAttribute('lc', new THREE.BufferAttribute(new Float32Array(NW * 8), 4));
    lg.setDrawRange(0, 0);
    w.wxLines = new THREE.LineSegments(lg, new THREE.ShaderMaterial({
      vertexShader: 'attribute vec4 lc; varying vec4 vC; void main(){ vC = lc; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec4 vC; void main(){ gl_FragColor = vC; }',
      transparent: true, depthWrite: false
    }));
    w.wxLines.frustumCulled = false; w.wxLines.renderOrder = 4;
    scene.add(w.wxLines);
    w.NW = NW;
    w.wxP = new Float32Array(NW * 4);   // x, y, z, kind(0 rain, 1 streak) + seed in fractional part

    // windsock beside the ramp
    var sock = new THREE.Group();
    var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 7, 8), new THREE.MeshLambertMaterial({ color: 0xb9c1cc }));
    pole.position.y = 3.5; pole.castShadow = true; sock.add(pole);
    var ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.05, 6, 16), new THREE.MeshLambertMaterial({ color: 0x59616e }));
    ring.rotation.y = Math.PI / 2; ring.position.set(0.2, 7, 0);
    var sockTex = canvasTex(8, 64, function (g, W, H) { for (var k = 0; k < 5; k++) { g.fillStyle = k % 2 ? '#f4f6f8' : '#ef6a25'; g.fillRect(0, k * H / 5, W, H / 5 + 1); } });
    var sockGeo = new THREE.CylinderGeometry(0.55, 0.22, 3.2, 14, 4, true);
    sockGeo.rotateZ(-Math.PI / 2); sockGeo.translate(1.6, 0, 0);   // axis along +x, wide mouth at the pivot
    w.sockBase = sockGeo.getAttribute('position').array.slice(0);
    w.sockMesh = new THREE.Mesh(sockGeo, new THREE.MeshLambertMaterial({ map: sockTex, side: THREE.DoubleSide }));
    w.sockMesh.castShadow = true;
    w.sockPivot = new THREE.Group(); w.sockPivot.rotation.order = 'YZX';
    w.sockPivot.position.set(0.2, 7, 0); w.sockPivot.add(w.sockMesh); w.sockPivot.add(ring); ring.position.set(0, 0, 0);
    sock.add(w.sockPivot);
    sock.position.set(6, 0, -(RW / 2 + 4));
    scene.add(sock);
    w.sock = sock;

    // runway edge lights (night / fog): small posts + additive halos, recycled along the runway
    var NL = 2 * 90;
    w.edge = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.32, 0.22), new THREE.MeshBasicMaterial({ color: 0xffd98a }), NL);
    w.edge.count = 0; w.edge.visible = false;
    scene.add(w.edge);
    var hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NL * 3), 3)); hg.setDrawRange(0, 0);
    var haloTex = canvasTex(64, 64, function (g) { var rg = g.createRadialGradient(32, 32, 1, 32, 32, 31); rg.addColorStop(0, 'rgba(255,240,200,1)'); rg.addColorStop(0.25, 'rgba(255,210,130,.55)'); rg.addColorStop(1, 'rgba(255,190,90,0)'); g.fillStyle = rg; g.fillRect(0, 0, 64, 64); });
    w.edgeHalo = new THREE.Points(hg, new THREE.PointsMaterial({ map: haloTex, size: 3.2, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffd28a }));
    w.edgeHalo.frustumCulled = false; w.edgeHalo.visible = false;
    scene.add(w.edgeHalo);
    w.NL = NL; w.edgeKey = '';

    // rising air: a cumulus above each column, a faint shimmer column, a ring on the ground and circling birds
    var NTH = 24;
    w.cumulus = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0xa9b3bf, flatShading: true, shininess: 0, specular: 0x000000 }), NTH * 7);
    w.cumulus.count = 0; scene.add(w.cumulus);
    var shGeo = new THREE.CylinderGeometry(1, 1, 1, 18, 1, true); shGeo.translate(0, 0.5, 0);
    w.shimmerMat = new THREE.ShaderMaterial({
      uniforms: { t: { value: 0 }, k: { value: 1 }, far: { value: 900 } },
      vertexShader: 'varying vec2 vU; varying float vD; void main(){ vU = uv; vec4 p = vec4(position, 1.0);\n#ifdef USE_INSTANCING\n p = instanceMatrix * p;\n#endif\n vec4 mv = modelViewMatrix * p; vD = -mv.z; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform float t; uniform float k; uniform float far; varying vec2 vU; varying float vD; void main(){ float b = 0.5 + 0.5 * sin(vU.y * 40.0 - t * 3.0 + sin(vU.x * 31.4) * 1.5);' +
        ' float a = (0.012 + 0.03 * b) * smoothstep(0.0, 0.1, vU.y) * smoothstep(1.0, 0.6, vU.y) * k * clamp(1.0 - vD / far, 0.0, 1.0) * smoothstep(4.0, 25.0, vD); gl_FragColor = vec4(1.0, 0.96, 0.82, a); }',
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
    });
    w.shimmer = new THREE.InstancedMesh(shGeo, w.shimmerMat, NTH);
    w.shimmer.count = 0; w.shimmer.frustumCulled = false; w.shimmer.renderOrder = 2; scene.add(w.shimmer);
    var rgGeo = new THREE.RingGeometry(0.86, 1, 40, 1); rgGeo.rotateX(-Math.PI / 2);
    w.thRing = new THREE.InstancedMesh(rgGeo, new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }), NTH);
    w.thRing.count = 0; w.thRing.renderOrder = 1; scene.add(w.thRing);
    var bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -0.35, 0.3, -1.1, 0.25, 0, 0, 0, 0, 0, 0.25, 0, 0, -0.35, 0.3, 1.1], 3));
    bg.computeVertexNormals();
    w.birds = new THREE.InstancedMesh(bg, new THREE.MeshBasicMaterial({ color: 0x2d323b, side: THREE.DoubleSide }), NTH * 3);
    w.birds.count = 0; scene.add(w.birds);
    w.NTH = NTH; w.thKey = '';

    // lightning bolt (jagged line, rebuilt per strike)
    var blg = new THREE.BufferGeometry(); blg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(160 * 3), 3)); blg.setDrawRange(0, 0);
    w.bolt = new THREE.LineSegments(blg, new THREE.LineBasicMaterial({ color: 0xf2f6ff, fog: false, transparent: true, opacity: 1 }));
    w.bolt.frustumCulled = false; w.bolt.visible = false; scene.add(w.bolt);
  }

  /* ---------- weather: read, apply, animate ---------- */
  var CLEAR = { id: 'clear', name: 'Clear', desc: 'Calm air and sunshine.', seed: 1, wind: { x: 0, z: 0 }, gust: 0, lift: 0, rain: 0, fog: 0, night: false, storm: false, bonus: 1, tips: [] };
  function num(v, d) { v = +v; return isFinite(v) ? v : d; }
  function normWx(w) {
    if (!w || typeof w !== 'object') return CLEAR;
    var wind = w.wind || {};
    return {
      id: String(w.id || 'clear'), name: String(w.name || 'Clear'), desc: String(w.desc || ''), seed: num(w.seed, 1),
      wind: { x: num(wind.x, 0), z: num(wind.z, 0) }, gust: Math.max(0, num(w.gust, 0)), lift: clamp(num(w.lift, 0), 0, 1),
      rain: clamp(num(w.rain, 0), 0, 1), fog: clamp(num(w.fog, 0), 0, 1), night: !!w.night, storm: !!w.storm,
      bonus: Math.max(1, num(w.bonus, 1)), tips: Array.isArray(w.tips) ? w.tips : [], raw: w
    };
  }
  function isClear(w) { return !w.night && !w.storm && w.rain < 0.05 && w.fog < 0.05 && w.lift < 0.05 && Math.hypot(w.wind.x, w.wind.z) < 0.5 && w.gust < 0.5; }
  // air velocity at the plane: core's f.air, else BF.core.airAt, else the steady wind
  function airNow(s) {
    var f = s.f, a = f && f.air;
    if (a && isFinite(a.x) && isFinite(a.y) && isFinite(a.z)) return a;
    var core = C();
    if (core && core.airAt && s.wx.raw) { try { a = core.airAt(s.wx.raw, f.x, f.y, f.z || 0, f.t || 0); if (a && isFinite(a.x)) return a; } catch (e) {} }
    return { x: s.wx.wind.x, y: 0, z: s.wx.wind.z };
  }

  var _c1 = new THREE.Color(), _c2 = new THREE.Color();
  function applyWeather(s) {
    var w = s.wx, W = W3, L = W.lights, b = W.base, sky = W.sky.material.uniforms;
    var dark = w.storm ? 1 : w.rain * 0.95;                                 // overcast amount
    var top = new THREE.Color('#2f86dd'), hor = new THREE.Color('#cdebfb'), low = new THREE.Color(0.62, 0.78, 0.6);
    top.lerp(_c1.set(w.storm ? '#2b333f' : '#5f6d7d'), dark); hor.lerp(_c1.set(w.storm ? '#56606d' : '#aab5c0'), dark); low.lerp(_c1.set('#56705a'), dark);
    if (w.night) { top.set(w.storm || w.rain > 0.3 ? '#05070c' : '#040a1c'); hor.set(w.storm || w.rain > 0.3 ? '#151a22' : '#17244a'); low.set('#0b1410'); }
    var fogCol = hor.clone();
    if (w.fog > 0) { fogCol.lerp(_c1.set(w.night ? '#1c2433' : '#c3ccd5'), Math.min(1, w.fog * 1.2)); top.lerp(fogCol, Math.min(1, w.fog * 1.1)); hor.lerp(fogCol, Math.min(1, w.fog * 1.4)); low.lerp(fogCol, w.fog); }
    sky.top.value.copy(top); sky.hor.value.copy(hor); sky.low.value.copy(low);
    sky.sunK.value = w.night ? 0 : Math.max(0, 1 - dark * 1.2 - w.fog * 1.1);
    sky.moonK.value = w.night ? Math.max(0, 1 - w.fog * 1.4 - dark) : 0;
    sky.flash.value = 0;
    W.scene.fog.color.copy(fogCol);
    W.renderer.setClearColor(fogCol);
    // visibility: fog thickness sets how far you can see
    var rv = Math.max(w.rain, w.storm ? 1 : 0), fo = 1 - w.fog;
    s.fogFar = 2450 * fo * fo + 150 - rv * 1300 * fo * fo; s.fogNear = w.fog > 0.05 ? s.fogFar * 0.06 : 260 - rv * 120;
    if (w.night && w.fog < 0.1) { s.fogNear = 300; s.fogFar = 2400; }
    s.fogNear = Math.max(6, s.fogNear); s.fogFar = Math.max(s.fogNear + 60, s.fogFar);
    // lights
    var k = 1 - dark * 0.55 - w.fog * 0.15;
    L.hemi.color.copy(b.hemiSky); L.hemi.groundColor.copy(b.hemiGround); L.sun.color.copy(b.sunCol);
    L.hemi.intensity = b.hemi * (k + w.fog * 0.15); L.sun.intensity = b.sun * Math.max(0.15, k - w.fog * 0.35); L.fill.intensity = b.fill * k; L.amb.intensity = b.amb * (1 + dark + w.fog);
    if (w.night) {   // moonlight: bluish, dim, but the plane must stay readable
      L.hemi.color.set('#7f93d6'); L.hemi.groundColor.set('#1b2430'); L.sun.color.set('#a9bcff');
      L.hemi.intensity = 0.36; L.sun.intensity = 0.42 * (1 - w.fog * 0.5); L.fill.intensity = 0.14; L.amb.intensity = 0.13;
    }
    s.ambBase = L.amb.intensity;
    W.stars.visible = w.night && w.fog < 0.6 && rv < 0.5;
    W.stars.material.opacity = 0.9 * (1 - w.fog);
    // clouds: overcast is darker, lower and thicker; clear nights are dark grey
    var cm = W.clouds.material;
    if (w.night) { cm.color.set('#4a5670'); cm.emissive.set('#141a28'); }
    else if (dark > 0.05) { cm.color.set(w.storm ? '#6d7580' : '#b3bcc6'); cm.emissive.set(w.storm ? '#2b3038' : '#59616e'); }
    else { cm.color.set('#ffffff'); cm.emissive.set('#8e9aa8'); }
    W.cumulus.material.color.copy(dark > 0.05 || w.night ? cm.color : _c1.set('#ffffff')); W.cumulus.material.emissive.copy(dark > 0.05 || w.night ? cm.emissive : _c1.set('#a9b3bf'));
    W.cloudCover = w.storm ? 0.85 : w.rain > 0.2 ? 0.62 : w.lift > 0.2 ? 0.25 : 0.42;
    W.cloudLow = w.storm || w.rain > 0.2;
    W.cloudKey = '';
    // runway lights and windsock
    W.edgeOn = w.night || w.fog > 0.45 || (w.storm && dark > 0.9);
    W.edge.visible = W.edgeHalo.visible = W.edgeOn; W.edgeKey = '';
    W.thKey = ''; s.therm = [];
    // particles: rain and wind streaks
    var ws = Math.hypot(w.wind.x, w.wind.z);
    s.nRain0 = Math.round(1300 * rv);
    s.nStreak0 = Math.round(clamp((ws + w.gust * 1.4 - 1) * 26, 0, 360));
    var P = W.wxP;
    for (var i = 0; i < W.NW; i++) { P[i * 4] = (Math.random() - 0.5) * 140; P[i * 4 + 1] = Math.random() * 70; P[i * 4 + 2] = (Math.random() - 0.5) * 140; P[i * 4 + 3] = Math.random(); }
    s.wxInit = false;
    setWxCount(s);
    s.boltAt = s.time + 2 + Math.random() * 4; s.flash = 0; s.flashT = -9; W.bolt.visible = false;
    s.airS = { x: w.wind.x, y: 0, z: w.wind.z };
    s.toastT = {};
  }

  // how many rain drops and wind streaks to draw: the weather's amount times the graphics particle level
  function setWxCount(s) {
    var k = s.pk === undefined ? 1 : s.pk;
    s.nRain = Math.round(s.nRain0 * k); s.nStreak = Math.round(s.nStreak0 * Math.max(0.5, k));
    s.nWx = Math.min(W3.NW, s.nRain + s.nStreak);
    W3.wxLines.geometry.setDrawRange(0, s.nWx * 2);
  }
  var _m = new THREE.Matrix4(), _qq = new THREE.Quaternion(), _sv = new THREE.Vector3(), _pv = new THREE.Vector3(), _yUp = new THREE.Vector3(0, 1, 0);
  function updateWeather(s, dt, cx, cz) {
    var w = s.wx, W = W3, f = s.f, t = s.time;
    var air = airNow(s), ka = Math.min(1, dt * 3);
    s.airS.x += (air.x - s.airS.x) * ka; s.airS.y += (air.y - s.airS.y) * Math.min(1, dt * 2); s.airS.z += (air.z - s.airS.z) * ka;
    // --- rain and wind streaks around the plane (wrapped in a box that moves with it) ---
    if (s.nWx) {
      var P = W.wxP, g = W.wxLines.geometry, pa = g.getAttribute('position').array, ca = g.getAttribute('lc').array;
      var ox = f.x + f.vx * 0.9, oy = Math.max(0, f.y), oz = (f.z || 0) + (f.vz || 0) * 0.9;
      var night = w.night ? 1 : 0;
      for (var i = 0; i < s.nWx; i++) {
        var j = i * 4, rain = i < s.nRain, hx = rain ? 40 : 38, hy = rain ? 28 : 14, vx, vy, vz;
        if (rain) { vx = s.airS.x; vy = -11 - P[j + 3] * 3; vz = s.airS.z; } else { vx = s.airS.x * (0.9 + P[j + 3] * 0.3); vy = s.airS.y * 0.5; vz = s.airS.z * (0.9 + P[j + 3] * 0.3); }
        var x = P[j] + vx * dt, y = P[j + 1] + vy * dt, z = P[j + 2] + vz * dt;
        // wrap relative to the moving centre
        var rx = x - ox, ry = y - oy, rz = z - oz;
        if (!s.wxInit) { rx = (P[j] - 0) ; rz = P[j + 2]; ry = P[j + 1] - 20; }
        rx = ((rx + hx) % (2 * hx) + 2 * hx) % (2 * hx) - hx; rz = ((rz + hx) % (2 * hx) + 2 * hx) % (2 * hx) - hx;
        ry = ((ry + hy * 0.6) % (2 * hy) + 2 * hy) % (2 * hy) - hy * 0.6;
        x = ox + rx; y = Math.max(0.2, oy + ry); z = oz + rz;
        P[j] = x; P[j + 1] = y; P[j + 2] = z;
        var len = rain ? 0.075 : (0.45 + 0.05 * Math.hypot(vx, vz)), k6 = i * 6, k8 = i * 8;
        pa[k6] = x; pa[k6 + 1] = y; pa[k6 + 2] = z;
        pa[k6 + 3] = x - vx * len; pa[k6 + 4] = y - vy * len; pa[k6 + 5] = z - vz * len;
        var a = rain ? (0.5 + 0.2 * night) : 0.8 + 0.2 * Math.sin(t * 2 + P[j + 3] * 20);
        var cr = rain ? 0.74 : 1, cg = rain ? 0.8 : 1, cb = rain ? 0.92 : 1;
        if (night && !rain) a *= 0.4;
        ca[k8] = cr; ca[k8 + 1] = cg; ca[k8 + 2] = cb; ca[k8 + 3] = a; ca[k8 + 4] = cr; ca[k8 + 5] = cg; ca[k8 + 6] = cb; ca[k8 + 7] = rain ? 0.1 : 0.05;
      }
      s.wxInit = true;
      g.getAttribute('position').needsUpdate = true; g.getAttribute('lc').needsUpdate = true;
    }
    // --- windsock ---
    var wsp = Math.hypot(s.airS.x, s.airS.z), droop = (1 - clamp(wsp / 9, 0, 1)) * 1.25;
    var yaw = wsp > 0.05 ? Math.atan2(-s.airS.z, s.airS.x) : 0;
    W.sockPivot.rotation.set(Math.sin(t * 7) * 0.08 * clamp(wsp / 5, 0, 1), yaw + Math.sin(t * 1.7) * 0.06 * clamp(w.gust, 0, 3), -droop - Math.sin(t * 3.1) * 0.04);
    // --- lightning ---
    var sky = W.sky.material.uniforms;
    if (w.storm) {
      if (t > s.boltAt) { strike(s); s.boltAt = t + 3 + Math.random() * 6; }
      var e = t - s.flashT, fl = e < 0 ? 0 : e < 0.08 ? 1 : e < 0.16 ? 0.25 : e < 0.24 ? 0.8 : Math.max(0, 0.8 - (e - 0.24) * 3);
      if (reduceMotion) fl *= 0.35;
      sky.flash.value = fl * 0.55;
      W.lights.amb.intensity = s.ambBase + fl * 1.1;
      W.bolt.visible = fl > 0.2;
      W.bolt.material.opacity = Math.min(1, fl * 1.2);
    }
    // --- runway edge lights ---
    if (W.edgeOn) {
      var i0 = Math.max(0, Math.floor((cx - 150) / 10)), key = String(i0);
      if (key !== W.edgeKey) {
        W.edgeKey = key;
        var hp = W.edgeHalo.geometry.getAttribute('position').array, n = 0;
        for (var ii = i0; ii < i0 + W.NL / 2 && ii * 10 < 2400; ii++) for (var sd = -1; sd <= 1; sd += 2) {
          var lx = ii * 10 + 2, lz = sd * (RW / 2 + 0.6);
          _m.makeTranslation(lx, 0.16, lz); W.edge.setMatrixAt(n, _m);
          hp[n * 3] = lx; hp[n * 3 + 1] = 0.35; hp[n * 3 + 2] = lz; n++;
        }
        W.edge.count = n; W.edge.instanceMatrix.needsUpdate = true;
        W.edgeHalo.geometry.setDrawRange(0, n); W.edgeHalo.geometry.getAttribute('position').needsUpdate = true;
      }
    }
    // --- rising air: clouds, shimmer, rings, birds ---
    var core = C();
    if (w.lift > 0 && core && core.thermals) {
      var tk = Math.floor(cx / 200) + ':' + w.seed;
      if (tk !== W.thKey) {
        W.thKey = tk;
        try { s.therm = (core.thermals(w.raw, cx - 400, cx + 1800) || []).filter(function (h) { return h && isFinite(h.x) && isFinite(h.z) && h.r > 0; }).slice(0, W.NTH); } catch (er) { s.therm = []; }
        var nc = 0, nmax = W.cumulus.instanceMatrix.count;
        for (var q = 0; q < s.therm.length; q++) {
          var h = s.therm[q], base = 36 + (+s.ramp.h || 0) * 0.9 + hash2(q, Math.round(h.x), 5) * 10, size = clamp(h.r * 0.55, 9, 30), up = h.w > 0;
          for (var pf = 0; pf < 7 && nc < nmax && up; pf++) {
            var a1 = pf / 7 * Math.PI * 2 + h.x, rr = pf ? size * 0.75 : 0, sc = size * (pf ? 0.62 + hash2(q, pf, 7) * 0.3 : 0.95);
            _m.compose(_pv.set(h.x + Math.cos(a1) * rr, base + sc * 0.45 + (pf ? 0 : size * 0.35), h.z + Math.sin(a1) * rr * 0.8), _qq.set(0, 0, 0, 1), _sv.set(sc, sc * 0.68, sc));
            W.cumulus.setMatrixAt(nc++, _m);
          }
          _m.compose(_pv.set(h.x, 0, h.z), _qq.set(0, 0, 0, 1), _sv.set(h.r * 0.85, up ? base : 0.001, h.r * 0.85));
          W.shimmer.setMatrixAt(q, _m);
          _m.compose(_pv.set(h.x, 0.06, h.z), _qq.set(0, 0, 0, 1), up ? _sv.set(h.r, 1, h.r) : _sv.set(0.001, 1, 0.001));
          W.thRing.setMatrixAt(q, _m);
        }
        W.cumulus.count = nc; W.cumulus.instanceMatrix.needsUpdate = true;
        W.shimmer.count = s.therm.length; W.shimmer.instanceMatrix.needsUpdate = true;
        W.thRing.count = s.therm.length; W.thRing.instanceMatrix.needsUpdate = true;
      }
      W.shimmerMat.uniforms.t.value = t;
      W.shimmerMat.uniforms.k.value = w.night ? 0.5 : 1;
      W.shimmerMat.uniforms.far.value = Math.min(900, s.fogFar);
      var nb = 0;
      for (var bq = 0; bq < s.therm.length; bq++) {
        var th = s.therm[bq];
        if (!(th.w > 0) || Math.abs(th.x - cx) > 900) continue;
        for (var bi = 0; bi < 3; bi++) {
          var ang = t * (0.35 + bi * 0.07) + bi * 2.1 + bq, br = th.r * (0.35 + bi * 0.12), by = 16 + bi * 9 + Math.sin(t * 0.7 + bi) * 2;
          var flap = Math.sin(t * 7 + bi * 3 + bq);
          _qq.setFromAxisAngle(_yUp, -ang - Math.PI / 2);   // nose along the circle
          _m.compose(_pv.set(th.x + Math.cos(ang) * br, by, th.z + Math.sin(ang) * br), _qq, _sv.set(1.5, 1.5 * flap, 1.5));
          W.birds.setMatrixAt(nb++, _m);
        }
      }
      W.birds.count = nb; W.birds.instanceMatrix.needsUpdate = true;
    } else { W.cumulus.count = W.shimmer.count = W.thRing.count = W.birds.count = 0; }
  }
  function strike(s) {
    var W = W3, f = s.f, P = W.bolt.geometry.getAttribute('position').array, segs = [], k;
    // ahead of the plane, within the chase camera's view
    var hd = Math.atan2(f.vz || 0, Math.max(1, f.vx)), dist = 280 + Math.random() * 380, off = (Math.random() - 0.5) * dist * 0.9;
    var x = f.x + Math.cos(hd) * dist - Math.sin(hd) * off, z = (f.z || 0) + Math.sin(hd) * dist + Math.cos(hd) * off, y = 210;
    var px = x, py = y, pz = z;
    for (k = 0; k < 16; k++) {
      var nx = px + (Math.random() - 0.5) * 26, ny = y - (k + 1) * (y / 16), nz = pz + (Math.random() - 0.5) * 26;
      segs.push([px, py, pz, nx, ny, nz]);
      if (k === 5 || k === 9) {   // a short branch
        var bx = nx, by = ny, bz = nz;
        for (var b = 0; b < 3; b++) { var cx2 = bx + 8 + Math.random() * 16, cy2 = by - 12, cz2 = bz + (Math.random() - 0.5) * 18; segs.push([bx, by, bz, cx2, cy2, cz2]); bx = cx2; by = cy2; bz = cz2; }
      }
      px = nx; py = ny; pz = nz;
    }
    // draw it three times, slightly offset, so the 1-pixel lines read as a bolt
    var n = 0, offs = [[0, 0], [0.9, 0.5], [-0.5, -0.9]];
    for (var o = 0; o < offs.length; o++) for (k = 0; k < segs.length && n < 158; k++) {
      var sg = segs[k];
      P.set([sg[0] + offs[o][0], sg[1], sg[2] + offs[o][1], sg[3] + offs[o][0], sg[4], sg[5] + offs[o][1]], n * 3); n += 2;
    }
    W.bolt.geometry.setDrawRange(0, n); W.bolt.geometry.getAttribute('position').needsUpdate = true;
    s.flashT = s.time;
    // thunder arrives later from farther strikes (sound at about 343 m/s, shortened so it still belongs to the flash)
    snd('play', 'thunder', { delay: Math.min(2.2, dist / 343 * 0.8), level: clamp(1.25 - dist / 900, 0.45, 1) });
  }

  /* ---------- challenge goal in the world ---------- */
  var MEDAL_HEX = [0x9aa3ad, 0xc4813f, 0xc9d1db, 0xf7c614];
  function clearGoal() {
    var g = W3.goal;
    if (!g) return;
    W3.scene.remove(g);
    g.traverse(function (o) { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
    W3.goal = null;
  }
  function labelTex(lines, bg, fg) {
    return canvasTex(256, 128, function (g, W, H) {
      g.fillStyle = '#18202e'; g.fillRect(0, 0, W, H);
      g.fillStyle = bg; g.beginPath(); if (g.roundRect) g.roundRect(8, 8, W - 16, H - 16, 14); else g.rect(8, 8, W - 16, H - 16); g.fill();
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (lines.length === 1) { g.font = '800 58px Fredoka, "Trebuchet MS", sans-serif'; g.fillText(lines[0], W / 2, H / 2 + 3); }
      else { g.font = '800 40px Fredoka, "Trebuchet MS", sans-serif'; g.fillText(lines[0], W / 2, 44); g.font = '800 38px Fredoka, "Trebuchet MS", sans-serif'; g.fillText(lines[1], W / 2, 90); }
    });
  }
  function buildGoal(s) {
    clearGoal();
    var ch = s.ch;
    if (!ch) return;
    var g = new THREE.Group(), md = Array.isArray(ch.medals) ? ch.medals : [];
    if (ch.goal === 'landing' && isFinite(+ch.target)) {
      var tx = +ch.target;
      // medal zones painted on the runway (bronze widest), the target line, and two lit beacons with a sign
      for (var m = 0; m < 3; m++) {
        var d = +md[m]; if (!(d > 0)) continue;
        var zg = new THREE.PlaneGeometry(2 * d, RW + 3); zg.rotateX(-Math.PI / 2);
        var zm = new THREE.Mesh(zg, new THREE.MeshBasicMaterial({ color: MEDAL_HEX[m + 1], transparent: true, opacity: 0.32 + m * 0.06, depthWrite: false,
          polygonOffset: true, polygonOffsetFactor: -6 - m, polygonOffsetUnits: -6 - m }));
        zm.position.set(tx, 0.05 + m * 0.01, 0); zm.renderOrder = 1 + m;
        g.add(zm);
      }
      var lt = canvasTex(16, 128, function (c, W, H) { for (var y = 0; y < 16; y++) for (var x = 0; x < 2; x++) { c.fillStyle = (x + y) % 2 ? '#d9291c' : '#ffffff'; c.fillRect(x * 8, y * 8, 8, 8); } });
      var lg = new THREE.PlaneGeometry(1.4, RW + 3); lg.rotateX(-Math.PI / 2);
      var line = new THREE.Mesh(lg, new THREE.MeshBasicMaterial({ map: lt, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 }));
      line.position.set(tx, 0.09, 0); line.renderOrder = 5;
      g.add(line);
      var postGeo = new THREE.CylinderGeometry(0.16, 0.2, 7, 8); postGeo.translate(0, 3.5, 0);
      var postMat = new THREE.MeshLambertMaterial({ color: 0x18202e });
      var lampMat = new THREE.MeshBasicMaterial({ color: 0xff4a2a });
      W3.goalLamps = [];
      [-1, 1].forEach(function (sd) {
        var p = new THREE.Mesh(postGeo, postMat); p.position.set(tx, 0, sd * (RW / 2 + 2.5)); p.castShadow = true; g.add(p);
        var l = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 8), lampMat); l.position.set(tx, 7.3, sd * (RW / 2 + 2.5)); g.add(l);
        W3.goalLamps.push(l);
      });
      var sign = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 2.6), new THREE.MeshBasicMaterial({ map: labelTex(['TARGET', fmt(tx) + ' m'], '#ffffff', '#d9291c') }));
      // the sign stands high enough to clear the distance boards
      sign.rotation.y = -Math.PI / 2; sign.position.set(tx - 0.2, 9.4, -(RW / 2 + 2.5) - 3.2);
      var sb = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.9, 5.5), postMat); sb.position.set(tx + 0.02, 9.4, -(RW / 2 + 2.5) - 3.2);
      g.add(sb); g.add(sign);
      var sp = new THREE.Mesh(postGeo, postMat); sp.scale.set(0.7, 1.15, 0.7); sp.position.set(tx, 0, -(RW / 2 + 2.5) - 3.2); g.add(sp);
    } else if (ch.goal === 'distance') {
      // a post with a medal disc at each medal distance, beside the runway
      var pg = new THREE.CylinderGeometry(0.12, 0.15, 9, 8); pg.translate(0, 4.5, 0);
      var pm = new THREE.MeshLambertMaterial({ color: 0x18202e });
      for (var k = 0; k < 3; k++) {
        var dx = +md[k]; if (!(dx > 0)) continue;
        var z = RW / 2 + 4 + k * 0.01, post = new THREE.Mesh(pg, pm);
        post.position.set(dx, 0, z); post.castShadow = true; g.add(post);
        var hexs = ['#c4813f', '#c9d1db', '#f7c614'][k];
        var disc = new THREE.Mesh(new THREE.CircleGeometry(1.5, 28), new THREE.MeshBasicMaterial({ map: labelTex([MEDALS[k + 1], fmt(dx) + ' m'], hexs, '#18202e'), side: THREE.DoubleSide }));
        disc.material.map.repeat.set(0.72, 1.44); disc.material.map.offset.set(0.14, -0.22);
        disc.rotation.y = -Math.PI / 2; disc.position.set(dx - 0.2, 9.6, z);
        var rim = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.75, 28), new THREE.MeshBasicMaterial({ color: 0x18202e, side: THREE.DoubleSide }));
        rim.rotation.y = -Math.PI / 2; rim.position.set(dx - 0.19, 9.6, z);
        g.add(disc); g.add(rim);
        var lg2 = new THREE.PlaneGeometry(0.5, RW - 0.6); lg2.rotateX(-Math.PI / 2);
        var ln = new THREE.Mesh(lg2, new THREE.MeshBasicMaterial({ color: MEDAL_HEX[k + 1], polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }));
        ln.position.set(dx, 0.06, 0); g.add(ln);
      }
    }
    W3.goal = g;
    W3.scene.add(g);
  }

  /* ---------- marker / flag textures ---------- */
  function drawMarker(m, n) {
    var cv = m.userData.cv, g = cv.getContext('2d'), W = cv.width, H = cv.height;
    var major = n % 500 === 0;
    g.fillStyle = '#18202e'; g.fillRect(0, 0, W, H);
    g.fillStyle = major ? '#f7c614' : '#ffffff';
    g.beginPath(); if (g.roundRect) g.roundRect(8, 8, W - 16, H - 16, 14); else g.rect(8, 8, W - 16, H - 16); g.fill();
    g.fillStyle = '#18202e';
    g.font = '800 64px Fredoka, "Trebuchet MS", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    var label = n >= 1000 && n % 1000 === 0 ? (n / 1000) + ' km' : n >= 1000 ? (n / 1000).toFixed(1) + ' km' : n + ' m';
    g.fillText(label, W / 2, H / 2 + 4);
    m.userData.tex.needsUpdate = true;
    m.userData.n = n;
  }
  function drawFlag(best) {
    var cv = W3.flagCv, g = cv.getContext('2d'), W = cv.width, H = cv.height;
    g.fillStyle = '#f7c614'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#18202e'; g.fillRect(0, 0, W, 10); g.fillRect(0, H - 10, W, 10);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '800 44px Fredoka, "Trebuchet MS", sans-serif'; g.fillText('BEST', W / 2, 52);
    g.font = '800 46px Fredoka, "Trebuchet MS", sans-serif'; g.fillText(fmt(best) + ' m', W / 2, 112);
    W3.flagTex.needsUpdate = true;
  }

  /* ---------- the ramp tower, built from big bricks (1 m cells) ---------- */
  function buildTower(h, deckLen) {
    var root = W3.towerRoot;
    if (W3.tower) { W3.tower.dispose(); W3.tower = null; }
    while (root.children.length) root.remove(root.children[0]);
    var n = Math.max(2, Math.round(h)), D = Math.max(8, Math.ceil(deckLen / 2) * 2), bl = Math.max(1, Math.round(1 / LY()));   // layers per brick
    var red = colorIdx('red', 0), yel = colorIdx('yellow', 2), blue = colorIdx('blue', 6), lg = colorIdx('light grey', 11), wh = colorIdx('white', 10);
    var pcs = [], y, cols = [0, D - 2];
    if (D > 14) cols.push(Math.round(D / 2 / 2) * 2 - 1);
    for (var ci = 0; ci < cols.length; ci++) for (var zi = 0; zi < 2; zi++) for (y = 0; y < n - 1; y++) {
      pcs.push({ k: 'brick', x: cols[ci], y: y * bl, z: zi * 4, sx: 2, sy: bl, sz: 2, r: 0, u: 0, c: y % 2 ? yel : red });
    }
    // braces across the sides every 4 layers
    for (y = 3; y < n - 1; y += 4) for (ci = 0; ci < cols.length; ci++) {
      pcs.push({ k: 'plate', x: cols[ci], y: y * bl + bl - 1, z: 2, sx: 2, sy: 1, sz: 2, r: 0, u: 0, c: blue });
    }
    for (var x = 0; x < D; x += 2) pcs.push({ k: 'brick', x: x, y: (n - 1) * bl, z: 0, sx: 2, sy: bl, sz: 6, r: 0, u: 0, c: (x / 2) % 2 ? lg : wh });
    var hnd = BF.render.buildPlane(pcs, { shadows: true });
    hnd.group.traverse(function (o) { if (o.isMesh) o.receiveShadow = true; });
    hnd.group.position.set(-D, 0, -3);
    hnd.group.scale.set(1, h / (n * bl * LY()), 1);
    root.add(hnd.group);
    W3.tower = hnd;
    // hazard stripe on the lip
    var tex = canvasTex(128, 16, function (g, W, H) {
      g.fillStyle = '#f7c614'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#18202e';
      for (var i = -2; i < 16; i++) { g.beginPath(); g.moveTo(i * 16, H); g.lineTo(i * 16 + 8, H); g.lineTo(i * 16 + 16, 0); g.lineTo(i * 16 + 8, 0); g.fill(); }
    });
    var lip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.6, 6), new THREE.MeshLambertMaterial({ map: tex }));
    lip.position.set(0.04, h - 0.32, 0);
    root.add(lip);
    // start flag at the back of the deck
    var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 4, 6), new THREE.MeshLambertMaterial({ color: 0x18202e }));
    pole.position.set(-D + 0.6, h + 2.2, -2.6); root.add(pole);
    var flagG = new THREE.BufferGeometry();
    flagG.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1.8, -0.45, 0, 0, -0.9, 0], 3));
    flagG.computeVertexNormals();
    var fl = new THREE.Mesh(flagG, new THREE.MeshLambertMaterial({ color: 0xd9291c, side: THREE.DoubleSide }));
    fl.position.set(-D + 0.6, h + 4.1, -2.6); root.add(fl);
    W3.towerKey = h + ':' + D;
  }

  /* ---------- recycled scenery ---------- */
  function placeTrees(cx, cz, D) {
    var K = W3.sceneK || 1, GSZ = 16, i0 = Math.floor((cx - 220 * K) / GSZ), i1 = Math.floor((cx + 700 * K) / GSZ), j0 = Math.floor((cz - 300 * K) / GSZ), j1 = Math.floor((cz + 300 * K) / GSZ);
    var key = i0 + ',' + j0 + ',' + K;
    if (key === W3.treeKey) return;
    W3.treeKey = key;
    var m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), n = 0, max = W3.crowns.instanceMatrix.count;
    for (var i = i0; i <= i1 && n < max; i++) for (var j = j0; j <= j1 && n < max; j++) {
      var h = hash2(i, j, 1);
      if (h > 0.3) continue;
      var x = i * GSZ + hash2(i, j, 2) * 11, z = j * GSZ + hash2(i, j, 3) * 11;
      if (Math.abs(z) < RW / 2 + 12) continue;
      if (x < 8 && x > -D - 16 && Math.abs(z) < 22) continue;
      var sc = 0.75 + hash2(i, j, 4) * 0.9;
      q.setFromAxisAngle(up, hash2(i, j, 5) * 6.28);
      m.compose(p.set(x, 0, z), q, s.set(sc, sc * (0.85 + hash2(i, j, 6) * 0.5), sc));
      W3.trunks.setMatrixAt(n, m); W3.crowns.setMatrixAt(n, m); n++;
    }
    W3.trunks.count = W3.crowns.count = n;
    W3.trunks.instanceMatrix.needsUpdate = true; W3.crowns.instanceMatrix.needsUpdate = true;
  }
  function placeHills(cx, cz) {
    var K = W3.sceneK || 1, GSZ = 260, i0 = Math.floor((cx - 900 * K) / GSZ), i1 = Math.floor((cx + 2600 * K) / GSZ), j0 = Math.floor((cz - 2200 * K) / GSZ), j1 = Math.floor((cz + 2200 * K) / GSZ);
    var key = i0 + ',' + j0 + ',' + K;
    if (key === W3.hillKey) return;
    W3.hillKey = key;
    var m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), n = 0, max = W3.hills.instanceMatrix.count;
    for (var i = i0; i <= i1 && n < max; i++) for (var j = j0; j <= j1 && n < max; j++) {
      var h = hash2(i, j, 11);
      if (h > 0.42) continue;
      var x = i * GSZ + hash2(i, j, 12) * 150, z = j * GSZ + hash2(i, j, 13) * 150;
      if (Math.abs(z) < 320) continue;
      var r = 90 + hash2(i, j, 14) * 160, hh = 30 + hash2(i, j, 15) * 80;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), h * 9);
      m.compose(p.set(x, -hh * 0.25, z), q, s.set(r, hh, r * (0.7 + hash2(i, j, 16) * 0.5)));
      W3.hills.setMatrixAt(n++, m);
    }
    W3.hills.count = n;
    W3.hills.instanceMatrix.needsUpdate = true;
  }
  function placeClouds(cx, cz) {
    var K = W3.sceneK || 1, GX = 90, GZ = 140, i0 = Math.floor((cx - 300) / GX), i1 = Math.floor((cx + 1500 * K) / GX), j0 = Math.floor((cz - 800 * K) / GZ), j1 = Math.floor((cz + 800 * K) / GZ);
    var key = i0 + ',' + j0 + ',' + K;
    if (key === W3.cloudKey) return;
    W3.cloudKey = key;
    var m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), n = 0, max = W3.clouds.instanceMatrix.count;
    for (var i = i0; i <= i1; i++) for (var j = j0; j <= j1; j++) {
      var h = hash2(i, j, 21);
      if (h > (W3.cloudCover || 0.42)) continue;
      var x = i * GX + hash2(i, j, 22) * 60, z = j * GZ + hash2(i, j, 23) * 100;
      var y = W3.cloudLow ? 55 + Math.pow(hash2(i, j, 24), 1.3) * 170 : 28 + Math.pow(hash2(i, j, 24), 1.6) * 420, size = (7 + hash2(i, j, 25) * 12) * (W3.cloudLow ? 1.5 : 1);
      var puffs = 3 + Math.floor(hash2(i, j, 26) * 4);
      for (var k = 0; k < puffs && n < max; k++) {
        var ox = (k - puffs / 2) * size * 0.7, oz = (hash2(i, k, 27) - 0.5) * size, sc = size * (0.6 + hash2(j, k, 28) * 0.6);
        m.compose(p.set(x + ox, y + hash2(k, j, 29) * size * 0.3, z + oz), q, s.set(sc, sc * 0.62, sc));
        W3.clouds.setMatrixAt(n++, m);
      }
    }
    W3.clouds.count = n;
    W3.clouds.instanceMatrix.needsUpdate = true;
  }

  /* ======================================================================
     session
     ====================================================================== */
  function start(o) {
    o = o || {};
    stop();
    if (!o.container) return;
    if (!dom || dom.container !== o.container || !o.container.contains(dom.root)) {
      if (W3 && W3.renderer.domElement.parentNode) W3.renderer.domElement.parentNode.removeChild(W3.renderer.domElement);
      build(o.container);
    }
    dom.onExit = o.onExit;
    S = {
      pieces: (o.pieces || []).map(function (p) {
        return { k: p.k, x: p.x | 0, y: p.y | 0, z: p.z | 0, sx: p.sx || 1, sy: p.sy || 1, sz: p.sz || 1, r: p.r | 0, u: p.u | 0, c: p.c | 0 };
      }),
      state: o.state || {}, save: o.save, onExit: o.onExit,
      keys: {}, touch: { sx: 0, sy: 0, yawL: 0, yawR: 0 }, inp: { pitch: 0, roll: 0, yaw: 0 },
      running: true, camMode: S && S.camMode || 0,
      first: !!o.first && !o.test, firstHint: (!!o.first || !!o.firstHint) && !o.test,   // v7: a player's first flight
      simple: !!o.simple   // v7b: the simple hangar: a calmer HUD and result tips in plain words
    };
    dom.root.classList.toggle('bff-simple', S.simple);
    dom.root.classList.toggle('bff-firstfl', S.firstHint);   // v7b: a first flight shows no instrument panels at all
    // test flight: still air on a ramp the player owns; pays nothing and changes no record, medal or forecast
    if (o.test) {
      S.real = S.state;
      var owned = Math.max(0, Math.floor(+S.real.ramp || 0)), tr = Math.floor(+o.test.ramp);
      if (!isFinite(tr)) tr = owned;
      S.test = { ramp: clamp(tr, 0, owned) };
      S.state = testState(S.real, S.test.ramp);
    }
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    if (!dom.ro) window.addEventListener('resize', measure);

    if (!W3) {
      var ok = typeof THREE !== 'undefined' && BF.render;
      W3 = ok ? makeWorld() : null;
      if (!W3) { showFail(); return; }
    }
    dom.fail.hidden = true;
    if (W3.renderer.domElement.parentNode !== dom.holder) dom.holder.appendChild(W3.renderer.domElement);
    measure();
    begin(true);
  }

  var TEST_KEY = 'brickflyer.test';
  function calmWeather() {
    var core = C(), w = null;
    try { if (core.makeWeather) w = core.makeWeather('clear', 1); } catch (e) { w = null; }
    if (!w || typeof w !== 'object') w = { id: 'clear', seed: 1 };
    w.name = 'Test room'; w.desc = 'Still air: no wind, no gusts, no rising air.';
    w.wind = { x: 0, z: 0 }; w.gust = 0; w.lift = 0; w.rain = 0; w.fog = 0; w.night = false; w.storm = false; w.bonus = 1; w.tips = [];
    return w;
  }
  function testState(real, ramp) {
    var t = {}, k;
    for (k in real) if (Object.prototype.hasOwnProperty.call(real, k)) t[k] = real[k];
    t.challenge = null; t.ramp = ramp; t.weather = calmWeather();
    return t;
  }
  function loadTest() { try { var v = JSON.parse(localStorage.getItem(TEST_KEY)); return v && isFinite(+v.d) ? v : null; } catch (e) { return null; } }
  function saveTest(v) { try { localStorage.setItem(TEST_KEY, JSON.stringify(v)); } catch (e) {} }

  function showFail() {
    dom.fail.hidden = false;
    dom.root.classList.add('bff-done');
    try { dom.failBack.focus({ preventScroll: true }); } catch (e) {}
  }

  function begin(fresh) {
    var core = C(), s = S, M = cellM(), ly = LY();
    s.stats = core.analyze(s.pieces, s.state);
    s.f = core.createFlight(s.stats, s.state);
    s.ch = s.f.challenge && typeof s.f.challenge === 'object' ? s.f.challenge : null;
    s.airT = 0; s.lastFT = s.f.t || 0; s.rollT = 0; s.engT = 0;
    s.prevBest = Math.max(0, +s.state.best || 0);
    s.acc = 0; s.last = 0; s.time = 0; s.engUiT = 0;
    s.doneAt = -1; s.finished = false; s.early = false;
    s.particles = []; s.seenBroken = {}; s.debris = [];
    s.shake = 0; s.chuteK = 0; s.stallT = -9;
    s.wx = normWx(s.f.weather || s.state.weather);
    s.pk = gq().particles;
    applyWeather(s);
    s.lastEng = null;
    // plane
    if (fresh || !s.plane) {
      if (s.plane) s.plane.dispose();
      W3.planeRoot.children.slice().forEach(function (c) { W3.planeRoot.remove(c); });
      s.plane = BF.render.buildPlane(s.pieces, { shadows: true, stats: s.stats });
      W3.planeRoot.add(s.plane.group);
    }
    s.plane.setHidden({});
    var com = s.f.com || s.stats.com || { x: 0, y: 0, z: 0 };
    s.plane.group.position.set(-com.x, -com.y * ly, -com.z);
    W3.planeRoot.scale.setScalar(M);
    clearDebris();
    // size of the sculpture around its balance point (m)
    var R = 0.5, minY = 0, maxY = 0, minZ = 0, maxZ = 0;
    s.pieces.forEach(function (p) {
      for (var a = 0; a < 2; a++) for (var b = 0; b < 2; b++) for (var c = 0; c < 2; c++) {
        var dx = (p.x + a * p.sx - com.x) * M, dy = (p.y + b * p.sy - com.y) * ly * M, dz = (p.z + c * p.sz - com.z) * M;
        R = Math.max(R, Math.hypot(dx, dy, dz));
        minY = Math.min(minY, dy); maxY = Math.max(maxY, dy); minZ = Math.min(minZ, dz); maxZ = Math.max(maxZ, dz);
      }
    });
    s.R = R; s.topY = maxY; s.spanM = Math.max(1, maxZ - minZ);
    s.engines = []; s.chutePiece = -1;
    var kinds = core.KINDS || {};
    s.pieces.forEach(function (p, i) {
      if (kinds[p.k] && kinds[p.k].isEngine) s.engines.push(i);
      if (p.k === 'chute' && s.chutePiece < 0) s.chutePiece = i;
    });
    // ramp tower
    var ramps = core.RAMPS || [{ h: 5 }];
    s.ramp = ramps[clamp((s.ch ? +s.ch.ramp : +s.state.ramp) | 0, 0, ramps.length - 1)] || ramps[0];   // a challenge sets its own ramp
    var deck = Math.max(10, -Math.min(0, s.f.x) + R + 5);
    var D = Math.max(8, Math.ceil(deck / 2) * 2);
    if (W3.towerKey !== (+s.ramp.h || 0) + ':' + D) buildTower(+s.ramp.h || 0, D);
    s.deck = D;
    // best flag
    W3.flag.visible = s.prevBest > 0 && !s.ch;
    if (W3.flag.visible) { W3.flag.position.set(s.prevBest, 0, -(RW / 2 + 9)); drawFlag(Math.floor(s.prevBest)); }
    buildGoal(s);
    setupChallengeHud(s);
    applyQuality(s, true);
    W3.canopy.visible = false; W3.lines.visible = false;
    // camera state
    s.cam = { yaw: 0, d: 0, pos: new THREE.Vector3(), look: new THREE.Vector3(), q: new THREE.Quaternion(), init: false };
    // UI reset
    dom.card.hidden = true;
    dom.root.classList.remove('bff-done');
    dom.endBtn.disabled = false;
    hideToast();
    var hasEngine = s.engines.length > 0 && (s.stats.thrust || 0) > 0;
    dom.engBtn.hidden = !hasEngine;
    dom.fuelBox.hidden = !(s.f.fuel0 > 0);
    dom.chargeBox.hidden = !(s.f.charge0 > 0);
    updateEngineUI();
    updateCamBtn();
    try { W3.renderer.domElement.focus({ preventScroll: true }); } catch (e) {}
    setText(dom.wxChip, s.wx.name + (s.wx.bonus > 1 && !s.ch ? '  \u00d7' + fmtBonus(s.wx.bonus) + ' coins' : ''));
    dom.wxChip.className = 'bff-wxchip ' + wxClass(s.wx);
    dom.airBox.hidden = !(s.wx.lift > 0 || s.wx.gust >= 1 || s.wx.storm);
    dom.windBox.hidden = false;
    showFirstHint(s);
    toast(s.stats.canFly === false ? 'This design cannot fly yet.' : s.ch ? 'Go! ' + s.ch.name : isClear(s.wx) ? 'Go!' : 'Go! ' + s.wx.name + (s.wx.desc ? ': ' + s.wx.desc : ''));
    // sound: the launch click is a user gesture, so the audio can start here
    snd('unlock');
    snd('setEnabled', s.state.sound !== false);
    updateMuteBtn();
    snd('stopAll');
    if (s.stats.canFly !== false) snd('play', 'launch');
    if (s.wx.rain > 0.05 || s.wx.storm) snd('play', 'rain', { on: true, level: Math.max(s.wx.rain, s.wx.storm ? 1 : 0) });
    s.qa = { ema: 1 / 60, slow: 0, fast: 0, upWait: (s.qa && s.qa.upWait) || 12, lastDown: -99, lastUp: -99, fpsN: 0, fpsT: 0, fps: 0 };
    s.raf = requestAnimationFrame(frame);
  }

  // v7: the first-flight key hint: touch wording on touch screens; gone after a key, a touch on the stick or about six seconds
  function touchFirst() { try { return window.matchMedia('(hover:none),(pointer:coarse),(max-width:760px)').matches; } catch (e) { return false; } }
  function showFirstHint(s) {
    if (!dom || !dom.first) return;
    clearTimeout(dom.firstTimer);
    dom.first.classList.remove('fade');
    if (!s.firstHint || s.stats.canFly === false) { dom.first.hidden = true; return; }
    var touch = touchFirst();
    dom.firstT.textContent = 'Your plane flies by itself.';
    dom.firstK.innerHTML = touch
      ? '<span>Stick up or down: <b>nose up and down</b></span><span>Stick sideways: <b>roll</b></span><span>Or just watch</span>'
      : '<span><kbd>W</kbd> <kbd>S</kbd> <b>nose up and down</b></span><span><kbd>A</kbd> <kbd>D</kbd> <b>roll</b></span><span>Or just watch</span>';
    dom.first.hidden = false;
    dom.firstTimer = setTimeout(hideFirstHint, 6000);
  }
  function hideFirstHint() {
    if (!dom || !dom.first || dom.first.hidden || dom.first.classList.contains('fade')) return;
    clearTimeout(dom.firstTimer);
    dom.first.classList.add('fade');
    dom.firstTimer = setTimeout(function () { if (dom && dom.first) { dom.first.hidden = true; dom.first.classList.remove('fade'); } }, 600);
  }

  function restart() {
    if (!S) return;
    S.first = false; S.firstHint = false;   // "Fly again" is no longer the first flight
    if (dom) dom.root.classList.remove('bff-firstfl');
    if (S.raf) cancelAnimationFrame(S.raf);
    S.keys = {}; S.touch.sx = S.touch.sy = S.touch.yawL = S.touch.yawR = 0;
    begin(false);
  }

  function stop() {
    if (S) {
      S.running = false;
      if (S.raf) cancelAnimationFrame(S.raf);
      S.raf = 0;
      if (S.plane) { S.plane.dispose(); S.plane = null; }
      clearDebris();
      snd('stopAll');
    }
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('resize', measure);
    if (dom) {
      clearTimeout(dom.toastT);
      clearTimeout(dom.firstTimer); if (dom.first) { dom.first.hidden = true; dom.first.classList.remove('fade'); }
      [dom.yawL, dom.yawR, dom.stick].forEach(function (b) { b.classList.remove('on'); });
      dom.knob.style.transform = '';
    }
    S = null;
  }

  /* ---------- input ---------- */
  function isTyping(t) { return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
  var KEYMAP = { ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down', ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right', q: 'yl', Q: 'yl', e: 'yr', E: 'yr' };
  function onKey(e) {
    if (!S || !S.running || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!dom.card.hidden || !dom.fail.hidden) return;
    var k = e.key, m = KEYMAP[k];
    if (m) { S.keys[m] = 1; e.preventDefault(); hideFirstHint(); return; }
    if (k === ' ' || k === 'Spacebar') {
      if (e.target && e.target.closest && e.target.closest('button')) return;
      e.preventDefault();
      if (!e.repeat) toggleEngine();
    } else if ((k === 'c' || k === 'C') && !e.repeat) { cycleCamera(); e.preventDefault(); }
  }
  function onKeyUp(e) {
    if (!S) return;
    var m = KEYMAP[e.key];
    if (m) S.keys[m] = 0;
    else if ((e.key === ' ' || e.key === 'Spacebar') && dom.card.hidden && !(e.target && e.target.closest && e.target.closest('button'))) e.preventDefault();
  }
  function onBlur() { if (S) { S.keys = {}; S.touch.sx = S.touch.sy = S.touch.yawL = S.touch.yawR = 0; } }

  function toggleEngine() {
    if (!S || !S.f || S.f.state === 'done' || !S.engines.length) return;
    S.f.engineOn = !S.f.engineOn;
    updateEngineUI();
  }
  function updateEngineUI() {
    if (!S || !dom) return;
    var on = !!S.f.engineOn, firing = false;
    for (var k in (S.f.firing || {})) if (S.f.firing[k]) { firing = true; break; }
    dom.engBtn.classList.toggle('on', on);
    dom.engBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    // the switch can be on while nothing pushes any more (fuel gone, rocket or rubber spent)
    var spent = on && !firing && S.time > 0.5;
    var txt = engineText(on, firing, spent);
    setText(dom.engState, txt);
    dom.engState.classList.toggle('off', !firing && !(on && !spent && txt === 'Engine on'));
    dom.engState.classList.toggle('wait', !firing && on && /^Ramjet/.test(txt));
  }
  // what the engines are doing, in a few words; covers batteries, boosters that burn whatever the switch says, and ramjets waiting for speed
  function engineText(on, firing, spent) {
    if (!S.engines.length) return 'Glider';
    var f = S.f, has = {}, fir = {};
    for (var j = 0; j < S.engines.length; j++) {
      var i = S.engines[j], p = S.pieces[i];
      if (!p || (f.broken && f.broken[i])) continue;
      has[p.k] = true; if (f.firing && f.firing[i]) fir[p.k] = true;
    }
    var fuelK = ['prop', 'turbo', 'radial', 'jet', 'pusher', 'fan', 'ramjet'].some(function (k) { return has[k]; });
    var noFuel = f.fuel0 > 0 && !(f.fuel > 0), noCharge = has.electric && f.charge0 > 0 && !(f.charge > 0);
    if (fir.booster && !on) return 'Booster burning';
    if (!on) return 'Engine off';
    if (firing) {
      if (has.ramjet && !fir.ramjet && !noFuel) return 'Ramjet cold: ' + (BF.core && BF.core.RAM_V ? Math.round(BF.core.RAM_V * 3.6) : 144) + ' km/h lights it';
      if (fir.ramjet) return 'Ramjet lit';
      return 'Engine on';
    }
    if (S.time <= 0.5) return 'Engine on';
    if (has.ramjet && !noFuel) return 'Ramjet cold: dive to ' + (BF.core && BF.core.RAM_V ? Math.round(BF.core.RAM_V * 3.6) : 144) + ' km/h';
    if (noCharge && (!fuelK || noFuel)) return 'Battery flat';
    if (noFuel && fuelK) return 'Out of fuel';
    if (has.electric && !(f.charge0 > 0)) return 'No battery';
    return spent ? 'Engine spent' : 'Engine on';
  }
  var CAM_NAMES = ['Chase', 'Side', 'Cockpit'];
  function cycleCamera() { if (!S) return; S.camMode = (S.camMode + 1) % 3; S.cam.init = false; updateCamBtn(); }
  function updateCamBtn() { if (S && dom) { var sp = dom.camBtn.querySelector('span'); if (sp) sp.textContent = CAM_NAMES[S.camMode]; } }
  function endEarly() {
    if (!S || !S.f || S.f.state === 'done') return;
    S.early = true;
    S.f.state = 'done';
  }

  /* ---------- sound ---------- */
  function toggleSound() {
    if (!S) return;
    var on = S.state.sound === false;
    S.state.sound = on;
    if (S.real) S.real.sound = on;   // in a test flight S.state is a copy
    snd('unlock');
    snd('setEnabled', on);
    if (on) { snd('play', 'click'); if (S.wx && (S.wx.rain > 0.05 || S.wx.storm) && S.f && S.f.state !== 'done') snd('play', 'rain', { on: true, level: Math.max(S.wx.rain, S.wx.storm ? 1 : 0) }); }
    updateMuteBtn();
    try { if (typeof S.save === 'function') S.save(); } catch (e) {}
  }
  function updateMuteBtn() {
    if (!dom || !S) return;
    var on = S.state.sound !== false && !!BF.sound;
    dom.muteBtn.classList.toggle('off', !on);
    dom.muteBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    dom.muteBtn.setAttribute('aria-label', on ? 'Sound on (click to mute)' : 'Sound off (click to unmute)');
    dom.muteBtn.hidden = !BF.sound;
  }
  var ENG_ORDER = ['rocket', 'booster', 'jet', 'ramjet', 'turbo', 'radial', 'fan', 'prop', 'pusher', 'electric', 'rubber'];
  // continuous flight sounds: air rushing by (airspeed), the loudest firing engine, wheels rolling
  function flightSound(s, dt) {
    if (!BF.sound) return;
    var f = s.f, done = f.state === 'done';
    var a = s.airS || { x: 0, y: 0, z: 0 };
    var as = done ? 0 : Math.hypot(f.vx - a.x, f.vy - (a.y || 0), (f.vz || 0) - a.z);
    snd('wind', as);
    var kind = null, best = 99;
    if (!done && f.firing) for (var k in f.firing) {
      if (!f.firing[k]) continue;
      var p = s.pieces[+k], o = p ? ENG_ORDER.indexOf(p.k) : -1;
      if (o >= 0 && o < best) { best = o; kind = p.k; }
    }
    var pw = 0;
    if (kind) {
      s.engT += dt;
      if (typeof f.thrust === 'number' && s.stats.thrust > 0) pw = clamp(f.thrust / s.stats.thrust, 0.15, 1);
      else pw = kind === 'rubber' ? clamp(1 - 0.6 * s.engT / 6, 0.3, 1) : 1;
    }
    snd('engine', kind, pw);
    if (f.state === 'ground' && (f.speed || 0) > 1.5) {
      s.rollT -= dt;
      if (s.rollT <= 0) { s.rollT = 0.38; snd('play', 'roll', { level: clamp((f.speed || 0) / 14, 0.25, 1) }); }
    }
  }

  /* ---------- graphics quality (auto steps it with the frame time) ---------- */
  function applyQuality(s) {
    var q = gq(), w = W3;
    w.q = q;
    if (s) { s.pk = q.particles; if (s.nRain0 !== undefined) setWxCount(s); }
    measure();
    w.lights.sun.castShadow = !!q.shadows;
    if (s && s.plane && s.plane.setShadows) s.plane.setShadows(q.shadows);
    if (w.tower && w.tower.setShadows) w.tower.setShadows(q.shadows);
    // draw distance: sky dome, camera far plane, scenery ranges
    var skyR = Math.min(4500, q.far * 1.6);
    w.sky.scale.setScalar(skyR / 4500);
    w.camera.far = skyR * 1.15; w.camera.updateProjectionMatrix();
    w.sceneK = clamp(q.far / 2600, 0.35, 1);
    w.treeKey = w.hillKey = w.cloudKey = '';
    w.qKey = q.level + ':' + q.pixelRatio;
  }
  function autoQuality(s, raw) {
    var R = BF.render, qa = s.qa;
    if (!qa) return;
    // fps for the debug readout
    qa.fpsN++; qa.fpsT += raw;
    if (qa.fpsT >= 0.5) { qa.fps = qa.fpsN / qa.fpsT; qa.fpsN = 0; qa.fpsT = 0; if (DEBUG) showDebug(s); }
    if (!R || !R._autoLevel || !W3.q || W3.q.mode !== 'auto') return;
    if (raw > 0.25 || s.time < 1.5 || s.f.state === 'done') return;   // tab switches, shader warm-up, result card
    qa.ema += (raw - qa.ema) * 0.06;
    var lv = W3.q.level;
    if (qa.ema > 1 / 45) { qa.slow += raw; qa.fast = 0; } else if (qa.ema < 1 / 55) { qa.fast += raw; qa.slow = 0; } else { qa.slow = 0; qa.fast = 0; }
    if (qa.slow > 1.2 && lv < 3 && s.time - qa.lastDown > 2) {
      if (s.time - qa.lastUp < 8) qa.upWait = Math.min(240, qa.upWait * 2);   // the last step up was too much: wait longer next time
      R._autoLevel(lv + 1); applyQuality(s); qa.lastDown = s.time; qa.slow = 0; qa.ema = 1 / 50;
    } else if (qa.fast > qa.upWait && lv > 0) {
      R._autoLevel(lv - 1); applyQuality(s); qa.lastUp = s.time; qa.fast = 0;
    }
  }
  function showDebug(s) {
    var q = W3.q || gq(), ri = W3.renderer.info.render;
    setText(dom.dbg, Math.round(s.qa.fps) + ' fps · ' + q.mode + ' L' + q.level + ' · ' + q.pixelRatio + 'x' + (q.shadows ? ' · shadows' : '') + ' · ' + ri.calls + ' calls');
  }

  /* ---------- challenge HUD ---------- */
  function goalUnit(ch) { return ch.unit || (ch.goal === 'airtime' ? 's' : ch.goal === 'speed' ? 'km/h' : 'm'); }
  function fmtVal(ch, v) {
    if (v === null || v === undefined || !isFinite(v)) return '-';
    var u = goalUnit(ch);
    var t = u === 's' ? (Math.round(v * 10) / 10).toFixed(1) : (ch.goal === 'landing' && v < 10 ? (Math.round(v * 10) / 10).toFixed(1) : fmt(v));
    return (ch.goal === 'altitude' ? '+' : '') + t + ' ' + u;
  }
  function needText(ch, m, v) {
    var name = MEDALS[m] || 'Next medal', u = goalUnit(ch);
    if (ch.goal === 'landing') return name + ' needs a landing within ' + fmtVal(ch, v) + ' of the target';
    if (ch.goal === 'airtime') return name + ' needs ' + fmtVal(ch, v) + ' in the air';
    if (ch.goal === 'altitude') return name + ' needs ' + fmtVal(ch, v) + ' above the ramp';
    if (ch.goal === 'speed') return name + ' needs a top speed of ' + fmtVal(ch, v);
    return name + ' needs ' + fmtVal(ch, v) + (u === 'm' ? ' of distance' : '');
  }
  function setupChallengeHud(s) {
    var ch = s.ch;
    dom.chBox.hidden = !ch;
    dom.root.classList.toggle('bff-chal', !!ch);
    if (!ch) return;
    setText(dom.chName, ch.name || 'Challenge');
    setText(dom.chGoal, ch.desc || '');
    var md = Array.isArray(ch.medals) ? ch.medals : [], low = ch.goal === 'landing';
    dom.chBar.hidden = low;
    if (low) setText(dom.chLegend, md.map(function (v, i) { return MEDALS[i + 1] + ' \u2264 ' + fmtVal(ch, v); }).reverse().join(' \u00b7 '));
    else {
      s.chMax = Math.max(1e-6, (+md[2] || +md[1] || +md[0] || 1) * 1.12);
      md.forEach(function (v, i) { if (dom.chTicks[i]) dom.chTicks[i].style.left = clamp(+v / s.chMax * 100, 0, 100).toFixed(1) + '%'; });
      setText(dom.chLegend, md.map(function (v, i) { return MEDALS[i + 1] + ' ' + fmtVal(ch, v); }).join(' \u00b7 '));
    }
    s.chLast = null;
    updateChallengeHud(s);
  }
  // live value of the goal (core's finishFlight gives the real one at the end)
  function liveValue(s) {
    var f = s.f, ch = s.ch;
    switch (ch.goal) {
      case 'airtime': return typeof f.airTime === 'number' ? f.airTime : s.airT;
      case 'altitude': return Math.max(0, (f.maxAlt || 0) - (+s.ramp.h || 0));
      case 'speed': return (f.topSpeed || 0) * 3.6;
      case 'landing': return (+ch.target || 0) - (typeof f.landX === 'number' ? f.landX : f.x);   // after touchdown: where it first landed
      default: return Math.max(0, f.x);
    }
  }
  function updateChallengeHud(s) {
    var ch = s.ch;
    if (!ch) return;
    var v = liveValue(s), md = Array.isArray(ch.medals) ? ch.medals : [], txt, m = 0, i;
    if (ch.goal === 'landing') {
      var d = Math.abs(v);
      for (i = 0; i < 3; i++) if (d <= +md[i]) m = i + 1;
      if (s.f.state !== 'air') txt = fmtVal(ch, d) + ' from the target';
      else txt = v >= 0 ? 'Target in ' + fmtVal(ch, v) : 'Past the target by ' + fmtVal(ch, -v);
    } else {
      for (i = 0; i < 3; i++) if (v >= +md[i]) m = i + 1;
      txt = fmtVal(ch, v) + (ch.goal === 'speed' ? ' top' : '');
      var w = clamp(v / s.chMax * 100, 0, 100).toFixed(1) + '%';
      if (dom.chFill.__w !== w) { dom.chFill.style.width = w; dom.chFill.__w = w; }
      for (i = 0; i < 3; i++) dom.chTicks[i].classList.toggle('on', m > i);
    }
    setText(dom.chLive, txt);
    var cl = 'bff-ch-live num m' + m;
    if (dom.chLive.className !== cl) dom.chLive.className = cl;
  }

  /* ---------- toast ---------- */
  function toast(msg) {
    if (!dom) return;
    dom.toast.textContent = msg;
    dom.toast.classList.add('show');
    clearTimeout(dom.toastT);
    dom.toastT = setTimeout(hideToast, 1900);
  }
  function hideToast() { if (dom) dom.toast.classList.remove('show'); }

  /* ======================================================================
     main loop
     ====================================================================== */
  function readInput(s, dt) {
    var k = s.keys, t = s.touch;
    var tp = clamp((k.up || 0) - (k.down || 0) + t.sy, -1, 1);
    var tr = clamp((k.right || 0) - (k.left || 0) + t.sx, -1, 1);
    var ty = clamp((k.yr || 0) - (k.yl || 0) + t.yawR - t.yawL, -1, 1);
    var a = Math.min(1, dt * 9);
    s.inp.pitch += (tp - s.inp.pitch) * a;
    s.inp.roll += (tr - s.inp.roll) * a;
    s.inp.yaw += (ty - s.inp.yaw) * a;
    if (Math.abs(s.inp.pitch) < 1e-3) s.inp.pitch = 0;
    if (Math.abs(s.inp.roll) < 1e-3) s.inp.roll = 0;
    if (Math.abs(s.inp.yaw) < 1e-3) s.inp.yaw = 0;
  }

  function frame(now) {
    var s = S;
    if (!s || !s.running) return;
    s.raf = requestAnimationFrame(frame);
    var raw = s.last ? (now - s.last) / 1000 : 1 / 60;
    var dt = Math.min(0.1, raw);
    s.last = now;
    autoQuality(s, raw);
    s.time += dt;
    var f = s.f, core = C();
    readInput(s, dt);
    if (f.state !== 'done') {
      s.acc += dt;
      var n = 0, inp = { pitch: s.inp.pitch, roll: s.inp.roll, yaw: s.inp.yaw };
      while (s.acc >= STEP && n < 30) {
        try { core.step(f, STEP, inp); } catch (err) { if (window.console) console.error(err); f.state = 'done'; }
        s.acc -= STEP; n++;
        handleEvents(s);
        if (f.state === 'done') break;
      }
      if (n >= 30) s.acc = 0;
    }
    handleEvents(s);
    spawnBroken(s);
    emit(s, dt);
    simParticles(s, dt);
    simDebris(s, dt);
    if (f.chute) s.chuteK = Math.min(1, s.chuteK + dt * 1.8);
    s.shake = Math.max(0, s.shake - dt);
    var fk = 0; for (var fi in (f.firing || {})) if (f.firing[fi]) fk++;
    // also every half second: a ramjet waiting for speed, a flat battery or a never-firing motor change the words without any switch
    if (f.state !== 'done' && (f.engineOn !== s.lastEng || fk !== s.lastFiring || s.time - (s.engUiT || 0) > 0.5)) { s.lastEng = f.engineOn; s.lastFiring = fk; s.engUiT = s.time; updateEngineUI(); }

    if (f.state === 'air' && f.x > 0) s.airT += Math.max(0, (f.t || 0) - s.lastFT);
    s.lastFT = f.t || 0;
    flightSound(s, dt);
    draw(s, dt);
    updateHud(s);

    if (f.state === 'done' && !s.finished) {
      if (s.doneAt < 0) { s.doneAt = s.time; dom.endBtn.disabled = true; }
      if (s.time - s.doneAt > (s.early ? 0.25 : (f.crash ? 1.4 : 0.9))) finish(s);
    }
  }

  function handleEvents(s) {
    var f = s.f, ev;
    if (!f.events || !f.events.length) return;
    while (f.events.length) {
      ev = f.events.shift();
      if (ev === 'snap') toast('Snap! A piece broke off.');
      else if (ev === 'chute') toast('Parachute open!');
      else if (ev === 'fuelout') toast('Out of fuel. Glide it home!');
      else if (ev === 'chargeout') toast('Batteries flat. Glide it home!');
      else if (ev === 'boostout') toast('Booster burnt out.');
      else if (ev === 'ramlight') { if (once(s, 'ramlight', 4)) { toast('Ramjet lit!'); snd('play', 'gust', { level: 0.5 }); } }
      else if (ev === 'stall') { if (s.time - s.stallT > 3) { toast(s.simple ? (touchFirst() ? 'Too steep! Push the stick down.' : 'Too steep! Let go of W, or press S.') : 'Stall! Lower the nose.'); s.stallT = s.time; } }
      else if (ev === 'gust') { if (once(s, 'gust', 3)) { toast('Gust!'); snd('play', 'gust', { level: clamp(s.wx.gust / 3, 0.5, 1) }); } if (!reduceMotion) s.shake = Math.max(s.shake, 0.18); }
      else if (ev === 'thermal') { if (once(s, 'thermal', 5)) toast('Rising air! Circle in it to climb.'); }
      else if (ev === 'sink') { if (once(s, 'sink', 5)) toast(s.wx.lift > 0 ? 'Sinking air. Fly on to find lift.' : 'A downdraft pushes you down.'); }
      else if (ev === 'crash') {
        toast('Crash!');
        snd('play', 'crash');
        if (!reduceMotion) s.shake = 0.55;
        burst(s, f.x, f.z, 70, 'dust', Math.max(5, (f.speed || 0) * 0.35));
        burst(s, f.x, f.z, 24, 'chip', 6);
      } else if (ev === 'land') {
        toast(f.soft ? 'Smooth landing!' : 'Touchdown');
        snd('play', 'land', { level: f.soft ? 0.7 : 1 });
        burst(s, f.x, f.z, 24, 'dust', 3);
      }
    }
  }

  function once(s, key, gap) { var tt = s.toastT || (s.toastT = {}); if (tt[key] !== undefined && s.time - tt[key] < gap) return false; tt[key] = s.time; return true; }

  /* world position (m) of a point given in plane cells */
  var _v = new THREE.Vector3(), _q = new THREE.Quaternion();
  function toWorld(s, cx, cy, cz, out) {
    var f = s.f, com = f.com || s.stats.com, M = cellM();
    out = out || new THREE.Vector3();
    out.set((cx - com.x) * M, (cy - com.y) * LY() * M, (cz - com.z) * M);   // cy in layers
    _q.set(f.q[0], f.q[1], f.q[2], f.q[3]);
    out.applyQuaternion(_q);
    out.x += f.x; out.y += f.y; out.z += f.z;
    return out;
  }

  /* ---------- broken pieces become tumbling debris ---------- */
  function clearDebris() {
    if (!W3) return;
    W3.debrisRoot.children.slice().forEach(function (c) {
      W3.debrisRoot.remove(c);
      c.traverse(function (o) { if (o.userData && o.userData.dispose) o.userData.dispose(); });
    });
  }
  function spawnBroken(s) {
    var f = s.f, b = f.broken;
    if (!b) return;
    for (var key in b) {
      if (!b[key] || s.seenBroken[key]) continue;
      s.seenBroken[key] = true;
      var i = +key, p = s.pieces[i];
      if (!p) continue;
      var M = cellM(), hy = p.sy * LY();
      var pos = toWorld(s, p.x + p.sx / 2, p.y + p.sy / 2, p.z + p.sz / 2);
      var obj = BF.render.makePiece(p, { shadows: !!(W3.q && W3.q.shadows) });
      obj.position.set(-p.sx / 2, -hy / 2, -p.sz / 2);
      var holder = new THREE.Group();
      holder.add(obj);
      holder.scale.setScalar(M);
      holder.position.copy(pos);
      holder.quaternion.set(f.q[0], f.q[1], f.q[2], f.q[3]);
      W3.debrisRoot.add(holder);
      var half = Math.max(p.sx, hy, p.sz) * M * 0.3;
      s.debris.push({
        o: holder, half: half, rest: false, t: 0,
        v: new THREE.Vector3(f.vx * 0.85 + (Math.random() - 0.5) * 3, f.vy + 1 + Math.random() * 2.5, f.vz + (Math.random() - 0.5) * 3),
        w: new THREE.Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 12)
      });
      burst(s, pos.x, pos.z, 8, 'chip', 4, pos.y);
      if (s.f.state !== 'done' && once(s, 'snapS', 0.15)) snd('play', 'snap', { level: 0.8 });
      if (s.debris.length > 40) { var old = s.debris.shift(); W3.debrisRoot.remove(old.o); }
    }
  }
  var _dq = new THREE.Quaternion(), _ax = new THREE.Vector3();
  function simDebris(s, dt) {
    for (var i = 0; i < s.debris.length; i++) {
      var d = s.debris[i], o = d.o;
      d.t += dt;
      if (d.rest) continue;
      d.v.y -= 9.81 * dt;
      d.v.multiplyScalar(1 - Math.min(1, 0.25 * dt));
      o.position.addScaledVector(d.v, dt);
      var wl = d.w.length();
      if (wl > 1e-4) { _ax.copy(d.w).multiplyScalar(1 / wl); _dq.setFromAxisAngle(_ax, wl * dt); o.quaternion.premultiply(_dq); }
      if (o.position.y < d.half) {
        o.position.y = d.half;
        if (d.v.y < -2) { d.v.y = -d.v.y * 0.3; d.v.x *= 0.6; d.v.z *= 0.6; d.w.multiplyScalar(0.6); burst(s, o.position.x, o.position.z, 5, 'dust', 2); }
        else { d.v.y = 0; d.v.x *= 0.9; d.v.z *= 0.9; d.w.multiplyScalar(0.85); if (d.v.length() < 0.25) d.rest = true; }
      }
    }
  }

  /* ---------- particles (world metres) ---------- */
  function addP(s, o) { if (s.particles.length < W3.NP) s.particles.push(o); }
  function burst(s, x, z, n, type, sp, y0) {
    var cols = (C().COLORS || []);
    n = Math.max(1, Math.round(n * (s.pk || 1)));
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, v = sp * (0.3 + Math.random()), up = Math.random();
      if (type === 'dust') addP(s, { x: x + (Math.random() - 0.5) * 2, y: (y0 || 0) + 0.3, z: z + (Math.random() - 0.5) * 2, vx: Math.cos(a) * v + s.f.vx * 0.15, vy: up * v * 0.5, vz: Math.sin(a) * v, r: 0.5 + Math.random() * 0.6, gr: 1.4, life: 1.2 + Math.random(), t: 0, k: 0 });
      else {
        var p = s.pieces.length ? s.pieces[(Math.random() * s.pieces.length) | 0] : null, hex = p && cols[p.c] ? cols[p.c].hex : '#d9291c';
        var c = new THREE.Color(hex);
        addP(s, { x: x, y: (y0 || 0) + 0.3, z: z, vx: Math.cos(a) * v + s.f.vx * 0.3, vy: 2 + up * v, vz: Math.sin(a) * v, r: 0.22, gr: 0, life: 1.8, t: 0, k: 3, cr: c.r, cg: c.g, cb: c.b });
      }
    }
  }
  var EMIT = { jet: 40, rocket: 60, turbo: 10, prop: 5, rubber: 0, radial: 14, booster: 50, ramjet: 34, pusher: 4, fan: 6, electric: 0 };
  var EMIT_BACK = { jet: 1.8, rocket: 1.8, booster: 2.2, ramjet: 1.4 };   // how far behind the piece (cells) the exhaust starts
  var _e = new THREE.Vector3(), _b = new THREE.Vector3();
  function emit(s, dt) {
    var f = s.f;
    if (f.state === 'done') return;
    if (f.firing) {
      _q.set(f.q[0], f.q[1], f.q[2], f.q[3]);
      _b.set(-1, 0, 0).applyQuaternion(_q);
      for (var j = 0; j < s.engines.length; j++) {
        var i = s.engines[j];
        if (!f.firing[i] || (f.broken && f.broken[i])) continue;
        var p = s.pieces[i], rate = EMIT[p.k] || 0;
        if (!rate) continue;
        var big = !!EMIT_BACK[p.k];
        if (p.k === 'radial') toWorld(s, p.x - 0.3, p.y + p.sy / 2 - 1 / LY(), p.z + (Math.random() < 0.5 ? 0.6 : p.sz - 0.6), _e);
        else toWorld(s, p.x - (EMIT_BACK[p.k] || 0.1), p.y + p.sy / 2, p.z + p.sz / 2, _e);
        var cnt = rate * dt * s.pk + Math.random() * Math.min(1, s.pk * 1.5);
        for (var k = 1; k <= cnt; k++) {
          var sp = big ? 6 + Math.random() * 4 : 2 + Math.random() * 2;
          addP(s, {
            x: _e.x + (Math.random() - 0.5) * 0.2, y: _e.y + (Math.random() - 0.5) * 0.2, z: _e.z + (Math.random() - 0.5) * 0.2,
            vx: f.vx * 0.5 + _b.x * sp, vy: f.vy * 0.5 + _b.y * sp + 0.3, vz: f.vz * 0.5 + _b.z * sp,
            r: big ? 0.3 : 0.22, gr: big ? 1.1 : 0.7, life: big ? 1.1 + Math.random() * 0.5 : 0.7, t: 0,
            k: (p.k === 'rocket' && Math.random() < 0.3) || (p.k === 'booster' && Math.random() < 0.18) || (p.k === 'ramjet' && Math.random() < 0.4) ? 2 : 1
          });
        }
      }
    }
    if (f.state === 'ground' && (f.speed || 0) > 2 && Math.random() < 0.8 * s.pk) {
      addP(s, { x: f.x - 0.5, y: 0.2, z: f.z + (Math.random() - 0.5) * s.spanM * 0.4, vx: f.vx * 0.2 - 1, vy: 0.6 + Math.random(), vz: (Math.random() - 0.5), r: 0.6, gr: 1.4, life: 0.9, t: 0, k: 0 });
    }
  }
  function simParticles(s, dt) {
    var ps = s.particles, out = 0;
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i];
      p.t += dt;
      if (p.t >= p.life) continue;
      var drag = p.k === 3 ? 0.3 : 1.8;
      var dk = 1 - Math.min(1, drag * dt);
      p.vx *= dk; p.vy *= dk; p.vz *= dk;
      if (p.k === 3) p.vy -= 9.81 * dt; else if (p.k === 1) p.vy += 0.5 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.1) { p.y = 0.1; if (p.k === 3) { p.vy = Math.abs(p.vy) * 0.35; p.vx *= 0.6; p.vz *= 0.6; } }
      p.r += p.gr * dt;
      ps[out++] = p;
    }
    ps.length = out;
  }
  function uploadParticles(s) {
    var g = W3.particles.geometry, P = g.getAttribute('position'), Cc = g.getAttribute('pc'), Z = g.getAttribute('ps');
    var pa = P.array, ca = Cc.array, za = Z.array, ps = s.particles, n = Math.min(ps.length, W3.NP);
    for (var i = 0; i < n; i++) {
      var p = ps[i], k = p.t / p.life;
      pa[i * 3] = p.x; pa[i * 3 + 1] = p.y; pa[i * 3 + 2] = p.z;
      var r, gg, b, a;
      if (p.k === 0) { r = 0.76; gg = 0.68; b = 0.55; a = (1 - k) * 0.55; }
      else if (p.k === 1) { var hot = Math.max(0, 1 - k * 8); r = 0.86 + 0.14 * hot; gg = 0.87 - 0.2 * hot; b = 0.9 - 0.5 * hot; a = (1 - k) * 0.38; }
      else if (p.k === 2) { r = 1; gg = 0.8 - 0.5 * k; b = 0.25; a = 1 - k; }
      else { r = p.cr; gg = p.cg; b = p.cb; a = 1 - k * k; }
      ca[i * 4] = r; ca[i * 4 + 1] = gg; ca[i * 4 + 2] = b; ca[i * 4 + 3] = a;
      za[i] = p.r * 2;
    }
    g.setDrawRange(0, n);
    P.needsUpdate = true; Cc.needsUpdate = true; Z.needsUpdate = true;
  }

  /* ---------- HUD ---------- */
  function updateHud(s) {
    var f = s.f;
    setText(dom.dist, fmt(Math.floor(Math.max(0, f.x))) + ' m');
    setText(dom.alt, fmt(Math.max(0, f.alt === undefined ? f.y : f.alt)) + ' m');
    setText(dom.spd, fmt((f.speed === undefined ? Math.hypot(f.vx, f.vy, f.vz || 0) : f.speed) * 3.6) + ' km/h');
    if (f.fuel0 > 0) {
      var k = clamp(f.fuel / f.fuel0, 0, 1), w = Math.round(k * 100) + '%';
      if (dom.fuelFill.__w !== w) { dom.fuelFill.style.width = w; dom.fuelFill.__w = w; }
      dom.fuelBox.classList.toggle('low', k < 0.2);
    }
    if (f.charge0 > 0) {
      var kc = clamp((f.charge || 0) / f.charge0, 0, 1), wc = Math.round(kc * 100) + '%';
      if (dom.chargeFill.__w !== wc) { dom.chargeFill.style.width = wc; dom.chargeFill.__w = wc; }
      dom.chargeBox.classList.toggle('low', kc < 0.2);
    }
    var z = f.z || 0, az = Math.abs(z);
    setText(dom.driftVal, az < 0.5 ? 'straight' : fmt(az) + ' m ' + (z > 0 ? 'right' : 'left'));
    var pos = clamp(z / 60, -1, 1) * 50 + 50;
    var ps = pos.toFixed(1) + '%';
    if (dom.driftDot.__l !== ps) { dom.driftDot.style.left = ps; dom.driftDot.__l = ps; }
    dom.driftDot.classList.toggle('far', az > 20);
    drawAttitude(f);
    drawWind(s);
    if (s.ch) updateChallengeHud(s);
    if (!dom.airBox.hidden) {
      var ay = s.airS ? s.airS.y : 0, at;
      if (ay > 0.25) at = '\u25B2 ' + ay.toFixed(1) + ' m/s rising';
      else if (ay < -0.25) at = '\u25BC ' + (-ay).toFixed(1) + ' m/s sinking';
      else at = 'still';
      setText(dom.airVal, at);
      var cl = ay > 0.25 ? 'up' : ay < -0.25 ? 'down' : '';
      if (dom.airBox.__c !== cl) { dom.airBox.className = 'bff-air ' + cl; dom.airBox.__c = cl; }
    }
  }
  // wind relative to the nose: up on the dial = where the nose points; the arrow shows where the air is going
  function drawWind(s) {
    var f = s.f, g = dom.windCtx, a = s.airS || { x: 0, z: 0 };
    var q = f.q || [0, 0, 0, 1];
    _q.set(q[0], q[1], q[2], q[3]);
    _v.set(1, 0, 0).applyQuaternion(_q);
    var hd = Math.hypot(_v.x, _v.z) > 0.2 ? Math.atan2(_v.z, _v.x) : 0;
    var along = a.x * Math.cos(hd) + a.z * Math.sin(hd), side = -a.x * Math.sin(hd) + a.z * Math.cos(hd), sp = Math.hypot(along, side);
    var key = Math.round(along * 4) + ',' + Math.round(side * 4);
    if (g.__k === key) return;
    g.__k = key;
    var W = 64, c = 32;
    g.clearRect(0, 0, W, W);
    g.fillStyle = '#eef4fb'; g.beginPath(); g.arc(c, c, 30, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#18202e'; g.lineWidth = 2; g.stroke();
    // little plane, nose up
    g.fillStyle = '#9aa5b4';
    g.beginPath(); g.moveTo(c, c - 11); g.lineTo(c + 2.5, c - 4); g.lineTo(c + 11, c + 1); g.lineTo(c + 11, c + 4); g.lineTo(c + 2.5, c + 2); g.lineTo(c + 2, c + 8);
    g.lineTo(c + 5, c + 11); g.lineTo(c - 5, c + 11); g.lineTo(c - 2, c + 8); g.lineTo(c - 2.5, c + 2); g.lineTo(c - 11, c + 4); g.lineTo(c - 11, c + 1); g.lineTo(c - 2.5, c - 4); g.closePath(); g.fill();
    if (sp >= 0.3) {
      var dx = side / sp, dy = -along / sp, L = 12 + Math.min(12, sp * 1.4);
      var x0 = c - dx * L, y0 = c - dy * L, x1 = c + dx * L, y1 = c + dy * L;
      g.strokeStyle = '#1c6fd0'; g.lineWidth = 4; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1 - dx * 6, y1 - dy * 6); g.stroke();
      g.fillStyle = '#1c6fd0'; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x1 - dx * 10 - dy * 7, y1 - dy * 10 + dx * 7); g.lineTo(x1 - dx * 10 + dy * 7, y1 - dy * 10 - dx * 7); g.closePath(); g.fill();
    }
    var word = sp < 0.3 ? 'calm' : Math.abs(along) >= Math.abs(side) ? (along > 0 ? 'tail' : 'head') : (side > 0 ? 'from left' : 'from right');
    setText(dom.windVal, sp < 0.3 ? 'calm' : sp.toFixed(sp < 10 ? 1 : 0) + ' m/s ' + word);
  }
  function fmtBonus(b) { return (Math.round(b * 100) / 100).toString(); }
  function wxClass(w) { return w.storm ? 'storm' : w.night ? 'night' : w.rain > 0.2 ? 'rain' : w.fog > 0.4 ? 'fog' : w.lift > 0.2 ? 'lift' : Math.hypot(w.wind.x, w.wind.z) > 2 || w.gust > 1.5 ? 'wind' : 'clear'; }
  function drawAttitude(f) {
    var g = dom.attCtx, W = 96, H = 96, cx = 48, cy = 48, R = 44;
    var pitch = f.pitch || 0, roll = f.roll || 0;
    g.clearRect(0, 0, W, H);
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
    g.translate(cx, cy);
    g.rotate(-roll);
    var off = clamp(pitch, -1.2, 1.2) * 60;
    g.fillStyle = '#5fb0ee'; g.fillRect(-100, -200 + off, 200, 200);
    g.fillStyle = '#7a5a36'; g.fillRect(-100, off, 200, 200);
    g.fillStyle = '#ffffff'; g.fillRect(-100, off - 1, 200, 2);
    g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 1.5;
    for (var i = -2; i <= 2; i++) { if (!i) continue; var yy = off - i * 15; g.beginPath(); g.moveTo(-10, yy); g.lineTo(10, yy); g.stroke(); }
    g.restore();
    // fixed plane symbol
    g.strokeStyle = '#f7c614'; g.lineWidth = 4; g.lineCap = 'round';
    g.beginPath(); g.moveTo(cx - 28, cy); g.lineTo(cx - 9, cy); g.lineTo(cx - 4, cy + 6); g.moveTo(cx + 28, cy); g.lineTo(cx + 9, cy); g.lineTo(cx + 4, cy + 6); g.stroke();
    g.fillStyle = '#f7c614'; g.beginPath(); g.arc(cx, cy, 3, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#18202e'; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
  }

  /* ---------- result ---------- */
  // end of a test flight: nothing is paid or recorded; the result is compared with the previous test
  function finishTest(s) {
    s.finished = true;
    var f = s.f, core = C();
    snd('engine', null, 0); snd('wind', 0); snd('play', 'rain', { on: false });
    var d = Math.floor(Math.max(0, +f.x || 0));
    var landed = f.crash ? 'Crash landing' : s.early ? 'Flight ended' : f.soft ? 'Smooth landing' : 'Landed';
    dom.rTags.innerHTML = '';
    dom.card.classList.remove('chal');
    dom.rTitle.textContent = 'Test flight · ' + landed;
    dom.rCh.hidden = true; dom.rLevels.hidden = true; dom.rNextM.hidden = true;
    dom.rDist.textContent = fmt(d) + ' m';
    el('span', 'bff-tag', dom.rTags, 'Test room');
    if (f.soft) el('span', 'bff-tag soft', dom.rTags, 'Soft landing');
    if (f.crash) el('span', 'bff-tag crash', dom.rTags, 'Crashed');
    var nb = Object.keys(f.broken || {}).filter(function (k) { return f.broken[k]; }).length;
    if (nb) el('span', 'bff-tag', dom.rTags, 'Lost ' + nb + ' piece' + (nb > 1 ? 's' : ''));
    var drift = Math.abs(f.z || 0);
    if (drift >= 20) el('span', 'bff-tag', dom.rTags, 'Drifted ' + fmt(drift) + ' m ' + ((f.z || 0) > 0 ? 'right' : 'left'));
    var prev = loadTest(), rampNo = s.test.ramp + 1;
    if (prev) {
      var diff = d - Math.floor(+prev.d), same = (prev.ramp | 0) === s.test.ramp;
      dom.rCoins.textContent = (diff > 0 ? '+' + fmt(diff) + ' m further' : diff < 0 ? fmt(-diff) + ' m shorter' : 'Same distance') +
        ' than your last test (' + fmt(Math.floor(+prev.d)) + ' m' + (same ? '' : ', on ramp ' + ((prev.ramp | 0) + 1)) + ')';
    } else dom.rCoins.textContent = 'First test. Change one thing and test again to compare.';
    dom.rFacts.textContent = 'Top speed ' + fmt((f.topSpeed || 0) * 3.6) + ' km/h  ·  Highest ' + fmt(f.maxAlt || 0) + ' m  ·  Time ' + (f.t || 0).toFixed(1) + ' s';
    dom.rWx.innerHTML = '';
    el('span', 'bff-wxchip ' + wxClass(s.wx), dom.rWx, 'Test room');
    el('span', 'bff-r-wxb', dom.rWx, 'still air · ramp ' + rampNo);
    dom.rNext.hidden = false;
    dom.rNext.innerHTML = '';
    el('b', '', dom.rNext, 'Not counted: ');
    el('span', '', dom.rNext, 'a test flight pays no coins and leaves your record, medals and forecast alone.');
    var tip = '';
    try { tip = core.tip(f, s.stats) || ''; } catch (e) {}
    if (s.simple) tip = simpleTip(s, f);
    dom.rTip.textContent = tip;
    dom.rTip.hidden = !tip;
    saveTest({ d: d, ramp: s.test.ramp, top: f.topSpeed || 0, t: f.t || 0, n: s.pieces.length });
    dom.againBtn.textContent = 'Test again';
    dom.rBeat.hidden = true; dom.buildBtn.hidden = true; dom.backBtn.hidden = false; dom.againBtn.classList.add('go');
    hideToast();
    dom.card.hidden = false;
    dom.root.classList.add('bff-done');
    s.keys = {}; s.touch.sx = s.touch.sy = s.touch.yawL = s.touch.yawR = 0;
    try { dom.againBtn.focus({ preventScroll: true }); } catch (e) {}
  }

  // v7b: the simple hangar's result tip: plain words, and only things the simple hangar can do
  function simpleTip(s, f) {
    var st = s.stats || {}, W = st.warnings || [], own = s.state && s.state.pieces || [];
    function has(re) { for (var i = 0; i < W.length; i++) if (re.test(W[i])) return true; return false; }
    var quickWing = own.some(function (p) { return p && /^w\d/.test(String(p.g || '')); });
    if (!st.n) return '';
    if (st.loose && st.loose.length) return 'Some pieces were not attached. In the hangar, press Lock loose pieces.';
    if (f && f.broken && Object.keys(f.broken).some(function (k) { return f.broken[k]; })) return 'Part of the wing broke off. A shorter wing is stronger: press Wing, click your wing and move the Wingspan slider.';
    if (has(/^Tail-heavy|^Nose-heavy/)) return 'The plane was out of balance. In the hangar, press Balance it.';
    if (f && f.crash && (f.t || 0) < 15) return 'It crashed early. Holding a key tips the plane too far: let it fly by itself, and tap the keys only gently.';
    if (f && Math.abs(f.z || 0) > 60) return 'It turned away to one side. Next time, tap A or D to keep the wings level.';
    if (!quickWing) return 'Now build your own: press Body, Wing and Tail in the hangar. Long wings glide furthest.';
    if (st.span && st.span < 12) return 'Longer wings glide further: press Wing, click your wing and move the Wingspan slider to the right.';
    return 'To fly further: try a longer body or wing, another example plane, or save coins for a taller ramp.';
  }
  function finish(s) {
    if (s.test) { finishTest(s); return; }
    s.finished = true;
    var f = s.f, core = C(), st = s.state, sum = null;
    // one function ends a flight (v5 core); an older core gets the old sequence
    if (core.finishFlight) { try { sum = core.finishFlight(st, f, s.stats); } catch (e) { if (window.console) console.warn(e); sum = null; } }
    if (!sum || typeof sum !== 'object') sum = legacyFinish(s);
    try { if (typeof s.save === 'function') s.save(); } catch (e) {}
    snd('engine', null, 0); snd('wind', 0); snd('play', 'rain', { on: false });
    var chs = sum.mode === 'challenge' && sum.challenge ? sum.challenge : null, ch = s.ch;
    var d = Math.floor(isFinite(+sum.distance) ? +sum.distance : Math.max(0, f.x));
    var coins = Math.max(0, Math.floor(+sum.coins || 0));
    var flown = sum.weather ? normWx(sum.weather) : s.wx;
    var landed = f.crash ? 'Crash landing' : s.early ? 'Flight ended' : f.soft ? 'Smooth landing' : 'Landed';
    dom.rTags.innerHTML = '';
    dom.card.classList.toggle('chal', !!chs);
    if (chs) {
      var m = clamp(chs.medal | 0, 0, 3), chDef = ch || { goal: 'distance', unit: chs.unit, medals: [] };
      chDef = { goal: chDef.goal, unit: chs.unit || chDef.unit, medals: chDef.medals, target: chDef.target };
      dom.rTitle.textContent = (chs.name || (ch && ch.name) || 'Challenge') + ' · ' + landed;
      dom.rCh.hidden = false;
      dom.rMedal.className = 'bff-medal big m' + m + (chs.newMedal ? ' new' : '');
      dom.rMedal.setAttribute('aria-label', m ? MEDALS[m] + ' medal' : 'No medal');
      dom.rMedalTxt.textContent = m ? MEDALS[m] + ' medal' : 'No medal this time';
      var hasV = chs.value !== null && chs.value !== undefined && isFinite(chs.value);
      dom.rDist.textContent = hasV ? fmtVal(chDef, chs.value) + (chDef.goal === 'landing' ? ' off' : '') : (chDef.goal === 'landing' ? 'No landing' : 'No score');
      if (chs.newMedal && m) el('span', 'bff-tag newm', dom.rTags, 'New medal');
      if (chs.counted === false) el('span', 'bff-tag crash', dom.rTags, 'Not counted');
      else if (ch && ch.limits && ch.limits.softLanding && !f.soft) el('span', 'bff-tag', dom.rTags, 'Medal needs a soft landing');
      // the three medal levels; the best one won so far is lit
      var best = Math.max(m, +((st.medals || {})[chs.id]) || 0), md = Array.isArray(chDef.medals) ? chDef.medals : [];
      dom.rLevels.innerHTML = '';
      dom.rLevels.hidden = !md.length;
      for (var i = 0; i < 3 && i < md.length; i++) {
        var lv = el('div', 'bff-lv' + (best > i ? ' got' : ''), dom.rLevels);
        el('i', 'bff-medal sm m' + (i + 1), lv);
        el('b', '', lv, MEDALS[i + 1]);
        el('span', 'num', lv, (chDef.goal === 'landing' ? '≤ ' : '') + fmtVal(chDef, md[i]));
      }
      var nx = chs.next;
      dom.rNextM.hidden = false;
      dom.rNextM.textContent = nx && nx.medal ? needText(chDef, nx.medal, nx.value) + '.' : (best >= 3 ? 'Gold! You have every medal here.' : '');
      dom.rNextM.hidden = !dom.rNextM.textContent;
      var pb = (st.medalBest || {})[chs.id];
      if (pb !== undefined && pb !== null && isFinite(pb)) el('span', 'bff-tag', dom.rTags, 'Best ' + fmtVal(chDef, pb));
      dom.rNext.hidden = true;
      if (m && chs.newMedal) snd('play', 'medal', { medal: m, delay: 0.15 });
    } else {
      dom.rTitle.textContent = landed;
      dom.rCh.hidden = true; dom.rLevels.hidden = true; dom.rNextM.hidden = true;
      dom.rDist.textContent = fmt(d) + ' m';
      if (sum.record && d > 0) el('span', 'bff-tag rec', dom.rTags, 'New record');
      var next = normWx(sum.nextWeather || st.weather);
      dom.rNext.hidden = false;
      dom.rNext.innerHTML = '';
      el('b', '', dom.rNext, 'Next flight: ');
      el('span', '', dom.rNext, next.name + (next.desc ? ' – ' + next.desc : '') + (next.bonus > 1 ? ' (×' + fmtBonus(next.bonus) + ' coins)' : ''));
    }
    if (f.soft) el('span', 'bff-tag soft', dom.rTags, 'Soft landing');
    if (f.crash) el('span', 'bff-tag crash', dom.rTags, 'Crashed');
    var nb = Object.keys(f.broken || {}).filter(function (k) { return f.broken[k]; }).length;
    if (nb) el('span', 'bff-tag', dom.rTags, 'Lost ' + nb + ' piece' + (nb > 1 ? 's' : ''));
    var drift = Math.abs(f.z || 0);
    if (drift >= 20) el('span', 'bff-tag', dom.rTags, 'Drifted ' + fmt(drift) + ' m ' + ((f.z || 0) > 0 ? 'right' : 'left'));
    var pbn = +sum.pilotBonus || 0;
    if (pbn > 0) el('span', 'bff-tag pilot', dom.rTags, 'Pilot bonus +' + fmt(pbn));
    dom.rCoins.textContent = '+' + fmt(coins) + ' coins';
    if (coins > 0) snd('play', 'coin', { delay: chs && chs.newMedal ? 0.9 : 0.1, level: 0.8 });
    dom.rFacts.textContent = (chs ? 'Distance ' + fmt(d) + ' m  ·  ' : '') + 'Top speed ' + fmt((f.topSpeed || 0) * 3.6) + ' km/h  ·  Highest ' + fmt(f.maxAlt || 0) + ' m  ·  Time ' + (f.t || 0).toFixed(1) + ' s';
    dom.rWx.innerHTML = '';
    el('span', 'bff-wxchip ' + wxClass(flown), dom.rWx, flown.name);
    var wb = isFinite(+sum.weatherBonus) ? +sum.weatherBonus : flown.bonus;
    el('span', 'bff-r-wxb', dom.rWx, chs ? 'challenge weather' : wb > 1 ? 'weather bonus ×' + fmtBonus(wb) : 'no weather bonus');
    var tip = typeof sum.tip === 'string' ? sum.tip : '';
    if (!tip && typeof sum.tip !== 'string') { try { tip = core.tip(f, s.stats) || ''; } catch (e) {} }
    if (s.simple && !chs) tip = simpleTip(s, f);
    dom.rTip.textContent = tip;
    dom.rTip.hidden = !tip;
    dom.againBtn.textContent = chs ? 'Try again' : 'Fly again';
    // v7: the first flight ends with one line and one big next step: build your own plane
    var firstCard = !!s.first && !chs;
    dom.rBeat.hidden = !firstCard;
    if (firstCard) dom.rBeat.textContent = 'Now build your own plane and beat ' + fmt(d) + ' m.';
    dom.buildBtn.hidden = !firstCard;
    dom.againBtn.classList.toggle('go', !firstCard);
    dom.backBtn.hidden = firstCard;
    if (firstCard) { dom.rTip.hidden = true; dom.rNext.hidden = true; }   // one next step, nothing else to read
    hideFirstHint();
    hideToast();
    dom.card.hidden = false;
    dom.root.classList.add('bff-done');
    s.keys = {}; s.touch.sx = s.touch.sy = s.touch.yawL = s.touch.yawR = 0;
    try { (firstCard ? dom.buildBtn : dom.againBtn).focus({ preventScroll: true }); } catch (e) {}
  }
  // the v4 end of flight, for a core without finishFlight: coins, best, flights, next forecast
  function legacyFinish(s) {
    var f = s.f, core = C(), st = s.state, d = Math.floor(Math.max(0, f.x)), coins = 0;
    try { coins = Math.max(0, Math.floor(core.payout(f) || 0)); } catch (e) {}
    if (!isFinite(coins)) coins = 0;
    st.coins = (+st.coins || 0) + coins;
    var rec = d > s.prevBest;
    if (rec) st.best = d;
    st.flights = (+st.flights || 0) + 1;
    if (core.rollWeather) { try { var nw = core.rollWeather(st); if (nw) st.weather = nw; } catch (e) {} }
    var pb = typeof f.pilotBonus === 'number' ? f.pilotBonus : 0;
    var tip = ''; try { tip = core.tip(f, s.stats) || ''; } catch (e) {}
    return { mode: 'free', distance: d, coins: coins, record: rec, weather: s.wx.raw || null, weatherBonus: s.wx.bonus, pilotBonus: pb, challenge: null, nextWeather: st.weather, tip: tip };
  }

  /* ======================================================================
     drawing
     ====================================================================== */
  var _fwd = new THREE.Vector3(), _up = new THREE.Vector3(), _tgt = new THREE.Vector3(), _cp = new THREE.Vector3(), _m4 = new THREE.Matrix4();
  function draw(s, dt) {
    var f = s.f, w = W3, cam = w.camera, M = cellM();
    if (!dom.w || !dom.h) measure();
    // plane
    w.planeRoot.position.set(f.x, f.y, f.z || 0);
    w.planeRoot.quaternion.set(f.q[0], f.q[1], f.q[2], f.q[3]);
    var pc = f.com || s.stats.com;   // the live balance point: f.x/y/z is where it is, so it is the pivot
    if (pc) s.plane.group.position.set(-pc.x, -pc.y * LY(), -pc.z);
    s.plane.update(f, s.time);
    var alt = Math.max(0, f.alt === undefined ? f.y : f.alt);

    // camera
    var sc = s.cam, R = s.R;
    _q.set(f.q[0], f.q[1], f.q[2], f.q[3]);
    var hs = Math.hypot(f.vx, f.vz || 0);
    var yawT = hs > 3 ? Math.atan2(f.vz || 0, f.vx) : (sc.init ? sc.yaw : 0);
    var aspect = dom.w && dom.h ? dom.w / dom.h : 1.6;
    var dBase = clamp(R * 2.15 + 2.5, 5.5, 60) * (1 + Math.min(0.35, (f.speed || 0) / 160)) * clamp(1.25 / aspect, 1, 2.2);   // portrait screens: step back so the wings fit
    if (!sc.init) { sc.yaw = yawT; sc.d = dBase; }
    sc.yaw += wrapAng(yawT - sc.yaw) * Math.min(1, dt * 1.4 * clamp((hs - 3) / 10, 0, 1));   // slow or falling: hold the heading, no wild swings
    sc.d += (dBase - sc.d) * Math.min(1, dt * 1.2);
    var chuteLift = f.chute ? s.chuteK * (Math.max(2.2, s.spanM * 0.55) * 1.4 + 1.5) : 0;
    sc.lift = (sc.lift || 0) + (chuteLift - (sc.lift || 0)) * Math.min(1, dt * 2);
    var mode = s.camMode, fov = 55;
    _tgt.set(f.x, f.y, f.z || 0);
    if (mode === 0) {
      var el = 0.3 + clamp((6 - alt) / 30, 0, 0.12), az = 0.42, D = sc.d + sc.lift * 0.9;
      var cy = Math.cos(sc.yaw), sy = Math.sin(sc.yaw);
      // behind = -fwd, left = -right where fwd = (cy, 0, sy), right = (-sy, 0, cy)
      var bx = -cy * Math.cos(az) + sy * Math.sin(az), bz = -sy * Math.cos(az) - cy * Math.sin(az);
      _cp.set(_tgt.x + bx * D * Math.cos(el), _tgt.y + D * Math.sin(el), _tgt.z + bz * D * Math.cos(el));
      _cp.y = Math.max(_cp.y, 1.2);
      cam.up.set(0, 1, 0);
      cam.position.copy(_cp);
      cam.lookAt(_tgt.x + cy * R * 0.35, _tgt.y + R * 0.1 - clamp(alt, 0, 24) * 0.2 + sc.lift * 0.45, _tgt.z + sy * R * 0.35);   // look a little below the plane so its shadow stays in view
    } else if (mode === 1) {
      var Ds = Math.max(10, sc.d * 1.25);
      cam.up.set(0, 1, 0);
      cam.position.set(_tgt.x - Ds * 0.3, Math.max(1.5, _tgt.y + Ds * 0.42), _tgt.z - Ds);
      cam.lookAt(_tgt.x + R * 0.3, _tgt.y, _tgt.z);
    } else {
      // cockpit-ish: sit on top of the sculpture, slightly behind the balance point, smoothed body orientation
      if (!sc.init) sc.q.copy(_q); else sc.q.slerp(_q, Math.min(1, dt * 10));
      _cp.set(-R * 0.6, s.topY + 0.5 + R * 0.12, 0).applyQuaternion(sc.q).add(_tgt);
      _cp.y = Math.max(_cp.y, 0.4);
      cam.position.copy(_cp);
      _up.set(0, 1, 0).applyQuaternion(sc.q);
      cam.up.copy(_up);
      _fwd.set(1, -0.12, 0).applyQuaternion(sc.q);
      cam.lookAt(_cp.x + _fwd.x * 10, _cp.y + _fwd.y * 10, _cp.z + _fwd.z * 10);
      fov = 72;
    }
    sc.init = true;
    if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); measure(); }
    if (s.shake > 0) {
      var kk = s.shake / 0.55;
      cam.position.x += (Math.random() - 0.5) * 0.9 * kk; cam.position.y += (Math.random() - 0.5) * 0.7 * kk; cam.position.z += (Math.random() - 0.5) * 0.9 * kk;
    }
    var cx = cam.position.x, cz = cam.position.z;

    // world bits that follow the camera
    w.sky.position.copy(cam.position);
    w.ground.position.set(Math.round(cx / 4) * 4, 0, Math.round(cz / 4) * 4);
    w.runway.position.x = Math.max(0, Math.floor((cx - 600) / 20) * 20);
    var clearSky = s.fogFar >= 2000;
    var qf = (w.q && w.q.far) || 2600;   // graphics draw distance
    w.scene.fog.far = Math.min(qf, s.fogFar + (clearSky ? alt * 4 : alt * 0.5));
    w.scene.fog.near = Math.min(w.scene.fog.far * 0.6, s.fogNear + (clearSky ? alt * 1.5 : 0));
    if (w.goalLamps && w.goal) for (var gl = 0; gl < w.goalLamps.length; gl++) w.goalLamps[gl].scale.setScalar(0.8 + 0.35 * (0.5 + 0.5 * Math.sin(s.time * 6)));
    updateWeather(s, dt, cx, cz);
    placeTrees(cx, cz, s.deck);
    placeHills(cx, cz);
    placeClouds(cx, cz);
    // markers
    var base = Math.floor((cx - 150) / 100);
    for (var i = 0; i < w.markers.length; i++) {
      var n = (base + i) * 100, m = w.markers[i];
      if (n <= 0) { m.visible = false; continue; }
      m.visible = true;
      if (m.userData.n !== n) drawMarker(m, n);
      m.position.x = n;
    }
    // best flag waving
    if (w.flag.visible) {
      var fa = w.flagCloth.geometry.getAttribute('position'), arr = fa.array, bs = w.flagBase;
      for (var j = 0; j < arr.length; j += 3) { var u = bs[j] / 6; arr[j + 2] = bs[j + 2] + Math.sin(s.time * 5 - u * 4) * 0.35 * u; }
      fa.needsUpdate = true;
    }
    // sun light + shadow follow the plane
    var sun = w.lights.sun, ext = Math.max(4, R * 1.4 + 2);
    var lx = f.x - SUN_DIR.x * (f.y / SUN_DIR.y), lz = (f.z || 0) - SUN_DIR.z * (f.y / SUN_DIR.y);   // where the shadow lands
    var far = f.y / SUN_DIR.y + 60;
    sun.target.position.set(lx, 0, lz);
    sun.position.set(lx + SUN_DIR.x * far, SUN_DIR.y * far, lz + SUN_DIR.z * far);
    sun.target.updateMatrixWorld();
    var sc2 = sun.shadow.camera;
    if (sc2.right !== ext || sc2.far !== far + 20) {
      sc2.left = -ext; sc2.right = ext; sc2.top = ext; sc2.bottom = -ext; sc2.near = 1; sc2.far = far + 20; sc2.updateProjectionMatrix();
    }
    w.lights.fill.position.set(f.x + 30, f.y + 14, (f.z || 0) + 36);
    w.lights.fill.target.position.set(f.x, f.y, f.z || 0);
    w.lights.fill.target.updateMatrixWorld();
    // blob shadow straight below
    var bsz = Math.max(1.5, s.spanM * 0.9) * (1 + alt * 0.015);
    w.blob.position.set(f.x, 0.05 + (f.x < 0 ? s.ramp.h : 0), f.z || 0);
    w.blob.scale.set(bsz, bsz, 1);
    w.blob.material.opacity = clamp(1 - alt / 140, 0.15, 1) * 0.9;
    // chute canopy
    drawChute(s);
    uploadParticles(s);
    w.renderer.render(w.scene, cam);
  }

  function drawChute(s) {
    var f = s.f, w = W3;
    if (!f.chute || s.chuteK <= 0) { w.canopy.visible = false; w.lines.visible = false; return; }
    var p = s.chutePiece >= 0 && !(f.broken && f.broken[s.chutePiece]) ? s.pieces[s.chutePiece] : null;
    var a = p ? toWorld(s, p.x + 0.5, p.y + p.sy, p.z + 0.5, new THREE.Vector3()) : new THREE.Vector3(f.x, f.y + s.topY, f.z || 0);
    var k = s.chuteK, rad = Math.max(2.2, s.spanM * 0.55) * (0.3 + 0.7 * k);
    var len = (rad * 1.4 + 1.5) * (0.4 + 0.6 * k);
    var sp = Math.max(1, f.speed || 0);
    var top = new THREE.Vector3(a.x - (f.vx / sp) * len * 0.35, a.y + len, a.z - ((f.vz || 0) / sp) * len * 0.35);
    top.x += Math.sin(s.time * 1.9) * 0.2;
    w.canopy.visible = true;
    w.canopy.position.copy(top);
    w.canopy.scale.set(rad, rad * 0.55 * (0.5 + 0.5 * k), rad);
    // tilt the canopy so it faces along the lines
    _fwd.subVectors(top, a).normalize();
    w.canopy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), _fwd);
    w.canopy.rotateY(s.time * 0.3);
    var arr = w.lines.geometry.getAttribute('position').array;
    for (var i = 0; i < 8; i++) {
      var ang = i / 8 * Math.PI * 2;
      _v.set(Math.cos(ang), Math.cos(Math.PI * 0.42), Math.sin(ang));
      _v.x *= Math.sin(Math.PI * 0.42); _v.z *= Math.sin(Math.PI * 0.42);
      _v.applyMatrix4(w.canopy.matrixWorld.compose(w.canopy.position, w.canopy.quaternion, w.canopy.scale));
      arr[i * 6] = _v.x; arr[i * 6 + 1] = _v.y; arr[i * 6 + 2] = _v.z;
      arr[i * 6 + 3] = a.x; arr[i * 6 + 4] = a.y; arr[i * 6 + 5] = a.z;
    }
    w.lines.geometry.getAttribute('position').needsUpdate = true;
    w.lines.visible = true;
  }

  BF.flight = { start: start, stop: stop, _world: function () { return W3; }, _session: function () { return S; } };
})();
