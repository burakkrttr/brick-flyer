/* Brick Flyer 3D: quick-build tools Body, Wing and Tail (Agent S). Global: BF.shapes
   Registers three tools through BF.ui.api (CHANGES_V6.md section 2) and shapes them with BF.core.SHAPES and
   BF.core.makeBody / makeWing / makeTail (section 1). The result is ordinary pieces tagged with a group id g,
   recorded in state.groups[g] = { type, params } so the shape can be reopened and changed later. */
window.BF = window.BF || {};
(function () {
  'use strict';

  var TYPES = ['body', 'wing', 'tail'];
  var META = {
    body: { label: 'Body', gen: 'makeBody', letter: 'b', title: 'Body: shape a whole body at once',
      where: 'Click the plate where the body goes. Drag to slide it.',
      svg: '<path d="M1.5 6h9.5l3.5 2.5-3.5 2.5H1.5z"/><path d="M4 6V4.2M7.5 6V4.2"/>' },
    wing: { label: 'Wing', gen: 'makeWing', letter: 'w', title: 'Wing: shape both wings at once, equal around the centre line',
      where: 'Click the top of the body where the wing goes. Drag to slide it along the body.',
      svg: '<path d="M8 1.8v12.4"/><path d="M1.5 10.5L8 6l6.5 4.5-6.5-1z"/>' },
    tail: { label: 'Tail', gen: 'makeTail', letter: 't', title: 'Tail: tailplane, fin, elevator and rudder at once',
      where: 'Click the back of the body where the tail goes. Drag to slide it.',
      svg: '<path d="M2 12.5h12"/><path d="M6 12.5L8.5 3h2.5v9.5"/>' }
  };
  var POS_KEYS = { x: 1, x0: 1, y: 1 };
  var NAMES_TYPE = { body: 'body', wing: 'wing', tail: 'tail' };

  var C = null, api = null, GX = 36, GY = 42, GZ = 29, CZ = 14, CELL = 0.5, LY = 1 / 3;
  var tools = {};            // type -> tool record
  var active = null;         // the tool record that is active
  var rafId = 0;
  var dbg = { refreshes: 0, gens: 0, previews: 0, errors: [] };

  // ---------------------------------------------------------------- small helpers
  function mk(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function btn(cls, txt, title) { var b = mk('button', cls, txt); b.type = 'button'; if (title) b.title = title; return b; }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return (typeof v === 'number' && isFinite(v)) ? v : d; }
  function fmt(n, d) { return (n == null || !isFinite(n)) ? '-' : Number(n).toFixed(d || 0); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function fn(o, k) { return !!o && typeof o[k] === 'function'; }
  function call(name) {   // safe API call
    if (!api || typeof api[name] !== 'function') return undefined;
    try { return api[name].apply(api, Array.prototype.slice.call(arguments, 1)); }
    catch (e) { note(e); return undefined; }
  }
  function note(e) { dbg.errors.push(String(e && e.message || e)); if (dbg.errors.length > 20) dbg.errors.shift(); }
  function state() { return call('getState') || {}; }
  function pieces() { var p = call('getPieces'); if (!Array.isArray(p)) { var s = state(); p = Array.isArray(s.pieces) ? s.pieces : []; } return p; }
  function groups() { var s = state(); return s.groups && typeof s.groups === 'object' ? s.groups : {}; }
  function colors() { return C && Array.isArray(C.COLORS) && C.COLORS.length ? C.COLORS : [{ name: 'Red', hex: '#d9291c' }]; }
  function colorName(i) { var c = colors()[i]; return c ? c.name : ''; }
  function colorHex(i) { var c = colors()[i] || colors()[0]; return c.hex; }
  function kindName(k) { var K = C && C.KINDS && C.KINDS[k]; return K ? K.name : k; }
  function cellsOf(p) {
    if (C && fn(C, 'pieceCells')) { try { return C.pieceCells(p) || []; } catch (e) { note(e); } }
    var out = [];
    for (var x = p.x; x < p.x + p.sx; x++) for (var y = p.y; y < p.y + p.sy; y++) for (var z = p.z; z < p.z + p.sz; z++) out.push({ x: x, y: y, z: z });
    return out;
  }
  function pieceKey(p) { return [p.k, p.x, p.y, p.z, p.sx, p.sy, p.sz, p.r | 0, p.u | 0, p.c | 0].join(','); }
  function sameSet(a, b) {
    if (a.length !== b.length) return false;
    var ka = a.map(pieceKey).sort(), kb = b.map(pieceKey).sort();
    for (var i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return false;
    return true;
  }
  function isTyping(t) {
    var tag = t && t.tagName;
    return tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable) || (tag === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox');
  }

  // ---------------------------------------------------------------- parameter specs from BF.core.SHAPES
  function optList(p) {
    var o = p.options || p.choices || p.values || p.opts || p['enum'];
    if (!Array.isArray(o)) return null;
    var u = String(p.unit || '').toLowerCase();
    return o.map(function (v) {
      if (typeof v === 'number') return { v: v, label: /stud|cell/.test(u) ? plural(v, 'stud') : /brick/.test(u) ? plural(v, 'brick') : String(v) };
      if (v && typeof v === 'object') {
        var id = has(v, 'id') ? v.id : has(v, 'value') ? v.value : has(v, 'v') ? v.v : v.key;
        return { v: id, label: String(v.label || v.name || v.text || id) };
      }
      return { v: v, label: cap(String(v)) };
    });
  }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  // the plane's middle line (CHANGES_V6_1.md): 0 = on the stud row CZ, 1 = between rows CZ and CZ+1
  function axisOf() { var a = state().axis; return a === 1 ? 1 : 0; }
  function specSource(type, axis) {
    if (C && fn(C, 'shapeRanges')) {
      try { var r = C.shapeRanges(type, axis); if (r && typeof r === 'object') return { src: r, native: true }; } catch (e) { note(e); }
    }
    var S = C && C.SHAPES && C.SHAPES[type];
    return S ? { src: S, native: false } : null;
  }
  function specList(type, axis) {
    var SS = specSource(type, axis);
    if (!SS) return null;
    var S = SS.src;
    var P = S.params || S, list = [];
    var entries = Array.isArray(P) ? P.map(function (p) { return [p.id || p.key || p.name, p]; })
      : Object.keys(P).map(function (k) { return [k, P[k]]; });
    if (Array.isArray(S.order)) {   // the core's display order, when it gives one
      var rank = function (k) { var i = S.order.indexOf(k); return i < 0 ? 999 : i; };
      entries = entries.map(function (e, i) { return [e[0], e[1], i]; }).sort(function (a, b) { return (rank(a[0]) - rank(b[0])) || (a[2] - b[2]); });
    }
    entries.forEach(function (e) {
      var key = e[0], p = e[1] || {};
      if (!key || key === 'g') return;
      var o = { key: key, label: String(p.label || p.name || cap(key)), unit: p.unit || '', raw: p, def: p.def !== undefined ? p.def : p['default'], hint: typeof p.hint === 'string' ? p.hint : '' };
      var opts = optList(p);
      if (p.type === 'color' || p.type === 'colour' || key === 'c' || key === 'c2') o.kind = 'color';
      else if (p.type === 'bool' || p.type === 'boolean' || typeof o.def === 'boolean') o.kind = 'bool';
      else if (opts || typeof o.def === 'string' || p.type === 'choice') { o.kind = 'choice'; o.options = opts || (typeof o.def === 'string' ? [{ v: o.def, label: cap(o.def) }] : []); }
      else {
        o.kind = 'num';
        o.min = p.min; o.max = p.max;
        o.step = num(p.step, 1) > 0 ? num(p.step, 1) : 1;
        // the wing's span is odd (centred on a one-stud centre line): step 1 from an odd minimum means "odd only"
        o.odd = !!p.odd || (key === 'span' && o.step === 1 && typeof p.min === 'number' && p.min % 2 === 1);
        if (o.odd) o.step = 2;
        if (axis === 1 && !SS.native) {
          // an older core without shapeRanges: make the axis-0 table fit a middle line between two rows (even spans, body 2 or 4 wide)
          if (key === 'span') { o.step = 2; o.min = evenDown(o.min, 2); o.max = evenDown(o.max, 2); o.def = evenDown(o.def, o.min); o.odd = false; }
          if (key === 'w') { o.min = 2; o.max = Math.max(2, Math.min(4, (typeof p.max === 'number' ? p.max : 3) + 1)); o.step = 2; o.def = 2; }
        }
        if (key === 'span' && o.step === 1) o.step = 2;   // a span always keeps one parity: both wings equal around the middle line
      }
      list.push(o);
    });
    // colour is always offered (the palette's colour by default); c2 where the shape has one
    if (!list.some(function (o) { return o.key === 'c'; })) list.push({ key: 'c', kind: 'color', label: 'Colour', def: undefined, raw: {} });
    if (type !== 'body' && !list.some(function (o) { return o.key === 'c2'; })) list.push({ key: 'c2', kind: 'color', label: 'Trim colour', def: undefined, raw: {}, implied: true });
    return list;
  }
  function evenDown(v, d) { return typeof v === 'number' ? (v % 2 ? v - 1 : v) : d; }
  function specOf(T, key) { for (var i = 0; i < T.spec.length; i++) if (T.spec[i].key === key) return T.spec[i]; return null; }
  // min/max may be numbers or the name of another parameter (e.g. tip's max is the chord)
  function bound(T, v, d) {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string' && T.params && typeof T.params[v] === 'number') return T.params[v];
    return d;
  }
  function simpleUi() { var h = document.getElementById('hangar'); return !!(h && h.classList.contains('simple')); }
  function rangeOf(T, o) {
    var lo, hi;
    if (o.key === 'x' || o.key === 'x0') { lo = bound(T, o.min, 0); hi = bound(T, o.max, GX - 1); }
    else if (o.key === 'y') { lo = bound(T, o.min, 0); hi = bound(T, o.max, GY - 1); }
    else { lo = bound(T, o.min, 0); hi = bound(T, o.max, Math.max(lo, num(o.def, lo))); }
    if (o.key === 'tip' && typeof T.params.chord === 'number') hi = Math.min(hi, T.params.chord);
    // v7b: the simple hangar keeps its sliders where the three parts always fit together and balance
    // (a shorter body or a wing swept further back puts the tail on top of the wing: it cannot steer and Balance it cannot fix it)
    if (simpleUi()) {
      if (T.type === 'body' && o.key === 'len') lo = Math.max(lo, Math.min(hi, 19));
      if (T.type === 'wing' && o.key === 'sweep') hi = Math.min(hi, Math.max(lo, 2));
    }
    if (hi < lo) hi = lo;
    return [lo, hi];
  }
  function snapNum(T, o, v) {
    var r = rangeOf(T, o), st = o.step || 1;
    v = Number(v); if (!isFinite(v)) v = num(o.def, r[0]);
    v = r[0] + Math.round((v - r[0]) / st) * st;
    while (v > r[1]) v -= st;
    if (v < r[0]) v = r[0];
    return Math.round(v * 1000) / 1000;
  }
  function defaults(T) {
    var p = {}, sc = call('selectedColor');
    sc = typeof sc === 'number' && isFinite(sc) ? sc | 0 : 0;
    T.spec.forEach(function (o) {
      if (o.kind === 'color') p[o.key] = o.key === 'c' ? sc : (typeof o.def === 'number' ? o.def : trimFor(sc));
      else if (o.kind === 'bool') p[o.key] = !!o.def;
      else if (o.kind === 'choice') p[o.key] = o.def !== undefined ? o.def : (o.options[0] ? o.options[0].v : '');
      else p[o.key] = o.def;
    });
    T.params = p;
    T.spec.forEach(function (o) { if (o.kind === 'num') p[o.key] = snapNum(T, o, p[o.key]); });
    if (has(p, 'c2') && p.c2 === p.c) p.c2 = trimFor(p.c);
    return p;
  }
  // a second colour that stands out from the first: yellow, or white on yellow
  function trimFor(c) {
    var cs = colors(), want = /yellow/i.test(colorName(c)) ? /white/i : /yellow/i;
    for (var i = 0; i < cs.length; i++) if (want.test(cs[i].name) && i !== c) return i;
    return (c + 1) % cs.length;
  }
  function xKey(T) { return specOf(T, 'x') ? 'x' : specOf(T, 'x0') ? 'x0' : (T.type === 'body' ? 'x0' : 'x'); }

  // values in plain units
  function fmtVal(T, o, v) {
    if (o.kind === 'bool') return v ? 'On' : 'Off';
    if (o.kind === 'choice') { for (var i = 0; i < o.options.length; i++) if (o.options[i].v === v) return o.options[i].label; return String(v); }
    if (o.kind === 'color') return colorName(v);
    var u = String(o.unit || '').toLowerCase(), k = o.key;
    if (k === 'y') {
      var where = T.attachWord ? ' · ' + T.attachWord : '';
      return (v === 0 ? 'On the plate' : 'Layer ' + v) + where;
    }
    if (k === 'x' || k === 'x0') return 'Stud ' + v + (k === 'x0' ? ' (tail end)' : '');
    if (/brick/.test(u)) return v === 0 && k === 'fin' ? 'None' : plural(v, 'brick');
    if (/layer/.test(u)) return plural(v, 'layer');
    if (/cell|stud/.test(u) || u === '') {
      var s = plural(v, 'stud');
      if (k === 'span' || k === 'len') s += ' · ' + fmt(v * CELL, 1) + ' m';
      if (k === 'sweep' && v === 0) s = 'Straight';
      return s;
    }
    if (u === 'm') return fmt(v, 1) + ' m';
    return v + ' ' + o.unit;
  }

  // ---------------------------------------------------------------- generating
  function generate(T, params) {
    var f = C && C[META[T.type].gen];
    if (typeof f !== 'function') return { list: [], err: 'missing' };
    var p = clone(params); p.g = T.g; p.axis = T.axis ? 1 : 0;
    var out;
    dbg.gens++;
    try { out = f(p); } catch (e) { note(e); return { list: [], err: String(e && e.message || e) }; }
    if (out && !Array.isArray(out) && Array.isArray(out.pieces)) out = out.pieces;
    if (!Array.isArray(out)) return { list: [], err: 'The generator gave no pieces.' };
    var list = [];
    out.forEach(function (q) {
      if (!q || typeof q !== 'object') return;
      var n = { k: q.k, x: q.x | 0, y: q.y | 0, z: q.z | 0, sx: q.sx | 0, sy: q.sy | 0, sz: q.sz | 0, r: q.r | 0, u: q.u | 0, c: q.c | 0, g: T.g };
      list.push(n);
    });
    return { list: list, err: null };
  }
  function bbox(list, rootOnly) {
    var b = null;
    list.forEach(function (p) {
      if (rootOnly && !(p.z <= CZ && CZ < p.z + p.sz)) return;
      if (!b) b = { x0: p.x, x1: p.x + p.sx, y0: p.y, y1: p.y + p.sy, z0: p.z, z1: p.z + p.sz };
      else {
        b.x0 = Math.min(b.x0, p.x); b.x1 = Math.max(b.x1, p.x + p.sx);
        b.y0 = Math.min(b.y0, p.y); b.y1 = Math.max(b.y1, p.y + p.sy);
        b.z0 = Math.min(b.z0, p.z); b.z1 = Math.max(b.z1, p.z + p.sz);
      }
    });
    if (rootOnly && !b) return bbox(list, false);
    return b;
  }
  // set the position parameter so that the shape's root (centre row) lands where asked: by its middle (mode 'mid') or its back edge ('back').
  // Works whatever the generator takes x to mean (leading edge, tail end ...): it measures what came out.
  function fitX(T, target, mode) {
    var k = xKey(T), o = specOf(T, k);
    for (var pass = 0; pass < 3; pass++) {
      var g = generate(T, T.params); if (!g.list.length) return;
      var b = bbox(g.list, true), at = mode === 'back' ? b.x0 : (b.x0 + b.x1) / 2;
      var d = Math.round(target - at); if (!d) return;
      var v = num(T.params[k], 0) + d;
      T.params[k] = o ? snapNum(T, o, v) : clamp(v, 0, GX - 1);
    }
  }

  // ---------------------------------------------------------------- what is there already
  function basePieces(T) { var g = T.editing; return pieces().filter(function (p) { return !g || p.g !== g; }); }
  function occOf(list) {
    if (C && fn(C, 'occupancy')) { try { return C.occupancy(list); } catch (e) { note(e); } }
    var o = new Int16Array(GX * GY * GZ).fill(-1);
    list.forEach(function (p, i) { cellsOf(p).forEach(function (c) { if (inGrid(c)) o[c.x + GX * (c.y + GY * c.z)] = i; }); });
    return o;
  }
  function inGrid(c) { return c.x >= 0 && c.y >= 0 && c.z >= 0 && c.x < GX && c.y < GY && c.z < GZ; }
  function attachedTo(base, list) {
    if (!base.length || !list.length) return true;
    if (C && fn(C, 'attaches')) {
      for (var i = 0; i < list.length; i++) { try { if (C.attaches(base, list[i])) return true; } catch (e) { note(e); break; } }
      return false;
    }
    var occ = occOf(base);
    for (var j = 0; j < list.length; j++) {
      var cs = cellsOf(list[j]);
      for (var t = 0; t < cs.length; t++) {
        var c = cs[t];
        for (var dy = -1; dy <= 1; dy += 2) { var y = c.y + dy; if (y >= 0 && y < GY && c.x >= 0 && c.x < GX && c.z >= 0 && c.z < GZ && occ[c.x + GX * (y + GY * c.z)] >= 0) return true; }
      }
    }
    return false;
  }
  function groupType(g) { var e = g && groups()[g]; return e && e.type ? e.type : null; }
  function thingName(p) {
    var t = groupType(p.g);
    if (t) return 'the ' + (NAMES_TYPE[t] || t);
    return 'a ' + String(kindName(p.k)).toLowerCase();
  }
  function centreTop(base, x) {   // the top layer of what stands at column (x, CZ), or -1
    var occ = occOf(base), top = -1;
    if (x < 0 || x >= GX) return -1;
    for (var y = 0; y < GY; y++) if (occ[x + GX * (y + GY * CZ)] >= 0) top = y;
    return top;
  }
  function freshG(type) {
    var used = {}, gs = groups(), L = META[type].letter;
    Object.keys(gs).forEach(function (k) { used[k] = 1; });
    pieces().forEach(function (p) { if (p.g) used[p.g] = 1; });
    TYPES.forEach(function (t) { if (tools[t] && tools[t].g) used[tools[t].g] = 1; });
    for (var i = 1; i < 10000; i++) if (!used[L + i]) return L + i;
    return L + Date.now();
  }

  // ---------------------------------------------------------------- live check: collisions, attachment, stats
  function check(T) {
    T.err = null; T.list = []; T.bad = []; T.reason = ''; T.attached = true; T.stats = null; T.attachWord = '';
    var g = generate(T, T.params);
    if (g.err) { T.err = g.err === 'missing' ? missingMsg(T) : 'This shape could not be made: ' + g.err; return; }
    T.list = g.list;
    if (!T.list.length) { T.reason = 'Nothing to build with these settings.'; return; }
    var res = call('canPlaceAll', T.list, T.editing || undefined);
    if (res && Array.isArray(res.bad)) T.bad = res.bad.filter(function (i) { return typeof i === 'number' && i >= 0 && i < T.list.length; });
    else if (res && res.ok === false) T.bad = T.list.map(function (p, i) { return i; });
    var base = basePieces(T);
    if (T.bad.length) T.reason = collisionReason(T, base);
    T.attached = attachedTo(base, T.list);
    var y = num(T.params.y, 0);
    T.attachWord = !base.length || T.bad.length ? '' : T.attached ? (T.type === 'body' ? 'holds on' : 'on the body') : (y === 0 ? '' : 'not attached');
    var st = call('previewStats', T.list, T.editing || undefined);
    T.stats = st && typeof st === 'object' ? st : null;
    T.snap = T.attached && base.length ? ownSnap(T.stats, T.list.length) : null;
    T.fixS = null;
    if (T.type === 'wing' && !T.bad.length && T.snap != null) T.fixS = strengthFix(T);
  }
  // the slowest speed (m/s) at which a plate of THIS shape snaps; Infinity when nothing in it is weak; null when unknown.
  // previewStats analyses (other pieces) + list, so the shape's pieces are the last n.
  function ownSnap(st, n) {
    var u = st && st._;
    if (!u || !Array.isArray(u.hEls) || !Array.isArray(u.ps) || !n) return null;
    var from = u.ps.length - n, v = Infinity;
    u.hEls.forEach(function (el) { if (el.pi >= from && isFinite(el.vs) && el.vs < v) v = el.vs; });
    return v;
  }
  function rampV(st) { return st && st.launchSpeed > 0 ? st.launchSpeed : 15; }
  // how the snap speed compares with this ramp's launch speed: 'bad' snaps right after launch, 'warn' may snap in a dive, 'good'
  function snapGrade(v, st) {
    var L = rampV(st);
    if (v == null) return null;
    return v <= L * 1.3 ? 'bad' : v <= L * 2.2 ? 'warn' : 'good';
  }
  // the cheapest single change that makes the wing strong enough for this ramp (or the one that helps most)
  var fixCache = {};
  function strengthFix(T) {
    var grade = snapGrade(T.snap, T.stats);
    if (grade === 'good') return null;
    var key = JSON.stringify(T.params) + '|' + (T.editing || '') + '|' + pieces().length + '|' + rampV(T.stats).toFixed(1);
    if (has(fixCache, key)) return fixCache[key];
    var p0 = T.params, cands = [];
    function add(label, ch, cost) {
      var p = clone(p0), same = true;
      Object.keys(ch).forEach(function (k) { var o = specOf(T, k); var v = o && o.kind === 'num' ? snapNum(T, o, ch[k]) : ch[k]; if (p[k] !== v) same = false; p[k] = v; });
      if (!same) cands.push({ label: label, p: p, cost: cost, ch: ch });
    }
    if (specOf(T, 'root') && !p0.root) add('Turn on the root layer', { root: true }, 1);
    var sw = num(p0.sweep, 0);
    for (var d = 1; d <= sw; d++) add(d === sw ? 'No sweep' : 'Less sweep (' + (sw - d) + ')', { sweep: sw - d }, 1 + d);
    var ch = num(p0.chord, 2), tp = num(p0.tip, 1);
    if (specOf(T, 'tip') && tp < ch) add('Deeper tips (' + ch + ')', { tip: ch }, 2 + (ch - tp));
    for (var dc = 1; dc <= 2; dc++) add('Deeper wing (' + (ch + dc) + ' studs)', { chord: ch + dc, tip: Math.min(ch + dc, tp + dc) }, 2 + 2 * dc);
    var sp = num(p0.span, 5), stp = (specOf(T, 'span') && specOf(T, 'span').step) || 2;
    for (var ds = 1; ds <= 4; ds++) add('Shorter span (' + (sp - ds * stp) + ' studs)', { span: sp - ds * stp }, 2.5 + 1.5 * ds);
    cands.sort(function (a, b) { return a.cost - b.cost; });
    var need = rampV(T.stats) * 2.2, best = null, tried = 0;
    for (var i = 0; i < cands.length && tried < 14; i++) {
      var c = cands[i], g = generate(T, c.p); if (!g.list.length) continue;
      var res = call('canPlaceAll', g.list, T.editing || undefined);
      if (res && res.ok === false) continue;
      tried++;
      var st = call('previewStats', g.list, T.editing || undefined), v = ownSnap(st, g.list.length);
      if (v == null || !(v > T.snap * 1.1)) continue;
      if (v > need) { best = { label: c.label, ch: c.ch, v: v, ok: true }; break; }
      if (!best || v > best.v) best = { label: c.label, ch: c.ch, v: v, ok: false };
    }
    fixCache[key] = best;
    return best;
  }
  function kmh(v) { return !isFinite(v) ? null : Math.round(v * 3.6); }
  function collisionReason(T, base) {
    var outside = false, self = false, hits = [], seen = {}, own = {};
    var occ = occOf(base);
    T.list.forEach(function (p, i) {
      cellsOf(p).forEach(function (c) {
        if (!inGrid(c)) { outside = true; return; }
        var id = c.x + GX * (c.y + GY * c.z);
        if (own[id] != null && own[id] !== i) self = true; own[id] = i;
        if (T.bad.indexOf(i) < 0) return;
        var j = occ[id];
        if (j >= 0) { var nm = thingName(base[j]); if (!seen[nm]) { seen[nm] = 1; hits.push(nm); } }
      });
    });
    if (outside) return 'The red part sticks out of the build area: make it smaller or move it.';
    if (hits.length) {
      var what = hits.slice(0, 2).join(' and ');
      return 'The red part runs into ' + what + '. ' + (T.type === 'body' ? 'Move it or raise it.' : 'Use "Put it on the body", or move it.');
    }
    if (self) return 'The shape overlaps itself with these settings: change a slider.';
    return 'The red pieces have no room there.';
  }
  function missingMsg(T) {
    return 'The ' + META[T.type].label + ' tool needs a newer game core (BF.core.' + META[T.type].gen + ' is missing).';
  }

  // ---------------------------------------------------------------- refresh (at most once per frame)
  function schedule() {
    if (rafId) return;
    rafId = (window.requestAnimationFrame || function (f) { return setTimeout(f, 16); })(function () { rafId = 0; refresh(); });
  }
  function refresh() {
    var T = active; if (!T || T.disabled) return;
    dbg.refreshes++;
    if (T.placed) {
      check(T);
      var opts = { bad: T.bad.slice() };
      if (T.editing) opts.hideGroup = T.editing;
      call('setPreview', T.list.length ? T.list : null, opts);
      dbg.previews++;
    } else {
      T.list = []; T.bad = []; T.stats = null; T.reason = ''; T.attachWord = ''; T.err = null;
      call('setPreview', null);
    }
    render(T);
  }

  // ---------------------------------------------------------------- panel
  function buildPanel(T) {
    var P = T.panel || mk('div', 'shp-panel');
    P.textContent = '';
    P.setAttribute('data-shape', T.type);
    P.setAttribute('role', 'group');
    P.setAttribute('aria-label', META[T.type].label + ' quick build');
    T.el = {};
    var head = mk('div', 'shp-head');
    var ic = mk('span', 'shp-ic'); ic.innerHTML = svg(T.type); ic.setAttribute('aria-hidden', 'true');
    var tt = mk('b', 'shp-title', META[T.type].label);
    head.appendChild(ic); head.appendChild(tt);
    T.el.read = mk('dl', 'shp-read'); T.el.read.setAttribute('aria-label', 'What it does to the plane');
    head.appendChild(T.el.read);
    var bb = mk('div', 'shp-btns');
    T.el.cancel = btn('btn sm shp-cancel', '', 'Cancel: change nothing (Esc)');
    T.el.cancel.appendChild(document.createTextNode('Cancel ')); T.el.cancel.appendChild(mk('kbd', null, 'Esc'));
    T.el.build = btn('btn go shp-build', '', 'Build it as one step (Enter)');
    T.el.buildTxt = mk('span', 'shp-bt', 'Build'); T.el.build.appendChild(T.el.buildTxt); T.el.build.appendChild(mk('kbd', null, 'Enter'));
    bb.appendChild(T.el.cancel); bb.appendChild(T.el.build);
    head.appendChild(bb);
    P.appendChild(head);

    var line = mk('div', 'shp-line');
    T.el.msg = mk('div', 'shp-msg'); T.el.msg.setAttribute('aria-live', 'polite');
    T.el.msgTxt = mk('span', 'shp-msgtxt');
    T.el.fix = btn('btn sm shp-fix', 'Put it on the body', 'Find the nearest height where it sits on the body here');
    T.el.fix.hidden = true;
    T.el.bal = btn('btn sm shp-bal', 'Balance it', 'Slide the wing along the body to where the plane balances');
    T.el.bal.hidden = true;
    T.el.msg.appendChild(T.el.msgTxt); T.el.msg.appendChild(T.el.fix); T.el.msg.appendChild(T.el.bal);
    line.appendChild(T.el.msg);
    // strength: snap speed against this ramp's launch speed, and the cheapest fix
    T.el.str = mk('div', 'shp-str'); T.el.str.setAttribute('aria-live', 'polite');
    T.el.strTxt = mk('span', 'shp-strtxt');
    T.el.strFix = btn('btn sm shp-strfix', 'Fix', 'Apply the cheapest change that makes the wing stronger');
    T.el.str.appendChild(T.el.strTxt); T.el.str.appendChild(T.el.strFix);
    T.el.str.hidden = true;
    line.appendChild(T.el.str);
    P.appendChild(line);

    var grid = mk('div', 'shp-params');
    T.el.rows = {};
    if (T.disabled) {
      grid.appendChild(mk('p', 'shp-off', 'You can still build it brick by brick with the Place tool.'));
    } else {
      var shapeKeys = T.spec.filter(function (o) { return o.kind !== 'color' && !POS_KEYS[o.key]; });
      var posKeys = T.spec.filter(function (o) { return o.kind !== 'color' && POS_KEYS[o.key]; });
      shapeKeys.concat(posKeys).forEach(function (o) { grid.appendChild(paramRow(T, o)); });
    }
    var cols = T.spec ? T.spec.filter(function (o) { return o.kind === 'color'; }) : [];
    if (!T.disabled && cols.length) grid.appendChild(colorBox(T, cols));
    P.appendChild(grid);

    T.el.build.addEventListener('click', function () { build(T); });
    T.el.cancel.addEventListener('click', function () { cancel(T, true); });
    T.el.fix.addEventListener('click', function () { putOnBody(T, true); });
    T.el.bal.addEventListener('click', function () { var k = xKey(T), x0 = T.params[k]; balanceSlide(T); if (T.params[k] !== x0) { T.armed = false; schedule(); } else if (api) call('setStatus', 'The wing already sits where the plane balances best on this body.'); });
    T.el.strFix.addEventListener('click', function () {
      var f = T.fixS; if (!f) return;
      Object.keys(f.ch).forEach(function (k) { setParam(T, k, f.ch[k]); });
    });
    if (!T.panel) {
      P.addEventListener('keydown', function (e) { panelKey(T, e); });
      // a button pressed with the mouse or a finger gives the focus back, so Enter still means Build (keyboard users keep their focus)
      P.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('button') : null;
        if (b && e.detail > 0 && b !== T.el.build) { try { b.blur(); } catch (er) {} }
      });
    }
    T.panel = P;
    return P;
  }
  function svg(type) {
    return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + META[type].svg + '</svg>';
  }
  var uid = 0;
  function paramRow(T, o) {
    var row = mk('div', 'shp-row shp-' + o.kind), id = 'shp-' + T.type + '-' + o.key + '-' + (++uid);
    row.setAttribute('data-key', o.key);
    if (o.hint) row.title = cap(o.hint);
    var lab = mk('label', 'shp-lab'); lab.htmlFor = id;
    lab.appendChild(mk('span', 'shp-name', o.label));
    var out = mk('output', 'shp-val'); out.htmlFor = id;
    lab.appendChild(out);
    row.appendChild(lab);
    var R = { o: o, row: row, out: out };
    if (o.kind === 'num') {
      var ctl = mk('div', 'shp-ctl');
      var minus = btn('shp-step', '−', 'Less'), plus = btn('shp-step', '+', 'More');
      minus.setAttribute('aria-label', 'Less ' + o.label.toLowerCase()); plus.setAttribute('aria-label', 'More ' + o.label.toLowerCase());
      minus.tabIndex = -1; plus.tabIndex = -1;   // the slider itself takes the keyboard (arrows); the buttons are for touch and mouse
      var inp = mk('input', 'shp-range'); inp.type = 'range'; inp.id = id;
      inp.step = String(o.step || 1);
      inp.addEventListener('input', function () { setParam(T, o.key, +inp.value, true); });
      inp.addEventListener('change', function () { setParam(T, o.key, +inp.value, true); });
      minus.addEventListener('click', function () { setParam(T, o.key, num(T.params[o.key], 0) - (o.step || 1)); });
      plus.addEventListener('click', function () { setParam(T, o.key, num(T.params[o.key], 0) + (o.step || 1)); });
      ctl.appendChild(minus); ctl.appendChild(inp); ctl.appendChild(plus);
      row.appendChild(ctl);
      R.inp = inp; R.minus = minus; R.plus = plus;
    } else if (o.kind === 'bool') {
      var tg = btn('shp-tog', '', o.label); tg.id = id;
      tg.setAttribute('aria-pressed', 'false');
      tg.appendChild(mk('i', 'shp-knob'));
      tg.addEventListener('click', function () { setParam(T, o.key, !T.params[o.key]); });
      row.appendChild(tg); R.tog = tg;
      lab.htmlFor = id;
    } else if (o.kind === 'choice') {
      var seg = mk('div', 'shp-seg'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', o.label);
      R.opts = [];
      o.options.forEach(function (op, i) {
        var b = btn('shp-opt', op.label); b.setAttribute('role', 'radio');
        if (i === 0) b.id = id;
        b.addEventListener('click', function () { setParam(T, o.key, op.v); });
        b.addEventListener('keydown', function (e) {
          var d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
          if (!d) return;
          e.preventDefault(); e.stopPropagation();
          var j = (i + d + o.options.length) % o.options.length;
          setParam(T, o.key, o.options[j].v); R.opts[j].focus();
        });
        seg.appendChild(b); R.opts.push(b);
      });
      row.appendChild(seg);
    }
    T.el.rows[o.key] = R;
    return row;
  }
  function tabName(o) { var n = o && !o.implied ? String(o.label).replace(/\s*colou?r\s*/i, '') : ''; return n ? cap(n) : 'Trim'; }
  function colorBox(T, cols) {
    var box = mk('div', 'shp-colors');
    var tabs = mk('div', 'shp-ctabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Which colour to set');
    T.colorKey = 'c'; T.el.ctabs = {};
    cols.forEach(function (o) {
      var t = btn('shp-ctab', '', 'Set the ' + o.label.toLowerCase());
      t.setAttribute('role', 'tab');
      t.appendChild(mk('i', 'shp-cdot'));
      t.appendChild(mk('span', null, o.key === 'c' ? (cols.length > 1 ? 'Main' : 'Colour') : tabName(o)));
      t.addEventListener('click', function () { T.colorKey = o.key; render(T); });
      tabs.appendChild(t); T.el.ctabs[o.key] = t;
    });
    box.appendChild(tabs);
    if (cols.length > 1) {
      var c2 = cols.filter(function (o) { return o.key !== 'c'; })[0];
      var what = c2 && !c2.implied && /tip/i.test(c2.label) ? 'the tips and ailerons' : c2 && /control/i.test(c2.label) ? 'the elevators and rudder' : T.type === 'wing' ? 'the ailerons and tips' : 'the moving parts';
      box.appendChild(mk('span', 'shp-chelp', tabName(c2) + ' colours ' + what + '.'));
    }
    var grid = mk('div', 'shp-sws'); T.el.sws = [];
    colors().forEach(function (c, i) {
      var b = btn('shp-sw', '', c.name); b.style.background = c.hex; b.setAttribute('aria-label', c.name);
      b.addEventListener('click', function () { setParam(T, T.colorKey || 'c', i); });
      grid.appendChild(b); T.el.sws.push(b);
    });
    box.appendChild(grid);
    return box;
  }

  function render(T) {
    if (!T || !T.panel) return;
    var E = T.el;
    var lw = META[T.type].label.toLowerCase();
    // values
    Object.keys(E.rows || {}).forEach(function (k) {
      var R = E.rows[k], o = R.o, v = T.params[k];
      R.out.textContent = fmtVal(T, o, v);
      if (R.inp) {
        var r = rangeOf(T, o);
        R.inp.min = String(r[0]); R.inp.max = String(r[1]);
        if (String(R.inp.value) !== String(v)) R.inp.value = String(v);
        R.inp.disabled = r[0] === r[1];
        R.inp.setAttribute('aria-valuetext', fmtVal(T, o, v));
        R.minus.disabled = v <= r[0]; R.plus.disabled = v >= r[1];
      }
      if (R.tog) { R.tog.setAttribute('aria-pressed', String(!!v)); }
      if (R.opts) R.opts.forEach(function (b, i) { var on = o.options[i].v === v; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    });
    if (E.sws) {
      var ck = T.colorKey || 'c';
      E.sws.forEach(function (b, i) { b.setAttribute('aria-pressed', String(T.params[ck] === i)); });
      Object.keys(E.ctabs).forEach(function (k) {
        var t = E.ctabs[k]; t.setAttribute('aria-selected', String(k === ck));
        t.querySelector('.shp-cdot').style.background = colorHex(T.params[k]);
        t.title = (k === 'c' ? 'Main colour: ' : 'Trim colour: ') + colorName(T.params[k]);
      });
    }
    // message line
    var msg = '', cls = '', fix = false;
    if (T.disabled) { msg = T.disabled; cls = 'bad'; }
    else if (T.err) { msg = T.err; cls = 'bad'; }
    else if (T.placed && T.bad.length) { msg = T.reason; cls = 'bad'; fix = T.type !== 'body' && basePieces(T).length > 0; }
    else if (T.placed && !T.attached && T.type !== 'body') { msg = 'Not attached here: nothing holds its centre plate, so it would be loose.'; cls = 'warn'; fix = true; }
    else if (T.placed && !T.attached) { msg = 'Not attached here: it does not touch the rest of the plane through studs.'; cls = 'warn'; }
    else if (T.placed && T.armed) { msg = 'You changed this ' + META[T.type].label.toLowerCase() + ' by hand since it was built. Build again to replace it with this shape (Undo brings it back).'; cls = 'warn'; }
    else if (T.placed && T.handChanged) { msg = 'You changed this ' + META[T.type].label.toLowerCase() + ' by hand. Build will replace those changes with this shape.'; cls = 'warn'; }
    else if (T.placed && T.hover) { msg = 'Click to change this ' + lw + '.'; cls = 'info'; }
    else if (T.placed) { msg = T.editing ? 'Fits. Build replaces your old ' + lw + ' in one step; Cancel keeps it.' : 'Fits: every piece has room. Drag in the view to slide it, then Build.'; cls = 'ok'; }
    else if (T.hover) { msg = 'Click to change this ' + lw + '.'; cls = 'info'; }
    else { msg = META[T.type].where + (hasGroup(T.type) ? ' Or click your ' + lw + ' to change it.' : ''); cls = 'info'; }
    // balance: the wing can slide itself to the balance point; the tail tells the player how
    var bw = T.placed && !T.bad.length && !T.err && T.stats ? balanceWord(T.stats)[0] : '';
    var unbalanced = bw === 'Tail-heavy' || bw === 'Nose-heavy';
    if (cls === 'ok' && unbalanced && T.type === 'wing') msg = 'Fits, but the plane is ' + bw.toLowerCase() + ' with the wing here: press Balance it, or drag the wing ' + (bw === 'Tail-heavy' ? 'back' : 'forward') + '.';
    if (cls === 'ok' && bw === 'Tail-heavy' && T.type === 'tail' && hasGroup('wing')) msg = 'Fits, but the plane comes out tail-heavy: after Build, click your wing with the Wing tool and press Balance it.';
    E.bal.hidden = !(T.type === 'wing' && unbalanced && !fix);
    E.msgTxt.textContent = msg;
    renderStrength(T);
    E.msg.className = 'shp-msg' + (cls ? ' ' + cls : '');
    E.msg.hidden = !msg;
    E.fix.hidden = !fix;
    // readouts
    renderRead(T);
    // buttons
    var can = !T.disabled && T.placed && T.list.length > 0 && !T.bad.length && !T.err;
    E.build.disabled = !can;
    E.buildTxt.textContent = T.armed ? 'Replace' : T.editing ? 'Build changes' : 'Build';
    E.build.title = can ? (T.armed ? 'Replace it (Enter)' : 'Build it as one step (Enter)')
      : (!T.placed ? 'Click in the view to place it first' : T.bad.length ? 'Some pieces have no room (red)' : 'Nothing to build');
    E.cancel.disabled = !T.placed && !T.editing;
    T.panel.classList.toggle('placed', !!T.placed);
  }
  function renderStrength(T) {
    var E = T.el; if (!E.str) return;
    var show = T.placed && !T.disabled && !T.err && T.type !== 'body' && T.list.length > 0 && T.snap != null && !T.bad.length;
    E.str.hidden = !show;
    if (!show) return;
    var L = rampV(T.stats), lk = Math.round(L * 3.6), v = kmh(T.snap), grade = isFinite(T.snap) ? snapGrade(T.snap, T.stats) : 'good';
    var what = META[T.type].label.toLowerCase(), txt;
    if (v == null) txt = 'Strong: this ' + what + ' will not snap at any speed it can reach.';
    else if (grade === 'bad') txt = 'Weak: this ' + what + ' snaps at ' + v + ' km/h, ' + (v <= lk ? 'slower than this ramp\'s ' + lk + ' km/h launch.' : 'barely above this ramp\'s ' + lk + ' km/h launch.');
    else if (grade === 'warn') txt = 'This ' + what + ' snaps at ' + v + ' km/h: it holds off this ramp (' + lk + ' km/h) but a fast dive or an engine can break it.';
    else txt = 'Strong: this ' + what + ' holds to ' + v + ' km/h, well above this ramp\'s ' + lk + ' km/h launch.';
    var f = grade !== 'good' ? T.fixS : null;
    if (grade !== 'good' && !f) txt += ' Shorter span, less sweep or a deeper root make it stronger.';
    E.strTxt.textContent = txt;
    E.str.className = 'shp-str ' + grade;
    if (grade === 'good') { E.str.hidden = true; return; }   // the green "Holds to N km/h" chip says it; keep the panel short
    E.strFix.hidden = !f;
    if (f) {
      E.strFix.textContent = f.label + ' \u2192 ' + (isFinite(f.v) ? kmh(f.v) + ' km/h' : 'strong');
      E.strFix.title = 'Cheapest fix: ' + f.label.toLowerCase() + (f.ok ? '. It is then strong enough for this ramp.' : '. It helps most, but is still not strong enough for a fast dive.');
    }
  }
  function hasGroup(type) { var gs = groups(); return Object.keys(gs).some(function (g) { return gs[g] && gs[g].type === type && pieces().some(function (p) { return p.g === g; }); }); }
  function balanceWord(s) {
    if (!s || !s.n) return ['-', ''];
    var ws = Array.isArray(s.warnings) ? s.warnings : [], tail = false, nose = false;
    ws.forEach(function (w) { if (/tail-heavy/i.test(w)) tail = true; if (/nose-heavy/i.test(w)) nose = true; });
    if (s.margin == null || !isFinite(s.margin) || !(s.wingArea > 0)) return [s.wingArea > 0 ? 'No lift yet' : 'No wing yet', 'muted'];
    if (s.margin < 0 || tail) return ['Tail-heavy', 'bad'];
    if (nose && !s.hasElevator && s.margin > 0) return ['Balanced', 'good'];   // with no tail yet, the core always calls it nose-heavy
    if (nose) return ['Nose-heavy', 'warn'];
    return ['Balanced', 'good'];
  }
  function renderRead(T) {
    var dl = T.el.read; dl.textContent = '';
    function row(label, val, cls, title, key) {
      var d = mk('div', 'shp-ri' + (cls ? ' ' + cls : ''));
      if (key) d.setAttribute('data-r', key);   // v7: the simple hangar keeps only some readouts
      var dt = mk('dt', label ? null : 'shp-sr', label || (title || '').split(':')[0]);
      d.appendChild(dt); d.appendChild(mk('dd', null, val));
      if (title) d.title = title;
      dl.appendChild(d);
    }
    var s = T.stats;
    dl.hidden = !T.placed || T.disabled;
    if (!T.placed) return;
    if (!s) { row('Plane', 'stats not ready', 'muted'); return; }
    row('Span', s.span > 0 ? fmt(s.span, 1) + ' m' : 'no wing', s.span > 0 ? 'big' : 'muted', 'Wingspan of the whole plane: widest wing plate, tip to tip', 'span');
    row('Lift', s.wingArea > 0 ? fmt(s.wingArea, 2) + ' m²' : 'none', s.wingArea > 0 ? '' : 'muted', 'Wing area of the whole plane: more area, more lift', 'lift');
    var b = balanceWord(s);
    row('', b[0], b[1], 'Balance: where the balance point sits against the lift centre', 'bal');
    // strength: weak cells inside this shape, or a snap warning
    var weak = 0;
    if (Array.isArray(s.weak) && s.weak.length && T.list.length) {
      var mine = {};
      T.list.forEach(function (p) { cellsOf(p).forEach(function (c) { mine[c.x + ',' + c.y + ',' + c.z] = 1; }); });
      s.weak.forEach(function (c) { if (c && mine[Math.floor(c.x) + ',' + Math.floor(c.y) + ',' + Math.floor(c.z)]) weak++; });
    }
    var snapW = (Array.isArray(s.warnings) ? s.warnings : []).filter(function (w) { return /snap|weak/i.test(w); })[0];
    var snapV = num(s.snapSpeed, null);
    var kmh = snapW && /(\d+)\s*km\/h/.exec(snapW); kmh = kmh ? +kmh[1] : null;
    if (T.snap != null && T.type !== 'body' && !T.bad.length) {
      var gr = isFinite(T.snap) ? snapGrade(T.snap, s) : 'good';
      row('', isFinite(T.snap) ? (gr === 'good' ? 'Holds to ' : 'Snaps at ') + Math.round(T.snap * 3.6) + ' km/h' : 'Strong', gr, 'Strength: this ' + META[T.type].label.toLowerCase() + ' against this ramp\'s launch speed of ' + Math.round(rampV(s) * 3.6) + ' km/h', 'str');
    }
    else if (weak) row('', kmh ? 'Snaps above ' + kmh + ' km/h' : 'Weak: snaps at speed', kmh && kmh >= 120 ? 'warn' : 'bad', (snapW || 'These plates snap first at speed.') + (specOf(T, 'root') && !T.params.root ? ' Turn on the root layer, or shorten the span.' : ' Shorten the span or deepen the root.'), 'str');
    else if (snapW && T.type !== 'body') row('', kmh ? 'Plane snaps above ' + kmh + ' km/h' : 'Weak spot', 'warn', snapW + ' (not in this ' + META[T.type].label.toLowerCase() + ')', 'str');
    else row('', snapV != null ? 'Holds to ' + fmt(snapV * 3.6, 0) + ' km/h' : 'Strong', 'good', 'Strength: no weak joint in this shape', 'str');
    var loose = Array.isArray(s.loose) ? s.loose.length : 0;
    row('Loose', loose ? String(loose) : 'none', loose ? 'bad' : 'good', loose ? plural(loose, 'piece') + ' of the plane would not be held' : 'Every piece holds', 'loose');
  }

  // ---------------------------------------------------------------- editing actions
  function setParam(T, key, v, fromSlider) {
    if (!T || T.disabled) return;
    var o = specOf(T, key);
    if (o && o.kind === 'num') v = snapNum(T, o, v);
    else if (o && o.kind === 'color') v = clamp(v | 0, 0, colors().length - 1);
    if (T.params[key] === v && !fromSlider) return;
    T.params[key] = v;
    // dependent limits (e.g. the tip is never deeper than the root)
    T.spec.forEach(function (q) { if (q.kind === 'num' && q.key !== key) { var sv = snapNum(T, q, T.params[q.key]); if (sv !== T.params[q.key]) T.params[q.key] = sv; } });
    T.armed = false;
    if (!T.placed) {
      // a change before the first click shows the shape at its default place, so the player sees what the slider does
      autoPlace(T, true);
    }
    schedule();
  }
  // first placement without a click: body on the plate, wing at the balance point, tail at the back of the body
  function autoPlace(T, quiet) {
    var base = basePieces(T);
    if (T.type === 'body') { T.placed = true; return true; }
    if (!base.length) { T.placed = true; return true; }
    var b = bbox(base.filter(function (p) { return p.z <= CZ && CZ < p.z + p.sz; }), false) || bbox(base, false);
    var st = call('getStats'), target;
    if (T.type === 'wing') {
      target = st && st.com && isFinite(st.com.x) ? st.com.x : (b.x0 + b.x1) / 2;
      fitX(T, target, 'mid');
    } else {
      fitX(T, b.x0, 'back');
    }
    var top = centreTop(base, Math.floor(T.type === 'wing' ? target : b.x0 + 1));
    if (top >= 0 && specOf(T, 'y')) T.params.y = snapNum(T, specOf(T, 'y'), top + 1);
    T.placed = true;
    if (putOnBody(T, !quiet) && T.type === 'wing') balanceSlide(T);
    return true;
  }
  // a first guess for the wing: slide it a few studs either way to where the plane balances best (a little nose-heavy is stable)
  function balanceSlide(T) {
    var k = xKey(T), o = specOf(T, k), x0 = num(T.params[k], 0), best = null, base = basePieces(T);
    for (var d = -6; d <= 6; d++) {
      var xv = o ? snapNum(T, o, x0 + d) : x0 + d;
      if (d && xv === x0) continue;
      var p = clone(T.params); p[k] = xv;
      var g = generate(T, p); if (!g.list.length) continue;
      var res = call('canPlaceAll', g.list, T.editing || undefined);
      if (!res || !res.ok || !attachedTo(base, g.list)) continue;
      var s = call('previewStats', g.list, T.editing || undefined);
      if (!s || s.margin == null || !isFinite(s.margin)) continue;
      if (Array.isArray(s.loose) && s.loose.length) continue;   // v7: never a spot where part of the plane comes loose (e.g. the wing held only by the tail)
      var w = balanceWord(s)[0], score = Math.abs(s.margin - 1) + (w === 'Balanced' ? 0 : 5) + Math.abs(d) * 0.05;
      if (!best || score < best.score) best = { x: xv, score: score };
    }
    if (best) T.params[k] = best.x;
  }
  // a click or tap in the view: place there
  function placeAt(T, hit) {
    var base = basePieces(T), k = xKey(T);
    var x = null, y = 0, ps = pieces();
    var hp = hit && hit.type === 'piece' && typeof hit.pieceIndex === 'number' ? ps[hit.pieceIndex] : null;
    if (hit && Array.isArray(hit.point) && isFinite(hit.point[0])) x = hit.point[0];
    else if (hit && Array.isArray(hit.cell)) x = hit.cell[0] + 0.5;
    if (x == null) return;
    if (hit.type === 'plate') y = 0;
    else if (hit.type === 'layer') y = Array.isArray(hit.cell) ? hit.cell[1] | 0 : num(T.params.y, 0);
    else if (hp) {
      var face = Array.isArray(hit.face) ? hit.face : [0, 1, 0];
      if (face[1] < 0) {   // clicked the underside: hang it below
        var gl = generate(T, T.params), bb = gl.list.length ? bbox(gl.list) : null, th = bb ? bb.y1 - bb.y0 : 2;
        y = Math.max(0, hp.y - th);
      } else y = hp.y + hp.sy;
    }
    var oy = specOf(T, 'y');
    if (oy) T.params.y = snapNum(T, oy, y);
    fitX(T, x, 'mid');
    T.placed = true; T.armed = false; T.hover = false;
    if (hp && T.type !== 'body') {
      // clicked the plane: if it does not sit cleanly at that height (a taller part of the body is in the way), take the nearest height that holds
      var g0 = generate(T, T.params), r0 = g0.list.length ? call('canPlaceAll', g0.list, T.editing || undefined) : null;
      if (!r0 || !r0.ok || !attachedTo(base, g0.list)) putOnBody(T, false);
    }
    schedule();
    var what = META[T.type].label;
    if (T.type !== 'body' && hit.type === 'plate' && base.length) call('setStatus', what + ' put on the plate. Click the body instead to sit it on the body.');
    else call('setStatus', what + ' placed. Shape it with the sliders, then Build (Enter).');
    void k;
  }
  // nearest height where it fits and holds on the body, under the current position (then a few studs either side)
  function putOnBody(T, loud) {
    var base = basePieces(T); if (!base.length) { if (loud) call('setStatus', 'There is no body yet: build a body first.', true); return false; }
    var k = xKey(T), ox = specOf(T, k), oy = specOf(T, 'y');
    var x0 = num(T.params[k], 0), y0 = num(T.params.y, 0), save = clone(T.params);
    var yr = oy ? rangeOf(T, oy) : [0, GY - 1], ys = [];
    for (var y = yr[0]; y <= yr[1]; y += (oy && oy.step) || 1) ys.push(y);
    ys.sort(function (a, b) { var d = Math.abs(a - y0) - Math.abs(b - y0); return d || b - a; });
    var dxs = [0, 1, -1, 2, -2, 3, -3, 4, -4];
    for (var i = 0; i < dxs.length; i++) {
      var xv = ox ? snapNum(T, ox, x0 + dxs[i]) : x0 + dxs[i];
      if (i && xv === x0) continue;
      for (var j = 0; j < ys.length; j++) {
        T.params[k] = xv; T.params.y = ys[j];
        var g = generate(T, T.params); if (!g.list.length) continue;
        var res = call('canPlaceAll', g.list, T.editing || undefined);
        if (!res || !res.ok) continue;
        if (!attachedTo(base, g.list)) continue;
        T.placed = true; T.armed = false; schedule();
        if (loud) { call('setStatus', META[T.type].label + ' now sits on the body' + (ys[j] !== y0 ? ' at layer ' + ys[j] : '') + '.'); call('sound', 'place'); }
        return true;
      }
    }
    T.params = save;
    if (loud) { call('setStatus', 'No place on the body here holds it: move it over the body and try again.', true); call('sound', 'error'); }
    schedule();
    return false;
  }
  function startEdit(T, g) {
    var e = groups()[g]; if (!e) return false;
    var p = defaults(T);
    var stored = e.params || {};
    Object.keys(stored).forEach(function (k) { if (k !== 'g') p[k] = stored[k]; });
    T.spec.forEach(function (o) { if (o.kind === 'num') p[o.key] = snapNum(T, o, p[o.key]); });
    T.params = p; T.g = g; T.editing = g; T.placed = true; T.armed = false; T.hover = false;
    // was it changed by hand since it was built?
    var now = pieces().filter(function (q) { return q.g === g; });
    var gen = generate(T, p).list;
    T.handChanged = gen.length > 0 && !sameSet(now, gen);
    schedule();
    call('setStatus', 'Changing your ' + META[T.type].label.toLowerCase() + '. Build replaces it in one step; Cancel keeps it.');
    call('sound', 'click');
    return true;
  }
  function newSession(T) {
    T.editing = null; T.placed = false; T.armed = false; T.handChanged = false; T.hover = false;
    T.g = null; T.g = freshG(T.type);
    defaults(T);
  }
  function build(T) {
    if (!T || T.disabled) return false;
    if (!T.placed) { call('setStatus', 'Click in the view to place it first.', true); call('sound', 'error'); return false; }
    check(T);
    if (T.err || !T.list.length) { render(T); call('sound', 'error'); return false; }
    if (T.bad.length) { render(T); call('setStatus', T.reason, true); call('sound', 'error'); return false; }
    if (T.editing && T.handChanged && !T.armed) { T.armed = true; render(T); call('sound', 'click'); return false; }
    var g = T.g;
    if (!T.editing && pieces().some(function (p) { return p.g === g; })) { T.g = g = freshG(T.type); check(T); }
    var list = T.list.map(function (p) { var q = clone(p); q.g = g; return q; });
    var params = clone(T.params); params.g = g;
    var type = T.type, label = (T.editing ? 'Change ' : 'Build ') + META[type].label.toLowerCase(), was = T.editing;
    if (!fn(api, 'edit')) { call('setStatus', 'The editor cannot build shapes yet.', true); return false; }
    call('edit', function (st) {
      var cur = Array.isArray(st.pieces) ? st.pieces : [];
      st.pieces = cur.filter(function (p) { return p.g !== g; }).concat(list);
      if (!st.groups || typeof st.groups !== 'object' || Array.isArray(st.groups)) st.groups = {};
      st.groups[g] = { type: type, params: params };
    }, label);
    call('setPreview', null);
    call('sound', 'place');
    var s2 = call('getStats'), loose = s2 && Array.isArray(s2.loose) ? s2.loose.length : 0;
    call('setStatus', (was ? META[type].label + ' changed' : META[type].label + ' built') + ': ' + plural(list.length, 'piece') + ' in one step. ' +
      (loose ? plural(loose, 'piece is', 'pieces are') + ' loose.' : active === T ? 'Click it with this tool to change it.' : ''), !!loose);
    BF.shapes.lastBuilt = { g: g, type: type, n: list.length };
    newSession(T);
    schedule();
    return true;
  }
  function cancel(T, fromButton) {
    if (!T) return;
    if (!T.placed && !T.editing) {
      if (!fromButton) call('activateTool', 'place');
      return;
    }
    var was = T.editing;
    newSession(T);
    call('setPreview', null);
    call('setStatus', was ? 'Cancelled: your ' + META[T.type].label.toLowerCase() + ' is unchanged.' : 'Cancelled: nothing was added.');
    schedule();
  }

  // ---------------------------------------------------------------- input
  var press = null;
  function safePick(evt) { var h = call('pick', evt); return h && typeof h === 'object' && h.type ? h : null; }
  function onPointerDown(T, evt) {
    if (T.disabled) return false;
    if (evt && evt.button != null && evt.button !== 0 && evt.pointerType !== 'touch') return false;
    var hit = safePick(evt);
    if (!hit && !T.placed) return false;   // empty sky: let the view turn
    var k = xKey(T);
    press = { id: evt.pointerId, x0: evt.clientX, y0: evt.clientY, hit: hit, drag: false, dead: false, touch: evt.pointerType === 'touch',
      startX: num(T.params[k], 0), startPt: T.placed ? call('planePoint', evt, num(T.params.y, 0)) : null };
    return true;
  }
  function onPointerMove(T, evt) {
    if (!press) { hoverHint(T, evt); return; }
    if (press.id != null && evt.pointerId != null && press.id !== evt.pointerId) return;
    var d = Math.hypot(evt.clientX - press.x0, evt.clientY - press.y0);
    if (!press.drag && !press.dead && d > (press.touch ? 10 : 5)) {
      if (T.placed && press.startPt) press.drag = true; else press.dead = true;
    }
    if (press.drag) {
      var pt = call('planePoint', evt, num(T.params.y, 0));
      if (pt && isFinite(pt[0])) {
        var k = xKey(T), o = specOf(T, k), v = press.startX + Math.round(pt[0] - press.startPt[0]);
        v = o ? snapNum(T, o, v) : clamp(v, 0, GX - 1);
        if (v !== T.params[k]) { T.params[k] = v; T.armed = false; schedule(); }
      }
    }
  }
  function onPointerUp(T, evt) {
    var p = press; press = null;
    if (!p) return;
    // a cancelled pointer, or a second finger landing (the editor then ends our gesture), is not a click
    if (evt && (evt.type === 'pointercancel' || evt.type === 'pointerdown' || (p.id != null && evt.pointerId != null && evt.pointerId !== p.id))) return;
    if (p.drag) { call('setStatus', META[T.type].label + ' slid to stud ' + T.params[xKey(T)] + '.'); return; }
    if (p.dead) return;
    click(T, p.hit);
  }
  function click(T, hit) {
    if (!hit) return;
    var ps = pieces(), hp = hit.type === 'piece' && typeof hit.pieceIndex === 'number' ? ps[hit.pieceIndex] : null;
    if (hp && hp.g && groupType(hp.g) === T.type) {
      if (hp.g === T.editing) { call('setStatus', 'This is the ' + META[T.type].label.toLowerCase() + ' you are changing. Click the body to move it, or Build.'); return; }
      startEdit(T, hp.g);
      return;
    }
    placeAt(T, hit);
  }
  var hoverT = 0;
  function hoverHint(T, evt) {
    var now = Date.now(); if (now - hoverT < 80) return; hoverT = now;
    var hit = safePick(evt), ps = pieces();
    var hp = hit && hit.type === 'piece' && typeof hit.pieceIndex === 'number' ? ps[hit.pieceIndex] : null;
    var mine = hp && hp.g && groupType(hp.g) === T.type && hp.g !== T.editing;
    if (!!mine !== !!T.hover) { T.hover = !!mine; render(T); }
  }
  function panelKey(T, e) {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      var t = e.target; if (t && t.tagName === 'BUTTON' && t !== T.el.build) return;   // Enter on a button presses that button
      e.preventDefault(); e.stopPropagation(); build(T);
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation(); cancel(T, false);
    }
  }
  function onKey(T, e) {
    if (!e || T.disabled) return false;
    if (isTyping(e.target)) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    var inPanel = T.panel && e.target && T.panel.contains(e.target);
    if (e.key === 'Enter') { if (inPanel && e.target.tagName === 'BUTTON') return false; build(T); return true; }
    if (e.key === 'Escape') { cancel(T, false); return true; }
    if (inPanel) return false;   // arrows on a focused slider belong to the slider
    if (!T.placed) return false;
    var k = xKey(T);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (e.shiftKey) return false;
      setParam(T, k, num(T.params[k], 0) + (e.key === 'ArrowRight' ? 1 : -1)); return true;
    }
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      if (!specOf(T, 'y')) return false;
      var st = e.shiftKey ? Math.max(1, Math.round(1 / LY)) : 1;
      setParam(T, 'y', num(T.params.y, 0) + (e.key === 'PageUp' ? st : -st)); return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- registration
  function makeTool(type) {
    var T = { type: type, params: {}, spec: null, placed: false, editing: null, list: [], bad: [], stats: null, disabled: '' };
    var gen = C && C[META[type].gen];
    T.axis = axisOf();
    T.spec = specList(type, T.axis);
    if (typeof gen !== 'function') T.disabled = missingMsg(T);
    else if (!T.spec) T.disabled = 'The ' + META[type].label + ' tool needs a newer game core (BF.core.SHAPES.' + type + ' is missing).';
    if (!T.spec) T.spec = [];
    if (!T.disabled) newSession(T);
    buildPanel(T);
    render(T);
    var def = {
      id: type, label: META[type].label, title: META[type].title + (T.disabled ? ' (not available yet)' : ''), icon: svg(type), panel: T.panel,
      onActivate: function () {
        active = T;
        if (T.disabled) { render(T); call('setStatus', T.disabled, true); return; }
        if (T.axis !== axisOf()) setAxis(axisOf());
        newSession(T);
        if (!hasGroup(type)) autoPlace(T, true);
        schedule();
        // opened from its toolbar button: Enter there would press the button again (and close the tool), so the keyboard moves to the panel
        var ae = document.activeElement;
        if (ae && ae.id === 'tool-' + type && T.panel) {
          var first = T.panel.querySelector('.shp-range, .shp-tog, .shp-opt[aria-checked="true"]');
          if (first) setTimeout(function () { try { if (document.activeElement === ae) first.focus({ preventScroll: true }); } catch (e) {} }, 0);
        }
        call('setStatus', META[type].label + ': ' + (T.placed ? 'shape it, click or drag to move it, then Build (Enter).' : META[type].where));
      },
      onDeactivate: function () {
        if (active === T) active = null;
        press = null;
        call('setPreview', null);
        T.placed = false; T.editing = null; T.armed = false;
        if (T.panel) T.panel.classList.remove('hovgrp');
      },
      onPointerDown: function (e) { try { return onPointerDown(T, e); } catch (er) { note(er); return false; } },
      onPointerMove: function (e) { try { onPointerMove(T, e); } catch (er) { note(er); } },
      onPointerUp: function (e) { try { onPointerUp(T, e); } catch (er) { note(er); } },
      onPointerCancel: function () { press = null; },
      onKey: function (e) { try { return onKey(T, e); } catch (er) { note(er); return false; } }
    };
    T.def = def;
    return T;
  }
  function setAxis(a) {
    TYPES.forEach(function (t) {
      var T = tools[t]; if (!T || T.axis === a) return;
      T.axis = a;
      var sp = specList(t, a); if (!sp) return;
      T.spec = sp;
      if (T.disabled) return;
      var keep = T.params || {}, p = defaults(T);
      Object.keys(keep).forEach(function (k) { if (has(p, k) || k === 'c2') p[k] = keep[k]; });
      T.spec.forEach(function (o) { if (o.kind === 'num') p[o.key] = snapNum(T, o, p[o.key]); });
      T.params = p; T.armed = false;
      var focusKey = null, ae = document.activeElement;
      if (T.panel && ae && T.panel.contains(ae)) { var row = ae.closest && ae.closest('.shp-row'); focusKey = row ? row.getAttribute('data-key') : null; }
      buildPanel(T);
      if (focusKey && T.el.rows[focusKey]) { var R = T.el.rows[focusKey], f = R.inp || R.tog || (R.opts && R.opts[0]); if (f) try { f.focus(); } catch (e) {} }
      render(T);
    });
  }
  function onExternalChange() {
    var a = axisOf();
    if (TYPES.some(function (t) { return tools[t] && tools[t].axis !== a; })) {
      setAxis(a);
      if (active && !active.disabled && active.placed) call('setStatus', 'Middle line ' + (a ? 'between two rows' : 'on a stud row') + ': the ' + META[active.type].label.toLowerCase() + ' now centres on it.');
    }
    var T = active; if (!T || T.disabled) return;
    if (T.editing && !pieces().some(function (p) { return p.g === T.editing; })) {
      // undo (or a load) took the group away: what is on screen becomes a new shape
      T.editing = null; T.handChanged = false; T.armed = false; T.g = freshG(T.type);
    }
    schedule();
  }
  var booted = false;
  function boot() {
    if (booted) return;
    if (!BF.ui || !BF.ui.api) return;
    booted = true;
    api = BF.ui.api; C = BF.core || null;
    if (C) { GX = num(C.GX, GX); GY = num(C.GY, GY); GZ = num(C.GZ, GZ); CZ = num(C.CZ, CZ); CELL = num(C.CELL, CELL); LY = num(C.LY, 1) > 0 ? num(C.LY, 1) : 1; }
    if (!fn(api, 'registerTool')) return;
    TYPES.forEach(function (t) {
      var T = makeTool(t); tools[t] = T;
      try { api.registerTool(T.def); } catch (e) { note(e); }
    });
    if (fn(api, 'onChange')) { try { api.onChange(onExternalChange); } catch (e) { note(e); } }
  }
  function start() {
    if (BF.ui && typeof BF.ui.whenReady === 'function') { try { BF.ui.whenReady(boot); } catch (e) { note(e); } return; }
    // builder.js without the tool API (or not loaded yet): look again for a while, then stay quiet
    var tries = 0;
    (function poll() {
      if (BF.ui && typeof BF.ui.whenReady === 'function') { try { BF.ui.whenReady(boot); } catch (e) { note(e); } return; }
      if (BF.ui && BF.ui.api) { boot(); return; }
      if (++tries < 60) setTimeout(poll, 250);
    })();
  }

  // ---------------------------------------------------------------- v7: a small public API for the "Build the simplest plane" guide
  // open a tool (its panel opens and, when the plane has no such part yet, the shape appears already placed)
  function open(type) {
    if (!tools[type] || !api) return null;
    if (call('activeTool') !== type) call('activateTool', type);
    var T = tools[type];
    if (T && active === T && !T.placed && !T.editing && !hasGroup(type)) autoPlace(T, true);
    if (rafId) { (window.cancelAnimationFrame || clearTimeout)(rafId); rafId = 0; }
    refresh();
    return BF.shapes.session(type);
  }
  // the group id of the newest part of this type that still has pieces on the plane, or null
  function groupOf(type) {
    var gs = groups(), ps = pieces(), found = null;
    Object.keys(gs).forEach(function (g) { if (gs[g] && gs[g].type === type && ps.some(function (p) { return p.g === g; })) found = g; });
    return found;
  }
  // "Balance it" without the panel: slide the plane's quick-built wing to where the plane balances, as one undo step.
  // -> { ok, moved, why }
  function balanceWing() {
    var T = tools.wing; if (!T || T.disabled) return { ok: false, moved: false, why: 'tool' };
    var g = groupOf('wing'); if (!g) return { ok: false, moved: false, why: 'nowing' };
    if (active === T && (T.placed || T.editing) && T.editing !== g) return { ok: false, moved: false, why: 'busy' };
    var e = groups()[g], p = defaults(T), stored = e.params || {};
    Object.keys(stored).forEach(function (k) { if (k !== 'g') p[k] = stored[k]; });
    T.spec.forEach(function (o) { if (o.kind === 'num') p[o.key] = snapNum(T, o, p[o.key]); });
    var keep = { params: T.params, g: T.g, editing: T.editing, placed: T.placed, armed: T.armed, handChanged: T.handChanged };
    T.params = p; T.g = g; T.editing = g; T.placed = true; T.armed = false;
    T.handChanged = !sameSet(pieces().filter(function (q) { return q.g === g; }), generate(T, p).list);
    var k = xKey(T), x0 = T.params[k];
    function restore() { T.params = keep.params; T.g = keep.g; T.editing = keep.editing; T.placed = keep.placed; T.armed = keep.armed; T.handChanged = keep.handChanged; if (active === T) schedule(); }
    if (T.handChanged) { restore(); return { ok: false, moved: false, why: 'hand' }; }
    balanceSlide(T);
    if (T.params[k] === x0) { restore(); return { ok: true, moved: false, why: 'already' }; }
    check(T);
    if (T.err || T.bad.length || !T.list.length) { restore(); return { ok: false, moved: false, why: 'room' }; }
    if (T.stats && Array.isArray(T.stats.loose) && T.stats.loose.length) { restore(); return { ok: false, moved: false, why: 'loose' }; }
    var done = build(T);
    if (active === T) schedule();
    return { ok: !!done, moved: !!done, why: done ? '' : 'build' };
  }

  BF.shapes = {
    open: open,
    groupOf: groupOf,
    balanceWing: balanceWing,
    buildButton: function () { return active && active.el ? active.el.build : null; },
    panel: function (type) { var T = tools[type || (active && active.type)]; return T ? T.panel : null; },
    TYPES: TYPES,
    tools: tools,
    active: function () { return active ? active.type : null; },
    session: function (type) {
      var T = tools[type || (active && active.type)]; if (!T) return null;
      return { type: T.type, axis: T.axis, g: T.g, editing: T.editing, placed: T.placed, params: clone(T.params), n: T.list.length, bad: T.bad.slice(), reason: T.reason,
        attached: T.attached, handChanged: !!T.handChanged, armed: !!T.armed, disabled: T.disabled, err: T.err };
    },
    set: function (key, v) { if (active) setParam(active, key, v); },
    build: function () { return active ? build(active) : false; },
    cancel: function () { if (active) cancel(active, true); },
    putOnBody: function () { return active ? putOnBody(active, true) : false; },
    edit: function (g) { var t = groupType(g); return t && tools[t] && active === tools[t] ? startEdit(tools[t], g) : false; },
    refreshNow: function () { if (rafId) { (window.cancelAnimationFrame || clearTimeout)(rafId); rafId = 0; } refresh(); },
    _dbg: dbg,
    _boot: boot
  };
  start();
})();
