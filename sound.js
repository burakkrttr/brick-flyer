/* Brick Flyer 3D - sound.js (Agent B)
   BF.sound: every sound is synthesised with WebAudio (no files, nothing fetched). The AudioContext is created only in unlock(),
   which the page calls from a click. Every call is safe before unlock, while muted and when the browser has no audio.
   One-shots release their nodes when they end; loops (engine, wind, rain) are released when they fade to silence. */
window.BF = window.BF || {};
(function () {
  'use strict';
  var BF = window.BF;

  var VOL = 0.42;          // master level: quiet by design
  var MAX_VOICES = 18;     // one-shots playing at once (more are dropped)
  var ctx = null, master = null, comp = null, noiseBuf = null, failed = false;
  var voices = [];         // live one-shots: {nodes:[], end}
  var live = 0;            // nodes created and not yet released (for tests)
  var loops = { engine: null, wind: null, rain: null };
  var want = { rain: false, rainLevel: 0.6 };
  var resuming = false, pend = [];   // one-shots asked for while the context was waking up

  var api = {
    enabled: true,
    unlock: unlock, setEnabled: setEnabled, play: play, engine: engine, wind: wind, stopAll: stopAll,
    _stats: function () { return { ctx: ctx ? ctx.state : 'none', voices: voices.length, loops: (loops.engine ? 1 : 0) + (loops.wind ? 1 : 0) + (loops.rain ? 1 : 0), nodes: live }; }
  };
  BF.sound = api;

  /* ---------- context ---------- */
  function unlock() {
    if (failed) return false;
    try {
      if (!ctx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) { failed = true; return false; }
        ctx = new AC();
        comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
        master = ctx.createGain();
        master.gain.value = api.enabled ? VOL : 0;
        master.connect(comp); comp.connect(ctx.destination);
        var n = Math.floor(ctx.sampleRate * 2), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0), last = 0;
        for (var i = 0; i < n; i++) { var w = Math.random() * 2 - 1; last = last * 0.4 + w * 0.6; d[i] = last; }   // slightly soft white noise
        noiseBuf = b;
      }
      if (ctx.state === 'suspended' && ctx.resume && !resuming) {
        var pr = ctx.resume();
        if (pr && pr.then) {
          resuming = true;
          pr.then(function () { resuming = false; var q = pend.splice(0); q.forEach(function (e) { play(e[0], e[1]); }); if (api.enabled && want.rain && !loops.rain) startRain(); },
            function () { resuming = false; pend.length = 0; });
        }
      }
      if (api.enabled && want.rain && !loops.rain) startRain();
      return true;
    } catch (e) { failed = true; ctx = null; return false; }
  }
  function ready() { return !!(ctx && master && api.enabled && ctx.state === 'running'); }

  function setEnabled(on) {
    api.enabled = !!on;
    if (!ctx || !master) return;
    try {
      var t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(api.enabled ? VOL : 0, t + 0.05);
      if (!api.enabled) stopAll(true);
      else if (want.rain && !loops.rain) startRain();
    } catch (e) {}
  }

  /* ---------- node helpers ---------- */
  function track(v, node) { v.nodes.push(node); live++; return node; }
  function release(v) {
    if (v.dead) return;
    v.dead = true;
    for (var i = 0; i < v.nodes.length; i++) {
      var n = v.nodes[i];
      try { if (n.stop && n.__started) n.stop(); } catch (e) {}
      try { n.disconnect(); } catch (e) {}
      live--;
    }
    v.nodes.length = 0;
  }
  function osc(v, type, f) { var o = track(v, ctx.createOscillator()); o.type = type; o.frequency.value = f; return o; }
  function noise(v, loop) { var s = track(v, ctx.createBufferSource()); s.buffer = noiseBuf; s.loop = !!loop; if (loop) s.loopStart = Math.random(); return s; }
  function gain(v, g) { var n = track(v, ctx.createGain()); n.gain.value = g; return n; }
  function filt(v, type, f, q) { var n = track(v, ctx.createBiquadFilter()); n.type = type; n.frequency.value = f; if (q !== undefined) n.Q.value = q; return n; }
  function start(src, t, dur) {
    if (src.buffer) {
      var len = src.buffer.duration;
      if (!src.loop && dur !== undefined && dur > len - 0.05) src.loop = true;
      src.start(t, src.loop ? Math.random() * len : Math.random() * Math.max(0, len - (dur || 0) - 0.05));
    } else src.start(t);
    src.__started = true;
    if (dur !== undefined) src.stop(t + dur);
  }
  // attack / decay envelope on a gain node
  function env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  /* ---------- one-shots ---------- */
  function play(name, opts) {
    opts = opts || {};
    try {
      if (name === 'rain') { rain(opts); return; }
      if (!RECIPES[name]) return;
      // the context was just created or woken by unlock(): play as soon as it runs
      if (ctx && master && api.enabled && ctx.state === 'suspended' && resuming && pend.length < 4) { pend.push([name, opts]); return; }
      if (!ready()) return;
      // drop finished voices; refuse when too many are playing
      var now = ctx.currentTime;
      for (var i = voices.length - 1; i >= 0; i--) if (voices[i].end < now - 0.05) { release(voices[i]); voices.splice(i, 1); }
      if (voices.length >= MAX_VOICES) return;
      var v = { nodes: [], end: 0, dead: false };
      var out = gain(v, Math.max(0, Math.min(1.5, opts.level === undefined ? 1 : +opts.level || 0)));
      out.connect(master);
      var t = now + 0.005 + Math.max(0, Math.min(6, +opts.delay || 0));
      var dur = RECIPES[name](v, out, t, opts);
      v.end = t + dur;
      voices.push(v);
      // release when done (a timer is enough: ended events do not fire while the context is suspended)
      setTimeout(function () { var k = voices.indexOf(v); if (k >= 0) voices.splice(k, 1); release(v); }, (v.end - now) * 1000 + 120);
    } catch (e) {}
  }

  var RECIPES = {
    click: function (v, out, t) {
      var o = osc(v, 'sine', 1900), g = gain(v, 0);
      o.frequency.exponentialRampToValueAtTime(900, t + 0.04);
      env(g, t, 0.002, 0.14, 0.05); o.connect(g); g.connect(out); start(o, t, 0.07);
      return 0.08;
    },
    place: function (v, out, t) {   // two plastic clacks: a stud pressing in
      [[0, 2400, 0.22], [0.035, 3300, 0.14]].forEach(function (c) {
        var n = noise(v), f = filt(v, 'bandpass', c[1], 4), g = gain(v, 0);
        env(g, t + c[0], 0.001, c[2], 0.04); n.connect(f); f.connect(g); g.connect(out); start(n, t + c[0], 0.06);
      });
      var o = osc(v, 'triangle', 640), go = gain(v, 0);
      o.frequency.exponentialRampToValueAtTime(420, t + 0.06);
      env(go, t, 0.002, 0.1, 0.06); o.connect(go); go.connect(out); start(o, t, 0.09);
      return 0.12;
    },
    erase: function (v, out, t) {
      var o = osc(v, 'triangle', 760), g = gain(v, 0);
      o.frequency.exponentialRampToValueAtTime(260, t + 0.11);
      env(g, t, 0.004, 0.12, 0.11); o.connect(g); g.connect(out); start(o, t, 0.14);
      var n = noise(v), f = filt(v, 'highpass', 2500), gn = gain(v, 0);
      env(gn, t, 0.002, 0.05, 0.06); n.connect(f); f.connect(gn); gn.connect(out); start(n, t, 0.08);
      return 0.15;
    },
    error: function (v, out, t) {
      [[0, 247], [0.13, 196]].forEach(function (c) {
        var o = osc(v, 'triangle', c[1]), f = filt(v, 'lowpass', 900), g = gain(v, 0);
        env(g, t + c[0], 0.008, 0.16, 0.12); o.connect(f); f.connect(g); g.connect(out); start(o, t + c[0], 0.15);
      });
      return 0.3;
    },
    buy: function (v, out, t) { return chime(v, out, t, [880, 1175, 1568], 0.07, 0.12); },
    coin: function (v, out, t) { return chime(v, out, t, [1319, 1760], 0.08, 0.13); },
    medal: function (v, out, t, o) {
      var lv = Math.max(1, Math.min(3, o.medal | 0 || 1)), notes = [523, 659, 784, 1047].slice(0, 2 + lv);
      var d = chime(v, out, t, notes, 0.11, 0.12);
      // a soft shimmering chord at the end
      var t2 = t + notes.length * 0.11;
      [notes[notes.length - 1], notes[notes.length - 1] * 1.25, notes[notes.length - 1] * 1.5].forEach(function (f, i) {
        var s = osc(v, 'sine', f), g = gain(v, 0), lfo = osc(v, 'sine', 6 + i), lg = gain(v, 0.02);
        lfo.connect(lg); lg.connect(g.gain);
        env(g, t2, 0.02, 0.05, 0.9); s.connect(g); g.connect(out); start(s, t2, 1.0); start(lfo, t2, 1.0);
      });
      return Math.max(d, t2 - t + 1.0);
    },
    launch: function (v, out, t) {   // whoosh off the ramp + a soft thump
      var n = noise(v), f = filt(v, 'bandpass', 380, 1.2), g = gain(v, 0);
      f.frequency.exponentialRampToValueAtTime(2200, t + 0.55);
      env(g, t, 0.12, 0.32, 0.6); n.connect(f); f.connect(g); g.connect(out); start(n, t, 0.8);
      var o = osc(v, 'sine', 95), go = gain(v, 0);
      o.frequency.exponentialRampToValueAtTime(48, t + 0.25);
      env(go, t, 0.005, 0.32, 0.26); o.connect(go); go.connect(out); start(o, t, 0.3);
      return 0.8;
    },
    snap: function (v, out, t) {   // a plastic crack and a little rattle
      var n = noise(v), f = filt(v, 'highpass', 1600), g = gain(v, 0);
      env(g, t, 0.001, 0.4, 0.05); n.connect(f); f.connect(g); g.connect(out); start(n, t, 0.08);
      var o = osc(v, 'square', 2600), fo = filt(v, 'lowpass', 3500), go = gain(v, 0);
      o.frequency.exponentialRampToValueAtTime(1200, t + 0.03);
      env(go, t, 0.001, 0.07, 0.03); o.connect(fo); fo.connect(go); go.connect(out); start(o, t, 0.05);
      rattle(v, out, t + 0.05, 3, 0.25, 0.1);
      return 0.35;
    },
    crash: function (v, out, t) {
      var n = noise(v), f = filt(v, 'lowpass', 1600, 0.7), g = gain(v, 0);
      f.frequency.exponentialRampToValueAtTime(180, t + 0.9);
      env(g, t, 0.004, 0.55, 0.9); n.connect(f); f.connect(g); g.connect(out); start(n, t, 1.0);
      var o = osc(v, 'sine', 72), go = gain(v, 0);
      o.frequency.exponentialRampToValueAtTime(34, t + 0.45);
      env(go, t, 0.004, 0.55, 0.45); o.connect(go); go.connect(out); start(o, t, 0.5);
      rattle(v, out, t + 0.04, 7, 0.6, 0.16);
      return 1.0;
    },
    land: function (v, out, t) {
      var o = osc(v, 'sine', 120), go = gain(v, 0);
      o.frequency.exponentialRampToValueAtTime(58, t + 0.16);
      env(go, t, 0.004, 0.3, 0.18); o.connect(go); go.connect(out); start(o, t, 0.22);
      var n = noise(v), f = filt(v, 'lowpass', 700), g = gain(v, 0);
      env(g, t, 0.01, 0.12, 0.22); n.connect(f); f.connect(g); g.connect(out); start(n, t, 0.25);
      return 0.26;
    },
    roll: function (v, out, t) {   // a short rumble of wheels / plastic on the runway; level follows speed
      var n = noise(v), f = filt(v, 'lowpass', 260, 1.5), g = gain(v, 0), lfo = osc(v, 'square', 14), lg = gain(v, 0.03);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.09, t + 0.05); g.gain.linearRampToValueAtTime(0.07, t + 0.3); g.gain.linearRampToValueAtTime(0.0001, t + 0.42);
      lfo.connect(lg); lg.connect(g.gain);
      n.connect(f); f.connect(g); g.connect(out); start(n, t, 0.45); start(lfo, t, 0.45);
      return 0.45;
    },
    thunder: function (v, out, t) {   // distant rolling rumble
      var n = noise(v), f = filt(v, 'lowpass', 520, 0.6), g = gain(v, 0);
      f.frequency.setValueAtTime(520, t); f.frequency.exponentialRampToValueAtTime(110, t + 2.6);
      g.gain.setValueAtTime(0.0001, t);
      var k = t, lv = [0.5, 0.25, 0.42, 0.18, 0.3, 0.1];
      for (var i = 0; i < lv.length; i++) { k += 0.18 + Math.random() * 0.35; g.gain.linearRampToValueAtTime(lv[i], k); }
      g.gain.exponentialRampToValueAtTime(0.0001, k + 1.0);
      n.connect(f); f.connect(g); g.connect(out); start(n, t, k - t + 1.05);
      var o = osc(v, 'sine', 42), go = gain(v, 0);
      env(go, t, 0.15, 0.25, 1.6); o.connect(go); go.connect(out); start(o, t, 1.8);
      return k - t + 1.05;
    },
    gust: function (v, out, t) {
      var n = noise(v), f = filt(v, 'bandpass', 450, 0.9), g = gain(v, 0);
      f.frequency.setValueAtTime(450, t); f.frequency.linearRampToValueAtTime(950, t + 0.5); f.frequency.linearRampToValueAtTime(380, t + 1.3);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.22, t + 0.45); g.gain.linearRampToValueAtTime(0.0001, t + 1.3);
      n.connect(f); f.connect(g); g.connect(out); start(n, t, 1.35);
      return 1.35;
    }
  };
  function chime(v, out, t, notes, step, peak) {
    notes.forEach(function (fr, i) {
      var t0 = t + i * step;
      [[fr, 'sine', peak], [fr * 2.01, 'sine', peak * 0.25]].forEach(function (pt) {
        var o = osc(v, pt[1], pt[0]), g = gain(v, 0);
        env(g, t0, 0.004, pt[2], 0.32); o.connect(g); g.connect(out); start(o, t0, 0.36);
      });
    });
    return notes.length * step + 0.36;
  }
  function rattle(v, out, t, n, len, peak) {
    for (var i = 0; i < n; i++) {
      var t0 = t + Math.random() * len, s = noise(v), f = filt(v, 'bandpass', 1800 + Math.random() * 2600, 5), g = gain(v, 0);
      env(g, t0, 0.001, peak * (0.5 + Math.random() * 0.5), 0.03); s.connect(f); f.connect(g); g.connect(out); start(s, t0, 0.05);
    }
  }

  /* ---------- loops ---------- */
  function newLoop() { var v = { nodes: [], end: 0, dead: false, zeroAt: -1 }; v.out = gain(v, 0); v.out.connect(master); return v; }
  function setP(param, val, tc) { try { param.setTargetAtTime(val, ctx.currentTime, tc || 0.08); } catch (e) {} }
  // fade a loop to silence, then release it once it has been silent for a moment
  function fadeLoop(key, now) {
    var L = loops[key]; if (!L) return;
    if (L.zeroAt < 0) { L.zeroAt = now; setP(L.out.gain, 0, 0.12); }
    else if (now - L.zeroAt > 0.7) { release(L); loops[key] = null; }
  }

  var ENGINES = {
    // [build(v, out) -> update(power)]
    rubber: function (v, out) {
      var o = osc(v, 'sawtooth', 70), f = filt(v, 'lowpass', 520, 1), am = gain(v, 0.5), lfo = osc(v, 'sine', 20), lg = gain(v, 0.45);
      lfo.connect(lg); lg.connect(am.gain); o.connect(f); f.connect(am); am.connect(out); start(o, ctx.currentTime); start(lfo, ctx.currentTime);
      return function (p) { setP(o.frequency, 55 + 60 * p); setP(lfo.frequency, 12 + 14 * p); return 0.07 * (0.3 + 0.7 * p); };
    },
    prop: function (v, out) {
      var o = osc(v, 'sawtooth', 60), o2 = osc(v, 'square', 121), f = filt(v, 'lowpass', 650, 1.2), am = gain(v, 0.55), lfo = osc(v, 'sine', 28), lg = gain(v, 0.4), g2 = gain(v, 0.3);
      lfo.connect(lg); lg.connect(am.gain); o.connect(f); o2.connect(g2); g2.connect(f); f.connect(am); am.connect(out);
      start(o, ctx.currentTime); start(o2, ctx.currentTime); start(lfo, ctx.currentTime);
      return function (p) { setP(o.frequency, 52 + 34 * p); setP(o2.frequency, 105 + 69 * p); setP(lfo.frequency, 22 + 16 * p); return 0.09 * (0.35 + 0.65 * p); };
    },
    radial: function (v, out) {
      var o = osc(v, 'square', 36), f = filt(v, 'lowpass', 320, 2), am = gain(v, 0.45), lfo = osc(v, 'square', 10), lg = gain(v, 0.4), n = noise(v, true), nf = filt(v, 'lowpass', 180), ng = gain(v, 0.25);
      lfo.connect(lg); lg.connect(am.gain); o.connect(f); f.connect(am); n.connect(nf); nf.connect(ng); ng.connect(am); am.connect(out);
      start(o, ctx.currentTime); start(lfo, ctx.currentTime); start(n, ctx.currentTime);
      return function (p) { setP(o.frequency, 30 + 18 * p); setP(lfo.frequency, 8 + 6 * p); return 0.1 * (0.35 + 0.65 * p); };
    },
    turbo: function (v, out) {
      var up = ENGINES.prop(v, out), w = osc(v, 'sine', 1800), wg = gain(v, 0.12);
      w.connect(wg); wg.connect(out); start(w, ctx.currentTime);
      return function (p) { setP(w.frequency, 1500 + 700 * p); return up(p) * 0.85; };
    },
    jet: function (v, out) {
      var n = noise(v, true), f = filt(v, 'bandpass', 900, 0.6), g = gain(v, 1), n2 = noise(v, true), f2 = filt(v, 'lowpass', 220), g2 = gain(v, 0.8), w = osc(v, 'sine', 2600), wg = gain(v, 0.06);
      n.connect(f); f.connect(g); g.connect(out); n2.connect(f2); f2.connect(g2); g2.connect(out); w.connect(wg); wg.connect(out);
      start(n, ctx.currentTime); start(n2, ctx.currentTime); start(w, ctx.currentTime);
      return function (p) { setP(f.frequency, 600 + 700 * p); setP(w.frequency, 2200 + 900 * p); return 0.1 * (0.3 + 0.7 * p); };
    },
    rocket: function (v, out) {
      var n = noise(v, true), f = filt(v, 'lowpass', 1500, 0.5), g = gain(v, 1), n2 = noise(v, true), f2 = filt(v, 'bandpass', 160, 0.8), g2 = gain(v, 1.4);
      var lfo = osc(v, 'square', 23), lg = gain(v, 0.25);
      lfo.connect(lg); lg.connect(g.gain);
      n.connect(f); f.connect(g); g.connect(out); n2.connect(f2); f2.connect(g2); g2.connect(out);
      start(n, ctx.currentTime); start(n2, ctx.currentTime); start(lfo, ctx.currentTime);
      return function (p) { setP(f.frequency, 900 + 900 * p); return 0.16 * (0.4 + 0.6 * p); };
    },
    // v6.2 engines
    electric: function (v, out) {   // a soft motor whine with a faint vibrato
      var o = osc(v, 'sine', 700), o2 = osc(v, 'triangle', 350), g2 = gain(v, 0.25), vib = osc(v, 'sine', 6), vg = gain(v, 6);
      vib.connect(vg); vg.connect(o.frequency); o.connect(out); o2.connect(g2); g2.connect(out);
      start(o, ctx.currentTime); start(o2, ctx.currentTime); start(vib, ctx.currentTime);
      return function (p) { setP(o.frequency, 520 + 520 * p); setP(o2.frequency, 260 + 260 * p); return 0.035 * (0.4 + 0.6 * p); };
    },
    pusher: function (v, out) { return ENGINES.prop(v, out); },
    fan: function (v, out) {   // breathy hum: band-passed air plus a low tone
      var n = noise(v, true), f = filt(v, 'bandpass', 800, 0.8), g = gain(v, 1), o = osc(v, 'sine', 110), go = gain(v, 0.35), lfo = osc(v, 'sine', 3), lg = gain(v, 0.15);
      lfo.connect(lg); lg.connect(g.gain); n.connect(f); f.connect(g); g.connect(out); o.connect(go); go.connect(out);
      start(n, ctx.currentTime); start(o, ctx.currentTime); start(lfo, ctx.currentTime);
      return function (p) { setP(f.frequency, 600 + 900 * p); setP(o.frequency, 90 + 70 * p); return 0.08 * (0.35 + 0.65 * p); };
    },
    ramjet: function (v, out) {   // rough roar: low rumble that stutters, plus a broad hiss
      var n = noise(v, true), f = filt(v, 'lowpass', 380, 1.2), g = gain(v, 1.3), n2 = noise(v, true), f2 = filt(v, 'bandpass', 1300, 0.5), g2 = gain(v, 0.6);
      var lfo = osc(v, 'sawtooth', 17), lg = gain(v, 0.5);
      lfo.connect(lg); lg.connect(g.gain);
      n.connect(f); f.connect(g); g.connect(out); n2.connect(f2); f2.connect(g2); g2.connect(out);
      start(n, ctx.currentTime); start(n2, ctx.currentTime); start(lfo, ctx.currentTime);
      return function (p) { setP(f.frequency, 300 + 500 * p); setP(lfo.frequency, 13 + 14 * p); return 0.13 * (0.4 + 0.6 * p); };
    },
    booster: function (v, out) {   // steady hiss over a soft rumble
      var n = noise(v, true), f = filt(v, 'highpass', 1800, 0.5), g = gain(v, 0.8), n2 = noise(v, true), f2 = filt(v, 'lowpass', 200, 0.7), g2 = gain(v, 1.1);
      n.connect(f); f.connect(g); g.connect(out); n2.connect(f2); f2.connect(g2); g2.connect(out);
      start(n, ctx.currentTime); start(n2, ctx.currentTime);
      return function (p) { return 0.12 * (0.6 + 0.4 * p); };
    }
  };

  function engine(kind, power) {
    try {
      if (!ctx) return;
      var now = ctx.currentTime, p = Math.max(0, Math.min(1, +power || 0));
      if (!kind || !ENGINES[kind] || p <= 0.001 || !ready()) { if (!ready() && loops.engine) { release(loops.engine); loops.engine = null; } else fadeLoop('engine', now); return; }
      var L = loops.engine;
      if (L && L.kind !== kind) { release(L); loops.engine = L = null; }
      if (!L) { L = loops.engine = newLoop(); L.kind = kind; L.upd = ENGINES[kind](L, L.out); }
      L.zeroAt = -1;
      setP(L.out.gain, L.upd(p), 0.06);
    } catch (e) {}
  }

  function wind(speed) {
    try {
      if (!ctx) return;
      var now = ctx.currentTime, s = Math.max(0, +speed || 0);
      if (s < 1 || !ready()) { if (!ready() && loops.wind) { release(loops.wind); loops.wind = null; } else fadeLoop('wind', now); return; }
      var L = loops.wind;
      if (!L) {
        L = loops.wind = newLoop();
        var n = noise(L, true), f = filt(L, 'bandpass', 400, 0.7), f2 = filt(L, 'lowpass', 2400);
        n.connect(f); f.connect(f2); f2.connect(L.out); start(n, now);
        L.f = f;
      }
      L.zeroAt = -1;
      var k = Math.min(1, s / 45);
      setP(L.f.frequency, 260 + 1100 * k, 0.2);
      setP(L.out.gain, 0.26 * k * k + 0.01, 0.15);
    } catch (e) {}
  }

  function rain(o) {
    want.rain = !!o.on;
    if (o.level !== undefined) want.rainLevel = Math.max(0, Math.min(1, +o.level || 0));
    if (!want.rain) { if (loops.rain) { release(loops.rain); loops.rain = null; } return; }
    if (ready()) { if (!loops.rain) startRain(); else setP(loops.rain.out.gain, 0.09 * want.rainLevel + 0.02, 0.3); }
  }
  function startRain() {
    try {
      if (!ready()) return;
      var L = loops.rain = newLoop(), n = noise(L, true), hp = filt(L, 'highpass', 1100), lp = filt(L, 'lowpass', 7000);
      n.connect(hp); hp.connect(lp); lp.connect(L.out); start(n, ctx.currentTime);
      setP(L.out.gain, 0.09 * want.rainLevel + 0.02, 0.4);
    } catch (e) {}
  }

  // stop every sound now. keepWanted: remember that rain was wanted (mute), otherwise forget it (flight ended)
  function stopAll(keepWanted) {
    try {
      for (var i = 0; i < voices.length; i++) release(voices[i]);
      voices.length = 0;
      for (var k in loops) if (loops[k]) { release(loops[k]); loops[k] = null; }
      if (keepWanted !== true) want.rain = false;
    } catch (e) {}
  }
})();
