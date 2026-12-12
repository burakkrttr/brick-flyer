/* Brick Flyer 3D - render.js (Agent B)
   BF.render: toy-brick meshes for every kind (three.js r128, global THREE), palette icons, the build plate and the light rig.
   Units: 1 unit = 1 cell. Axes: +X nose, +Y up, +Z right wing. A piece occupies [x,x+sx]x[y,y+sy]x[z,z+sz].
   Static parts of a plane are merged into one BufferGeometry per material; studs are one InstancedMesh;
   moving parts (propellers, flames, control plates, wheels, balloon) are small separate meshes with shared geometry. */
window.BF = window.BF || {};
(function () {
  'use strict';

  var PI = Math.PI;
  var G = 0.025;          // gap between neighbouring pieces (shows the seams)
  var STUD_R = 0.3, STUD_H = 0.17;
  var PLATE_T = 0.32;     // plate thickness (cells) when the core has no layers yet (old core: plates drawn thin inside a full cell)
  var FIN_T = 0.28;       // fin / rudder thickness

  /* ---------- layered heights: one layer = LY cells (v5). Old core without LY: heights in whole cells. ---------- */
  function LYv() { var l = BF.core && BF.core.LY; return (typeof l === 'number' && l > 0 && l <= 1) ? l : 1; }
  // thickness of one plate layer in cells
  function layerT() { var l = LYv(); return l < 1 ? l : PLATE_T; }

  /* ---------- graphics quality ---------- */
  // auto steps between these levels; 'high' = 0, 'low' = 2
  var QLEVELS = [
    { pixelRatio: 1.5, shadows: true, particles: 1, far: 2600 },
    { pixelRatio: 1.25, shadows: true, particles: 0.7, far: 2000 },
    { pixelRatio: 1, shadows: false, particles: 0.45, far: 1500 },
    { pixelRatio: 0.8, shadows: false, particles: 0.3, far: 1100 }
  ];
  var qMode = 'auto', qLevel = 1;
  function setQuality(q) {
    q = q === 'low' || q === 'high' ? q : 'auto';
    qMode = q;
    if (q === 'high') qLevel = 0; else if (q === 'low') qLevel = 2; else if (qLevel > 1) qLevel = 1;
  }
  function quality() {
    var L = QLEVELS[qLevel], dpr = 1;
    try { dpr = window.devicePixelRatio || 1; } catch (e) {}
    return { pixelRatio: Math.min(L.pixelRatio, dpr), shadows: L.shadows, particles: L.particles, far: L.far, mode: qMode, level: qLevel };
  }
  // flight.js in 'auto': step the level (0 best .. 3 lightest); ignored in 'low' / 'high'
  function autoLevel(n) {
    if (qMode !== 'auto') return qLevel;
    qLevel = Math.max(0, Math.min(QLEVELS.length - 1, n | 0));
    return qLevel;
  }

  /* ---------- colours ---------- */
  var FALLBACK = ['#d9291c', '#f27d1b', '#f7c614', '#9bd12f', '#2f9e4d', '#1aa59a', '#1c6fd0', '#1d2f6b', '#7b3fb5', '#f07aa8',
    '#f4f6f8', '#b9c1cc', '#59616e', '#1b1e24'];
  function colorHex(c) {
    var cols = BF.core && BF.core.COLORS;
    var e = cols && cols[c | 0];
    return (e && e.hex) || FALLBACK[(c | 0) % FALLBACK.length] || '#d9291c';
  }
  var colCache = {};
  function col(hex) {
    var c = colCache[hex];
    if (!c) { c = new THREE.Color(hex); colCache[hex] = c; }
    return c;
  }
  function lighten(hex, k) { var c = new THREE.Color(hex); c.lerp(new THREE.Color(1, 1, 1), k); return '#' + c.getHexString(); }
  var FIX = {
    metal: '#9aa5b4', metalBand: '#5f6977', glass: '#a6d9fb', wood: '#d9a066', band: '#7a3a1c', red: '#d9291c', white: '#f1f4f8',
    dark: '#2d323b', steel: '#b8c0cb', yellow: '#f7c614', tyre: '#22252b', hub: '#dfe4ea', orange: '#ef6a25', pink: '#ee4a7c',
    blade: '#33383f', blue: '#1c6fd0', grey: '#8a94a2', green: '#3cc45a'
  };

  /* ---------- materials (shared) ---------- */
  var MAT = null;
  function mats() {
    if (MAT) return MAT;
    MAT = {
      plastic: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 70, specular: 0x3a3a3a }),
      matte: new THREE.MeshLambertMaterial({ vertexColors: true }),
      metal: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 110, specular: 0x9a9a9a }),
      glass: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 120, specular: 0xffffff, transparent: true, opacity: 0.48, depthWrite: false }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
      stud: new THREE.MeshPhongMaterial({ shininess: 70, specular: 0x3a3a3a }),
      disc: new THREE.MeshBasicMaterial({ color: 0x9aa3ad, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
      ghost: new THREE.MeshPhongMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, shininess: 60 }),
      ghostStud: new THREE.MeshPhongMaterial({ transparent: true, opacity: 0.55, depthWrite: false }),
      bad: new THREE.MeshBasicMaterial({ color: 0xe0281a, transparent: true, opacity: 0.5, depthWrite: false }),
      lamp: new THREE.MeshBasicMaterial({ vertexColors: true }),
      halo: new THREE.PointsMaterial({ map: haloTex(), color: 0xffd98a, size: 1, sizeAttenuation: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false })
    };
    return MAT;
  }

  function haloTex() {
    var cv = document.createElement('canvas'); cv.width = cv.height = 64;
    var g = cv.getContext('2d'), rg = g.createRadialGradient(32, 32, 1, 32, 32, 31);
    rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.18, 'rgba(255,240,200,.85)'); rg.addColorStop(0.5, 'rgba(255,200,120,.25)'); rg.addColorStop(1, 'rgba(255,180,80,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  }

  /* ---------- occupancy (BF.core.pieceCells is the source of truth; fallback mirrors the v4 rules) ---------- */
  // corner-relative coordinates: a runs along x away from the footprint corner r, b along z (r: 0=(min x,min z) 1=(min x,max z) 2=(max x,max z) 3=(max x,min z))
  function cornerXZ(r, sx, sz, a, b) { return [(r === 2 || r === 3) ? sx - a : a, (r === 1 || r === 2) ? sz - b : b]; }
  function fallbackCells(p) {
    var out = [], sx = p.sx || 1, sy = p.sy || 1, sz = p.sz || 1, r = ((p.r | 0) % 4 + 4) % 4, i, j, k;
    for (k = 0; k < sz; k++) for (j = 0; j < sy; j++) for (i = 0; i < sx; i++) {
      var ok = true;
      if (p.k === 'wedge' || p.k === 'corner') {
        var a = (r === 2 || r === 3) ? sx - i - 0.5 : i + 0.5, b = (r === 1 || r === 2) ? sz - k - 0.5 : k + 0.5;
        ok = (a < 1 && b < 1) || (p.k === 'wedge' ? a / sx + b / sz <= 1 + 1e-9 : (a / sx) * (a / sx) + (b / sz) * (b / sz) <= 1 + 1e-9);
      } else if (p.k === 'arch') {
        var along = r % 2 ? k : i, len = r % 2 ? sz : sx;
        ok = j === sy - 1 || along === 0 || along === len - 1;
      } else if (p.k === 'brace') {
        var lowZ = (r & 1) ? sz - 1 : 0;
        ok = (j === 0 && k === lowZ) || (j === sy - 1 && k === sz - 1 - lowZ);
      }
      if (ok) out.push({ x: p.x + i, y: p.y + j, z: p.z + k });
    }
    return out;
  }
  function cellsOf(p) {
    var c = null, core = BF.core;
    if (core && core.pieceCells && core.KINDS && core.KINDS[p.k]) { try { c = core.pieceCells(p); } catch (e) { c = null; } }
    return c && c.length ? c : fallbackCells(p);
  }

  /* ---------- geometry helpers ---------- */
  var geoCache = {};
  function cached(key, fn) { var g = geoCache[key]; if (!g) { g = fn(); geoCache[key] = g; } return g; }

  // Non-indexed BufferGeometry from a flat list of triangles (each tri: 3 [x,y,z]); flat normals, oriented away from `centre`.
  function triGeo(tris, centre) {
    var pos = new Float32Array(tris.length * 9), nor = new Float32Array(tris.length * 9);
    var a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
    for (var i = 0; i < tris.length; i++) {
      var t = tris[i];
      a.fromArray(t[0]); b.fromArray(t[1]); c.fromArray(t[2]);
      n.subVectors(c, b).cross(m.subVectors(a, b));
      if (centre) {
        m.copy(a).add(b).add(c).multiplyScalar(1 / 3).sub(centre);
        if (n.dot(m) < 0) { var tmp = b.clone(); b.copy(c); c.copy(tmp); n.negate(); }
      }
      n.normalize();
      a.toArray(pos, i * 9); b.toArray(pos, i * 9 + 3); c.toArray(pos, i * 9 + 6);
      for (var k = 0; k < 3; k++) n.toArray(nor, i * 9 + k * 3);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    return g;
  }

  // Chamfered box in [0,w]x[0,h]x[0,d], bevel b. 26 faces, flat shaded: the bevels catch light and outline every brick.
  function chamferBox(w, h, d, b) {
    b = Math.min(b, w * 0.3, h * 0.3, d * 0.3);
    var key = 'cb' + w.toFixed(3) + ',' + h.toFixed(3) + ',' + d.toFixed(3) + ',' + b.toFixed(3);
    return cached(key, function () {
      var hs = [w / 2, h / 2, d / 2];
      function P(s, ax) { // s = signs [sx,sy,sz]; ax = which face the point belongs to
        var p = [0, 0, 0];
        for (var i = 0; i < 3; i++) p[i] = hs[i] + s[i] * (i === ax ? hs[i] : hs[i] - b);
        return p;
      }
      var tris = [], ax, sa, i, j;
      for (ax = 0; ax < 3; ax++) for (sa = -1; sa <= 1; sa += 2) {
        var o1 = (ax + 1) % 3, o2 = (ax + 2) % 3, q = [];
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (pr) { var s = [0, 0, 0]; s[ax] = sa; s[o1] = pr[0]; s[o2] = pr[1]; q.push(P(s, ax)); });
        tris.push([q[0], q[1], q[2]], [q[0], q[2], q[3]]);
      }
      for (i = 0; i < 3; i++) for (j = i + 1; j < 3; j++) {
        var c = 3 - i - j;
        for (var si = -1; si <= 1; si += 2) for (var sj = -1; sj <= 1; sj += 2) {
          var s0 = [0, 0, 0], s1 = [0, 0, 0]; s0[i] = s1[i] = si; s0[j] = s1[j] = sj; s0[c] = -1; s1[c] = 1;
          var A = P(s0, i), B = P(s1, i), C = P(s1, j), D = P(s0, j);
          tris.push([A, B, C], [A, C, D]);
        }
      }
      for (var x = -1; x <= 1; x += 2) for (var y = -1; y <= 1; y += 2) for (var z = -1; z <= 1; z += 2) {
        var s = [x, y, z]; tris.push([P(s, 0), P(s, 1), P(s, 2)]);
      }
      return triGeo(tris, new THREE.Vector3(hs[0], hs[1], hs[2]));
    });
  }

  // Convex prism: polygon in the X-Y plane (convex, any winding) extruded from z0 to z1.
  function prism(poly, z0, z1) {
    var tris = [], n = poly.length, i, cx = 0, cy = 0;
    for (i = 0; i < n; i++) { cx += poly[i][0] / n; cy += poly[i][1] / n; }
    for (i = 1; i < n - 1; i++) {
      tris.push([[poly[0][0], poly[0][1], z0], [poly[i][0], poly[i][1], z0], [poly[i + 1][0], poly[i + 1][1], z0]]);
      tris.push([[poly[0][0], poly[0][1], z1], [poly[i][0], poly[i][1], z1], [poly[i + 1][0], poly[i + 1][1], z1]]);
    }
    for (i = 0; i < n; i++) {
      var a = poly[i], b = poly[(i + 1) % n];
      tris.push([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1]], [[a[0], a[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]]);
    }
    return triGeo(tris, new THREE.Vector3(cx, cy, (z0 + z1) / 2));
  }

  // Convex polygon in the X-Z plane ([x,z] list), extruded from y0 to y1, with a chamfer of size b around the top edge.
  function inset(poly, b) {
    var n = poly.length, cx = 0, cz = 0, out = [], i;
    for (i = 0; i < n; i++) { cx += poly[i][0] / n; cz += poly[i][1] / n; }
    function nrm(a, c) { // inward unit normal of edge a->c
      var dx = c[0] - a[0], dz = c[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
      if (nx * (cx - a[0]) + nz * (cz - a[1]) < 0) { nx = -nx; nz = -nz; }
      return [nx, nz];
    }
    for (i = 0; i < n; i++) {
      var pv = poly[(i + n - 1) % n], pc = poly[i], pn = poly[(i + 1) % n];
      var n1 = nrm(pv, pc), n2 = nrm(pc, pn), d = 1 + n1[0] * n2[0] + n1[1] * n2[1];
      var k = d > 0.15 ? b / d : b / 0.15;
      out.push([pc[0] + (n1[0] + n2[0]) * k, pc[1] + (n1[1] + n2[1]) * k]);
    }
    return out;
  }
  function prismY(poly, y0, y1, b) {
    var tris = [], n = poly.length, i, cx = 0, cz = 0;
    for (i = 0; i < n; i++) { cx += poly[i][0] / n; cz += poly[i][1] / n; }
    b = Math.min(b || 0, (y1 - y0) * 0.4);
    var top = b > 0 ? inset(poly, b) : poly, ym = y1 - b;
    for (i = 1; i < n - 1; i++) {
      tris.push([[poly[0][0], y0, poly[0][1]], [poly[i][0], y0, poly[i][1]], [poly[i + 1][0], y0, poly[i + 1][1]]]);
      tris.push([[top[0][0], y1, top[0][1]], [top[i][0], y1, top[i][1]], [top[i + 1][0], y1, top[i + 1][1]]]);
    }
    for (i = 0; i < n; i++) {
      var a = poly[i], c = poly[(i + 1) % n], ta = top[i], tc = top[(i + 1) % n];
      tris.push([[a[0], y0, a[1]], [c[0], y0, c[1]], [c[0], ym, c[1]]], [[a[0], y0, a[1]], [c[0], ym, c[1]], [a[0], ym, a[1]]]);
      if (b > 0) tris.push([[a[0], ym, a[1]], [c[0], ym, c[1]], [tc[0], y1, tc[1]]], [[a[0], ym, a[1]], [tc[0], y1, tc[1]], [ta[0], y1, ta[1]]]);
    }
    return triGeo(tris, new THREE.Vector3(cx, (y0 + y1) / 2, cz));
  }

  // Curved slope: full height H at the back (x=0), a convex quarter-ellipse top falling to a small lip at the front (x=L). Smooth top.
  function curveGeo(L, H, W) {
    return cached('curve' + L + ',' + H + ',' + W, function () {
      var N = 14, x0 = G, x1 = L - G, z0 = G, z1 = W - G, y0 = 0.004, lip = Math.min(0.1, H * 0.1), yt = H - 0.004, prof = [], i;
      for (i = 0; i <= N; i++) { var t = i / N, a = t * PI / 2; prof.push([x0 + (x1 - x0) * Math.sin(a), lip + (yt - lip) * Math.cos(a), a]); }
      var pos = [], nor = [];
      function tri(A, B, C, n0, n1, n2) { pos.push.apply(pos, A.concat(B, C)); nor.push.apply(nor, n0.concat(n1, n2)); }
      function quad(A, B, C, D, n) { tri(A, B, C, n, n, n); tri(A, C, D, n, n, n); }
      // smooth top: normal of the ellipse (x-x0)^2/ax^2 + (y-lip)^2/ay^2 = 1
      var ax = x1 - x0, ay = yt - lip;
      function tn(a) { var nx = Math.sin(a) / ax, ny = Math.cos(a) / ay, l = Math.hypot(nx, ny); return [nx / l, ny / l, 0]; }
      for (i = 0; i < N; i++) {
        var p = prof[i], q = prof[i + 1], np = tn(p[2]), nq = tn(q[2]);
        tri([p[0], p[1], z0], [p[0], p[1], z1], [q[0], q[1], z1], np, np, nq);
        tri([p[0], p[1], z0], [q[0], q[1], z1], [q[0], q[1], z0], np, nq, nq);
        // side caps (fan from the bottom back corner)
        tri([x0, y0, z0], [q[0], q[1], z0], [p[0], p[1], z0], [0, 0, -1], [0, 0, -1], [0, 0, -1]);
        tri([x0, y0, z1], [p[0], p[1], z1], [q[0], q[1], z1], [0, 0, 1], [0, 0, 1], [0, 0, 1]);
      }
      tri([x0, y0, z0], [x1, y0, z0], [x1, lip, z0], [0, 0, -1], [0, 0, -1], [0, 0, -1]);
      tri([x0, y0, z1], [x1, lip, z1], [x1, y0, z1], [0, 0, 1], [0, 0, 1], [0, 0, 1]);
      quad([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [0, -1, 0]);            // bottom
      quad([x0, y0, z0], [x0, yt, z0], [x0, yt, z1], [x0, y0, z1], [-1, 0, 0]);            // back
      quad([x1, y0, z0], [x1, y0, z1], [x1, lip, z1], [x1, lip, z0], [1, 0, 0]);           // front lip
      fixWinding(pos, nor);
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      return g;
    });
  }
  // make every triangle's winding agree with its stored normals (front faces outward)
  function fixWinding(pos, nor) {
    for (var i = 0; i < pos.length; i += 9) {
      var ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
      var vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
      var cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      var nx = nor[i] + nor[i + 3] + nor[i + 6], ny = nor[i + 1] + nor[i + 4] + nor[i + 7], nz = nor[i + 2] + nor[i + 5] + nor[i + 8];
      if (cx * nx + cy * ny + cz * nz < 0) for (var k = 0; k < 3; k++) {
        var t = pos[i + 3 + k]; pos[i + 3 + k] = pos[i + 6 + k]; pos[i + 6 + k] = t;
        t = nor[i + 3 + k]; nor[i + 3 + k] = nor[i + 6 + k]; nor[i + 6 + k] = t;
      }
    }
  }

  function nonIdx(g) { var n = g.index ? g.toNonIndexed() : g; if (!n.getAttribute('normal')) n.computeVertexNormals(); return n; }
  // Unit primitives (cached), all centred at origin.
  function cylY(seg) { return cached('cyl' + seg, function () { return nonIdx(new THREE.CylinderGeometry(1, 1, 1, seg, 1, false)); }); }
  function coneY(seg, open) { return cached('cone' + seg + (open ? 'o' : ''), function () { return nonIdx(new THREE.CylinderGeometry(0, 1, 1, seg, 1, !!open)); }); }
  function frustY(seg, k) { return cached('fr' + seg + '_' + k, function () { return nonIdx(new THREE.CylinderGeometry(k, 1, 1, seg, 1, false)); }); }
  function tubeY(seg, k) { return cached('tube' + seg + '_' + k, function () { var g = nonIdx(new THREE.CylinderGeometry(k, 1, 1, seg, 1, true)); var g2 = g.clone(), n = g2.getAttribute('normal'), p = g2.getAttribute('position'); for (var i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i)); for (i = 0; i < p.count; i += 3) { var x = p.getX(i + 1), y = p.getY(i + 1), z = p.getZ(i + 1); p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)); p.setXYZ(i + 2, x, y, z); var nx = n.getX(i + 1), ny = n.getY(i + 1), nz = n.getZ(i + 1); n.setXYZ(i + 1, n.getX(i + 2), n.getY(i + 2), n.getZ(i + 2)); n.setXYZ(i + 2, nx, ny, nz); } return mergeGeos([g, g2]); }); }
  function sphere(ws, hs) { return cached('sph' + ws + '_' + hs, function () { return nonIdx(new THREE.SphereGeometry(1, ws, hs)); }); }
  function torus(tube, rs, ts) { return cached('tor' + tube + '_' + rs + '_' + ts, function () { return nonIdx(new THREE.TorusGeometry(1, tube, rs, ts)); }); }
  function disc(seg) { return cached('disc' + seg, function () { return nonIdx(new THREE.CircleGeometry(1, seg)); }); }

  // Rounded nose: square-ish back face at x=0 morphing into a dome / cone at x=L. Smooth shaded.
  function roundGeo(L, H, W) {
    var key = 'rnd' + L + ',' + H + ',' + W;
    return cached(key, function () {
      var NS = 20, NR = 9, verts = [], idx = [], a = H / 2 - G, b = W / 2 - G, r, i;
      var xs = [], ss = [], es = [];
      for (r = 0; r <= NR; r++) {
        var t = r / NR;
        if (r === 0) { xs.push(G); ss.push(1); es.push(0.28); continue; }
        var u = (r - 1) / (NR - 1);                       // 0..1 over the dome
        xs.push(G + 0.12 + (L - 0.12 - 2 * G) * u);
        ss.push(Math.max(0.0, Math.pow(1 - u * u, 0.55)));
        es.push(0.28 + 0.72 * Math.min(1, u * 1.6));
        void t;
      }
      for (r = 0; r <= NR; r++) {
        for (i = 0; i < NS; i++) {
          var th = i / NS * PI * 2, s = Math.sin(th), c = Math.cos(th), e = es[r];
          var yy = Math.sign(s) * Math.pow(Math.abs(s), e) * a * ss[r], zz = Math.sign(c) * Math.pow(Math.abs(c), e) * b * ss[r];
          verts.push(xs[r], H / 2 + yy, W / 2 + zz);
        }
      }
      for (r = 0; r < NR; r++) for (i = 0; i < NS; i++) {
        var A = r * NS + i, B = r * NS + (i + 1) % NS, C = (r + 1) * NS + (i + 1) % NS, D = (r + 1) * NS + i;
        idx.push(A, D, C, A, C, B);
      }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      g = g.toNonIndexed();
      // flip winding check: ensure normals point outward (first triangle)
      var p = g.getAttribute('position'), n = g.getAttribute('normal');
      var cx = p.getX(0) - L / 2, cy = p.getY(0) - H / 2, cz = p.getZ(0) - W / 2;
      if (n.getX(0) * cx + n.getY(0) * cy + n.getZ(0) * cz < 0) {
        for (i = 0; i < p.count; i += 3) {
          var tx = p.getX(i + 1), ty = p.getY(i + 1), tz = p.getZ(i + 1);
          p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)); p.setXYZ(i + 2, tx, ty, tz);
        }
        for (i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
        var nn = n.array; for (i = 0; i < nn.length; i += 9) { for (var k = 0; k < 3; k++) { var tmp = nn[i + 3 + k]; nn[i + 3 + k] = nn[i + 6 + k]; nn[i + 6 + k] = tmp; } }
      }
      // back cap (flat, facing -X)
      var ring = [];
      for (i = 0; i < NS; i++) ring.push([verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]]);
      var tris = [];
      for (i = 1; i < NS - 1; i++) tris.push([ring[0], ring[i], ring[i + 1]]);
      var cap = triGeo(tris, new THREE.Vector3(L, H / 2, W / 2));
      return mergeGeos([g, cap]);
    });
  }

  // lofted cone along +x: a short full collar, then a straight taper to a point; radii clamped per cell column by lim[[ry,rz]]
  function coneGeo(L, H, W, cl, lim) {
    var key = 'cone' + L + ',' + H.toFixed(3) + ',' + W + ',' + lim.map(function (l) { return l[0].toFixed(3) + '/' + l[1].toFixed(3); }).join(';');
    return cached(key, function () {
      var NS = 20, ry0 = H / 2 - G, rz0 = W / 2 - G, x0 = G, x1 = L - G, xc = x0 + cl + 0.05, xs = [x0, x0 + cl, xc], i, k;
      var NX = Math.max(8, Math.round(L * 6));
      for (i = 1; i <= NX; i++) xs.push(xc + (x1 - xc) * i / NX);
      // add both sides of every column boundary so clamps step cleanly
      for (k = 1; k < lim.length; k++) if (k - 0.3 > xc && k < x1) { xs.push(k - 0.3, k); }
      xs.sort(function (a, b) { return a - b; });
      function rad(x) {
        var f = x <= x0 + cl + 1e-6 ? 1 : 0.95 * Math.max(0, (x1 - x) / (x1 - xc));
        var ci = Math.max(0, Math.min(lim.length - 1, Math.floor(x))), l = lim[ci], nx = lim[ci + 1];
        // ease into a narrower next column over the last 0.3 cell (stays inside this column's cells)
        if (nx && x > ci + 0.7) { var t = (x - ci - 0.7) / 0.3; l = [Math.min(l[0], l[0] + (nx[0] - l[0]) * t), Math.min(l[1], l[1] + (nx[1] - l[1]) * t)]; }
        return [Math.min(ry0 * f, l[0]), Math.min(rz0 * f, l[1])];
      }
      var verts = [], idx = [];
      xs.forEach(function (x) {
        var rr = rad(x);
        for (var s = 0; s < NS; s++) { var a = s / NS * PI * 2; verts.push(x, H / 2 + Math.sin(a) * rr[0], W / 2 + Math.cos(a) * rr[1]); }
      });
      for (i = 0; i < xs.length - 1; i++) for (k = 0; k < NS; k++) {
        var A = i * NS + k, B = i * NS + (k + 1) % NS, C = (i + 1) * NS + (k + 1) % NS, D = (i + 1) * NS + k;
        idx.push(A, C, B, A, D, C);   // outward winding
      }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      g = g.toNonIndexed();
      var p = g.getAttribute('position'), n = g.getAttribute('normal'), pos = Array.prototype.slice.call(p.array), nor = Array.prototype.slice.call(n.array);
      // the collar is a cylinder: flat sides along x, so straighten its normals
      for (i = 0; i < pos.length; i += 3) if (pos[i] <= xc + 1e-6) { var dy = pos[i + 1] - H / 2, dz = pos[i + 2] - W / 2, l2 = Math.hypot(dy, dz) || 1; nor[i] = 0; nor[i + 1] = dy / l2; nor[i + 2] = dz / l2; }
      fixWinding(pos, nor);
      var r0 = rad(x0), tris = [], ring = [];
      for (k = 0; k < NS; k++) { var a2 = k / NS * PI * 2; ring.push([x0, H / 2 + Math.sin(a2) * r0[0], W / 2 + Math.cos(a2) * r0[1]]); }
      for (k = 1; k < NS - 1; k++) tris.push([ring[0], ring[k], ring[k + 1]]);
      var cap = triGeo(tris, new THREE.Vector3(L, H / 2, W / 2));
      var body = new THREE.BufferGeometry();
      body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      body.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      return mergeGeos([body, cap]);
    });
  }

  function mergeGeos(list) {
    var n = 0, i;
    for (i = 0; i < list.length; i++) n += list[i].getAttribute('position').count;
    var pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), o = 0;
    for (i = 0; i < list.length; i++) {
      pos.set(list[i].getAttribute('position').array, o); nor.set(list[i].getAttribute('normal').array, o);
      o += list[i].getAttribute('position').count * 3;
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    return g;
  }

  // Helix tube for the spring
  function helixGeo() {
    return cached('helix', function () {
      var pts = [];
      for (var i = 0; i <= 90; i++) { var t = i / 90, a = t * PI * 2 * 4.5; pts.push(new THREE.Vector3(Math.cos(a) * 0.3, t, Math.sin(a) * 0.3)); }
      var Curve = function () { return new THREE.CatmullRomCurve3(pts); };
      return nonIdx(new THREE.TubeGeometry(new Curve(), 90, 0.055, 6, false));
    });
  }

  /* ---------- matrices ---------- */
  var _e = new THREE.Euler(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
  function M(tx, ty, tz, sx, sy, sz, rx, ry, rz) {
    _e.set(rx || 0, ry || 0, rz || 0);
    _q.setFromEuler(_e);
    return new THREE.Matrix4().compose(_v.set(tx, ty, tz), _q, _s.set(sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz));
  }
  var RZ90 = -PI / 2;  // rotate a Y-axis primitive onto +X

  /* ---------- part lists per kind ----------
     A piece is built in its local r=0 frame: box [0,L]x[0,H]x[0,W] with +x the piece's direction.
     parts: {g: geometry, m: Matrix4, c: hex, mat: 'plastic'|'matte'|'metal'|'glass'}
     studs: [x, y, z] local centres of stud bases (upright after orientation)
     dyn:   [{type, at:[x,y,z] pivot, parts:[...] relative to the pivot, ...}] */
  function box(x0, y0, z0, x1, y1, z1, b, c, mat) {
    return { g: chamferBox(x1 - x0, y1 - y0, z1 - z0, b), m: M(x0, y0, z0), c: c, mat: mat || 'plastic' };
  }
  function part(g, m, c, mat) { return { g: g, m: m, c: c, mat: mat || 'plastic' }; }
  function topStuds(L, W, y) { var s = []; for (var i = 0; i < L; i++) for (var k = 0; k < W; k++) s.push([i + 0.5, y, k + 0.5]); return s; }
  function studSeg() { return qLevel >= 2 ? 10 : 14; }
  function studParts(list, c) { // studs merged into a moving part
    return list.map(function (s) { return part(cylY(14), M(s[0], s[1] + STUD_H / 2, s[2], STUD_R, STUD_H, STUD_R), c); });
  }

  function propDyn(at, R, blades, bladeHex, tipHex, hubHex, hubR, back) {
    var parts = [];
    for (var i = 0; i < blades; i++) {
      var a = i / blades * PI * 2;
      // blade: thin twisted box along local +y, rotated about x
      parts.push(part(chamferBox(0.08, R * 0.82, 0.22, 0.03), new THREE.Matrix4().makeRotationX(a).multiply(M(-0.04, R * 0.1, -0.11, 1, 1, 1, 0, 0.35, 0)), bladeHex));
      parts.push(part(chamferBox(0.09, R * 0.14, 0.23, 0.03), new THREE.Matrix4().makeRotationX(a).multiply(M(-0.045, R * 0.88, -0.115, 1, 1, 1, 0, 0.35, 0)), tipHex));
    }
    // spinner: points forward, or backward on a pusher
    if (back) parts.push(part(coneY(16), M(-0.1 - hubR * 0.6, 0, 0, hubR, hubR * 1.4, hubR, 0, 0, -RZ90), hubHex));
    else parts.push(part(coneY(16), M(0.1 + hubR * 0.6, 0, 0, hubR, hubR * 1.4, hubR, 0, 0, RZ90), hubHex));
    return { type: 'prop', at: at, parts: parts, R: R };
  }
  function flameDyn(at, len, rad) {
    // two nested cones pointing -X (glow material, vertex coloured)
    return {
      type: 'flame', at: at, len: len, parts: [
        part(coneY(14, true), M(-len / 2, 0, 0, rad, len, rad, 0, 0, -RZ90), '#ff7a1a', 'glow'),
        part(coneY(12, true), M(-len * 0.3, 0, 0, rad * 0.55, len * 0.6, rad * 0.55, 0, 0, -RZ90), '#fff1a8', 'glow')
      ]
    };
  }

  var K = {};
  K.brick = function (L, H, W, hex) {
    return { parts: [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.06, hex)], studs: topStuds(L, W, H - 0.004), studHex: hex };
  };
  K.foam = function (L, H, W, hex) {
    var lt = lighten(hex, 0.45), parts = [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.16, lt, 'matte')];
    // a few pores
    var dk = lighten(hex, 0.15);
    if (qLevel < 2) for (var i = 0; i < L; i++) for (var k = 0; k < W; k++) {
      parts.push(part(sphere(6, 4), M(i + 0.35, H - 0.004, k + 0.4, 0.07, 0.025, 0.07), dk, 'matte'));
      parts.push(part(sphere(6, 4), M(i + 0.68, H - 0.004, k + 0.7, 0.05, 0.02, 0.05), dk, 'matte'));
    }
    return { parts: parts, studs: [] };
  };
  K.metal = function (L, H, W) {
    return {
      parts: [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.05, FIX.metal, 'metal'),
        box(G - 0.012, H * 0.36, G - 0.012, L - G + 0.012, H * 0.56, W - G + 0.012, 0.02, FIX.metalBand, 'metal')],
      studs: topStuds(L, W, H - 0.004), studHex: FIX.metal
    };
  };
  K.glass = function (L, H, W) {
    return {
      parts: [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.09, FIX.glass, 'glass'),
        box(G + 0.12, H - 0.03, G + 0.15, Math.min(L - G - 0.12, G + 0.45), H - 0.004, Math.min(W - G - 0.1, G + 0.28), 0.01, '#ffffff', 'glass')],
      studs: []
    };
  };
  K.slope = function (L, H, W, hex, u) {
    var lip = Math.min(0.1, H * 0.1);
    var poly = [[G, 0.004], [L - G, 0.004], [L - G, lip], [G, H - 0.004]];
    var parts = [part(prism(poly, G, W - G), new THREE.Matrix4(), hex)];
    // a darker groove line at the top edge
    return { parts: parts, studs: u ? topStuds(L, W, 0.004) : [], studHex: hex };
  };
  K.round = function (L, H, W, hex) {
    return { parts: [part(roundGeo(L, H, W), new THREE.Matrix4(), hex)], studs: [] };
  };
  // thin kinds: one layer thick each. A legacy thick plate (sy = 3) reads as a stack of plates.
  function layers(ctx) { return Math.max(1, ctx.sy | 0); }
  K.plate = function (L, H, W, hex, u, ctx) {
    var n = layers(ctx), t = layerT(), parts = [];
    for (var j = 0; j < n; j++) parts.push(box(G, j * t + 0.004, G, L - G, (j + 1) * t - 0.004, W - G, 0.05, hex));
    return { parts: parts, studs: topStuds(L, W, n * t - 0.004), studHex: hex };
  };
  K.fin = function (L, H, W, hex) {
    var z0 = W / 2 - FIN_T / 2, z1 = W / 2 + FIN_T / 2;
    // swept leading edge on the top cell when the fin is more than one cell long
    var parts = [];
    if (L >= 2 && H >= 2) {
      parts.push(part(prism([[G, 0.004], [L - G, 0.004], [L - G, H - 1], [L - 0.9, H - 0.004], [G, H - 0.004]], z0, z1), new THREE.Matrix4(), hex));
    } else parts.push(box(G, 0.004, z0, L - G, H - 0.004, z1, 0.05, hex));
    return { parts: parts, studs: [] };
  };
  K.ctrl = function (L, H, W, hex, u, ctx) {
    // hinge at the front edge (x = L); the flap trails toward -x
    var T = layers(ctx) * layerT(), h2 = T / 2 - 0.004, hr = Math.min(0.07, T * 0.3);
    var flap = [box(-L + G, -h2, G - W / 2, -0.06, h2, W / 2 - G, 0.05, hex)].concat(
      studParts(topStuds(L, W, h2).map(function (s) { return [s[0] - L, s[1], s[2] - W / 2]; }), hex));
    // stripe near the trailing edge marks it as a moving surface
    flap.push(box(-L + G - 0.005, -h2 - 0.005, G - W / 2 + 0.06, -L + G + 0.14, h2 + 0.005, W / 2 - G - 0.06, 0.02, '#f4f6f8'));
    var hinge = [part(cylY(10), M(L - 0.04, T / 2, W / 2, hr, W - 0.1, hr, PI / 2, 0, 0), FIX.dark)];
    return { parts: hinge, studs: [], dyn: [{ type: 'ctrl', at: [L - 0.04, T / 2, W / 2], parts: flap }] };
  };
  K.rudder = function (L, H, W, hex) {
    var flap = [box(-L + G, 0.004, -FIN_T / 2, -0.06, H - 0.004, FIN_T / 2, 0.05, hex),
      box(-L + G - 0.005, 0.06, -FIN_T / 2 - 0.005, -L + G + 0.14, H - 0.06, FIN_T / 2 + 0.005, 0.02, '#f4f6f8')];
    var hinge = [part(cylY(10), M(L - 0.04, H / 2, W / 2, 0.07, H - 0.06, 0.07), FIX.dark)];
    return { parts: hinge, studs: [], dyn: [{ type: 'rudder', at: [L - 0.04, 0, W / 2], parts: flap }] };
  };
  K.rubber = function (L, H, W) {
    var parts = [
      box(0.08, 0.22, 0.3, 0.74, 0.42, 0.7, 0.04, FIX.wood),                     // stick
      box(0.66, 0.2, 0.32, 0.84, 0.8, 0.68, 0.04, FIX.red),                      // bearing block
      part(torus(0.18, 6, 14), M(0.4, 0.55, 0.5, 0.26, 0.17, 0.26, 0, 0, 0), FIX.band, 'matte'),
      part(torus(0.18, 6, 14), M(0.4, 0.55, 0.5, 0.22, 0.15, 0.22, PI / 2, 0, 0.5), FIX.band, 'matte')
    ];
    return { parts: parts, studs: [], dyn: [propDyn([0.9, 0.55, 0.5], 0.5, 2, FIX.red, FIX.yellow, FIX.dark, 0.07)] };
  };
  K.prop = function (L, H, W) {
    var parts = [
      part(frustY(18, 0.82), M(0.95, 0.5, 0.5, 0.42, 1.7, 0.42, 0, 0, RZ90), FIX.white),
      part(cylY(18), M(1.55, 0.5, 0.5, 0.44, 0.16, 0.44, 0, 0, RZ90), FIX.red),
      part(cylY(18), M(0.12, 0.5, 0.5, 0.36, 0.1, 0.36, 0, 0, RZ90), FIX.dark),
      box(0.5, 0.06, 0.3, 1.3, 0.16, 0.7, 0.03, FIX.grey)
    ];
    return { parts: parts, studs: [], dyn: [propDyn([1.88, 0.5, 0.5], 0.85, 3, FIX.blade, FIX.yellow, FIX.red, 0.16)] };
  };
  K.turbo = function (L, H, W) {
    var parts = [
      part(frustY(20, 0.85), M(0.9, 1, 1, 0.82, 1.6, 0.82, 0, 0, RZ90), FIX.white),
      part(cylY(20), M(1.4, 1, 1, 0.86, 0.22, 0.86, 0, 0, RZ90), FIX.blue),
      part(torus(0.22, 8, 20), M(1.74, 0.62, 1, 0.24, 0.24, 0.24, 0, PI / 2, 0), FIX.dark),  // chin intake
      part(cylY(14), M(0.12, 0.62, 1, 0.3, 0.24, 0.3, 0, 0, RZ90), FIX.dark),                // exhaust
      box(0.4, 0.05, 0.55, 1.5, 0.22, 1.45, 0.04, FIX.grey)
    ];
    return { parts: parts, studs: [], dyn: [propDyn([1.82, 1.05, 1], 1.22, 4, FIX.blade, FIX.white, FIX.red, 0.24)] };
  };
  K.jet = function (L, H, W) {
    var parts = [
      part(cylY(20), M(1.55, 0.5, 0.5, 0.44, 2.3, 0.44, 0, 0, RZ90), FIX.steel, 'metal'),
      part(cylY(20), M(2.2, 0.5, 0.5, 0.455, 0.14, 0.455, 0, 0, RZ90), FIX.red),
      part(torus(0.16, 8, 20), M(2.72, 0.5, 0.5, 0.38, 0.38, 0.38, 0, PI / 2, 0), FIX.steel, 'metal'),
      part(disc(20), M(2.7, 0.5, 0.5, 0.36, 0.36, 0.36, 0, PI / 2, 0), FIX.dark),
      part(coneY(12), M(2.62, 0.5, 0.5, 0.12, 0.22, 0.12, 0, 0, RZ90), FIX.grey, 'metal'),
      part(frustY(18, 1.35), M(0.22, 0.5, 0.5, 0.3, 0.4, 0.3, 0, 0, RZ90), FIX.dark, 'metal')
    ];
    return { parts: parts, studs: [], dyn: [flameDyn([0.02, 0.5, 0.5], 1.7, 0.3)] };
  };
  K.rocket = function (L, H, W) {
    var parts = [
      part(cylY(18), M(1.3, 0.5, 0.5, 0.4, 1.9, 0.4, 0, 0, RZ90), FIX.white),
      part(coneY(18), M(2.62, 0.5, 0.5, 0.4, 0.74, 0.4, 0, 0, RZ90), FIX.red),
      part(cylY(18), M(1.05, 0.5, 0.5, 0.405, 0.16, 0.405, 0, 0, RZ90), FIX.red),
      part(frustY(14, 0.5), M(0.2, 0.5, 0.5, 0.36, 0.36, 0.36, 0, 0, -RZ90), FIX.dark, 'metal')
    ];
    for (var i = 0; i < 4; i++) {
      var a = i * PI / 2 + PI / 4;
      parts.push(part(prism([[0.3, 0], [1.0, 0], [0.3, 0.42]], -0.04, 0.04),
        new THREE.Matrix4().makeTranslation(0, 0.5, 0.5).multiply(new THREE.Matrix4().makeRotationX(a)).multiply(new THREE.Matrix4().makeTranslation(0, 0.34, 0)), FIX.red));
    }
    return { parts: parts, studs: [], dyn: [flameDyn([0.04, 0.5, 0.5], 2.6, 0.38)] };
  };
  K.fuel = function (L, H, W) {
    var parts = [], r = Math.min(H, 1) * 0.42;
    for (var k = 0; k < W; k++) {
      var cz = k + 0.5, cy = H / 2, len = L - 2 * r - 0.08;
      parts.push(part(cylY(16), M(L / 2, cy, cz, r, Math.max(0.01, len), r, 0, 0, RZ90), FIX.orange));
      parts.push(part(sphere(16, 10), M(0.04 + r, cy, cz, r, r, r), FIX.orange));
      parts.push(part(sphere(16, 10), M(L - 0.04 - r, cy, cz, r, r, r), FIX.orange));
      parts.push(part(cylY(16), M(L / 2, cy, cz, r + 0.012, 0.16, r + 0.012, 0, 0, RZ90), FIX.dark));
      parts.push(part(cylY(16), M(L / 2, cy, cz, r + 0.02, 0.06, r + 0.02, 0, 0, RZ90), FIX.yellow));
      parts.push(part(cylY(10), M(Math.max(0.35, L * 0.25), cy + r, cz, 0.1, 0.14, 0.1), FIX.dark));
    }
    return { parts: parts, studs: [] };
  };
  K.wheel = function (L, H, W) {
    var parts = [
      box(0.08, 0.84, 0.08, 0.92, 1 - 0.004, 0.92, 0.04, FIX.grey),
      box(0.42, 0.4, 0.12, 0.58, 0.86, 0.22, 0.03, FIX.grey),
      box(0.42, 0.4, 0.78, 0.58, 0.86, 0.88, 0.03, FIX.grey),
      part(cylY(10), M(0.5, 0.4, 0.5, 0.05, 0.78, 0.05, PI / 2, 0, 0), FIX.dark)
    ];
    var wheel = [
      part(torus(0.42, 8, 20), M(0, 0, 0, 0.27, 0.27, 0.5), FIX.tyre, 'matte'),
      part(cylY(16), M(0, 0, 0, 0.2, 0.36, 0.2, PI / 2, 0, 0), FIX.hub),
      part(cylY(6), M(0, 0, 0, 0.07, 0.38, 0.07, PI / 2, 0, 0), FIX.red),
      box(-0.03, 0.07, -0.19, 0.03, 0.19, 0.19, 0.01, FIX.red)
    ];
    return { parts: parts, studs: [], studHex: FIX.grey, dyn: [{ type: 'wheel', at: [0.5, 0.4, 0.5], parts: wheel }] };
  };
  K.spring = function (L, H, W) {
    return {
      parts: [box(0.08, 0.004, 0.08, 0.92, 0.14, 0.92, 0.04, FIX.yellow),
        box(0.08, 0.84, 0.08, 0.92, 1 - 0.004, 0.92, 0.04, FIX.yellow),
        part(helixGeo(), M(0.5, 0.13, 0.5, 1, 0.72, 1), FIX.steel, 'metal')],
      studs: [[0.5, 1 - 0.004, 0.5]], studHex: FIX.yellow
    };
  };
  K.chute = function (L, H, W) {
    return {
      parts: [box(0.08, 0.004, 0.08, 0.92, 0.8, 0.92, 0.18, FIX.pink),
        box(0.36, 0.0, 0.06, 0.48, 0.82, 0.94, 0.02, FIX.white),
        box(0.06, 0.0, 0.36, 0.94, 0.82, 0.48, 0.02, FIX.white),
        part(torus(0.25, 6, 14), M(0.5, 0.86, 0.68, 0.12, 0.12, 0.12, 0, 0, 0), FIX.yellow)],
      studs: []
    };
  };
  K.balloon = function (L, H, W) {
    var parts = [box(0.55, 0.004, 0.55, 1.45, 0.2, 1.45, 0.04, FIX.grey)];
    var b = [
      part(sphere(20, 14), M(0, 1.05, 0, 0.88, 0.95, 0.88), FIX.pink),
      part(coneY(10), M(0, 0.12, 0, 0.1, 0.12, 0.1), FIX.pink),
      part(cylY(5), M(0, 0.04, 0, 0.018, 0.14, 0.018), FIX.dark),
      part(sphere(8, 6), M(-0.34, 1.42, -0.34, 0.14, 0.2, 0.1, 0.4, 0, 0.5), '#ffffff')
    ];
    return { parts: parts, studs: [[1, 0.2, 1]], studHex: FIX.grey, dyn: [{ type: 'balloon', at: [1, 0.08, 1], parts: b }] };
  };

  /* ---------- v4 kinds ----------
     ctx = { r, cells:[[i,j,k] local cell indices] }. wedge, corner and brace are drawn in their unrotated box (L=sx, W=sz) and use r directly. */
  var SKIN = '#f0c08a';
  function sideStud(x, y, z, ax, sgn, hex) { // stud on a side face, pointing along axis ax (0 = x, 2 = z) with sign sgn
    var m = ax === 0 ? M(x + sgn * STUD_H / 2, y, z, STUD_R, STUD_H, STUD_R, 0, 0, sgn > 0 ? RZ90 : -RZ90)
      : M(x, y, z + sgn * STUD_H / 2, STUD_R, STUD_H, STUD_R, sgn > 0 ? PI / 2 : -PI / 2, 0, 0);
    return part(cylY(14), m, hex);
  }
  K.wedge = function (L, H, W, hex, u, ctx) {
    var r = ctx.r, g = G * 1.4, poly = [[g, g], [L - g * 2.4, g], [g, W - g * 2.4]].map(function (q) { return cornerXZ(r, L, W, q[0], q[1]); });
    var studs = [], T = layers(ctx) * layerT();
    ctx.cells.forEach(function (c) {
      if (c[1] !== 0) return;
      var a = (r === 2 || r === 3) ? L - c[0] - 0.5 : c[0] + 0.5, b = (r === 1 || r === 2) ? W - c[2] - 0.5 : c[2] + 0.5;
      var d = (1 - a / L - b / W) / Math.sqrt(1 / (L * L) + 1 / (W * W));
      if ((a < 1 && b < 1) || d >= 0.3) studs.push([c[0] + 0.5, T - 0.004, c[2] + 0.5]);
    });
    return { parts: [part(prismY(poly, 0.004, T - 0.004, 0.05), new THREE.Matrix4(), hex)], studs: studs, studHex: hex };
  };
  K.curve = function (L, H, W, hex, u) {
    return { parts: [part(curveGeo(L, H, W), new THREE.Matrix4(), hex)], studs: u ? topStuds(L, W, 0.004) : [], studHex: hex };
  };
  // cone: the tapered body stays inside the cells core gives it (BF.core.pieceCells), so the free cells beside the tip stay free
  K.cone = function (L, H, W, hex, u, ctx) {
    var ry = H / 2 - G, rz = W / 2 - G, cl = Math.min(0.18, L * 0.1), lim = [], i;
    for (i = 0; i < Math.ceil(L); i++) lim.push([ry, rz]);
    if (ctx.local) {
      var ext = [];
      ctx.local.forEach(function (c) {
        var ix = Math.floor(c[0]); if (ix < 0 || ix >= lim.length) return;
        var e = ext[ix] || (ext[ix] = [1e9, -1e9, 1e9, -1e9]), hy = c[3] / 2;
        e[0] = Math.min(e[0], c[1] - hy); e[1] = Math.max(e[1], c[1] + hy); e[2] = Math.min(e[2], c[2] - 0.5); e[3] = Math.max(e[3], c[2] + 0.5);
      });
      for (i = 0; i < lim.length; i++) {
        var e2 = ext[i];
        if (!e2) { lim[i] = [0.02, 0.02]; continue; }
        lim[i] = [Math.max(0.02, Math.min(ry, H / 2 - e2[0] - G, e2[1] - H / 2 - G)), Math.max(0.02, Math.min(rz, W / 2 - e2[2] - G, e2[3] - W / 2 - G))];
      }
    }
    return {
      parts: [part(coneGeo(L, H, W, cl, lim), new THREE.Matrix4(), hex),
        part(cylY(20), M(G + cl + 0.02, H / 2, W / 2, Math.min(ry, lim[0][0]) * 1.012, 0.05, Math.min(rz, lim[0][1]) * 1.012, 0, 0, RZ90), lighten(hex, 0.3))],
      studs: []
    };
  };
  K.cyl = function (L, H, W, hex) {
    var rr = Math.min(L, W) / 2 - G;
    return {
      parts: [part(cylY(22), M(L / 2, H / 2, W / 2, rr, H - 0.008, rr), hex),
        part(cylY(22), M(L / 2, 0.08, W / 2, rr + 0.012, 0.06, rr + 0.012), lighten(hex, 0.18))],
      studs: topStuds(L, W, H - 0.004), studHex: hex
    };
  };
  K.corner = function (L, H, W, hex, u, ctx) {
    var r = ctx.r, poly = [[G, G]], N = 12;
    for (var i = 0; i <= N; i++) { var a = i / N * PI / 2; poly.push([G + (L - 2 * G) * Math.cos(a), G + (W - 2 * G) * Math.sin(a)]); }
    poly = poly.map(function (q) { return cornerXZ(r, L, W, q[0], q[1]); });
    var studs = [];
    ctx.cells.forEach(function (c) {
      if (c[1] !== layers(ctx) - 1) return;
      var a = (r === 2 || r === 3) ? L - c[0] - 0.5 : c[0] + 0.5, b = (r === 1 || r === 2) ? W - c[2] - 0.5 : c[2] + 0.5;
      if (Math.hypot(a / L, b / W) * Math.min(L, W) + STUD_R <= Math.min(L, W) - G) studs.push([c[0] + 0.5, H - 0.004, c[2] + 0.5]);
    });
    return { parts: [part(prismY(poly, 0.004, H - 0.004, 0.06), new THREE.Matrix4(), hex)], studs: studs, studHex: hex };
  };
  K.arch = function (L, H, W, hex, u, ctx) {
    // beam thickness = the layers core fills along the middle of the arch (a whole brick with an old core)
    var bh = 1;
    if (ctx.local && LYv() < 1) {
      var mid = Math.floor(L / 2) + 0.5, n = 0;
      ctx.local.forEach(function (c) { if (Math.abs(c[0] - mid) < 0.01) n++; });
      bh = Math.max(1, n) * LYv();
    }
    bh = Math.min(bh, H - 0.2);
    var parts = [box(G, H - bh, G, L - G, H - 0.004, W - G, 0.06, hex),                  // top beam
      box(G, 0.004, G, 1 - G * 0.4, H - bh + 0.1, W - G, 0.05, hex),                    // legs
      box(L - 1 + G * 0.4, 0.004, G, L - G, H - bh + 0.1, W - G, 0.05, hex)];
    // rounded inner corners under the beam: thin convex slices between a quarter circle and the corner
    var rr = Math.min(0.45, (L - 2) / 2, (H - bh) * 0.6), yb = H - bh + 0.02, N = 6;
    [[1 - G * 0.4, 1], [L - 1 + G * 0.4, -1]].forEach(function (e) {
      var cxx = e[0] + e[1] * rr, cyy = yb - rr;
      for (var i = 0; i < N; i++) {
        var a0 = i / N * PI / 2, a1 = (i + 1) / N * PI / 2;
        var x0 = cxx - e[1] * rr * Math.cos(a0), y0 = cyy + rr * Math.sin(a0), x1 = cxx - e[1] * rr * Math.cos(a1), y1 = cyy + rr * Math.sin(a1);
        parts.push(part(prism([[x0, y0], [x1, y1], [x1, yb], [x0, yb]], G, W - G), new THREE.Matrix4(), hex));
      }
    });
    return { parts: parts, studs: topStuds(L, W, H - 0.004), studHex: hex };
  };
  K.sidestud = function (L, H, W, hex) {
    var parts = [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.06, hex)], i, j, rows = Math.max(1, Math.round(H)), rh = H / rows;
    for (j = 0; j < rows; j++) {
      var yy = (j + 0.5) * rh;
      for (i = 0; i < W; i++) { parts.push(sideStud(L - G, yy, i + 0.5, 0, 1, hex)); parts.push(sideStud(G, yy, i + 0.5, 0, -1, hex)); }
      for (i = 0; i < L; i++) { parts.push(sideStud(i + 0.5, yy, W - G, 2, 1, hex)); parts.push(sideStud(i + 0.5, yy, G, 2, -1, hex)); }
    }
    return { parts: parts, studs: topStuds(L, W, H - 0.004), studHex: hex };
  };
  K.bracket = function (L, H, W, hex) {
    var T = 0.22, B = Math.min(layerT(), H), parts = [box(G, 0.004, G, L - G, B, W - G, 0.05, hex), box(L - G - T, 0.004, G, L - G, H - 0.004, W - G, 0.04, hex)], studs = [];
    for (var k = 0; k < W; k++) {
      parts.push(sideStud(L - G, H * 0.55, k + 0.5, 0, 1, hex));
      for (var i = 0; i < L; i++) studs.push([Math.min(i + 0.5, L - G - T - STUD_R - 0.02), B, k + 0.5]);
    }
    return { parts: parts, studs: studs, studHex: hex };
  };
  K.hinge = function (L, H, W) {
    var gap = 0.16, m = L / 2, br = Math.min(0.34, H * 0.36), parts = [
      box(G, 0.004, G, m - gap, H - 0.004, W - G, 0.06, FIX.dark),
      box(m + gap, 0.004, G, L - G, H - 0.004, W - G, 0.06, FIX.dark)];
    var n = Math.max(3, W * 3), kw = (W - 0.08) / n;   // interleaved knuckles of the hinge barrel
    for (var k = 0; k < n; k++) parts.push(part(cylY(16), M(m, H * 0.5, 0.04 + kw * (k + 0.5), br, kw - 0.015, br, PI / 2, 0, 0), k % 2 ? FIX.grey : FIX.yellow, k % 2 ? 'metal' : 'plastic'));
    parts.push(part(cylY(8), M(m, H * 0.5, W / 2, 0.06, W + 0.04, 0.06, PI / 2, 0, 0), FIX.steel, 'metal'));
    for (k = 0; k < W; k++) {   // clip sockets on both ends
      parts.push(part(cylY(12), M(L - G + 0.01, H / 2, k + 0.5, 0.2, 0.03, 0.2, 0, 0, RZ90), FIX.yellow));
      parts.push(part(cylY(12), M(G - 0.01, H / 2, k + 0.5, 0.2, 0.03, 0.2, 0, 0, RZ90), FIX.yellow));
    }
    return { parts: parts, studs: topStuds(L, W, H - 0.004), studHex: FIX.dark };
  };
  K.strut = function (L, H, W) {
    return {
      parts: [box(0.17, 0.004, 0.17, 0.83, 0.14, 0.83, 0.03, FIX.dark),
        box(0.17, H - 0.14, 0.17, 0.83, H - 0.004, 0.83, 0.03, FIX.dark),
        part(cylY(10), M(0.5, H / 2, 0.5, 0.1, H - 0.2, 0.1), FIX.steel, 'metal')],
      studs: [[0.5, H - 0.004, 0.5]], studHex: FIX.dark
    };
  };
  K.brace = function (L, H, W, hex, u, ctx) {
    // end clips fill their end cells (one layer tall with layers, a whole cell with an old core)
    var r = ctx.r & 1, zl = r ? W - 0.5 : 0.5, zh = r ? 0.5 : W - 0.5, ch = Math.min(H / 2, LYv()), inset = ch < 0.6 ? 0.004 : 0.15;
    var yl = ch / 2, yh = H - ch / 2;
    var dy = yh - yl, dz = zh - zl, len = Math.hypot(dy, dz), ang = Math.atan2(dz, dy);
    return {
      parts: [box(0.2, inset, zl - 0.3, 0.8, ch - inset, zl + 0.3, 0.05, FIX.dark),
        box(0.2, H - ch + inset, zh - 0.3, 0.8, H - inset, zh + 0.3, 0.05, FIX.dark),
        part(cylY(10), M(0.5, (yl + yh) / 2, (zl + zh) / 2, 0.08, len, 0.08, ang, 0, 0), FIX.steel, 'metal')],
      studs: [[0.5, ch - inset, zl], [0.5, H - inset, zh]], studHex: FIX.dark
    };
  };
  K.radial = function (L, H, W) {
    var cy = H / 2, cz = W / 2, parts = [
      box(0.02, cy - 1.0, cz - 1.0, 0.3, cy + 1.0, cz + 1.0, 0.06, FIX.dark),                                        // firewall / mount
      part(frustY(24, 1.25), M(0.62, cy, cz, 0.66, 0.66, 0.66, 0, 0, RZ90), FIX.dark, 'metal'),                       // accessory case
      part(sphere(16, 10), M(1.22, cy, cz, 0.3, 0.5, 0.5), FIX.grey, 'metal'),                                        // crankcase
      part(tubeY(28, 1.06), M(1.5, cy, cz, 1.36, 0.42, 1.36, 0, 0, RZ90), FIX.red),                                   // ring cowl, open both ends
      part(torus(0.05, 8, 28), M(1.71, cy, cz, 1.44, 1.44, 1.44, 0, PI / 2, 0), FIX.white)                            // cowl lip
    ];
    for (var i = 0; i < 9; i++) {   // nine cylinders with cooling fins, sticking out behind the ring
      var a = (i + 0.5) / 9 * PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      parts.push(part(cylY(10), M(1.2, cy + ca * 0.78, cz + sa * 0.78, 0.17, 0.7, 0.17, a, 0, 0), FIX.steel, 'metal'));
      for (var fn = 0; fn < 4; fn++) {
        var rr = 0.55 + fn * 0.15;
        parts.push(part(cylY(10), M(1.2, cy + ca * rr, cz + sa * rr, 0.24, 0.045, 0.24, a, 0, 0), FIX.grey, 'metal'));
      }
      parts.push(part(sphere(8, 6), M(1.2, cy + ca * 1.15, cz + sa * 1.15, 0.15, 0.1, 0.15, a, 0, 0), FIX.dark, 'metal'));
      parts.push(part(cylY(6), M(0.85, cy + ca * 0.85, cz + sa * 0.85, 0.04, 0.7, 0.04, 0, 0, RZ90), FIX.dark, 'metal'));   // push rods
    }
    parts.push(part(cylY(10), M(0.35, cy - 1.0, cz - 0.9, 0.1, 0.6, 0.1, 0, 0, RZ90), FIX.dark, 'metal'));   // exhaust stubs
    parts.push(part(cylY(10), M(0.35, cy - 1.0, cz + 0.9, 0.1, 0.6, 0.1, 0, 0, RZ90), FIX.dark, 'metal'));
    return {
      parts: parts, studs: [],
      dyn: [propDyn([1.98, cy, cz], 1.45, 3, FIX.blade, FIX.yellow, FIX.red, 0.3), flameDyn([0.05, cy - 1.0, cz - 0.9], 0.9, 0.14), flameDyn([0.05, cy - 1.0, cz + 0.9], 0.9, 0.14)]
    };
  };
  /* ---------- v6.2 engines and the battery ---------- */
  K.electric = function (L, H, W) {   // compact motor can, cable and terminal block at the back, small two-blade propeller
    var cy = H / 2, cz = W / 2, parts = [
      box(0.3, 0.02, 0.22, 1.5, 0.14, W - 0.22, 0.03, FIX.grey),                                                   // mounting foot
      part(cylY(18), M(1.0, cy, cz, 0.34, 0.95, 0.34, 0, 0, RZ90), FIX.blue),                                        // motor can
      part(cylY(18), M(1.5, cy, cz, 0.3, 0.1, 0.3, 0, 0, RZ90), FIX.steel, 'metal'),                                 // front bell
      part(cylY(10), M(1.62, cy, cz, 0.07, 0.2, 0.07, 0, 0, RZ90), FIX.steel, 'metal')                               // shaft
    ];
    for (var i = 0; i < 4; i++) parts.push(part(cylY(18), M(0.68 + i * 0.2, cy, cz, 0.355, 0.05, 0.355, 0, 0, RZ90), FIX.dark));   // cooling rings
    parts.push(box(0.1, cy - 0.2, cz - 0.24, 0.5, cy + 0.2, cz + 0.24, 0.04, FIX.dark));                              // terminal block
    parts.push(part(cylY(8), M(0.3, cy + 0.27, cz - 0.11, 0.06, 0.16, 0.06), FIX.red));                               // + terminal
    parts.push(part(cylY(8), M(0.3, cy + 0.27, cz + 0.11, 0.06, 0.16, 0.06), FIX.white));                             // - terminal
    // cables: leave the block backwards and bend down to the mount
    parts.push(part(cylY(8), M(0.1, cy - 0.05, cz - 0.11, 0.045, 0.34, 0.045, 0, 0, 0.5), FIX.red, 'matte'));
    parts.push(part(cylY(8), M(0.1, cy - 0.05, cz + 0.11, 0.045, 0.34, 0.045, 0, 0, 0.5), FIX.tyre, 'matte'));
    parts.push(box(1.12, cy + 0.3, cz - 0.07, 1.4, cy + 0.36, cz + 0.07, 0.01, FIX.yellow));                          // lightning label
    return { parts: parts, studs: [], dyn: [propDyn([1.74, cy, cz], 0.66, 2, FIX.blade, FIX.blue, FIX.white, 0.12)] };
  };
  K.pusher = function (L, H, W) {   // nacelle with its nose forward; the propeller turns at the rear (-X) end
    var cy = H / 2, cz = W / 2, parts = [
      part(cylY(18), M(1.0, cy, cz, 0.36, 1.2, 0.36, 0, 0, RZ90), FIX.white),                                        // nacelle
      part(coneY(18), M(1.84, cy, cz, 0.36, 0.48, 0.36, 0, 0, RZ90), FIX.white),                                     // rounded nose
      part(cylY(18), M(1.5, cy, cz, 0.37, 0.12, 0.37, 0, 0, RZ90), FIX.orange),                                      // stripe
      part(frustY(16, 0.6), M(0.32, cy, cz, 0.3, 0.16, 0.3, 0, 0, -RZ90), FIX.dark, 'metal'),                        // tail cone to the shaft
      box(0.5, 0.02, cz - 0.2, 1.6, 0.16, cz + 0.2, 0.03, FIX.grey),                                                // pylon foot
      part(cylY(8), M(1.15, cy + 0.36, cz, 0.08, 0.1, 0.08), FIX.dark)                                               // filler cap
    ];
    return { parts: parts, studs: [], dyn: [propDyn([0.2, cy, cz], 0.72, 3, FIX.blade, FIX.orange, FIX.orange, 0.13, true)] };
  };
  K.fan = function (L, H, W) {   // short, wide oval duct with a many-bladed fan inside
    var cy = H / 2, cz = W / 2, ry = H * 0.47, rz = W * 0.47, parts = [
      part(tubeY(28, 1), M(L / 2, cy, cz, ry, L - 0.2, rz, 0, 0, RZ90), FIX.yellow),                               // duct, open both ends
      part(torus(0.1, 8, 28), M(L - 0.12, cy, cz, rz * 0.97, ry * 0.97, 0.6, 0, PI / 2, 0), FIX.dark),       // intake lip
      part(cylY(14), M(0.75, cy, cz, 0.16, 0.9, 0.16, 0, 0, RZ90), FIX.dark, 'metal'),                               // motor pod in the middle
      part(coneY(14), M(0.2, cy, cz, 0.16, 0.22, 0.16, 0, 0, -RZ90), FIX.dark, 'metal')                              // tail cone
    ];
    for (var i = 0; i < 4; i++) {   // stator vanes behind the fan
      var a = i * PI / 2 + PI / 4;
      parts.push(part(chamferBox(0.32, 1, 0.05, 0.01), new THREE.Matrix4().makeTranslation(0.5, cy, cz).multiply(new THREE.Matrix4().makeRotationX(a)).multiply(M(0, 0.1, -0.025, 1, ry * 0.85, 1)), FIX.grey, 'metal'));
    }
    var fanD = propDyn([L - 0.55, cy, cz], ry * 0.92, 9, FIX.steel, FIX.steel, FIX.red, 0.13);
    fanD.scale = [1, 1, rz / ry];   // the round fan is stretched to fill the oval duct
    return { parts: parts, studs: [], dyn: [fanD] };
  };
  K.ramjet = function (L, H, W) {   // slim open tube with an inlet spike; flame only while lit
    var cy = H / 2, cz = W / 2, parts = [
      part(tubeY(20, 1), M(1.4, cy, cz, 0.34, 2.4, 0.34, 0, 0, RZ90), FIX.steel, 'metal'),                           // tube
      part(torus(0.1, 8, 20), M(2.6, cy, cz, 0.33, 0.33, 0.33, 0, PI / 2, 0), FIX.dark, 'metal'),                     // intake lip
      part(coneY(16), M(2.78, cy, cz, 0.2, 0.62, 0.2, 0, 0, RZ90), FIX.red),                                         // intake cone (shock spike)
      part(cylY(12), M(2.3, cy, cz, 0.12, 0.5, 0.12, 0, 0, RZ90), FIX.dark, 'metal'),                                // spike body
      part(cylY(20), M(1.85, cy, cz, 0.36, 0.1, 0.36, 0, 0, RZ90), FIX.red),                                         // bands
      part(cylY(20), M(0.75, cy, cz, 0.36, 0.1, 0.36, 0, 0, RZ90), FIX.red),
      part(frustY(18, 0.8), M(0.12, cy, cz, 0.37, 0.24, 0.37, 0, 0, -RZ90), FIX.dark, 'metal'),                      // flared nozzle
      box(0.6, 0.02, cz - 0.12, 2.2, 0.18, cz + 0.12, 0.03, FIX.grey)                                               // strut
    ];
    return { parts: parts, studs: [], dyn: [flameDyn([0.02, cy, cz], 1.5, 0.27)] };
  };
  K.booster = function (L, H, W) {   // long solid rocket: banded casing, nose cap, nozzle; steady flame
    var cy = H / 2, cz = W / 2, parts = [
      part(cylY(18), M(L / 2 - 0.2, cy, cz, 0.42, L - 0.9, 0.42, 0, 0, RZ90), FIX.white),                            // casing
      part(sphere(18, 10), M(L - 0.66, cy, cz, 0.5, 0.42, 0.42), FIX.white),                                          // rounded nose cap
      part(coneY(12), M(L - 0.12, cy, cz, 0.1, 0.18, 0.1, 0, 0, RZ90), FIX.orange)                                   // tip
    ];
    [0.75, 1.6, 2.45].forEach(function (x) { parts.push(part(cylY(18), M(x, cy, cz, 0.43, 0.12, 0.43, 0, 0, RZ90), FIX.dark)); });   // segment joints
    parts.push(part(cylY(18), M(3.05, cy, cz, 0.425, 0.26, 0.425, 0, 0, RZ90), FIX.orange));                         // band
    parts.push(part(frustY(16, 0.55), M(0.18, cy, cz, 0.36, 0.34, 0.36, 0, 0, -RZ90), FIX.dark, 'metal'));            // nozzle
    parts.push(box(0.9, 0.02, cz - 0.14, 3.0, 0.14, cz + 0.14, 0.03, FIX.grey));                                      // attach rail
    var fl = flameDyn([0.0, cy, cz], 2.3, 0.33);
    fl.steady = true;
    return { parts: parts, studs: [], dyn: [fl] };
  };
  K.battery = function (L, H, W) {   // dark case, label wrap with a charge stripe, + and - terminal caps on top
    var parts = [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.05, '#2a2f38')];
    parts.push(box(G - 0.01, H * 0.22, G - 0.01, L - G + 0.01, H * 0.62, W - G + 0.01, 0.02, FIX.blue));             // label wrap
    parts.push(box(G - 0.018, H * 0.32, G - 0.018, G + (L - 2 * G) * 0.7, H * 0.52, W - G + 0.018, 0.01, FIX.green)); // charge stripe
    for (var k = 0; k < W; k++) {
      parts.push(part(cylY(12), M(L > 1 ? 0.5 : 0.5, H + 0.03, k + 0.5, 0.17, 0.08, 0.17), FIX.red));               // + cap
      parts.push(part(cylY(8), M(L > 1 ? 0.5 : 0.5, H + 0.08, k + 0.5, 0.09, 0.04, 0.09), FIX.steel, 'metal'));
      if (L > 1) {
        parts.push(part(cylY(12), M(L - 0.5, H + 0.03, k + 0.5, 0.17, 0.08, 0.17), FIX.dark));                       // - cap
        parts.push(part(cylY(8), M(L - 0.5, H + 0.08, k + 0.5, 0.09, 0.04, 0.09), FIX.steel, 'metal'));
      }
    }
    // a small plus sign on the side
    parts.push(box(0.2, H * 0.72, W - G - 0.004, 0.42, H * 0.78, W - G + 0.006, 0.005, FIX.white));
    parts.push(box(0.28, H * 0.66, W - G - 0.004, 0.34, H * 0.84, W - G + 0.006, 0.005, FIX.white));
    return { parts: parts, studs: [] };
  };
  K.gear = function (L, H, W) {
    var parts = [
      box(0.1, H - 0.16, 0.1, 0.9, H - 0.004, 0.9, 0.04, FIX.grey),
      part(cylY(12), M(0.5, (H - 0.16 + 0.95) / 2, 0.5, 0.11, H - 0.16 - 0.95, 0.11), FIX.steel, 'metal'),            // oleo
      part(cylY(12), M(0.5, H - 0.5, 0.5, 0.15, 0.5, 0.15), FIX.grey, 'metal'),
      box(0.3, 0.86, 0.1, 0.7, 1.0, 0.9, 0.03, FIX.grey),                                                             // fork crown
      box(0.42, 0.4, 0.1, 0.58, 0.92, 0.2, 0.03, FIX.grey),
      box(0.42, 0.4, 0.8, 0.58, 0.92, 0.9, 0.03, FIX.grey),
      part(cylY(10), M(0.5, 0.4, 0.5, 0.05, 0.78, 0.05, PI / 2, 0, 0), FIX.dark)
    ];
    var wheel = [
      part(torus(0.42, 8, 20), M(0, 0, 0, 0.27, 0.27, 0.42), FIX.tyre, 'matte'),
      part(cylY(16), M(0, 0, 0, 0.2, 0.3, 0.2, PI / 2, 0, 0), FIX.hub),
      part(cylY(6), M(0, 0, 0, 0.07, 0.34, 0.07, PI / 2, 0, 0), FIX.red),
      box(-0.03, 0.07, -0.16, 0.03, 0.19, 0.16, 0.01, FIX.red)
    ];
    return { parts: parts, studs: [], dyn: [{ type: 'wheel', at: [0.5, 0.4, 0.5], parts: wheel }] };
  };
  K.window = function (L, H, W, hex) {
    var frame = '#' + new THREE.Color(hex).multiplyScalar(0.7).getHexString(), parts = [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.06, hex)];
    for (var i = 0; i < L; i++) [-1, 1].forEach(function (sg) {
      var z = sg > 0 ? W - G : G, rx = sg > 0 ? 0 : PI;
      parts.push(part(torus(0.2, 6, 20), M(i + 0.5, H * 0.5, z + sg * 0.012, 0.3, 0.3, 0.1, 0, rx, 0), frame));
      parts.push(part(disc(20), M(i + 0.5, H * 0.5, z + sg * 0.016, 0.29, 0.29, 0.29, 0, rx, 0), '#9fd4f5', 'metal'));
    });
    return { parts: parts, studs: topStuds(L, W, H - 0.004), studHex: hex };
  };
  K.tile = function (L, H, W, hex, u, ctx) {
    var T = layers(ctx) * layerT(), g = Math.min(0.05, T * 0.15);
    return {
      parts: [box(G, g, G, L - G, T - 0.004, W - G, 0.05, hex), box(G + 0.03, 0.004, G + 0.03, L - G - 0.03, g + 0.02, W - G - 0.03, 0.01, '#' + new THREE.Color(hex).multiplyScalar(0.72).getHexString())],
      studs: []
    };
  };
  K.antenna = function (L, H, W) {
    return {
      parts: [box(0.2, 0.004, 0.2, 0.8, 0.16, 0.8, 0.03, FIX.dark),
        part(cylY(8), M(0.5, 0.2, 0.5, 0.11, 0.1, 0.11), FIX.grey, 'metal'),
        part(cylY(6), M(0.5, (0.2 + H - 0.12) / 2, 0.5, 0.035, H - 0.32, 0.035), FIX.steel, 'metal'),
        part(sphere(10, 8), M(0.5, H - 0.1, 0.5, 0.08, 0.08, 0.08), FIX.red)],
      studs: []
    };
  };
  K.pilot = function (L, H, W) {
    var suit = FIX.orange, boot = '#3a2a20', helm = '#7a4a26', parts = [
      part(cylY(16), M(0.5, 0.06, 0.5, 0.34, 0.12, 0.34), FIX.dark),                                                  // stand
      part(cylY(10), M(0.5, 0.2, 0.37, 0.1, 0.18, 0.11), boot), part(cylY(10), M(0.5, 0.2, 0.63, 0.1, 0.18, 0.11), boot),
      part(cylY(10), M(0.5, 0.55, 0.38, 0.1, 0.56, 0.1), '#2a4f86'), part(cylY(10), M(0.5, 0.55, 0.62, 0.1, 0.56, 0.1), '#2a4f86'),
      part(sphere(14, 10), M(0.5, 0.86, 0.5, 0.2, 0.14, 0.27), suit),                                              // hips
      part(frustY(14, 1.3), M(0.5, 1.12, 0.5, 0.2, 0.46, 0.24), suit),                                              // torso, wider at the shoulders
      part(sphere(12, 8), M(0.5, 1.35, 0.5, 0.21, 0.1, 0.31), suit),                                               // shoulders
      part(cylY(10), M(0.52, 1.1, 0.2, 0.075, 0.46, 0.075, 0.22, 0, 0), suit), part(cylY(10), M(0.52, 1.1, 0.8, 0.075, 0.46, 0.075, -0.22, 0, 0), suit),
      part(sphere(8, 6), M(0.54, 0.86, 0.15, 0.075, 0.075, 0.075), SKIN), part(sphere(8, 6), M(0.54, 0.86, 0.85, 0.075, 0.075, 0.075), SKIN),
      part(cylY(10), M(0.5, 1.47, 0.5, 0.08, 0.12, 0.08), SKIN),                                                    // neck
      part(sphere(16, 12), M(0.5, 1.68, 0.5, 0.2, 0.22, 0.2), SKIN),                                               // head
      part(sphere(14, 8), M(0.47, 1.73, 0.5, 0.215, 0.2, 0.215), helm),                                            // leather helmet
      part(cylY(10), M(0.52, 1.62, 0.33, 0.07, 0.06, 0.07, PI / 2, 0, 0), helm), part(cylY(10), M(0.52, 1.62, 0.67, 0.07, 0.06, 0.07, PI / 2, 0, 0), helm),
      part(torus(0.3, 6, 12), M(0.66, 1.77, 0.42, 0.065, 0.065, 0.065, 0, PI / 2, 0), FIX.dark),                    // goggles on the forehead
      part(torus(0.3, 6, 12), M(0.66, 1.77, 0.58, 0.065, 0.065, 0.065, 0, PI / 2, 0), FIX.dark),
      part(sphere(8, 6), M(0.69, 1.77, 0.42, 0.012, 0.05, 0.05), FIX.glass, 'metal'), part(sphere(8, 6), M(0.69, 1.77, 0.58, 0.012, 0.05, 0.05), FIX.glass, 'metal'),
      part(sphere(6, 4), M(0.69, 1.68, 0.44, 0.012, 0.022, 0.022), FIX.dark), part(sphere(6, 4), M(0.69, 1.68, 0.56, 0.012, 0.022, 0.022), FIX.dark),  // eyes
      box(0.66, 1.575, 0.46, 0.7, 1.59, 0.54, 0.004, '#8a3a2a'),                                                      // smile line
      part(torus(0.45, 6, 14), M(0.5, 1.45, 0.5, 0.15, 0.15, 0.15, PI / 2, 0, 0), FIX.white),                       // scarf
      box(0.18, 1.3, 0.56, 0.38, 1.44, 0.64, 0.02, FIX.white)                                                          // scarf tail
    ];
    return { parts: parts, studs: [] };
  };
  K.lamp = function (L, H, W) {
    return {
      parts: [box(0.14, 0.004, 0.14, 0.86, 0.3, 0.86, 0.05, FIX.dark),
        part(cylY(16), M(0.5, 0.33, 0.5, 0.3, 0.07, 0.3), FIX.steel, 'metal'),
        part(sphere(16, 10), M(0.5, 0.36, 0.5, 0.25, 0.3, 0.25), '#ffe9a6', 'lamp')],
      studs: [], dyn: [{ type: 'lamp', at: [0.5, 0.5, 0.5], parts: [] }]
    };
  };

  /* ---------- orientation ---------- */
  // kinds whose r names a footprint corner / rise direction instead of a rotation: drawn in the unrotated box
  var NOROT = { wedge: 1, corner: 1, brace: 1 };
  function orient(p) {
    var ly = LYv(), r = NOROT[p.k] ? 0 : ((p.r | 0) % 4 + 4) % 4, sx = p.sx || 1, sy = (p.sy || 1) * ly, sz = p.sz || 1;
    var L = r % 2 ? sz : sx, H = sy, W = r % 2 ? sx : sz;
    var m = new THREE.Matrix4().makeTranslation((p.x || 0) + sx / 2, (p.y || 0) * ly + sy / 2, (p.z || 0) + sz / 2);
    m.multiply(new THREE.Matrix4().makeRotationY(-r * PI / 2));
    if (p.u) m.multiply(new THREE.Matrix4().makeRotationX(PI));
    m.multiply(new THREE.Matrix4().makeTranslation(-L / 2, -H / 2, -W / 2));
    return { m: m, L: L, H: H, W: W };
  }

  /* ---------- batches ---------- */
  function Batch() { this.pos = []; this.nor = []; this.col = []; this.n = 0; }
  var _p = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3(), _mm = new THREE.Matrix4();
  Batch.prototype.add = function (geo, m, hex) {
    var P = geo.getAttribute('position').array, N = geo.getAttribute('normal').array, c = col(hex);
    _nm.getNormalMatrix(m);
    var start = this.n;
    for (var i = 0; i < P.length; i += 3) {
      _p.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(m);
      _n.set(N[i], N[i + 1], N[i + 2]).applyMatrix3(_nm).normalize();
      this.pos.push(_p.x, _p.y, _p.z); this.nor.push(_n.x, _n.y, _n.z); this.col.push(c.r, c.g, c.b);
    }
    this.n += P.length / 3;
    return start;
  };
  Batch.prototype.geometry = function () {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.computeBoundingSphere();
    return g;
  };

  var dynGeoCache = {};
  function dynGeometry(key, parts) {
    var e = dynGeoCache[key];
    if (e) return e;
    var bs = {};
    parts.forEach(function (pt) { (bs[pt.mat] || (bs[pt.mat] = new Batch())).add(pt.g, pt.m, pt.c); });
    e = [];
    for (var mk in bs) e.push({ mat: mk, geo: bs[mk].geometry() });
    dynGeoCache[key] = e;
    return e;
  }

  function kindParts(p, cells) {
    var o = orient(p), fn = K[p.k] || K.brick;
    var hex = p.hex || colorHex(p.c);
    var ly = LYv(), ctx = { r: ((p.r | 0) % 4 + 4) % 4, cells: null, local: null, sy: p.sy || 1, ly: ly };
    if (NOROT[p.k]) ctx.cells = (cells || cellsOf(p)).map(function (c) { return [c.x - p.x, c.y - p.y, c.z - p.z]; });
    if (LOCAL[p.k]) {   // cell centres in the piece's own r=0 frame (cell units, y scaled): [x, y, z, cell height]
      var inv = new THREE.Matrix4().copy(o.m).invert(), v = new THREE.Vector3();
      ctx.local = (cells || cellsOf(p)).map(function (c) { v.set(c.x + 0.5, (c.y + 0.5) * ly, c.z + 0.5).applyMatrix4(inv); return [v.x, v.y, v.z, ly]; });
    }
    var d = fn(o.L, o.H, o.W, hex, p.u ? 1 : 0, ctx);
    d.o = o; d.hex = hex;
    return d;
  }
  // kinds drawn from their real cells (shapes that do not fill their box and turn with r)
  var LOCAL = { cone: 1, arch: 1 };

  function cellKey(x, y, z) { return x + ',' + y + ',' + z; }

  /* ---------- the core builder (planes, single pieces, tower) ---------- */
  function build(pieces, opts) {
    opts = opts || {};
    var m = mats();
    var group = new THREE.Group();
    group.name = 'brickPlane';
    var batches = {}, ranges = [], studs = [], dyns = [], occ = {}, cellList = [], lamps = [];
    var i, j, ly = LYv();
    for (i = 0; i < pieces.length; i++) {
      var q = pieces[i];
      cellList.push(q ? (opts.cover !== false || NOROT[q.k] || LOCAL[q.k] ? cellsOf(q) : null) : null);
      if (q && opts.cover !== false) cellList[i].forEach(function (c) { occ[cellKey(c.x, c.y, c.z)] = i; });
    }
    for (i = 0; i < pieces.length; i++) {
      var p = pieces[i];
      if (!p) { ranges.push([]); continue; }
      var d = kindParts(p, cellList[i]), pm = d.o.m, rl = [];
      d.shadows = opts.shadows;
      for (j = 0; j < d.parts.length; j++) {
        var pt = d.parts[j], bt = batches[pt.mat] || (batches[pt.mat] = new Batch());
        _mm.multiplyMatrices(pm, pt.m);
        var s0 = bt.add(pt.g, _mm, pt.c);
        rl.push([pt.mat, s0, bt.n - s0]);
      }
      ranges.push(rl);
      for (j = 0; j < d.studs.length; j++) {
        _p.fromArray(d.studs[j]).applyMatrix4(pm);
        // the cell (layer) right above the stud: a piece there hides it
        var cx = Math.floor(_p.x), cy = Math.round(_p.y / ly), cz = Math.floor(_p.z), cover = -1;
        var hit = occ[cellKey(cx, cy, cz)];
        if (hit !== undefined && hit !== i && pieces[hit].k !== 'glass') cover = hit;
        studs.push({ x: _p.x, y: _p.y, z: _p.z, hex: d.studHex || d.hex, piece: i, cover: cover });
      }
      if (d.dyn) for (j = 0; j < d.dyn.length; j++) {
        var dd = d.dyn[j];
        var key = p.k + ':' + dd.type + ':' + d.o.L + ',' + d.o.H.toFixed(4) + ',' + d.o.W + ':' + d.hex;
        var parts = dynGeometry(key, dd.parts);
        var anchor = new THREE.Object3D();
        _p.fromArray(dd.at);
        anchor.matrix.multiplyMatrices(pm, new THREE.Matrix4().makeTranslation(_p.x, _p.y, _p.z));
        anchor.matrix.decompose(anchor.position, anchor.quaternion, anchor.scale);
        if (dd.scale) anchor.scale.multiply(_s.fromArray(dd.scale));   // e.g. a round fan stretched to fill an oval duct
        var mover = new THREE.Object3D();
        anchor.add(mover);
        for (var k = 0; k < parts.length; k++) {
          var mesh = new THREE.Mesh(parts[k].geo, opts.ghost ? (opts.bad ? m.bad : m.ghost) : m[parts[k].mat]);
          if (parts[k].mat !== 'glow') { mesh.userData.cast = true; if (opts.shadows) mesh.castShadow = true; }
          mover.add(mesh);
        }
        if (dd.type === 'prop') {
          var dm = new THREE.Mesh(disc(24), m.disc);
          dm.rotation.y = PI / 2; dm.scale.setScalar(dd.R); dm.visible = false;
          anchor.add(dm);
          dd.discMesh = dm;
        }
        if (dd.type === 'flame') mover.visible = !!opts.fire;
        if (dd.type === 'lamp' && !opts.ghost) lamps.push({ piece: i, pos: new THREE.Vector3().setFromMatrixPosition(anchor.matrix) });
        group.add(anchor);
        dyns.push({ type: dd.type, piece: i, anchor: anchor, mover: mover, disc: dd.discMesh || null, p: p, phase: (i * 0.618) % 1, len: dd.len || 1, steady: !!dd.steady });
        dd.discMesh = null;
      }
    }
    var meshes = {};
    ['plastic', 'matte', 'metal', 'glass', 'lamp'].forEach(function (mk) {
      var bt = batches[mk];
      if (!bt || !bt.n) return;
      var geo = bt.geometry();
      var mesh = new THREE.Mesh(geo, opts.ghost ? (opts.bad ? m.bad : m.ghost) : m[mk]);
      if (mk !== 'glass') { mesh.userData.cast = true; if (opts.shadows) mesh.castShadow = true; }
      if (mk === 'glass') mesh.renderOrder = 2;
      group.add(mesh);
      meshes[mk] = { mesh: mesh, orig: geo.getAttribute('position').array.slice(0) };
    });
    var studMesh = null;
    if (studs.length) {
      studMesh = new THREE.InstancedMesh(cylY(studSeg()), opts.ghost ? (opts.bad ? m.bad : m.ghostStud) : m.stud, studs.length);
      for (i = 0; i < studs.length; i++) studMesh.setColorAt(i, col(studs[i].hex));
      if (studMesh.instanceColor) studMesh.instanceColor.needsUpdate = true;
      studMesh.userData.cast = true;
      if (opts.shadows) studMesh.castShadow = true;
      group.add(studMesh);
    }
    function setStuds(hidden) {
      if (!studMesh) return;
      var mm = new THREE.Matrix4(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
      for (var s = 0; s < studs.length; s++) {
        var st = studs[s];
        var vis = !hidden[st.piece] && (st.cover < 0 || hidden[st.cover]);
        if (vis) { mm.makeScale(STUD_R, STUD_H, STUD_R); mm.setPosition(st.x, st.y + STUD_H / 2, st.z); studMesh.setMatrixAt(s, mm); }
        else studMesh.setMatrixAt(s, zero);
      }
      studMesh.instanceMatrix.needsUpdate = true;
    }
    setStuds({});
    // all lamp halos of the plane in one additive point cloud (one draw call), hidden until night or fog
    var halo = null;
    if (lamps.length) {
      var hg = new THREE.BufferGeometry(), ha = new Float32Array(lamps.length * 3);
      lamps.forEach(function (l, k) { l.pos.toArray(ha, k * 3); });
      hg.setAttribute('position', new THREE.BufferAttribute(ha, 3));
      halo = new THREE.Points(hg, m.halo);
      halo.visible = false; halo.frustumCulled = false; halo.renderOrder = 5;
      group.add(halo);
    }
    return { group: group, meshes: meshes, ranges: ranges, studs: studs, studMesh: studMesh, dyns: dyns, setStuds: setStuds, lamps: lamps, halo: halo };
  }

  /* ---------- public: buildPlane ---------- */
  function toSet(s) {
    var o = {};
    if (!s) return o;
    if (Array.isArray(s)) { s.forEach(function (i) { o[i] = true; }); return o; }
    if (typeof Set !== 'undefined' && s instanceof Set) { s.forEach(function (i) { o[i] = true; }); return o; }
    for (var k in s) if (s[k]) o[k] = true;
    return o;
  }

  function buildPlane(pieces, opts) {
    opts = opts || {};
    pieces = pieces || [];
    var wantShadows = !!opts.shadows;
    var B = build(pieces, { shadows: wantShadows && quality().shadows !== false });
    // the flight view turns shadows on and off with the graphics quality
    function setShadows(on) { on = !!on && wantShadows; B.group.traverse(function (o) { if (o.userData && o.userData.cast) o.castShadow = on; }); }
    var hidden = {}, hiddenKey = '';
    // approximate balance point (cell count) to tell elevators from canards
    var cx = 0, n = 0, CZ = (BF.core && BF.core.CZ !== undefined) ? BF.core.CZ : 14;
    pieces.forEach(function (p) { var v = (p.sx || 1) * (p.sy || 1) * (p.sz || 1); cx += (p.x + (p.sx || 1) / 2) * v; n += v; });
    cx = n ? cx / n : 0;
    // control roles: take them from core's analysis (stats.surfaces) so the animation matches the physics
    var st = opts.stats || null;
    if (!st && BF.core && BF.core.analyze) { try { st = BF.core.analyze(pieces, {}); } catch (e) { st = null; } }
    var roleAt = {};
    if (st && st.surfaces) st.surfaces.forEach(function (b) { roleAt[b.x + ',' + b.y + ',' + b.z + ',' + b.sx + ',' + b.sy + ',' + b.sz] = b.role; });
    if (st && st.com) cx = st.com.x;
    B.dyns.forEach(function (d) {
      var p = d.p, zc = p.z + (p.sz || 1) / 2 - (CZ + 0.5);
      var role = roleAt[p.x + ',' + p.y + ',' + p.z + ',' + p.sx + ',' + p.sy + ',' + p.sz];
      d.side = zc;
      d.aileron = d.type === 'ctrl' && (role ? role === 'aileron' : Math.abs(zc) >= 2.5);
      d.canard = d.type === 'ctrl' && !d.aileron && p.x + (p.sx || 1) / 2 > cx;
    });
    var lastWheelX = null, wheelAng = 0;

    function setHidden(set) {
      var h = toSet(set), key = Object.keys(h).sort().join(',');
      if (key === hiddenKey) return;
      hiddenKey = key; hidden = h;
      for (var mk in B.meshes) {
        var e = B.meshes[mk], attr = e.mesh.geometry.getAttribute('position'), arr = attr.array;
        arr.set(e.orig);
        for (var i = 0; i < B.ranges.length; i++) {
          if (!hidden[i]) continue;
          var rl = B.ranges[i];
          for (var j = 0; j < rl.length; j++) if (rl[j][0] === mk) { arr.fill(0, rl[j][1] * 3, (rl[j][1] + rl[j][2]) * 3); }
        }
        attr.needsUpdate = true;
      }
      B.setStuds(hidden);
      B.dyns.forEach(function (d) { d.anchor.visible = !hidden[d.piece]; });
    }

    function update(f, t) {
      t = t || 0;
      if (f && f.broken) setHidden(f.broken);
      var ctl = (f && f.ctl) || { pitch: 0, roll: 0, yaw: 0 };
      var done = f && f.state === 'done';
      var wx = (f && f.weather) || opts.weather || null;
      var night = wx && wx.night ? 1 : 0, glow = Math.max(night, wx ? Math.min(1, (+wx.fog || 0) * 0.9) : 0, wx && wx.storm ? 0.45 : 0);
      if (f) {
        if (lastWheelX !== null && (f.state === 'ground' || done)) wheelAng -= (f.x - lastWheelX) / ((BF.core && BF.core.CELL) || 0.5) / 0.42;
        lastWheelX = f.x;
      }
      for (var i = 0; i < B.dyns.length; i++) {
        var d = B.dyns[i], firing = !!(f && f.firing && f.firing[d.piece]) && !done;
        if (d.type === 'prop') {
          var sp = firing ? 38 : (f && !done ? 2.5 + Math.min(10, (f.speed || 0) * 0.3) : 0);
          d.mover.rotation.x = (t * sp + d.phase * 6) % (PI * 2);
          if (d.disc) d.disc.visible = firing;
        } else if (d.type === 'flame') {
          d.mover.visible = firing;
          if (firing) {
            var fl = (d.steady ? 1 + 0.05 * Math.sin(t * 47 + d.phase * 9) : 0.8 + 0.25 * Math.sin(t * 53 + d.phase * 9) + 0.12 * Math.sin(t * 31)) * (1 + 0.35 * night), fw = (0.9 + 0.1 * fl) * (1 + 0.2 * night);
            d.mover.scale.set(fl, fw, fw);
          }
        } else if (d.type === 'lamp') {
          // halos are drawn by B.halo below
        } else if (d.type === 'ctrl') {
          var a;
          if (d.aileron) a = (ctl.roll || 0) * (d.side > 0 ? -1 : 1) * 0.42;   // roll right: right trailing edge up
          else a = (ctl.pitch || 0) * (d.canard ? 1 : -1) * 0.42;             // nose up: elevator trailing edge up
          d.mover.rotation.z += (a - d.mover.rotation.z) * 0.35;
        } else if (d.type === 'rudder') {
          d.mover.rotation.y += ((ctl.yaw || 0) * 0.45 - d.mover.rotation.y) * 0.35;
        } else if (d.type === 'wheel') {
          d.mover.rotation.z = wheelAng;
        } else if (d.type === 'balloon') {
          var k = f && f.balloon !== undefined ? Math.max(0, Math.min(1, f.balloon)) : 1;
          var sc = 0.35 + 0.65 * k;
          d.mover.scale.set(sc, sc * (0.9 + 0.1 * k), sc);
          d.mover.rotation.z = Math.sin(t * 1.7 + d.phase) * 0.06;
        }
      }
      updateHalo(glow, t);
    }
    var haloSc = 1;
    function updateHalo(glow, t) {
      if (!B.halo) return;
      B.halo.visible = glow > 0.05;
      if (!B.halo.visible) return;
      // world size of a halo: the plane group is usually scaled to metres (CELL), so read the scale back
      B.group.updateMatrixWorld();
      haloSc = B.group.matrixWorld.getMaxScaleOnAxis() || 1;
      B.halo.material.size = (1.6 + 3.0 * glow) * haloSc * (1 + 0.05 * Math.sin(t * 3));
      var arr = B.halo.geometry.getAttribute('position').array, ch = false;
      for (var k = 0; k < B.lamps.length; k++) {
        var hid = !!hidden[B.lamps[k].piece], y = hid ? -1e5 : B.lamps[k].pos.y;
        if (arr[k * 3 + 1] !== y) { arr[k * 3 + 1] = y; ch = true; }
      }
      if (ch) B.halo.geometry.getAttribute('position').needsUpdate = true;
    }
    function dispose() {
      if (B.halo) B.halo.geometry.dispose();
      for (var mk in B.meshes) B.meshes[mk].mesh.geometry.dispose();
      if (B.studMesh) B.studMesh.dispose && B.studMesh.dispose();
      if (B.group.parent) B.group.parent.remove(B.group);
    }
    return { group: B.group, update: update, setHidden: setHidden, dispose: dispose, setShadows: setShadows, studCount: B.studs.length };
  }

  /* ---------- public: makePiece ---------- */
  function makePiece(piece, opts) {
    opts = opts || {};
    var p = {}; for (var k in piece) p[k] = piece[k];
    p.x = 0; p.y = 0; p.z = 0;
    var B = build([p], { ghost: !!(opts.ghost || opts.bad), bad: !!opts.bad, cover: false, shadows: !!opts.shadows });
    B.group.name = 'brickPiece';
    B.group.userData.dispose = function () { for (var mk in B.meshes) B.meshes[mk].mesh.geometry.dispose(); };
    return B.group;
  }

  /* ---------- public: lights ---------- */
  function makeLights(scene) {
    var hemi = new THREE.HemisphereLight(0xeaf6ff, 0x6f8a5a, 0.62);
    var sun = new THREE.DirectionalLight(0xfff3df, 0.78);
    sun.position.set(-20, 60, 34);
    var fill = new THREE.DirectionalLight(0xbfd8ff, 0.22);
    fill.position.set(30, 12, -40);
    var amb = new THREE.AmbientLight(0xffffff, 0.1);
    if (scene) { scene.add(hemi); scene.add(sun); scene.add(sun.target); scene.add(fill); scene.add(amb); }
    return { hemi: hemi, sun: sun, fill: fill, amb: amb };
  }

  /* ---------- public: baseplate ---------- */
  function makeBaseplate() {
    var GX = (BF.core && BF.core.GX) || 36, GZ = (BF.core && BF.core.GZ) || 29;
    var m = mats(), g = new THREE.Group();
    g.name = 'baseplate';
    var bt = new Batch();
    bt.add(chamferBox(GX, 0.4, GZ, 0.08), M(0, -0.4, 0), '#3f9f50');
    var body = new THREE.Mesh(bt.geometry(), m.plastic);
    body.receiveShadow = true;
    g.add(body);
    var n = GX * GZ, studs = new THREE.InstancedMesh(cylY(12), new THREE.MeshPhongMaterial({ color: 0x46ab58, shininess: 50, specular: 0x2a2a2a }), n);
    var mm = new THREE.Matrix4(), i = 0;
    for (var x = 0; x < GX; x++) for (var z = 0; z < GZ; z++) {
      mm.makeScale(STUD_R, STUD_H, STUD_R); mm.setPosition(x + 0.5, STUD_H / 2 - 0.005, z + 0.5); studs.setMatrixAt(i++, mm);
    }
    studs.receiveShadow = true;
    g.add(studs);
    return g;
  }

  /* ---------- public: drawIcon ---------- */
  var icon = null;
  function iconRig() {
    if (icon) return icon;
    icon = { ok: false };
    try {
      var cv = document.createElement('canvas');
      // probe first: THREE.WebGLRenderer logs a console error before it throws when WebGL is missing
      var probe = document.createElement('canvas'), gx = null;
      try { gx = probe.getContext('webgl') || probe.getContext('experimental-webgl'); } catch (e2) { gx = null; }
      if (!gx || typeof THREE === 'undefined') return icon;
      try { var lose = gx.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); } catch (e3) {}
      var r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, preserveDrawingBuffer: true });
      r.setPixelRatio(1);
      r.setClearColor(0x000000, 0);
      var scene = new THREE.Scene();
      makeLights(scene);
      var cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
      icon = { ok: true, r: r, scene: scene, cam: cam, cv: cv };
    } catch (e) { icon = { ok: false }; }
    return icon;
  }
  var EXTRA = { prop: [0, 0.35, 0.35], turbo: [0, 0.3, 0.3], rubber: [0, 0.1, 0.1], jet: [0, 0, 0], rocket: [0, 0, 0], radial: [0.1, 0.05, 0.05],
    electric: [0, 0.16, 0.16], pusher: [0, 0.22, 0.22], fan: [0, 0, 0], ramjet: [0.1, 0, 0], booster: [0, 0, 0], battery: [0, 0.03, 0] };
  function drawIcon(canvas, kindId, colorHex, size, r, u) {
    if (!canvas || !canvas.getContext) return;
    var W = canvas.width || 64, H = canvas.height || 64;
    var kd = BF.core && BF.core.KINDS && BF.core.KINDS[kindId];
    var sz = size || (kd && kd.sizes && kd.sizes[0]) || [1, 1, 1];
    r = ((r | 0) % 4 + 4) % 4;
    var sx = sz[0] || 1, syL = sz[1] || 1, szz = sz[2] || 1, sy = syL * LYv();   // sy in layers -> cells
    // size is [sx,sy,sz] AFTER orientation, like piece.sx/sy/sz in the data model
    var ctx = canvas.getContext('2d');
    var rig = iconRig();
    if (!rig.ok) { sketchIcon(ctx, W, H, colorHex, sx, sy, szz); return; }
    var p = { k: kindId, x: 0, y: 0, z: 0, sx: sx, sy: syL, sz: szz, r: r, u: u ? 1 : 0, c: 0, hex: colorHex || '#d9291c' };
    var obj = build([p], { cover: false }).group;
    rig.scene.add(obj);
    // isometric-ish view from front-right-above: shows the nose (+X), the right side (+Z) and the top
    var cam = rig.cam, dir = new THREE.Vector3(1.0, 0.95, 1.25).normalize();
    var ctr = new THREE.Vector3(sx / 2, sy / 2, szz / 2);
    cam.position.copy(ctr).addScaledVector(dir, 50);
    cam.up.set(0, 1, 0);
    cam.lookAt(ctr);
    cam.updateMatrixWorld();
    // fit: project the box corners (plus overhang for propellers) into camera space
    var ex = EXTRA[kindId] || [0, 0, 0], inv = cam.matrixWorldInverse, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, v = new THREE.Vector3();
    for (var a = 0; a < 2; a++) for (var b = 0; b < 2; b++) for (var c = 0; c < 2; c++) {
      v.set(a ? sx + ex[0] : 0, b ? sy + ex[1] : -ex[1], c ? szz + ex[2] : -ex[2]).applyMatrix4(inv);
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    // studs stick up above the box (they matter most on thin plates)
    maxY += STUD_H * 0.8;
    var bw = maxX - minX, bh = maxY - minY, aspect = W / H, pad = 1.12;
    var hw = Math.max(bw, bh * aspect) / 2 * pad, hh = hw / aspect;
    var mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
    cam.left = mx - hw; cam.right = mx + hw; cam.top = my + hh; cam.bottom = my - hh;
    cam.updateProjectionMatrix();
    var ss = qLevel <= 1 ? 2 : 1;   // supersample the tile unless the graphics setting is low
    rig.r.setSize(W * ss, H * ss, false);
    rig.r.render(rig.scene, cam);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(rig.cv, 0, 0, W, H);
    if (kindId === 'brace') {   // the rod is too thin to show at icon size: draw it over the render
      var ce = Math.min(sy / 2, LYv()) / 2;
      var br = r & 1, pa = new THREE.Vector3(0.5, ce, br ? szz - 0.5 : 0.5).project(cam), pb = new THREE.Vector3(0.5, sy - ce, br ? 0.5 : szz - 0.5).project(cam);
      var lw = Math.max(1.5, Math.min(W, H) / 14);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo((pa.x + 1) / 2 * W, (1 - pa.y) / 2 * H); ctx.lineTo((pb.x + 1) / 2 * W, (1 - pb.y) / 2 * H);
      ctx.strokeStyle = '#3a4250'; ctx.lineWidth = lw + 1.5; ctx.stroke();
      ctx.strokeStyle = '#c3cbd6'; ctx.lineWidth = lw; ctx.stroke();
    }
    rig.scene.remove(obj);
    obj.traverse(function (o) { if (o.isMesh && o.geometry && !o.isInstancedMesh && o.geometry.getAttribute('color') && !isCachedGeo(o.geometry)) o.geometry.dispose(); });
  }
  function isCachedGeo(g) {
    for (var k in dynGeoCache) { var e = dynGeoCache[k]; for (var i = 0; i < e.length; i++) if (e[i].geo === g) return true; }
    return false;
  }
  function sketchIcon(ctx, W, H, hex, sx, sy, sz) {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    var k = Math.min(W, H) / (sx + sz + 1.5) * 0.9, ox = W / 2 - (sx - sz) * k * 0.43, oy = H / 2 + sy * k * 0.5;
    function P(x, y, z) { return [ox + (x - z) * k * 0.87, oy - y * k + (x + z) * k * 0.5 - (sx + sz) * k * 0.25]; }
    function face(pts, fill) { ctx.beginPath(); pts.forEach(function (q, i) { var s = P(q[0], q[1], q[2]); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); }); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.stroke(); }
    face([[0, sy, 0], [sx, sy, 0], [sx, sy, sz], [0, sy, sz]], lighten(hex || '#d9291c', 0.25));
    face([[sx, 0, 0], [sx, sy, 0], [sx, sy, sz], [sx, 0, sz]], hex || '#d9291c');
    face([[0, 0, sz], [sx, 0, sz], [sx, sy, sz], [0, sy, sz]], new THREE.Color(hex || '#d9291c').multiplyScalar(0.75).getStyle());
  }

  BF.render = {
    buildPlane: buildPlane, makePiece: makePiece, drawIcon: drawIcon, makeBaseplate: makeBaseplate, makeLights: makeLights,
    setQuality: setQuality, quality: quality, LEVELS: QLEVELS, _autoLevel: autoLevel, _ly: LYv,
    _chamferBox: chamferBox, _mats: mats
  };
})();
