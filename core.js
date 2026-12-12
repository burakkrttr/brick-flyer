/* Brick Flyer 3D - game core (BF.core). No DOM, no THREE; also usable from Node.
   Axes: +X nose, +Y up, +Z right wing. Cell (x,y,z) is the cube [x,x+1]x[y,y+1]x[z,z+1], CELL = 0.5 m.
   v4: stud rule (pieces hold only through studs or connectors), shaped pieces that do not fill their box, weather.
   v5: a layered height grid: y and sy count LAYERS (one plate height = a third of a brick), so a cell is 0.5 x 0.1667 x 0.5 m;
       challenges with medals; finishFlight owns every end-of-flight state change. */
var BF = (typeof window !== 'undefined') ? (window.BF = window.BF || {}) : {};
(function () {
  'use strict';
  var GX = 36, GY = 42, GZ = 29, CZ = 14, CELL = 0.5, G = 9.81, RHO = 1.2;
  var LY = 1 / 3, LAYER = CELL * LY;               // layer height in horizontal-cell units / in metres
  var NC = GX * GY * GZ, ZC = CZ + 0.5;           // geometric centreline (cells)
  var CA = CELL * CELL;                            // m2 of a horizontal (top/bottom) cell face
  var CAS = CELL * LAYER;                          // m2 of a vertical (front/back/side) face of one layer cell
  // thin kinds: one layer tall; their mass and lift go by footprint, so a legacy thick one (sy = 3) weighs and lifts like the old plate
  var THIN = { plate: 1, wedge: 1, ctrl: 1, tile: 1 };

  /* ---------------- tuning ---------------- */
  var A2D = 5.6;          // 2D lift slope per radian (reduced by aspect ratio: a = A2D*AR/(AR+2))
  var OSW = 0.8;          // span efficiency for induced drag  CDi = CL^2/(pi*OSW*AR)
  var CAMBER = 0.06;      // built-in camber of a plate (rad of extra incidence)
  var EPS0 = 0.05;        // wake loss for a plate flying behind other plates (rad)
  var DWK = 0.35;         // downwash per radian of plane angle of attack
  var CD0 = 0.014;        // plate profile drag
  var KP = 1.2;           // flat-plate drag past the stall
  var KS = 160;           // joint strength: a wing part snaps above KS*sqrt(holding moment / lift moment) m/s
  var V_FLUTTER = 140;    // even well-held plates flutter apart above this
  var WEAK_V = 45;        // parts that snap below this speed are shown as weak
  var FOAM_SNAP = 55;     // foam facing the wind breaks above this
  var ELEV_DEF = 0.25, AIL_DEF = 0.5, RUD_DEF = 0.3;
  var FLAP_TAU = 0.5;     // share of a control deflection felt by the plates ahead of it in the same chord
  var PILOT = 0.55;       // pilot leaning (rad/s2 per unit input)
  var TRIM_MAX = 0.12;    // auto-trim range of elevators (rad)
  var TRIM_A = 0.08;      // angle of attack the elevators trim for
  var DAMP0 = 0.25;       // base angular damping (1/s)
  var ENG_T = 0.6;        // fraction of the engine offset torque that is felt
  var CDX = 0.9;          // cross-flow drag of the body sides / top / bottom
  var T_MAX = 360;        // flight time cap (s)
  var BALLOON_LIFE = 35, RUBBER_TIME = 7, ROCKET_TIME = 2.5, FUEL_KG = 0.5, MIN_MASS = 0.2;
  var BOOST_TIME = 7.5, RAM_V = 40, RAM_FULL = 70, CHARGE_UNITS = { 1: 6, 2: 13, 4: 28 };   // v6.2: booster burn (s), ramjet light-up and full-power air speed (m/s), battery charge by cells
  var V_THICK = 100;      // above this the air fights back hard
  var SUB = 480;          // physics substep rate (Hz)
  var MASS_K = 1.5;       // global weight scale (sets how fast planes fly)
  var PILOT_BONUS = 25;   // coins for a soft landing with a pilot on board
  // joint strength per stud / clip face
  var J_STUD = 1, J_STRUT = 3, J_BRACE = 4, J_CLIP = 0.5, J_SIDESTUD = 0.7, J_BRACKET = 0.8, J_HINGE = 0.8;

  var COLORS = [
    { name: 'Red', hex: '#d9291c' }, { name: 'Orange', hex: '#ee7a1b' }, { name: 'Yellow', hex: '#f7c614' },
    { name: 'Lime', hex: '#a4c93a' }, { name: 'Green', hex: '#2f9e4d' }, { name: 'Teal', hex: '#16a3a3' },
    { name: 'Blue', hex: '#1c6fd0' }, { name: 'Navy', hex: '#1f3a73' }, { name: 'Purple', hex: '#7b4bb7' },
    { name: 'Pink', hex: '#e86aa0' }, { name: 'White', hex: '#f4f4f0' }, { name: 'Light grey', hex: '#b9c2ce' },
    { name: 'Dark grey', hex: '#5a6474' }, { name: 'Black', hex: '#22262e' }
  ];
  var GROUPS = ['Bricks', 'Shapes', 'Wing plates', 'Connectors', 'Engines', 'Gear', 'Details'];

  // extra fields beyond the contract: rot = how many r values Turn cycles through (1 = none), swap = Turn swaps sx and sz
  function K(id, name, group, sizes, turn, flip, colorable, cost, isEngine, desc, rot, swap) {
    return { id: id, name: name, group: group, sizes: sizes, turn: turn, flip: flip, colorable: colorable, cost: cost, desc: desc, isEngine: isEngine,
      rot: turn ? (rot || 4) : 1, swap: turn ? swap !== false : false };
  }
  var KINDS = {
    brick: K('brick', 'Brick', 'Bricks', [[1,1,1],[2,1,1],[3,1,1],[4,1,1],[6,1,1],[8,1,1],[2,1,2],[3,1,2],[4,1,2],[6,1,2],[1,2,1],[1,3,1],[10,1,1],[12,1,1],[8,1,2],[4,1,4],[6,1,4]], true, false, true, 0, false,
      'Solid block with standard weight. Blunt if it meets the air head-on.'),
    foam: K('foam', 'Foam block', 'Bricks', [[1,1,1],[2,1,1],[4,1,1],[2,1,2],[4,1,2],[6,1,2],[4,2,2]], true, false, true, 0, false,
      'Very light but weak: a foam face in the wind breaks off at high speed.'),
    metal: K('metal', 'Metal ballast', 'Bricks', [[1,1,1],[2,1,1]], true, false, false, 0, false,
      'Very heavy. Use it to move the balance point or to even out the sides.'),
    glass: K('glass', 'Cockpit glass', 'Bricks', [[1,1,1],[2,1,1],[3,1,1],[2,1,2],[3,1,2]], true, false, false, 0, false,
      'Light and smooth: less drag than a brick.'),
    slope: K('slope', 'Slope', 'Shapes', [[1,1,1],[2,1,1],[3,1,1],[4,1,1],[2,1,2],[3,1,2],[2,2,1]], true, true, true, 0, false,
      'A wedge. Pointing forward it slices the air; long and low is sleekest. Flip it to shape the underside.'),
    curve: K('curve', 'Curved slope', 'Shapes', [[2,1,1],[3,1,1],[4,1,1],[2,1,2],[4,1,2]], true, true, true, 0, false,
      'A slope with a rounded top: even smoother than a slope. Point it forward for a nose, back for a tail.'),
    round: K('round', 'Round cap', 'Shapes', [[1,1,1],[2,1,1],[2,2,2]], true, false, true, 0, false,
      'Rounded cone. Pointing forward it makes a smooth nose.'),
    cone: K('cone', 'Cone', 'Shapes', [[2,1,1],[3,1,1],[3,2,2],[4,2,2]], true, false, true, 0, false,
      'A pointed cone: the sleekest nose or tail there is.'),
    cyl: K('cyl', 'Round brick', 'Shapes', [[1,1,1],[2,1,2],[1,2,1]], false, false, true, 0, false,
      'An upright round brick: less drag than a square brick from every side.'),
    corner: K('corner', 'Round corner', 'Shapes', [[2,1,2]], true, false, true, 0, false,
      'A brick with one corner rounded off. Turn it so the round side meets the wind.', 4, false),
    arch: K('arch', 'Arch', 'Shapes', [[3,2,1],[4,2,1],[6,2,1]], true, false, true, 0, false,
      'An arch: a top row on two legs, open underneath. Light, and air flows through it.'),
    plate: K('plate', 'Wing plate', 'Wing plates', [[1,1,1],[2,1,1],[4,1,1],[2,1,2],[4,1,2],[2,1,4],[2,1,6],[3,1,6],[4,1,8],[6,1,2],[8,1,2],[4,1,4],[6,1,4],[2,1,8],[4,1,10],[2,1,5],[2,1,9],[4,1,9]], true, false, true, 0, false,
      'Thin flat plate that makes lift. Plates hold only by their studs: lay a second layer across the seams. A long, thin wing glides far.'),
    wedge: K('wedge', 'Wedge plate', 'Wing plates', [[2,1,2],[3,1,2],[4,1,2],[4,1,3],[6,1,3],[2,1,3],[2,1,4],[3,1,6],[3,1,4]], true, false, true, 0, false,
      'A triangle-shaped wing plate for swept and tapered wings. Turn moves the square corner.', 4, false),
    fin: K('fin', 'Fin', 'Wing plates', [[1,1,1],[2,1,1],[2,2,1],[3,2,1],[2,3,1],[3,3,1],[4,3,1],[4,4,1]], false, false, true, 0, false,
      'Upright plate. At the tail it keeps the nose pointing into the wind.'),
    ctrl: K('ctrl', 'Control plate', 'Wing plates', [[1,1,1],[1,1,2],[1,1,3],[1,1,4],[1,1,6]], false, false, true, 0, false,
      'Hinged flat plate that clips to whatever it touches. Near the middle behind the balance point it is an elevator (Up/Down); far out on a wing it is an aileron (roll).'),
    rudder: K('rudder', 'Rudder', 'Wing plates', [[1,1,1],[1,2,1],[1,3,1]], false, false, true, 0, false,
      'Hinged upright plate that clips to whatever it touches. Behind the balance point it turns the nose left and right.'),
    sidestud: K('sidestud', 'Side-stud brick', 'Connectors', [[1,1,1],[2,1,1]], true, false, true, 0, false,
      'A brick with studs on its four sides: pieces touching its sides hold on.'),
    bracket: K('bracket', 'Bracket', 'Connectors', [[1,1,1],[2,1,1]], true, false, true, 0, false,
      'A light L-bracket with one side stud, on the side it faces: the piece touching that side holds on.'),
    hinge: K('hinge', 'Hinge clip', 'Connectors', [[1,1,1],[2,1,1]], true, false, false, 0, false,
      'Joins the two pieces touching its ends.'),
    strut: K('strut', 'Strut', 'Connectors', [[1,1,1],[1,2,1],[1,3,1],[1,4,1]], false, false, false, 0, false,
      'A thin upright post: almost no weight or drag. Joining a wing to something below it far out makes the wing much stronger.'),
    brace: K('brace', 'Wing brace', 'Connectors', [[1,2,2],[1,2,3],[1,3,3],[1,2,4],[1,3,5]], true, false, false, 0, false,
      'A thin diagonal rod that holds whatever touches its two ends. From the body up to a wing far out it stops the wing snapping.', 2, false),
    rubber: K('rubber', 'Rubber motor', 'Engines', [[1,1,1]], false, false, false, 0, true,
      'Free propeller wound by a rubber band. No fuel, fades after 7 seconds. Needs open air ahead.'),
    prop: K('prop', 'Propeller', 'Engines', [[2,1,1]], false, false, false, 120, true,
      'Steady pull that sips fuel. Needs fuel tanks and open air ahead.'),
    turbo: K('turbo', 'Turboprop', 'Engines', [[2,2,2]], false, false, false, 500, true,
      'Strong propeller. Needs fuel tanks and open air ahead.'),
    radial: K('radial', 'Radial engine', 'Engines', [[2,3,3]], false, false, false, 950, true,
      'A big round propeller engine: lots of pull for its fuel, but blunt and heavy. Needs fuel tanks and open air ahead.'),
    jet: K('jet', 'Jet engine', 'Engines', [[3,1,1]], false, false, false, 1600, true,
      'Huge thrust, drinks fuel. Needs fuel tanks and open air behind.'),
    rocket: K('rocket', 'Rocket', 'Engines', [[3,1,1]], false, false, false, 800, true,
      'A 2.5 second kick with its own fuel. Needs open air behind.'),
    // v6.2 engines
    electric: K('electric', 'Electric motor', 'Engines', [[2,1,1]], false, false, false, 80, true,
      'A quiet, light propeller motor with a steady, modest pull. Runs only on battery packs, never on fuel. Needs open air ahead.'),
    pusher: K('pusher', 'Pusher propeller', 'Engines', [[2,1,1]], false, false, false, 200, true,
      'A propeller that pushes from the back: it wants open air behind it, so the nose can stay sleek. Needs fuel tanks.'),
    fan: K('fan', 'Ducted fan', 'Engines', [[2,1,2]], false, false, false, 380, true,
      'A fan inside a duct: works even when boxed in by other pieces. Medium thrust, thirstier than a propeller. Needs fuel tanks.'),
    booster: K('booster', 'Booster', 'Engines', [[4,1,1]], false, false, false, 650, true,
      'A long solid booster: less kick than a rocket but it burns three times as long, with its own fuel. Once lit it cannot be switched off. Heavy.'),
    ramjet: K('ramjet', 'Ramjet', 'Engines', [[3,1,1]], false, false, false, 1300, true,
      'Almost no thrust below 144 km/h, strong and light above it. Light it with a high ramp, a dive or a rocket. Needs fuel and open air ahead and behind.'),
    battery: K('battery', 'Battery pack', 'Gear', [[1,1,1],[2,1,1],[2,1,2]], true, false, false, 0, false,
      'Power for electric motors. Heavy, and it does not get lighter as it drains.'),
    fuel: K('fuel', 'Fuel tank', 'Gear', [[1,1,1],[2,1,1],[2,1,2],[3,1,1]], true, false, false, 0, false,
      'Fuel for propellers, turboprops and jets. Heavy when full: keep it near the balance point.'),
    wheel: K('wheel', 'Wheel', 'Gear', [[1,1,1]], false, false, false, 0, false,
      'On the bottom of the plane it lets you roll on after touchdown.'),
    gear: K('gear', 'Landing gear', 'Gear', [[1,2,1],[1,3,1]], false, false, false, 0, false,
      'A leg with a wheel at the bottom. On the bottom of the plane it lets you roll on after touchdown.'),
    spring: K('spring', 'Launch spring', 'Gear', [[1,1,1]], false, false, false, 0, false,
      'Adds launch speed (4 springs at most count).'),
    chute: K('chute', 'Parachute', 'Gear', [[1,1,1]], false, false, false, 0, false,
      'Opens near the ground for a soft landing.'),
    balloon: K('balloon', 'Balloon', 'Gear', [[2,2,2]], false, false, false, 0, false,
      'Lifts the plane but leaks: empty after 35 seconds. Big and draggy.'),
    window: K('window', 'Window brick', 'Details', [[1,1,1],[2,1,1]], true, false, true, 0, false,
      'A brick with a round window.'),
    tile: K('tile', 'Smooth tile', 'Details', [[1,1,1],[2,1,1],[2,1,2],[4,1,2]], true, false, true, 0, false,
      'A thin smooth tile with no studs on top: nothing holds on top of it. Smooths the skin a little.'),
    antenna: K('antenna', 'Antenna', 'Details', [[1,2,1],[1,3,1]], false, false, false, 0, false,
      'A thin rod. Weighs almost nothing.'),
    pilot: K('pilot', 'Pilot', 'Details', [[1,2,1]], false, false, false, 0, false,
      'A little pilot. Land softly with a pilot on board for bonus coins; a crash pays none.'),
    lamp: K('lamp', 'Lamp', 'Details', [[1,1,1]], false, false, false, 0, false,
      'A small light that glows in fog and at night.')
  };
  // the table above lists heights in bricks; the grid counts layers (3 per brick). Thin kinds are one layer.
  Object.keys(KINDS).forEach(function (k) { if (!THIN[k]) KINDS[k].sizes = KINDS[k].sizes.map(function (s) { return [s[0], s[1] * 3, s[2]]; }); });
  var KIND_ORDER = ['brick','foam','metal','glass','slope','curve','round','cone','cyl','corner','arch','plate','wedge','fin','ctrl','rudder',
    'sidestud','bracket','hinge','strut','brace','rubber','electric','prop','pusher','fan','turbo','booster','rocket','radial','ramjet','jet','fuel','battery','wheel','gear','spring','chute','balloon',
    'window','tile','antenna','pilot','lamp'];

  // physical numbers: m kg per cell (mp per piece), fc/rc front/rear face drag, xf cross-flow factor
  var PHYS = {
    brick: { m: 1.0, fc: 1.0, rc: 0.2 }, foam: { m: 0.25, fc: 1.0, rc: 0.2 }, metal: { m: 5.0, fc: 1.0, rc: 0.2 },
    glass: { m: 0.6, fc: 0.55, rc: 0.15 }, slope: { m: 0.6, xf: 0.8 }, round: { m: 0.7, xf: 0.7 },
    curve: { m: 0.6, xf: 0.7 }, cone: { m: 0.6, xf: 0.65 }, cyl: { m: 0.9, fc: 0.5, rc: 0.12, xf: 0.6 },
    corner: { m: 0.9, xf: 0.8 }, arch: { m: 0.6, fc: 0.75, rc: 0.15 },
    plate: { m: 0.2, fc: 0.012, rc: 0.006 }, wedge: { m: 0.2, fc: 0.012, rc: 0.006 }, ctrl: { m: 0.3, fc: 0.012, rc: 0.006 },
    fin: { m: 0.25, fc: 0.012, rc: 0.006 }, rudder: { m: 0.3, fc: 0.012, rc: 0.006 },
    sidestud: { m: 1.0, fc: 1.0, rc: 0.2 }, bracket: { m: 0.4, fc: 0.6, rc: 0.15 }, hinge: { m: 0.4, fc: 0.5, rc: 0.15 },
    strut: { m: 0.08, fc: 0.03, rc: 0.01 }, brace: { m: 0.1, fc: 0.03, rc: 0.01 },
    rubber: { mp: 0.8, fc: 0.45, rc: 0.15, thrust: 40, look: 1 },
    prop: { mp: 3, fc: 0.5, rc: 0.15, thrust: 90, burn: 0.8, look: 1 },
    turbo: { mp: 8, fc: 0.6, rc: 0.15, thrust: 240, burn: 1.6, look: 1 },
    radial: { mp: 9, fc: 0.85, rc: 0.2, thrust: 360, burn: 1.7, look: 1 },
    jet: { mp: 14, fc: 0.35, rc: 0.12, thrust: 600, burn: 1.6, look: -1 },
    rocket: { mp: 8, fc: 0.3, rc: 0.12, thrust: 1600, look: -1 },
    electric: { mp: 1.6, fc: 0.45, rc: 0.15, thrust: 60, drain: 0.75, look: 1 },
    pusher: { mp: 3, fc: 0.35, rc: 0.5, thrust: 95, burn: 0.8, look: -1 },
    fan: { mp: 5, fc: 0.4, rc: 0.15, thrust: 150, burn: 1.5, look: 0 },
    booster: { mp: 14, fc: 0.3, rc: 0.12, thrust: 220, look: -1 },
    ramjet: { mp: 5, fc: 0.25, rc: 0.12, thrust: 700, burn: 2.2, look: 2 },
    battery: { m: 2.5, fc: 1.0, rc: 0.2 },
    fuel: { m: 0.4, fc: 1.0, rc: 0.2 }, wheel: { m: 0.8, fc: 0.5, rc: 0.1 }, gear: { m: 0.45, fc: 0.35, rc: 0.1, xf: 0.4 },
    spring: { m: 1.5, fc: 0.9, rc: 0.2 }, chute: { m: 0.8, fc: 0.8, rc: 0.2 }, balloon: { mp: 1.6, fc: 0.45, rc: 0.08, lift: 45 },
    window: { m: 0.9, fc: 1.0, rc: 0.2 }, tile: { m: 0.3, fc: 0.1, rc: 0.05, xf: 0.5 }, antenna: { m: 0.02, fc: 0.02, rc: 0.01 },
    pilot: { mp: 0.6, fc: 0.6, rc: 0.15 }, lamp: { m: 0.15, fc: 0.5, rc: 0.15 }
  };
  var FUEL_UNITS = { 1: 3, 2: 7, 3: 11, 4: 15 };   // by cell count

  var RAMPS = [
    { h: 16, v: 17, cost: 0 }, { h: 20, v: 19, cost: 100 }, { h: 32, v: 22, cost: 300 },
    { h: 48, v: 26, cost: 800 }, { h: 70, v: 30, cost: 2000 }, { h: 100, v: 35, cost: 4500 }
  ];

  /* ---------------- helpers ---------------- */
  function num(v, d) { v = +v; return isFinite(v) ? v : d; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function wrapA(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
  function isInt(v) { return typeof v === 'number' && v === (v | 0); }
  function cidx(x, y, z) { return x + GX * (y + GY * z); }
  function sgn(v) { return v < 0 ? -1 : 1; }
  function ownsKind(state, k) {
    var d = KINDS[k]; if (!d) return false; if (!d.cost) return true;
    return !!(state && Array.isArray(state.owned) && state.owned.indexOf(k) >= 0);
  }
  function rampOf(state) { return RAMPS[clamp(Math.floor(num(state && state.ramp, 0)), 0, RAMPS.length - 1)]; }
  // size at r=0 of an oriented piece
  function baseSize(p, d) { return (d.swap && (p.r & 1)) ? [p.sz, p.sy, p.sx] : [p.sx, p.sy, p.sz]; }
  function shapeOk(p) {
    if (!p || typeof p !== 'object') return false;
    var d = KINDS.hasOwnProperty(p.k) ? KINDS[p.k] : null; if (!d) return false;
    if (!isInt(p.x) || !isInt(p.y) || !isInt(p.z) || !isInt(p.sx) || !isInt(p.sy) || !isInt(p.sz)) return false;
    var r = p.r == null ? 0 : p.r; if (!isInt(r) || r < 0 || r > 3 || (d.turn && r >= d.rot)) return false;
    var b = baseSize({ r: r, sx: p.sx, sy: p.sy, sz: p.sz }, d), ok = false;
    // a thin kind may also be a legacy thick one (sy = 3, from a v3 save): the palette no longer offers it, but it stays valid
    var by = THIN[p.k] && b[1] === 3 ? 1 : b[1];
    for (var i = 0; i < d.sizes.length; i++) { var s = d.sizes[i]; if (s[0] === b[0] && s[1] === by && s[2] === b[2]) { ok = true; break; } }
    return ok;
  }
  function inside(p) { return p.x >= 0 && p.y >= 0 && p.z >= 0 && p.x + p.sx <= GX && p.y + p.sy <= GY && p.z + p.sz <= GZ; }
  function validPiece(p) { return shapeOk(p) && inside(p); }
  function normPiece(p) {
    var d = KINDS[p.k];
    var q = { k: p.k, x: p.x, y: p.y, z: p.z, sx: p.sx, sy: p.sy, sz: p.sz,
      r: d.turn ? ((p.r | 0) % d.rot) : 0, u: d.flip && p.u === 1 ? 1 : 0,
      c: d.colorable ? clamp(p.c | 0, 0, COLORS.length - 1) : 0 };
    if (typeof p.g === 'string' && p.g && p.g.length <= 40) q.g = p.g;   // v6 quick-build group tag
    return q;
  }

  /* ---------------- shapes: which cells of the box a piece fills ---------------- */
  var PARTIAL = { wedge: 1, corner: 1, arch: 1, brace: 1, cone: 1 };
  var _shape = {};
  // local cell offsets [dx,dy,dz,...] of a shaped piece, or null when it fills its whole box
  function shapeOffs(p) {
    if (!PARTIAL[p.k]) return null;
    var sx = p.sx | 0, sy = p.sy | 0, sz = p.sz | 0, r = (p.r | 0) & 3, key = p.k + sx + ',' + sy + ',' + sz + ',' + r;
    var o = _shape[key]; if (o) return o;
    o = [];
    var i, j, dy, u, v;
    if (p.k === 'wedge' || p.k === 'corner') {
      // r names the footprint corner with the right angle (wedge) / the square corner (corner): 0 (min x,min z) 1 (min x,max z) 2 (max x,max z) 3 (max x,min z)
      for (j = 0; j < sz; j++) for (i = 0; i < sx; i++) {
        u = (r === 0 || r === 1) ? i + 0.5 : sx - i - 0.5;
        v = (r === 0 || r === 3) ? j + 0.5 : sz - j - 0.5;
        // a cell whose centre lies exactly on a wedge's long edge goes to r 0 and 1 only, so two wedges (r 0 + 2, or 1 + 3) fill one box
        var sw = u / sx + v / sz, inn = p.k === 'wedge' ? (sw < 1 - 1e-9 || (sw <= 1 + 1e-9 && r < 2)) : ((u / sx) * (u / sx) + (v / sz) * (v / sz) <= 1 + 1e-9);
        if (inn) for (dy = 0; dy < sy; dy++) o.push(i, dy, j);
      }
    } else if (p.k === 'arch') {
      var alongX = sx >= sz, L = alongX ? sx : sz;
      for (i = 0; i < L; i++) for (dy = 0; dy < sy; dy++) {
        if (dy >= sy - 3 || i === 0 || i === L - 1) { if (alongX) o.push(i, dy, 0); else o.push(0, dy, i); }   // top row = one brick (3 layers)
      }
    } else if (p.k === 'cone') {
      // a cone pointing toward r: its round cross-section (W cells wide, sy layers tall) shrinks linearly to a point at the tip.
      // A cell is filled when the cone's cross-section at the slab's wide side reaches into it (so the drawn cone always fits).
      var alongZ = (r & 1) === 1, Lc = alongZ ? sz : sx, Wc = alongZ ? sx : sz, tipHi = r === 0 || r === 1;
      for (i = 0; i < Lc; i++) {
        var slab = tipHi ? i : Lc - 1 - i, g = 1 - slab / Lc, rw = Wc / 2 * g, rh = sy / 2 * g;
        for (j = 0; j < Wc; j++) for (dy = 0; dy < sy; dy++) {
          var dj = Math.max(0, Math.abs(j + 0.5 - Wc / 2) - 0.5), dh = Math.max(0, Math.abs(dy + 0.5 - sy / 2) - 0.5);
          if ((dj / rw) * (dj / rw) + (dh / rh) * (dh / rh) < 1 - 1e-9) { if (alongZ) o.push(j, dy, i); else o.push(i, dy, j); }
        }
      }
    } else if (p.k === 'brace') {
      // a rod in the Y-Z plane: r=0 rises toward +Z (low end at min z), r=1 rises toward -Z
      // each end is a brick-height lug (3 layers), so a migrated v3 brace fills the same space
      var e3 = Math.min(3, sy >> 1), zl = (r & 1) ? sz - 1 : 0, zh = (r & 1) ? 0 : sz - 1;
      for (dy = 0; dy < e3; dy++) o.push(0, dy, zl);
      for (dy = sy - e3; dy < sy; dy++) o.push(0, dy, zh);
    }
    _shape[key] = o;
    return o;
  }
  // grid indices of a (valid, inside) piece's cells, appended to out
  function cellsOf(p, out) {
    var off = shapeOffs(p), x, y, z;
    if (off) { for (var t = 0; t < off.length; t += 3) out.push(cidx(p.x + off[t], p.y + off[t + 1], p.z + off[t + 2])); }
    else for (z = p.z; z < p.z + p.sz; z++) for (y = p.y; y < p.y + p.sy; y++) for (x = p.x; x < p.x + p.sx; x++) out.push(cidx(x, y, z));
    return out;
  }
  function pieceCells(p) {
    var out = []; if (!p) return out;
    var sx = Math.max(0, p.sx | 0), sy = Math.max(0, p.sy | 0), sz = Math.max(0, p.sz | 0);
    var q = { k: p.k, x: p.x | 0, y: p.y | 0, z: p.z | 0, sx: sx, sy: sy, sz: sz, r: p.r | 0 };
    var off = shapeOffs(q);
    if (off) { for (var t = 0; t < off.length; t += 3) out.push({ x: q.x + off[t], y: q.y + off[t + 1], z: q.z + off[t + 2] }); return out; }
    for (var dz = 0; dz < sz; dz++) for (var dy = 0; dy < sy; dy++) for (var dx = 0; dx < sx; dx++)
      out.push({ x: q.x + dx, y: q.y + dy, z: q.z + dz });
    return out;
  }
  var _mark = new Int32Array(NC), _stamp = 0;
  function canPlace(pieces, piece) {
    if (!validPiece(piece)) return false;
    var n = pieces ? pieces.length : 0, mine = cellsOf(piece, []), i, j;
    _stamp++; if (_stamp > 2e9) { _mark.fill(0); _stamp = 1; }
    for (i = 0; i < mine.length; i++) _mark[mine[i]] = _stamp;
    var buf = [];
    for (i = 0; i < n; i++) {
      var q = pieces[i]; if (!q || q === piece || !validPiece(q)) continue;
      if (!(piece.x < q.x + q.sx && q.x < piece.x + piece.sx && piece.y < q.y + q.sy && q.y < piece.y + piece.sy &&
          piece.z < q.z + q.sz && q.z < piece.z + piece.sz)) continue;
      buf.length = 0; cellsOf(q, buf);
      for (j = 0; j < buf.length; j++) if (_mark[buf[j]] === _stamp) return false;
    }
    return true;
  }
  // fills occ with piece indices; returns list of accepted indices
  var _cb = [];
  function fillOcc(ps, occ) {
    occ.fill(-1);
    var idx = [];
    for (var i = 0; i < ps.length && i < 32000; i++) {
      var p = ps[i]; if (!validPiece(p)) continue;
      _cb.length = 0; cellsOf(p, _cb);
      var clash = false, t;
      for (t = 0; t < _cb.length; t++) if (occ[_cb[t]] >= 0) { clash = true; break; }
      if (clash) continue;
      for (t = 0; t < _cb.length; t++) occ[_cb[t]] = i;
      idx.push(i);
    }
    return idx;
  }
  function occupancy(pieces) { var occ = new Int16Array(NC); fillOcc(Array.isArray(pieces) ? pieces : [], occ); return occ; }
  function mirrorR(k, r) {
    if (k === 'wedge' || k === 'corner') return [1, 0, 3, 2][r & 3];
    if (k === 'brace') return (r & 1) ^ 1;
    return r === 1 ? 3 : r === 3 ? 1 : r;
  }
  // axis (v6.1): 0 = the middle is the stud row z = CZ, 1 = the line between rows CZ and CZ+1
  function axisOf(a) { return a === 1 || a === '1' ? 1 : 0; }
  function axisZ(state) { return CZ + 0.5 + 0.5 * axisOf(state && state.axis); }
  // kinds whose turned forms r=1 and r=3 are the same shape: a centred one is its own mirror
  var NONDIR = { brick: 1, foam: 1, metal: 1, glass: 1, plate: 1, tile: 1, fuel: 1, window: 1, sidestud: 1, hinge: 1, arch: 1, battery: 1 };
  function mirrorPiece(p, axis) {
    if (!p) return null;
    var z2 = 2 * CZ + 1 + axisOf(axis) - p.z - p.sz, r = p.r | 0, r2 = mirrorR(p.k, r);
    if (z2 === p.z && (r2 === r || NONDIR[p.k])) return null;
    var m = { k: p.k, x: p.x, y: p.y, z: z2, sx: p.sx, sy: p.sy, sz: p.sz, r: r2, u: p.u | 0, c: p.c | 0 };
    if (typeof p.g === 'string') m.g = p.g;
    return m;
  }
  function copyPieces(ps) { return ps.map(function (p) { return normPiece(p); }); }
  function cleanPieces(arr) {
    var out = []; if (!Array.isArray(arr)) return out;
    var occ = new Int16Array(NC).fill(-1), cb = [];
    for (var i = 0; i < arr.length && out.length < 4000; i++) {
      var p = arr[i]; if (!validPiece(p)) continue;
      var q = normPiece(p), clash = false, t;
      cb.length = 0; cellsOf(q, cb);
      for (t = 0; t < cb.length; t++) if (occ[cb[t]] >= 0) { clash = true; break; }
      if (clash) continue;
      for (t = 0; t < cb.length; t++) occ[cb[t]] = out.length;
      out.push(q);
    }
    return out;
  }

  /* ---------------- the stud rule ---------------- */
  // can piece p hold a neighbour through its side face in direction d (0 +X, 1 +Z, 2 -X, 3 -Z)? returns the clip strength or 0
  function sideHold(p, d) {
    switch (p.k) {
      case 'ctrl': case 'rudder': return J_CLIP;
      case 'brace': return J_BRACE;
      case 'sidestud': return J_SIDESTUD;
      case 'bracket': return (p.r & 3) === d ? J_BRACKET : 0;
      case 'hinge': return ((p.r & 1) === (d & 1)) ? J_HINGE : 0;
      default: return 0;
    }
  }
  // strength of a stud joint between lower piece a and upper piece b: a tile has no studs, so nothing (not even a clip or brace) holds on top of it
  function studHold(a, b) {
    if (a.k === 'tile') return 0;
    if (a.k === 'brace' || b.k === 'brace') return J_BRACE;
    if (a.k === 'strut' || b.k === 'strut') return J_STRUT;
    return J_STUD;
  }
  // kind codes for the hot joint loop: 0 plain, 1 tile, 2 strut, 5 brace (studs); >= KC_CLIP may hold through side faces
  var KC_CLIP = 4, KCODE = {};
  Object.keys(KINDS).forEach(function (k) { KCODE[k] = k === 'tile' ? 1 : k === 'strut' ? 2 : k === 'brace' ? 5 : (k === 'ctrl' || k === 'rudder') ? 6 : (k === 'sidestud' || k === 'bracket' || k === 'hinge') ? 4 : 0; });
  function studHoldC(a, b) {   // codes of the lower and upper piece
    if (a === 1) return 0;
    if (a === 5 || b === 5) return J_BRACE;
    if (a === 2 || b === 2) return J_STRUT;
    return J_STUD;
  }
  var _jh = new Int32Array(1 << 16), _kc = new Uint8Array(4096);
  var _occA = new Int16Array(NC);
  function attaches(pieces, piece) {
    if (!Array.isArray(pieces) || !pieces.length) return true;
    if (!piece || !KINDS.hasOwnProperty(piece.k)) return false;
    var others = pieces.filter(function (q) { return q !== piece; });
    if (!others.length) return true;
    var occ = _occA; fillOcc(others, occ);
    var q = { k: piece.k, x: piece.x | 0, y: piece.y | 0, z: piece.z | 0, sx: piece.sx | 0, sy: piece.sy | 0, sz: piece.sz | 0, r: piece.r | 0 };
    var cells = pieceCells(q), own = {}, i;
    for (i = 0; i < cells.length; i++) {
      var cx0 = cells[i].x, cy0 = cells[i].y, cz0 = cells[i].z;
      if (cx0 < 0 || cy0 < 0 || cz0 < 0 || cx0 >= GX || cy0 >= GY || cz0 >= GZ) continue;
      var c0 = cidx(cx0, cy0, cz0); if (occ[c0] >= 0) return false;   // it would overlap a piece: it cannot be placed there
      own[c0] = 1;
    }
    for (i = 0; i < cells.length; i++) {
      var x = cells[i].x, y = cells[i].y, z = cells[i].z, b;
      if (x < 0 || y < 0 || z < 0 || x >= GX || y >= GY || z >= GZ) continue;
      var c = cidx(x, y, z);
      if (own[c + GX] && own[c - GX] && own[c + 1] && own[c - 1] && own[c + GX * GY] && own[c - GX * GY]) continue;   // an inner cell
      if (y + 1 < GY && (b = occ[c + GX]) >= 0 && studHold(q, others[b]) > 0) return true;
      if (y > 0 && (b = occ[c - GX]) >= 0 && studHold(others[b], q) > 0) return true;
      var nb = [x + 1 < GX ? c + 1 : -1, z + 1 < GZ ? c + GX * GY : -1, x > 0 ? c - 1 : -1, z > 0 ? c - GX * GY : -1];
      for (var d = 0; d < 4; d++) {
        if (nb[d] < 0 || (b = occ[nb[d]]) < 0) continue;
        if (sideHold(q, d) > 0 || sideHold(others[b], (d + 2) & 3) > 0) return true;
      }
    }
    return false;
  }

  /* ---------------- weather ---------------- */
  var WEATHERS = [
    { id: 'clear', name: 'Clear', desc: 'Calm air and sunshine: perfect flying weather.' },
    { id: 'tailwind', name: 'Tailwind', desc: 'A steady wind from behind pushes you along the runway.' },
    { id: 'headwind', name: 'Headwind', desc: 'A steady wind blows against you down the runway.' },
    { id: 'crosswind', name: 'Crosswind', desc: 'A steady wind from the side pushes you off the runway line.' },
    { id: 'thermals', name: 'Rising air', desc: 'Warm air rises under the puffy clouds: fly through it to climb.' },
    { id: 'drizzle', name: 'Drizzle', desc: 'Light rain: a wet plane is heavier and its wings lift a little less.' },
    { id: 'storm', name: 'Storm', desc: 'Heavy rain, strong gusts and lightning. Rough flying.' },
    { id: 'fog', name: 'Fog', desc: 'Thick fog: you see the ground late.' },
    { id: 'night', name: 'Night', desc: 'Flying in the dark: lamps on your plane glow.' },
    { id: 'fognight', name: 'Foggy night', desc: 'Dark and foggy: lamps help you see your plane.' },
    { id: 'stormcross', name: 'Stormy crosswind', desc: 'A strong side wind, gusts and rain.' }
  ];
  var W_BONUS = { clear: 1, tailwind: 1, headwind: 1.3, crosswind: 1.2, thermals: 1.1, drizzle: 1.15, storm: 1.6, fog: 1.15, night: 1.2, fognight: 1.35, stormcross: 1.8 };
  var W_TIPS = {
    clear: ['A long, thin wing and a pointed nose go furthest.'],
    tailwind: ['A big, light wing rides the tailwind furthest.'],
    headwind: ['A heavier, sleeker plane loses less to a headwind.', 'Fly a little faster than usual into the wind.'],
    crosswind: ['Add fin area for the crosswind.', 'Keep the plane symmetric: a lopsided plane drifts even more.'],
    thermals: ['A light plane with a long wing climbs best in rising air.', 'Steer under the clouds: that is where the air rises.'],
    drizzle: ['Rain makes the plane heavier: a bigger wing helps.'],
    storm: ['Gusts snap weak wings: overlap the plates and add braces or struts.', 'Keep Flight assist on in the storm.'],
    fog: ['Watch the height on the screen: the ground appears late in fog.'],
    night: ['Lamps make your plane easy to see at night.'],
    fognight: ['Lamps make your plane easy to see in the dark.', 'Watch the height on the screen: the ground appears late.'],
    stormcross: ['Add fin area and overlap the wing plates well: gusts snap weak wings.', 'Keep Flight assist on.']
  };
  function wName(id) { for (var i = 0; i < WEATHERS.length; i++) if (WEATHERS[i].id === id) return WEATHERS[i]; return null; }
  function sideWord(wz) { return wz > 0 ? 'from the left' : 'from the right'; }   // wind toward +Z blows from the plane's left
  // a weather object of a given kind; rnd: function -> [0,1)
  function mkW(id, rnd, seed) {
    var c = wName(id) || WEATHERS[0];
    var w = { id: c.id, name: c.name, desc: c.desc, seed: seed | 0, wind: { x: 0, z: 0 }, gust: 0, lift: 0, rain: 0, fog: 0, night: false, storm: false,
      bonus: W_BONUS[c.id] || 1, tips: (W_TIPS[c.id] || []).slice(0, 2) };
    var s, side = rnd() < 0.5 ? -1 : 1;
    switch (c.id) {
      case 'clear': w.wind.x = Math.round((rnd() - 0.5) * 2 * 10) / 10; w.gust = 0.3; break;
      case 'tailwind': s = Math.round(3 + rnd() * 3); w.wind.x = s; w.gust = 0.6; w.desc = 'A steady ' + s + ' m/s wind from behind pushes you along the runway.'; break;
      case 'headwind': s = Math.round(3 + rnd() * 3); w.wind.x = -s; w.gust = 0.6; w.desc = 'A steady ' + s + ' m/s wind blows against you down the runway.'; break;
      case 'crosswind': s = Math.round(4 + rnd() * 3); w.wind.z = side * s; w.wind.x = Math.round((rnd() - 0.5) * 2 * 10) / 10; w.gust = 0.8;
        w.desc = 'A steady ' + s + ' m/s wind ' + sideWord(w.wind.z) + '.'; break;
      case 'thermals': w.lift = Math.round((0.6 + 0.4 * rnd()) * 100) / 100; w.wind.x = Math.round(rnd() * 15) / 10; w.gust = 0.8; break;
      case 'drizzle': w.rain = Math.round((0.35 + 0.3 * rnd()) * 100) / 100; w.wind.x = Math.round((rnd() - 0.5) * 3 * 10) / 10; w.gust = 1; w.fog = 0.2; break;
      case 'storm': s = Math.round(3 + rnd() * 3); w.wind.x = Math.round(s * (rnd() - 0.5) * 2 * 10) / 10; w.wind.z = Math.round(side * Math.sqrt(Math.max(0, s * s - w.wind.x * w.wind.x)) * 10) / 10;
        w.gust = Math.round((2.2 + 1.2 * rnd()) * 10) / 10; w.rain = 0.9; w.fog = 0.35; w.storm = true; break;
      case 'fog': w.fog = Math.round((0.6 + 0.3 * rnd()) * 100) / 100; w.wind.x = Math.round((rnd() - 0.5) * 2 * 10) / 10; w.gust = 0.2; break;
      case 'night': w.night = true; w.wind.x = Math.round((rnd() - 0.5) * 3 * 10) / 10; w.gust = 0.4; break;
      case 'fognight': w.night = true; w.fog = Math.round((0.5 + 0.3 * rnd()) * 100) / 100; w.wind.x = Math.round((rnd() - 0.5) * 2 * 10) / 10; w.gust = 0.2; break;
      case 'stormcross': s = Math.round(5 + rnd() * 2); w.wind.z = side * s; w.wind.x = Math.round((rnd() - 0.5) * 2 * 10) / 10;
        w.gust = Math.round((2 + 1 * rnd()) * 10) / 10; w.rain = 0.7; w.fog = 0.3; w.storm = true;
        w.desc = 'A strong ' + s + ' m/s wind ' + sideWord(w.wind.z) + ', gusts and rain.'; break;
    }
    return w;
  }
  // a seeded random stream (mulberry32)
  function seeded(seed) {
    var a = seed | 0;
    return function () { a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  // public: the weather of a catalogue id, the same every time for the same seed
  function makeWeather(id, seed) {
    seed = Math.floor(num(seed, 1)) | 0;
    return mkW(wName(id) ? id : 'clear', seeded(seed ^ 0x5bd1e995), seed);
  }
  var W_WEIGHT = {   // [base, extra per ramp level]
    clear: [3, 0], tailwind: [2, 0], headwind: [1.2, 0.2], crosswind: [1.2, 0.2], thermals: [1.5, 0.1], drizzle: [1, 0.2],
    fog: [0.8, 0.1], night: [0.8, 0.15], storm: [0.2, 0.3], fognight: [0.2, 0.2], stormcross: [0.1, 0.25]
  };
  function rollWeather(state) {
    state = state || {};
    var seed = (Math.random() * 2147483647) | 0, rnd = Math.random;
    if (Math.floor(num(state.flights, 0)) < 2) return mkW('clear', rnd, seed);
    var lv = clamp(Math.floor(num(state.ramp, 0)), 0, RAMPS.length - 1), tot = 0, k;
    for (k in W_WEIGHT) tot += W_WEIGHT[k][0] + W_WEIGHT[k][1] * lv;
    var pick = rnd() * tot;
    for (k in W_WEIGHT) { pick -= W_WEIGHT[k][0] + W_WEIGHT[k][1] * lv; if (pick <= 0) return mkW(k, rnd, seed); }
    return mkW('clear', rnd, seed);
  }
  // a clean copy of a stored weather object (null if it is not one)
  function normWeather(w) {
    if (!w || typeof w !== 'object') return null;
    var c = wName(w.id) || WEATHERS[0];
    var o = { id: c.id, name: typeof w.name === 'string' && w.name ? w.name.slice(0, 40) : c.name,
      desc: typeof w.desc === 'string' && w.desc ? w.desc.slice(0, 160) : c.desc,
      seed: Math.floor(num(w.seed, 1)) | 0,
      wind: { x: clamp(num(w.wind && w.wind.x, 0), -15, 15), z: clamp(num(w.wind && w.wind.z, 0), -15, 15) },
      gust: clamp(num(w.gust, 0), 0, 8), lift: clamp(num(w.lift, 0), 0, 1), rain: clamp(num(w.rain, 0), 0, 1), fog: clamp(num(w.fog, 0), 0, 1),
      night: w.night === true, storm: w.storm === true, bonus: clamp(num(w.bonus, 1), 1, 3), tips: [] };
    if (Array.isArray(w.tips)) w.tips.forEach(function (t) { if (typeof t === 'string' && o.tips.length < 2) o.tips.push(t.slice(0, 120)); });
    return o;
  }
  function hash01(a, b) {
    var h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  var TH_X0 = 50, TH_BIN = 130;     // rising-air columns: at most one per 130 m of runway, from 50 m on
  function thermalOf(w, i) {
    var sd = w.seed | 0, L = w.lift || 0;
    if (!(L > 0) || i < 0 || hash01(sd, i * 8 + 1) >= 0.25 + 0.7 * L) return null;
    var r = 22 + 16 * hash01(sd, i * 8 + 4);
    return { x: TH_X0 + (i + 0.2 + 0.6 * hash01(sd, i * 8 + 2)) * TH_BIN, z: (hash01(sd, i * 8 + 3) - 0.5) * 36, r: r,
      w: L * (1.4 + 1.6 * hash01(sd, i * 8 + 5)) };
  }
  function thermals(weather, xMin, xMax) {
    var out = [], w = weather; if (!w || !(w.lift > 0)) return out;
    xMin = num(xMin, 0); xMax = num(xMax, 0);
    var i0 = Math.max(0, Math.floor((xMin - TH_X0) / TH_BIN) - 1), i1 = Math.min(i0 + 4000, Math.floor((xMax - TH_X0) / TH_BIN) + 1);
    for (var i = i0; i <= i1; i++) { var t = thermalOf(w, i); if (t && t.x + t.r >= xMin && t.x - t.r <= xMax) out.push(t); }
    return out;
  }
  // air velocity (m/s, world) at a point and time: steady wind + gusts + rising/sinking air. Cheap and deterministic from weather.seed.
  function airAt(w, x, y, z, t) {
    var o = { x: 0, y: 0, z: 0 };
    if (!w) return o;
    x = num(x, 0); y = num(y, 0); z = num(z, 0); t = num(t, 0);
    var wx = num(w.wind && w.wind.x, 0), wz = num(w.wind && w.wind.z, 0), g = num(w.gust, 0), L = num(w.lift, 0);
    var prof = y <= 0 ? 0.6 : 0.6 + 0.4 * Math.min(1, y / 25);      // the wind is weaker near the ground
    o.x = wx * prof; o.z = wz * prof;
    if (g > 0) {
      var sd = w.seed | 0, p1 = (sd % 997) * 0.37, p2 = (sd % 991) * 0.53, p3 = (sd % 983) * 0.71;
      var sx = x - wx * t, sz = z - wz * t;                          // the gust pattern drifts with the wind and changes slowly
      var s1 = Math.sin(0.13 * sx + 0.03 * sz + 0.7 * t + p1), s2 = Math.sin(0.071 * sx - 0.05 * sz + 0.43 * t + p2);
      var s3 = Math.sin(0.08 * sz + 0.031 * sx + 0.9 * t + p3), s4 = Math.sin(0.23 * sx + 0.06 * sz + 0.12 * y + 1.3 * t + p2 * 1.7);
      var burst = w.storm ? 1 + 0.5 * s1 * s2 : 1;
      o.x += g * (0.5 * s1 + 0.35 * s2) * burst;
      o.z += g * (0.45 * s3 + 0.3 * s2) * burst;
      o.y += g * 0.25 * (s4 + 0.5 * s3) * burst * Math.min(1, Math.max(0, y) / 6);
    }
    if (L > 0) {
      var ib = Math.floor((x - TH_X0) / TH_BIN), fy = Math.min(1, Math.max(0, y) / 10);
      for (var i = ib - 1; i <= ib + 1; i++) {
        var th = thermalOf(w, i); if (!th) continue;
        var dx = x - th.x, dz = z - th.z, d = Math.sqrt(dx * dx + dz * dz);
        if (d > 3 * th.r) continue;
        var q = d / th.r, e = (d - 1.7 * th.r) / (0.45 * th.r);
        o.y += fy * th.w * (Math.exp(-q * q) - 0.2 * Math.exp(-e * e));
      }
    }
    return o;
  }

  /* ---------------- templates ---------------- */
  // entries: [k, x, y, z, sx, sy, sz, r, u, c]; every off-centre piece is mirrored
  function build(list) {
    var out = [];
    list.forEach(function (e) {
      var p = { k: e[0], x: e[1], y: e[2], z: e[3], sx: e[4], sy: e[5], sz: e[6], r: e[7] || 0, u: e[8] || 0, c: e[9] || 0 };
      out.push(p);
      var m = mirrorPiece(p); if (m) out.push(m);
    });
    return out;
  }
  function full(list) { return list.map(function (e) { return { k: e[0], x: e[1], y: e[2], z: e[3], sx: e[4], sy: e[5], sz: e[6], r: e[7] || 0, u: e[8] || 0, c: e[9] || 0 }; }); }
  // heights in layers (a brick is 3 layers, a plate 1): every wing is two thin plate layers that overlap across the seams
  var TEMPLATES = [
    { name: 'Bluebird', desc: 'The starter: a brick body on a long wing of two thin, overlapping plate layers, ailerons at the tips, a tailplane with elevators, a fin with a rudder and a rubber motor on the nose.',
      pieces: build([
        ['plate', 15, 0, 10, 2, 1, 9, 0, 0, 10], ['plate', 6, 0, 10, 2, 1, 9, 0, 0, 10], ['brick', 6, 1, 14, 8, 3, 1, 0, 0, 6],
        ['brick', 14, 1, 14, 8, 3, 1, 0, 0, 6], ['brick', 22, 1, 14, 4, 3, 1, 0, 0, 6], ['metal', 26, 1, 14, 1, 3, 1], ['rubber', 27, 1, 14, 1, 3, 1],
        ['slope', 9, 4, 14, 3, 3, 1, 2, 0, 6], ['brick', 12, 4, 14, 6, 3, 1, 0, 0, 6], ['glass', 18, 4, 14, 3, 3, 1],
        ['brick', 21, 4, 14, 4, 3, 1, 0, 0, 6], ['slope', 25, 4, 14, 3, 3, 1, 0, 0, 2], ['fin', 6, 4, 14, 3, 9, 1],
        ['rudder', 5, 4, 14, 1, 9, 1, 0, 0, 2], ['ctrl', 5, 0, 10, 1, 1, 4], ['plate', 15, 1, 6, 2, 1, 8, 0, 0, 10],
        ['plate', 15, 0, 4, 2, 1, 6, 0, 0, 10], ['plate', 15, 1, 4, 2, 1, 2, 0, 0, 10], ['ctrl', 14, 0, 4, 1, 1, 4]
      ]) },
    { name: 'Long glider', desc: 'A light foam body under a very long, thin wing that spans the whole plate, built from thin plates that overlap across every seam, with a third layer under the root. Slow, gentle and far.',
      pieces: build([
        ['foam', 4, 0, 14, 4, 3, 1, 0, 0, 2], ['foam', 8, 0, 14, 4, 3, 1, 0, 0, 2], ['foam', 12, 0, 14, 4, 3, 1, 0, 0, 2],
        ['foam', 16, 0, 14, 4, 3, 1, 0, 0, 2], ['brick', 20, 0, 14, 3, 3, 1, 0, 0, 1], ['brick', 23, 0, 14, 1, 3, 1, 0, 0, 1],
        ['slope', 24, 0, 14, 3, 3, 1, 0, 0, 1], ['rubber', 27, 0, 14, 1, 3, 1], ['plate', 4, 3, 10, 2, 1, 9, 0, 0, 10],
        ['foam', 7, 3, 14, 4, 3, 1, 0, 0, 2], ['foam', 11, 3, 14, 4, 3, 1, 0, 0, 2], ['plate', 15, 3, 10, 2, 1, 9, 0, 0, 10],
        ['glass', 19, 3, 14, 3, 3, 1], ['brick', 22, 3, 14, 3, 3, 1, 0, 0, 1], ['slope', 25, 3, 14, 3, 3, 1, 0, 0, 1], ['fin', 4, 4, 14, 2, 9, 1],
        ['rudder', 3, 4, 14, 1, 9, 1, 0, 0, 2], ['ctrl', 3, 3, 10, 1, 1, 4], ['plate', 15, 4, 6, 2, 1, 8, 0, 0, 10],
        ['plate', 15, 3, 2, 2, 1, 8, 0, 0, 10], ['plate', 15, 4, 0, 2, 1, 6, 0, 0, 10], ['plate', 15, 3, 0, 2, 1, 2, 0, 0, 10],
        ['ctrl', 14, 3, 0, 1, 1, 6], ['plate', 15, 2, 6, 2, 1, 8, 0, 0, 10], ['glass', 17, 3, 14, 2, 3, 1]
      ]) },
    { name: 'Swift dart', desc: 'A sleek racer: a long pointed nose, a swept wing of overlapping thin plates with a rubber motor on each side and a tall tail.',
      pieces: build([
        ['plate', 14, 0, 10, 4, 1, 9, 0, 0, 6], ['plate', 6, 0, 10, 2, 1, 9, 0, 0, 6], ['brick', 6, 1, 14, 8, 3, 1], ['brick', 14, 1, 14, 8, 3, 1],
        ['brick', 22, 1, 14, 3, 3, 1], ['metal', 25, 1, 14, 1, 3, 1], ['slope', 26, 1, 14, 4, 3, 1, 0, 0, 13], ['slope', 7, 4, 14, 3, 3, 1, 2],
        ['brick', 10, 4, 14, 8, 3, 1], ['glass', 18, 4, 14, 3, 3, 1], ['brick', 21, 4, 14, 6, 3, 1], ['slope', 27, 4, 14, 4, 3, 1],
        ['plate', 13, 1, 6, 4, 1, 8, 0, 0, 6], ['plate', 12, 0, 4, 4, 1, 6, 1, 0, 6], ['plate', 11, 1, 4, 4, 1, 2, 0, 0, 6],
        ['ctrl', 11, 0, 4, 1, 1, 4, 0, 0, 2], ['rubber', 17, 1, 12, 1, 3, 1], ['ctrl', 5, 0, 10, 1, 1, 4, 0, 0, 2],
        ['fin', 4, 4, 14, 3, 9, 1, 0, 0, 13], ['rudder', 3, 4, 14, 1, 9, 1, 0, 0, 2]
      ]) },
    { name: 'Burak', desc: 'The sleekest plane in the hangar: a slim foam body with a cone nose and curved tail, and a full-span wing of two thin, overlapping plate layers with a short third layer under the root. No engine: a pure glider that out-flies the other examples.',
      pieces: full([
        ['curve', 4, 2, 14, 4, 3, 1, 2], ['foam', 8, 2, 14, 4, 3, 1], ['foam', 12, 2, 14, 4, 3, 1], ['foam', 16, 2, 14, 4, 3, 1],
        ['foam', 20, 2, 14, 4, 3, 1], ['cone', 24, 2, 14, 3, 3, 1, 0, 0, 2], ['curve', 6, 5, 14, 4, 3, 1, 2], ['foam', 10, 5, 14, 4, 3, 1],
        ['foam', 14, 5, 14, 4, 3, 1], ['foam', 18, 5, 14, 1, 3, 1], ['glass', 19, 5, 14, 3, 3, 1], ['curve', 22, 5, 14, 4, 3, 1],
        ['plate', 4, 1, 10, 2, 1, 9, 0, 0, 10], ['ctrl', 3, 1, 10, 1, 1, 4], ['ctrl', 3, 1, 15, 1, 1, 4], ['fin', 7, 8, 14, 2, 9, 1],
        ['rudder', 6, 8, 14, 1, 9, 1, 0, 0, 2], ['plate', 12, 1, 10, 2, 1, 9, 0, 0, 10], ['plate', 12, 1, 2, 2, 1, 8, 0, 0, 10],
        ['plate', 12, 1, 19, 2, 1, 8, 0, 0, 10], ['plate', 12, 1, 0, 2, 1, 2, 0, 0, 10], ['plate', 12, 1, 27, 2, 1, 2, 0, 0, 10],
        ['plate', 12, 2, 6, 2, 1, 8, 0, 0, 10], ['plate', 12, 2, 15, 2, 1, 8, 0, 0, 10], ['plate', 12, 2, 0, 2, 1, 6, 0, 0, 10],
        ['plate', 12, 2, 23, 2, 1, 6, 0, 0, 10], ['ctrl', 11, 1, 0, 1, 1, 6], ['ctrl', 11, 1, 23, 1, 1, 6], ['plate', 12, 0, 8, 2, 1, 4, 0, 0, 10],
        ['plate', 12, 0, 17, 2, 1, 4, 0, 0, 10]
      ]) }
  ];

  /* ---------------- challenges ---------------- */
  // goal: 'distance' (m) | 'airtime' (s) | 'altitude' (m gained above the ramp) | 'landing' (m from the line at ch.target, lower is better) | 'speed' (top km/h)
  // medals [bronze, silver, gold] are thresholds on the value; reward [c1, c2, c3] coins for reaching each level the first time.
  // Extra fields beyond the contract: seed (the weather seed), target (landing only), tip (how to do better).
  var UNITS = { distance: 'm', airtime: 's', altitude: 'm', landing: 'm', speed: 'km/h' };
  function CH(id, name, desc, goal, ramp, weather, seed, limits, medals, reward, need, tip, target) {
    var c = { id: id, name: name, desc: desc, goal: goal, unit: UNITS[goal], ramp: ramp, weather: weather, seed: seed, limits: limits || {},
      medals: medals, reward: reward, need: need, tip: tip };
    if (goal === 'landing') c.target = target;
    return c;
  }
  var CHALLENGES = [
    CH('hop', 'First hop', 'Fly as far as you can from the first ramp. The starter plane is a good start.', 'distance', 0, 'clear', 12, {},
      [120, 220, 360], [20, 40, 80], 0, 'A long, thin wing, a slim body and a pointed nose glide furthest. Try the Burak example, then make it your own.'),
    CH('hang', 'Hang time', 'Stay in the air as long as you can. Slow and floaty wins.', 'airtime', 0, 'clear', 16, {},
      [12, 24, 40], [20, 40, 80], 0, 'A big, light wing sinks slowly. Balloons lift too, while they last.'),
    CH('spot', 'Spot landing', 'Touch down as close as you can to the line 200 m down the runway. Medals need a landing without a crash.', 'landing', 0, 'clear', 18, {},
      [40, 15, 5], [25, 50, 100], 0, 'Push the nose down a little before the line to steepen the glide, then let it settle. A parachute stops a fast plane short.', 200),
    CH('longwing', 'Long wings', 'A wingspan of at least 12 m: build it from overlapping plate layers so it holds.', 'distance', 1, 'clear', 104, { minSpan: 12 },
      [200, 330, 450], [30, 60, 120], 1, 'Span the whole plate with two thin layers of plates whose seams do not line up.'),
    CH('feather', 'Featherweight', 'No more than 40 kg and no engine. Foam and thin plates are your friends.', 'distance', 1, 'clear', 21, { maxMass: 40, noEngine: true },
      [150, 280, 375], [30, 60, 120], 2, 'Foam weighs a quarter of a brick. A light plane needs less wing, so a small, slim one goes far.'),
    CH('twelve', 'Twelve pieces', 'Build a plane from 12 pieces at most.', 'distance', 1, 'clear', 106, { maxPieces: 12 },
      [150, 300, 450], [30, 60, 120], 3, 'The biggest plates cover a whole wing in five pieces. A smooth tile can hold a nose cone on.'),
    CH('safe', 'Safe hands', 'Carry a pilot through light rain and land softly. A crash or a hard landing earns no medal.', 'distance', 2, 'drizzle', 107, { needPilot: true, softLanding: true },
      [200, 350, 520], [40, 80, 160], 4, 'Keep Flight assist on and the balance bar in the green: a stable glider lands itself softly.'),
    CH('thermal', 'Ride the thermals', 'Warm air rises under the puffy clouds. Stay up as long as you can, with no engine.', 'airtime', 1, 'thermals', 192, { noEngine: true },
      [40, 100, 240], [40, 80, 160], 5, 'Rising air lines the runway today: a light plane with a long wing gains height in every column it crosses.'),
    CH('cross', 'Crosswind', 'A strong side wind and no Flight assist: keep the wings level and the nose on the runway yourself.', 'distance', 2, 'crosswind', 109, { assistOff: true },
      [200, 400, 600], [40, 80, 160], 6, 'A tall fin at the tail and both sides exactly alike; hold the wings level with small touches of roll.'),
    CH('headwind', 'Into the wind', 'A stiff headwind. Every bit of drag costs double today.', 'distance', 2, 'headwind', 110, {},
      [150, 300, 375], [40, 80, 160], 7, 'Pointed nose, a cone or curve at the tail, thin plates and nothing sticking out into the wind.'),
    CH('fuel', 'Fuel run', 'A borrowed propeller: carry enough fuel, but not too much.', 'distance', 1, 'clear', 22, { engineOnly: ['prop'] },
      [400, 800, 1300], [50, 100, 200], 8, 'Build the fuel tanks into the body near the balance point: tanks stacked on top add drag and weight faster than distance.'),
    CH('sprint', 'Rocket sprint', 'A borrowed rocket: reach the highest top speed, then land softly. Weak wings snap off at speed!', 'speed', 0, 'clear', 29, { engineOnly: ['rocket'], softLanding: true },
      [150, 220, 275], [50, 100, 200], 10, 'Light, low drag and a short, strong wing: the rocket at the tail, pointing through the balance point.'),
    CH('climb', 'Thermal climb', 'Gain as much height above the ramp as you can in rising air. No engines.', 'altitude', 2, 'thermals', 1105, { noEngine: true },
      [5, 12, 19], [50, 100, 200], 12, 'Fly straight through the columns under the clouds: light and long-winged climbs fastest.'),
    CH('night', 'Night landing', 'Land softly near the line 300 m out, in the dark. Bring lamps to be seen and landing gear to roll on.', 'landing', 2, 'night', 114,
      { required: ['lamp', 'gear'], softLanding: true }, [40, 15, 5], [60, 120, 240], 14, 'Aim the glide at the line; a parachute opens near the ground and drops you gently where you are.', 300),
    CH('storm', 'Storm wings', 'Fly far through a storm, with at least one wing brace. Gusts snap weak wings.', 'distance', 4, 'storm', 115, { required: ['brace'] },
      [400, 800, 1150], [60, 120, 240], 16, 'Stand a strut on the body at the wing and run braces from its top out to the wing.'),
    CH('jet', 'Jet age', 'A borrowed jet engine: go far. It drinks fuel fast.', 'distance', 3, 'clear', 47, { engineOnly: ['jet'] },
      [1200, 2400, 3600], [80, 160, 320], 19, 'The jet needs open air behind it and lots of fuel built into the body, with a wing big enough to carry it all.'),
    CH('moon', 'Moonshot', 'A borrowed rocket: climb as high above the ramp as you can.', 'altitude', 0, 'clear', 51, { engineOnly: ['rocket'] },
      [40, 100, 160], [80, 160, 320], 22, 'Hold the nose up gently while the rocket burns; a light plane with a short, strong wing climbs highest.'),
    CH('grand', 'Grand glide', 'The tallest ramp, no engines: the ultimate glider test.', 'distance', 5, 'clear', 54, { noEngine: true },
      [1200, 1600, 1900], [100, 200, 400], 26, 'Everything at once: the longest thin wing, the slimmest body, perfect balance.')
  ];
  var CH_BY_ID = {}; CHALLENGES.forEach(function (c) { CH_BY_ID[c.id] = c; });
  function chOf(state) { return state && typeof state.challenge === 'string' && CH_BY_ID.hasOwnProperty(state.challenge) ? CH_BY_ID[state.challenge] : null; }
  // the state a flight is analysed and flown in: a challenge sets the ramp and lends its engines
  function effState(state) {
    var ch = chOf(state); if (!ch) return state;
    var o = {}; for (var k in state) o[k] = state[k];
    o.ramp = ch.ramp;
    var own = Array.isArray(state.owned) ? state.owned.slice() : ['rubber'];
    (ch.limits.engineOnly || []).forEach(function (k2) { if (own.indexOf(k2) < 0) own.push(k2); });
    o.owned = own;
    return o;
  }
  function ctxKey(state) {
    var own = Array.isArray(state && state.owned) ? state.owned.slice().sort().join(',') : '';
    return clamp(Math.floor(num(state && state.ramp, 0)), 0, RAMPS.length - 1) + '|' + own;
  }
  function medalTotal(state) {
    var t = 0, m = state && state.medals; if (!m || typeof m !== 'object') return 0;
    CHALLENGES.forEach(function (c) { t += clamp(Math.floor(num(m[c.id], 0)), 0, 3); });
    return t;
  }
  function kindName(k) { return KINDS[k] ? KINDS[k].name.toLowerCase() : k; }
  function listWords(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  // can this plane enter? -> { ok, reasons:[plain English] }
  function challengeCheck(ch, stats, state) {
    if (typeof ch === 'string') ch = CH_BY_ID[ch] || null;
    var R = [];
    if (!ch) return { ok: false, reasons: ['Pick a challenge first.'] };
    var L = ch.limits || {}, tot = medalTotal(state);
    if (ch.need > tot) R.push('Locked: it needs ' + ch.need + (ch.need === 1 ? ' medal' : ' medals') + ' (you have ' + tot + ').');
    if (!stats || !stats.n) { R.push('Build a plane first.'); return { ok: false, reasons: R }; }
    if (stats.loose && stats.loose.length) R.push((stats.loose.length === 1 ? '1 piece is' : stats.loose.length + ' pieces are') + ' loose: join every piece by its studs.');
    else if (!stats.canFly) R.push('The plane cannot fly yet.');
    var kinds = (stats._ && stats._.kinds) || {}, engs = [];
    Object.keys(kinds).forEach(function (k) { if (KINDS[k] && KINDS[k].isEngine) engs.push(k); });
    if (L.maxPieces && stats.n > L.maxPieces) R.push('Too many pieces: ' + stats.n + ', the limit is ' + L.maxPieces + '.');
    if (L.maxMass && stats.mass > L.maxMass) R.push('Too heavy: ' + stats.mass + ' kg, the limit is ' + L.maxMass + ' kg.');
    if (L.maxSpan && stats.span > L.maxSpan) R.push('Wingspan too wide: ' + stats.span + ' m, the limit is ' + L.maxSpan + ' m.');
    if (L.minSpan && !(stats.span >= L.minSpan)) R.push('Wingspan too short: ' + (stats.span || 0) + ' m, it must be at least ' + L.minSpan + ' m.');
    if (L.noEngine && engs.length) R.push('No engines allowed: remove the ' + listWords(engs.map(kindName)) + '.');
    if (L.engineOnly) {
      var bad = engs.filter(function (k) { return L.engineOnly.indexOf(k) < 0; });
      if (bad.length) R.push('Only the ' + listWords(L.engineOnly.map(kindName)) + ' may be used here: remove the ' + listWords(bad.map(kindName)) + '.');
    }
    if (L.needPilot && !kinds.pilot) R.push('Put a pilot on board.');
    (L.required || []).forEach(function (k) { if (!kinds[k]) R.push('Needs at least one ' + kindName(k) + '.'); });
    (L.banned || []).forEach(function (k) { if (kinds[k]) R.push('No ' + kindName(k) + ' allowed here.'); });
    return { ok: R.length === 0, reasons: R };
  }
  // the value a flight scored on a challenge (null: nothing to judge, e.g. no landing yet)
  function challengeValue(ch, f) {
    if (typeof ch === 'string') ch = CH_BY_ID[ch] || null;
    if (!ch || !f) return null;
    var v = null;
    switch (ch.goal) {
      case 'distance': v = Math.max(0, num(f.x, 0)); break;
      case 'airtime': v = f.airTime != null ? f.airTime : num(f.t, 0); break;
      case 'altitude': v = Math.max(0, num(f.maxAlt, 0) - RAMPS[ch.ramp].h); break;
      case 'landing': v = f.landX == null ? null : Math.abs(f.landX - ch.target); break;
      case 'speed': v = num(f.topSpeed, 0) * 3.6; break;
    }
    return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10;
  }
  function better(ch, a, b) { return b == null || (ch.goal === 'landing' ? a < b : a > b); }
  function medalFor(ch, v) {
    if (v == null) return 0;
    var m = 0;
    for (var i = 0; i < 3; i++) if (ch.goal === 'landing' ? v <= ch.medals[i] : v >= ch.medals[i]) m = i + 1;
    return m;
  }
  // why a flight's value does not count for a medal ('' = it counts)
  function noCount(ch, f, stats, state) {
    if (stats && stats.n) { var chk = challengeCheck(ch, stats, state); if (!chk.ok) return chk.reasons[0]; }
    if (ch.goal === 'landing' && f.landX == null) return 'It never landed, so there is nothing to judge.';
    if (ch.goal === 'landing' && f.crash) return 'That was a crash: spot landings count only when the plane lands in one piece.';
    if (ch.limits.softLanding && !(f.soft && !f.crash)) return 'Medals here need a soft landing: come down gently with the wings level.';
    return '';
  }
  // One function ends a flight: mutates state, returns a summary for the result card
  function finishFlight(state, f, stats) {
    state = state || {};
    f = f || { x: 0, weather: null };
    var d = Math.floor(Math.max(0, num(f.x, 0)));
    var ch = f.challenge && CH_BY_ID[f.challenge.id] ? CH_BY_ID[f.challenge.id] : null;
    var w = f.weather || null, wb = w ? clamp(num(w.bonus, 1), 1, 3) : 1;
    state.flights = Math.max(0, Math.floor(num(state.flights, 0))) + 1;
    state.coins = Math.max(0, Math.floor(num(state.coins, 0)));
    state.best = Math.max(0, Math.floor(num(state.best, 0)));
    if (!ch) {
      var pay = payout(f), pb = f.soft && !f.crash && pilotsAboard(f) > 0 ? PILOT_BONUS : 0;
      state.coins += pay;
      var rec = d > state.best; if (rec) state.best = d;
      state.weather = rollWeather(state);
      return { mode: 'free', distance: d, coins: pay, record: rec, weather: w, weatherBonus: wb, pilotBonus: pb, challenge: null,
        nextWeather: state.weather, tip: tip(f, stats) };
    }
    if (!state.medals || typeof state.medals !== 'object') state.medals = {};
    if (!state.medalBest || typeof state.medalBest !== 'object') state.medalBest = {};
    var v = challengeValue(ch, f), why = noCount(ch, f, stats, state);
    var medal = why ? 0 : medalFor(ch, v);
    var prev = clamp(Math.floor(num(state.medals[ch.id], 0)), 0, 3), now = Math.max(prev, medal);
    var reward = 0; for (var i = prev; i < now; i++) reward += ch.reward[i];
    var cons = Math.min(25, Math.floor(d / 20));
    var coins = reward + cons;
    state.coins += coins;
    if (now > 0) state.medals[ch.id] = now;
    var pbv = state.medalBest.hasOwnProperty(ch.id) ? num(state.medalBest[ch.id], null) : null;
    var rec2 = !why && v != null && better(ch, v, pbv);
    if (rec2) state.medalBest[ch.id] = v;
    var nx = now < 3 ? { medal: now + 1, value: ch.medals[now] } : null;
    var tp = why || (now < 3 ? ch.tip : '') || tip(f, stats);
    if (!why && stats && stats.warnings && stats.warnings.length && (stats.loose && stats.loose.length || !stats.canFly)) tp = tip(f, stats);
    return { mode: 'challenge', distance: d, coins: coins, record: rec2, weather: w, weatherBonus: wb, pilotBonus: 0,
      challenge: { id: ch.id, name: ch.name, value: v, unit: ch.unit, medal: medal, newMedal: medal > prev, next: nx,
        best: rec2 ? v : pbv, bestMedal: now, reward: reward, consolation: cons, counted: !why },
      nextWeather: state.weather || null, tip: tp };
  }

  function defaultState() {
    return { v: 4, coins: 0, best: 0, ramp: 0, owned: ['rubber'], pieces: copyPieces(TEMPLATES[0].pieces),
      slots: [null, null, null, null], mirror: true, assist: true, flights: 0, weather: rollWeather({ flights: 0 }),
      challenge: null, medals: {}, medalBest: {}, sound: true, gfx: 'auto', axis: 0, groups: {} };
  }
  // v3 saves count heights in bricks: every piece (all kinds) goes to layers; thin kinds become legacy thick ones (sy = 3)
  function migratePieces(arr) {
    if (!Array.isArray(arr)) return arr;
    return arr.map(function (p) {
      if (!p || typeof p !== 'object') return p;
      var q = {}; for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) q[k] = p[k];
      if (typeof q.y === 'number') q.y *= 3; if (typeof q.sy === 'number') q.sy *= 3;
      return q;
    });
  }
  var KNOWN = { v: 1, coins: 1, best: 1, ramp: 1, owned: 1, pieces: 1, slots: 1, mirror: 1, assist: 1, flights: 1, weather: 1,
    challenge: 1, medals: 1, medalBest: 1, sound: 1, gfx: 1, tutorial: 1, groups: 1, axis: 1 };
  function sanitize(s) {
    var d = defaultState();
    if (!s || typeof s !== 'object' || Array.isArray(s)) return d;
    var old = s.v === 3;
    var o = { v: 4 };
    o.coins = Math.max(0, Math.floor(num(s.coins, 0)));
    o.best = Math.max(0, Math.floor(num(s.best, 0)));
    o.ramp = clamp(Math.floor(num(s.ramp, 0)), 0, RAMPS.length - 1);
    o.owned = ['rubber'];
    if (Array.isArray(s.owned)) s.owned.forEach(function (k) {
      if (typeof k === 'string' && KINDS.hasOwnProperty(k) && KINDS[k].isEngine && o.owned.indexOf(k) < 0) o.owned.push(k);
    });
    o.pieces = Array.isArray(s.pieces) ? cleanPieces(old ? migratePieces(s.pieces) : s.pieces) : d.pieces;
    o.slots = [null, null, null, null];
    if (Array.isArray(s.slots)) for (var i = 0; i < 4; i++) {
      var sl = s.slots[i];
      if (sl && typeof sl === 'object' && Array.isArray(sl.pieces)) {
        o.slots[i] = { name: String(sl.name == null ? 'Design ' + (i + 1) : sl.name).slice(0, 40), pieces: cleanPieces(old ? migratePieces(sl.pieces) : sl.pieces) };
      }
    }
    o.mirror = typeof s.mirror === 'boolean' ? s.mirror : true;
    o.assist = typeof s.assist === 'boolean' ? s.assist : true;
    o.flights = Math.max(0, Math.floor(num(s.flights, 0)));
    var w = normWeather(s.weather); if (w) o.weather = w;
    o.challenge = typeof s.challenge === 'string' && CH_BY_ID[s.challenge] ? s.challenge : null;
    o.medals = {}; o.medalBest = {};
    CHALLENGES.forEach(function (ch) {
      var m = s.medals && typeof s.medals === 'object' ? Math.floor(num(s.medals[ch.id], 0)) : 0;
      if (m > 0) o.medals[ch.id] = clamp(m, 0, 3);
      var b = s.medalBest && typeof s.medalBest === 'object' ? num(s.medalBest[ch.id], NaN) : NaN;
      if (isFinite(b)) o.medalBest[ch.id] = Math.round(b * 100) / 100;
    });
    o.sound = typeof s.sound === 'boolean' ? s.sound : true;
    o.gfx = s.gfx === 'low' || s.gfx === 'high' ? s.gfx : 'auto';
    o.axis = axisOf(s.axis);
    // quick-build groups: { [g]: { type, params } }, kept when the type is known and the record is small and plain
    if (s.groups && typeof s.groups === 'object' && !Array.isArray(s.groups)) {
      var gr = {}, ng = 0;
      Object.keys(s.groups).forEach(function (g) {
        var e = s.groups[g];
        if (ng >= 200 || g.length > 40 || !e || typeof e !== 'object' || !SHAPES.hasOwnProperty(e.type)) return;
        var pr = {}; try { var js = JSON.stringify(e.params && typeof e.params === 'object' ? e.params : {}); if (js.length < 2000) pr = JSON.parse(js); } catch (er) { pr = {}; }
        gr[g] = { type: e.type, params: pr }; ng++;
      });
      o.groups = gr;
    }
    if (s.tutorial != null) {   // the guide's own field (Agent C): 'done' | 'skipped' | a step in progress; kept as long as it is small and plain
      var tu = s.tutorial;
      if (typeof tu === 'string') o.tutorial = tu.slice(0, 40);
      else if (typeof tu === 'number' && isFinite(tu)) o.tutorial = tu;
      else if (tu && typeof tu === 'object') { try { var js = JSON.stringify(tu); if (js.length < 2000) o.tutorial = JSON.parse(js); } catch (e) { /* dropped */ } }
    }
    // fields other modules may add later: kept when small, plain and JSON-safe
    Object.keys(s).forEach(function (k) {
      if (KNOWN[k] || o.hasOwnProperty(k) || k.length > 40) return;
      var val = s[k], t = typeof val;
      if (t === 'string') o[k] = val.slice(0, 200);
      else if (t === 'boolean' || (t === 'number' && isFinite(val))) o[k] = val;
      else if (val && t === 'object') { try { var j2 = JSON.stringify(val); if (j2.length < 2000) o[k] = JSON.parse(j2); } catch (e) { /* dropped */ } }
    });
    return o;
  }

  /* ---------------- face drag numbers ---------------- */
  function slopeSleek(len, h) { return 0.05 + 0.5 / Math.pow(1 + len / h, 1.5); }   // 4x1: 0.09, 2x1: 0.15, 1x1: 0.23
  function frontCd(p) {
    var k = p.k;
    if (k === 'slope') return p.r === 0 ? slopeSleek(p.sx, p.sy * LY) : p.r === 2 ? 1.0 : 0.55;
    if (k === 'curve') return p.r === 0 ? 0.7 * slopeSleek(p.sx, p.sy * LY) : p.r === 2 ? 0.9 : 0.45;
    if (k === 'round') return p.r === 0 ? (p.sx >= 2 ? 0.12 : 0.2) : p.r === 2 ? 1.0 : 0.55;
    if (k === 'cone') return p.r === 0 ? (p.sx >= 3 ? 0.07 : 0.1) : p.r === 2 ? 0.9 : 0.4;
    if (k === 'corner') return (p.r === 0 || p.r === 1) ? 0.5 : 0.85;   // the rounded side faces forward when the square corner is at the back
    return PHYS[k].fc;
  }
  function rearCd(p) {
    var k = p.k;
    if (k === 'slope') return p.r === 2 ? 0.04 : 0.2;
    if (k === 'curve') return p.r === 2 ? 0.03 : 0.18;
    if (k === 'round') return p.r === 2 ? 0.04 : p.r === 0 ? 0.2 : 0.1;
    if (k === 'cone') return p.r === 2 ? 0.03 : p.r === 0 ? 0.18 : 0.1;
    if (k === 'corner') return (p.r === 2 || p.r === 3) ? 0.08 : 0.18;
    return PHYS[k].rc;
  }
  function cellCount(p) { var o = shapeOffs(p); return o ? o.length / 3 : p.sx * p.sy * p.sz; }
  // lift/mass share of one occupied footprint cell (a wedge's diagonal cells are only partly filled)
  function cellW(p) { return p.k === 'wedge' ? (p.sx * p.sz / 2) / (cellCount(p) / Math.max(1, p.sy)) : 1; }
  // PHYS m is kg per brick-sized cell (3 layers) for solid kinds, and kg per footprint cell for thin kinds (plate, wedge, ctrl, tile),
  // so a legacy thick plate (sy = 3) weighs exactly what the old plate did and a thin plate the same
  function pieceMass(p) {
    var ph = PHYS[p.k];
    if (ph.mp) return MASS_K * ph.mp;
    if (THIN[p.k]) return MASS_K * ph.m * (p.k === 'wedge' ? p.sx * p.sz / 2 : p.sx * p.sz);
    return MASS_K * ph.m * cellCount(p) * LY;
  }
  function liftSlope(ar) { return A2D * ar / (ar + 2); }
  function stallA(ar) { return Math.min(0.6, 0.24 + 0.3 / (ar + 1)); }
  // lift coefficient with stall, any angle
  function clf(a, k, as) {
    var s2 = Math.sin(2 * a), sg = s2 < 0 ? -1 : 1, b = Math.abs(wrapA(a));
    if (b > Math.PI / 2) b = Math.PI - b;
    var cl = b < as ? k * b : Math.max(0.55 * Math.abs(s2), k * as - (b - as) * 2.6);
    return sg * cl;
  }
  // mass moments of one piece (metres, grid origin): A1 += m*c, A2 += second moments
  function addMass(m, p, A1, A2) {
    var off = shapeOffs(p);
    if (!off) {
      var cx = (p.x + p.sx / 2) * CELL, cy = (p.y + p.sy / 2) * LAYER, cz = (p.z + p.sz / 2) * CELL;
      var lx = p.sx * CELL, ly = p.sy * LAYER, lz = p.sz * CELL;
      A1[0] += m * cx; A1[1] += m * cy; A1[2] += m * cz;
      A2[0] += m * (cx * cx + lx * lx / 12); A2[1] += m * (cy * cy + ly * ly / 12); A2[2] += m * (cz * cz + lz * lz / 12);
      A2[3] += m * cx * cy; A2[4] += m * cx * cz; A2[5] += m * cy * cz;
      return;
    }
    var n = off.length / 3, mc = m / n, e = CELL * CELL / 12, ey = LAYER * LAYER / 12;
    for (var t = 0; t < off.length; t += 3) {
      var x = (p.x + off[t] + 0.5) * CELL, y = (p.y + off[t + 1] + 0.5) * LAYER, z = (p.z + off[t + 2] + 0.5) * CELL;
      A1[0] += mc * x; A1[1] += mc * y; A1[2] += mc * z;
      A2[0] += mc * (x * x + e); A2[1] += mc * (y * y + ey); A2[2] += mc * (z * z + e);
      A2[3] += mc * x * y; A2[4] += mc * x * z; A2[5] += mc * y * z;
    }
  }

  /* ---------------- analyze ---------------- */
  var _occ = new Int16Array(NC), _typ = new Uint8Array(NC), _lab = new Int32Array(NC), _q = new Int32Array(NC);
  var _sLo = new Int16Array(GX * GY), _sHi = new Int16Array(GX * GY), _sXm = new Float32Array(GX * GY);
  var _vLo = new Int16Array(GX * GZ), _vHi = new Int16Array(GX * GZ), _vXm = new Float32Array(GX * GZ);
  // cell types: 0 empty, 1 solid, 2 horizontal plate (plate/wedge/ctrl), 3 upright plate (fin/rudder), 4 thin rod (strut/brace/antenna)
  function typeOf(k) {
    return (k === 'plate' || k === 'ctrl' || k === 'wedge') ? 2 : (k === 'fin' || k === 'rudder') ? 3 :
      (k === 'strut' || k === 'brace' || k === 'antenna') ? 4 : 1;
  }
  // joint lever sum: strength-weighted distance (cells) of a joint's faces from a pivot line z = p
  function jLever(J, j, p) {
    var lo = J.zlo[j], hi = J.zhi[j], W = J.w[j], Z = J.wz[j], v;
    if (p <= lo) v = Z - W * p; else if (p >= hi) v = W * p - Z;
    else { var a = p - lo, b = hi - p, L = hi - lo; v = L > 1e-9 ? W * (a * a + b * b) / (2 * L) : 0; }
    return Math.max(v, 0.25 * W);
  }

  function analyze(pieces, state) {
    state = effState(state || {});   // a selected challenge sets the ramp and lends its engines
    var ps = Array.isArray(pieces) ? pieces : [];
    var R = rampOf(state);
    var st = { n: 0, canFly: false, mass: 0, com: { x: GX / 2, y: GY / 2, z: ZC }, lift: null, margin: null, sideBalance: 0,
      wingArea: 0, span: 0, aspect: 0, thrust: 0, fuel: 0, burnTime: 0, cda: 0, launchSpeed: 0, bottom: 0,
      hasElevator: false, hasAileron: false, hasRudder: false, warnings: [], surfaces: [], dragCells: [], weak: [], loose: [], joints: [],
      charge: 0, runTime: 0, engines: [] };
    var occ = _occ, typ = _typ, x, y, z, i, c, j, t;
    var idx = fillOcc(ps, occ);
    st.n = idx.length;
    if (!st.n) { st.warnings.push('Place some bricks on the plate to start building.'); st._ = null; return st; }
    var kinds = {}; for (i = 0; i < idx.length; i++) { var kk0 = ps[idx[i]].k; kinds[kk0] = (kinds[kk0] || 0) + 1; }
    for (c = 0; c < NC; c++) { j = occ[c]; typ[c] = j < 0 ? 0 : typeOf(ps[j].k); }
    function T(x, y, z) { return (x < 0 || y < 0 || z < 0 || x >= GX || y >= GY || z >= GZ) ? 0 : typ[x + GX * (y + GY * z)]; }
    function O(x, y, z) { return (x < 0 || y < 0 || z < 0 || x >= GX || y >= GY || z >= GZ) ? -1 : occ[x + GX * (y + GY * z)]; }
    var NP = ps.length;

    /* mass, balance point, second moments (metres, grid origin) */
    var M = 0, S1 = [0, 0, 0], S2 = [0, 0, 0, 0, 0, 0], fuelU = 0, minY = GY, pm = new Float64Array(NP), pmom = new Float64Array(NP * 9), tanks = [];
    var FM = 0, FS1 = [0, 0, 0], FS2 = [0, 0, 0, 0, 0, 0];
    var a1 = [0, 0, 0], a2 = [0, 0, 0, 0, 0, 0];
    for (i = 0; i < idx.length; i++) {
      var p = ps[idx[i]], m = pieceMass(p);
      a1[0] = a1[1] = a1[2] = 0; a2[0] = a2[1] = a2[2] = a2[3] = a2[4] = a2[5] = 0;
      addMass(m, p, a1, a2);
      pm[idx[i]] = m; M += m;
      var po = idx[i] * 9;
      for (t = 0; t < 3; t++) { S1[t] += a1[t]; pmom[po + t] = a1[t]; } for (t = 0; t < 6; t++) { S2[t] += a2[t]; pmom[po + 3 + t] = a2[t]; }
      if (p.k === 'fuel') {
        var u = FUEL_UNITS[Math.round(cellCount(p) * LY)] || 0; fuelU += u;
        var fm = u * FUEL_KG * MASS_K; FM += fm; addMass(fm, p, FS1, FS2);
        var t1 = [0, 0, 0], t2 = [0, 0, 0, 0, 0, 0]; addMass(fm, p, t1, t2);
        tanks.push({ pi: idx[i], u: u, m: fm, s1: t1, s2: t2 });
      }
      if (p.y < minY) minY = p.y;
    }
    var Mt = M + FM;
    var com = { x: (S1[0] + FS1[0]) / Mt / CELL, y: (S1[1] + FS1[1]) / Mt / LAYER, z: (S1[2] + FS1[2]) / Mt / CELL };
    st.mass = Math.round(Mt * 10) / 10;
    st.com = com;
    // v6.1: left/right is judged about the plane's own balance point, never the grid's centre row; mid = its middle line (snapped to half cells)
    var mid = Math.round(com.z * 2) / 2, midOff = (mid % 1) ? 1 : 0.5;
    st.fuel = fuelU;
    st.bottom = Math.round((com.y - minY) * LAYER * 100) / 100;

    /* joints: studs (shared horizontal faces) and connector clips */
    var J = { a: [], b: [], n: [], w: [], wz: [], zlo: [], zhi: [], sx: [], sy: [], sz: [] };
    var HT = _jh, HM = HT.length - 1; HT.fill(-1);
    var kc = _kc.length >= NP ? _kc : (_kc = new Uint8Array(NP * 2));
    for (i = 0; i < idx.length; i++) kc[idx[i]] = KCODE[ps[idx[i]].k];
    function jointOf(lo, hi) {
      var key = lo * 40000 + hi, hsh = (Math.imul(key, 0x9E3779B1) >>> 16) & HM;
      for (;;) {
        var e = HT[hsh];
        if (e < 0) {
          e = J.a.length; HT[hsh] = e;
          J.a.push(lo); J.b.push(hi); J.n.push(0); J.w.push(0); J.wz.push(0); J.zlo.push(1e9); J.zhi.push(-1e9); J.sx.push(0); J.sy.push(0); J.sz.push(0);
          return e;
        }
        if (J.a[e] === lo && J.b[e] === hi) return e;
        hsh = (hsh + 1) & HM;
      }
    }
    function addFace(jj, w, fx, fy, fz, zl, zh) {
      J.n[jj]++; J.w[jj] += w; J.wz[jj] += w * (zl + zh) / 2; J.sx[jj] += fx; J.sy[jj] += fy; J.sz[jj] += fz;
      if (zl < J.zlo[jj]) J.zlo[jj] = zl; if (zh > J.zhi[jj]) J.zhi[jj] = zh;
    }
    var SL = GX * GY, lU = -1, lUj = -1, lX = -1, lXj = -1, lZ = -1, lZj = -1;
    for (c = 0; c < NC; c++) {
      var ja = occ[c]; if (ja < 0) continue;
      x = c % GX; y = ((c / GX) | 0) % GY; z = (c / SL) | 0;
      var jb, w, ka = kc[ja], key2, lo2, hi2;
      if (y + 1 < GY && (jb = occ[c + GX]) >= 0 && jb !== ja && (w = studHoldC(ka, kc[jb])) > 0) {
        lo2 = ja < jb ? ja : jb; hi2 = ja < jb ? jb : ja; key2 = lo2 * 40000 + hi2;
        if (key2 !== lU) { lU = key2; lUj = jointOf(lo2, hi2); }
        addFace(lUj, w, x + 0.5, y + 1, z + 0.5, z, z + 1);
      }
      // a side clip counts the same however tall the pieces are: each layer face carries its share of the thinner piece's height
      if (x + 1 < GX && (jb = occ[c + 1]) >= 0 && jb !== ja && (ka >= KC_CLIP || kc[jb] >= KC_CLIP) && (w = Math.max(sideHold(ps[ja], 0), sideHold(ps[jb], 2))) > 0) {
        w /= Math.min(3, ps[ja].sy, ps[jb].sy);
        lo2 = ja < jb ? ja : jb; hi2 = ja < jb ? jb : ja; key2 = lo2 * 40000 + hi2;
        if (key2 !== lX) { lX = key2; lXj = jointOf(lo2, hi2); }
        addFace(lXj, w, x + 1, y + 0.5, z + 0.5, z, z + 1);
      }
      if (z + 1 < GZ && (jb = occ[c + SL]) >= 0 && jb !== ja && (ka >= KC_CLIP || kc[jb] >= KC_CLIP) && (w = Math.max(sideHold(ps[ja], 1), sideHold(ps[jb], 3))) > 0) {
        w /= Math.min(3, ps[ja].sy, ps[jb].sy);
        lo2 = ja < jb ? ja : jb; hi2 = ja < jb ? jb : ja; key2 = lo2 * 40000 + hi2;
        if (key2 !== lZ) { lZ = key2; lZj = jointOf(lo2, hi2); }
        addFace(lZj, w, x + 0.5, y + 0.5, z + 1, z + 1, z + 1);
      }
    }
    var NJ = J.a.length;
    for (j = 0; j < NJ; j++) st.joints.push({ a: J.a[j], b: J.b[j], x: J.sx[j] / J.n[j], y: J.sy[j] / J.n[j], z: J.sz[j] / J.n[j], n: J.n[j] });

    /* attached groups: the heaviest one is the body, the rest are loose */
    var uf = new Int32Array(NP); for (i = 0; i < NP; i++) uf[i] = i;
    function find(a) { while (uf[a] !== a) { uf[a] = uf[uf[a]]; a = uf[a]; } return a; }
    for (j = 0; j < NJ; j++) { var ra = find(J.a[j]), rb = find(J.b[j]); if (ra !== rb) uf[ra] = rb; }
    var gm = new Float64Array(NP), bodyRoot = -1, bm = -1;
    for (i = 0; i < idx.length; i++) { var rr = find(idx[i]); gm[rr] += pm[idx[i]]; }
    for (i = 0; i < idx.length; i++) { var r0 = find(idx[i]); if (gm[r0] > bm + 1e-9 || (Math.abs(gm[r0] - bm) <= 1e-9 && r0 < bodyRoot)) { bm = gm[r0]; bodyRoot = r0; } }
    var inBody = new Uint8Array(NP);
    for (i = 0; i < idx.length; i++) { if (find(idx[i]) === bodyRoot) inBody[idx[i]] = 1; else st.loose.push(idx[i]); }

    /* horizontal lifting surfaces: components per layer (joined spanwise through the body) */
    var lab = _lab, q = _q, qh, qt;
    lab.fill(-1);
    var comps = [];
    for (c = 0; c < NC; c++) {
      if (typ[c] !== 2 || lab[c] >= 0) continue;
      var cp = { id: comps.length, cells: [], top: 0, bot: 0, y: ((c / GX) | 0) % GY, zmin: GZ, zmax: -1, xmin: GX, xmax: -1, nb: 0, area: 0, ax: 0, az: 0 };
      comps.push(cp);
      qh = 0; qt = 0; q[qt++] = c; lab[c] = cp.id;
      while (qh < qt) {
        var cc = q[qh++]; cp.cells.push(cc);
        x = cc % GX; z = (cc / SL) | 0; y = ((cc / GX) | 0) % GY;
        var isBot = ps[occ[cc]].y === y;    // the bottom layer of its piece (a legacy thick plate lifts like one thin plate)
        if (isBot) cp.bot++;
        if (z < cp.zmin) cp.zmin = z; if (z > cp.zmax) cp.zmax = z; if (x < cp.xmin) cp.xmin = x; if (x > cp.xmax) cp.xmax = x;
        if (y + 1 >= GY || typ[cc + GX] !== 2) cp.top++;    // plan-view cells (stacked layers are one thicker wing)
        var nbs = [x > 0 ? cc - 1 : -1, x < GX - 1 ? cc + 1 : -1, z > 0 ? cc - SL : -1, z < GZ - 1 ? cc + SL : -1, y > 0 ? cc - GX : -1, y < GY - 1 ? cc + GX : -1];
        for (t = 0; t < 6; t++) { var nc = nbs[t]; if (nc >= 0 && typ[nc] === 2 && lab[nc] < 0) { lab[nc] = cp.id; q[qt++] = nc; } }
        // spanwise bridge through solid body cells (up to 8)
        for (var dir = -1; dir <= 1; dir += 2) {
          var zz = z + dir, k2 = 0;
          while (zz >= 0 && zz < GZ && k2 < 8 && typ[cidx(x, y, zz)] === 1) { zz += dir; k2++; }
          if (k2 > 0 && zz >= 0 && zz < GZ && typ[cidx(x, y, zz)] === 2) {
            var tc = cidx(x, y, zz);
            if (dir > 0 && isBot) cp.nb += k2;
            if (lab[tc] < 0) { lab[tc] = cp.id; q[qt++] = tc; }
          }
        }
      }
    }

    // lifting elements: per piece, chunks of 2 spanwise columns
    var nPlateCells = 0; for (var ci = 0; ci < comps.length; ci++) nPlateCells += comps[ci].bot;
    var CH = nPlateCells > 1200 ? 8 : 2;
    var hEls = [], elMap = {}, buried = 0, halfSpan = 0;
    var areaZ = {};   // per piece: lifting area per z column (cells), for wing strength
    for (ci = 0; ci < comps.length; ci++) {
      var cp3 = comps[ci];
      var bsp = (cp3.zmax - cp3.zmin + 1) * CELL, Sp = (cp3.top + cp3.nb) * CA, ar = bsp * bsp / Sp;
      cp3.span = bsp; cp3.ar = ar; cp3.a = liftSlope(ar); cp3.k = 1 / (Math.PI * OSW * Math.max(ar, 0.3)); cp3.as = stallA(ar);
      halfSpan = Math.max(halfSpan, cp3.zmax + 1 - com.z, com.z - cp3.zmin);
      for (j = 0; j < cp3.cells.length; j++) {
        c = cp3.cells[j]; x = c % GX; z = (c / SL) | 0; y = ((c / GX) | 0) % GY;
        var pi = occ[c], pp = ps[pi];
        if (y !== pp.y) continue;   // only the bottom layer of a plate makes lift
        var up = T(x, y + pp.sy, z), dn = T(x, y - 1, z); if (up === 4) up = 0; if (dn === 4) dn = 0;
        // a plate under another plate is the same, thicker wing; one sandwiched between bricks is buried
        var ex = up === 2 ? 0.1 : (up && dn) ? 0.1 : 1;
        if (up !== 2 && up && dn) buried++;
        ex *= cellW(pp);
        // chordwise run through this cell -> quarter-chord shift
        var xf = x, xb = x;
        while (xf + 1 < GX && typ[c + (xf + 1 - x)] === 2) xf++;
        while (xb - 1 >= 0 && typ[c - (x - xb + 1)] === 2) xb--;
        var L = xf - xb + 1;
        var dzc = z + 0.5 - mid, chn = Math.abs(dzc) < 0.25 ? 0 : (dzc > 0 ? 1 : -1) * (1 + (((Math.abs(dzc) - midOff) / CH) | 0));   // chunks mirror about the plane's middle line
        var key = pi * 64 + 32 + chn, el = elMap[key];
        if (!el) {
          el = elMap[key] = { pi: pi, comp: ci, A: 0, x: 0, y: 0, z: 0, w: 0, ctrl: pp.k === 'ctrl', psg: 0, rsg: 0, wake: 0, vs: V_FLUTTER, brk: pi, links: null };
          hEls.push(el);
        }
        // a plate hinged to a control plate behind it in the same chord turns with it (partly)
        if (pp.k !== 'ctrl') {
          var rj = occ[c - (x - xb)];
          if (rj !== pi && ps[rj].k === 'ctrl') { el.links = el.links || {}; el.links[rj] = (el.links[rj] || 0) + ex; }
        }
        var a1c = ex * CA;
        el.A += a1c; el.w += ex; el.x += ex * (x + 0.5 + 0.25 * L); el.y += ex * (y + 0.5); el.z += ex * (z + 0.5);
        cp3.area += a1c; cp3.ax += a1c * (x + 0.5 + 0.25 * L); cp3.az += a1c * (z + 0.5);
        var az = areaZ[pi] || (areaZ[pi] = new Float64Array(GZ)); az[z] += Math.max(ex, 0.1);
      }
    }
    var wingArea = 0, mainComp = null;
    hEls.forEach(function (el) {
      if (el.w > 0) { el.x /= el.w; el.y /= el.w; el.z /= el.w; }
      var cp4 = comps[el.comp]; el.a = cp4.a; el.k = cp4.k; el.as = cp4.as;
      wingArea += el.A;
    });
    comps.forEach(function (cp5) { if (cp5.area > 0) { cp5.xc = cp5.ax / cp5.area; cp5.zc = cp5.az / cp5.area; } else { cp5.xc = cp5.xmin; cp5.zc = com.z; }
      if (!mainComp || cp5.area * cp5.a > mainComp.area * mainComp.a) mainComp = cp5; });
    // wake: how much lifting area flies ahead of each component, near its height and span
    comps.forEach(function (cj) {
      var upA = 0;
      comps.forEach(function (ck) {
        if (ck === cj || ck.xc - cj.xc <= 2) return;
        var ov = Math.min(ck.zmax, cj.zmax) - Math.max(ck.zmin, cj.zmin) + 1; if (ov <= 0) return;
        var frac = ov / (cj.zmax - cj.zmin + 1);
        upA += ck.area * frac * Math.exp(-Math.abs(ck.y - cj.y) * LY / 5);
      });
      cj.wake = clamp(1.5 * upA / (upA + cj.area + 1e-9), 0, 1);
    });
    hEls.forEach(function (el) { el.wake = comps[el.comp].wake; });

    /* wing strength from the joints */
    var strength = wingStrength(ps, idx, inBody, J, areaZ, com, NP, mid);
    var minSnap = Infinity, weakPieces = {};
    hEls.forEach(function (el) {
      el.vs = Math.min(V_FLUTTER, strength.vs[el.pi]); el.brk = strength.brk[el.pi] >= 0 ? strength.brk[el.pi] : el.pi;
      if (el.vs < WEAK_V) weakPieces[el.pi] = 1;   // judged before the tie-break below, so a symmetric plane shows symmetric weak spots
      if (el.z < mid - 0.01) el.vs *= 0.985;   // no two sides are built exactly alike: the left one gives way first
      if (el.vs < minSnap) minSnap = el.vs;
    });
    var weak = [];
    Object.keys(weakPieces).forEach(function (k) { var wp = ps[+k], wc = cellsOf(wp, []); wc.forEach(function (cc2) { weak.push({ x: cc2 % GX, y: ((cc2 / GX) | 0) % GY, z: (cc2 / SL) | 0 }); }); });

    // control roles
    var ctrlPieces = {}, H = Math.max(halfSpan, 1);
    hEls.forEach(function (el) { if (el.ctrl) (ctrlPieces[el.pi] = ctrlPieces[el.pi] || []).push(el); });
    var roleOf = {};
    Object.keys(ctrlPieces).forEach(function (k) {
      var p = ps[+k], els = ctrlPieces[k], dz = p.z + p.sz / 2 - com.z;
      var ax = 0, aw = 0; els.forEach(function (e) { ax += e.x * e.A; aw += e.A; });
      var rx = (aw > 0 ? ax / aw : p.x + 0.5) - com.x;
      if (Math.abs(dz) >= Math.max(3, 0.4 * H)) {
        roleOf[k] = 'aileron'; els.forEach(function (e) { e.rsg = -sgn(dz); }); st.hasAileron = true;
      } else {
        roleOf[k] = 'elevator'; els.forEach(function (e) { e.psg = sgn(rx); }); if (Math.abs(rx) >= 1.5) st.hasElevator = true;
      }
    });

    hEls.forEach(function (el) {
      if (!el.links || el.ctrl) return;
      for (var k in el.links) {
        var ce = ctrlPieces[k]; if (!ce || !ce.length) continue;
        var fr = FLAP_TAU * el.links[k] / Math.max(el.w, 1e-9);
        el.psg += fr * ce[0].psg; el.rsg += fr * ce[0].rsg;
      }
    });
    // neutral point, centre of lift
    var na = 0, nd = 0, ny = 0, nz = 0;
    hEls.forEach(function (el) { var wgt = el.A * el.a * (1 - DWK * el.wake); na += wgt * el.x; ny += wgt * el.y; nz += wgt * el.z; nd += wgt; });
    var np = null;
    if (nd > 0) {
      np = na / nd;
      st.lift = { x: np, y: ny / nd, z: nz / nd };
      st.margin = Math.round((com.x - np) * 100) / 100;
    }
    var dTrim = ctrlTrim(hEls, com.x), trim = trimAlpha(hEls, com.x, dTrim), kElev = elevPerAlpha(hEls, com.x, dTrim);
    st.trim = trim; st.dTrim = dTrim;
    st.wingArea = Math.round(wingArea * 100) / 100;
    var spanC = 0; comps.forEach(function (cp6) { if (cp6.area > 0.2) spanC = Math.max(spanC, cp6.span); });
    st.span = spanC;
    st.aspect = wingArea > 0 ? Math.round(spanC * spanC / wingArea * 100) / 100 : 0;
    st.weak = weak;

    /* upright surfaces (fins, rudders): components per z slice */
    var fEls = [], fElMap = {}, finA = 0;
    var flab = lab; flab.fill(-1);
    var fcomps = [];
    for (c = 0; c < NC; c++) {
      if (typ[c] !== 3 || flab[c] >= 0) continue;
      var fc = { id: fcomps.length, cells: [], ymin: GY, ymax: -1 };
      fcomps.push(fc);
      qh = 0; qt = 0; q[qt++] = c; flab[c] = fc.id;
      while (qh < qt) {
        var c3 = q[qh++]; fc.cells.push(c3);
        x = c3 % GX; y = ((c3 / GX) | 0) % GY;
        if (y < fc.ymin) fc.ymin = y; if (y > fc.ymax) fc.ymax = y;
        var fn = [x > 0 ? c3 - 1 : -1, x < GX - 1 ? c3 + 1 : -1, y > 0 ? c3 - GX : -1, y < GY - 1 ? c3 + GX : -1];
        for (t = 0; t < 4; t++) { var n3 = fn[t]; if (n3 >= 0 && typ[n3] === 3 && flab[n3] < 0) { flab[n3] = fc.id; q[qt++] = n3; } }
      }
      var h = (fc.ymax - fc.ymin + 1) * LAYER, far = 2 * h * h / (fc.cells.length * CAS);
      fc.a = liftSlope(far); fc.k = 1 / (Math.PI * OSW * Math.max(far, 0.3)); fc.as = stallA(far);
      for (j = 0; j < fc.cells.length; j++) {
        c = fc.cells[j]; x = c % GX; y = ((c / GX) | 0) % GY; z = (c / SL) | 0;
        var fpi = occ[c], fp = ps[fpi];
        var sl = T(x, y, z - 1), sr = T(x, y, z + 1);
        var fex = (sl === 1 && sr === 1) ? 0.1 : 1;
        var xf2 = x, xb2 = x;
        while (xf2 + 1 < GX && typ[c + (xf2 + 1 - x)] === 3) xf2++;
        while (xb2 - 1 >= 0 && typ[c - (x - xb2 + 1)] === 3) xb2--;
        var L2 = xf2 - xb2 + 1;
        var fe = fElMap[fpi];
        if (!fe) { fe = fElMap[fpi] = { pi: fpi, A: 0, x: 0, y: 0, z: 0, w: 0, a: fc.a, k: fc.k, as: fc.as, rud: fp.k === 'rudder', ysg: 0 }; fEls.push(fe); }
        fe.A += fex * CAS; fe.w += fex; fe.x += fex * (x + 0.5 + 0.25 * L2); fe.y += fex * (y + 0.5); fe.z += fex * (z + 0.5);
        finA += fex * CAS;
      }
    }
    fEls.forEach(function (fe) {
      if (fe.w > 0) { fe.x /= fe.w; fe.y /= fe.w; fe.z /= fe.w; }
      if (fe.rud) { var rx = fe.x - com.x; fe.ysg = sgn(rx); if (Math.abs(rx) >= 1.5) st.hasRudder = true; }
    });

    /* surfaces for the overlay */
    var mainArea = mainComp ? mainComp.area : 0, lenX = 1;
    var bx0 = GX, bx1 = 0;
    for (i = 0; i < idx.length; i++) { var pb = ps[idx[i]]; if (pb.x < bx0) bx0 = pb.x; if (pb.x + pb.sx > bx1) bx1 = pb.x + pb.sx; }
    lenX = Math.max(1, bx1 - bx0);
    var tailX = com.x - Math.max(3, 0.2 * lenX);
    var seenPiece = {}, compOfPiece = {};
    hEls.forEach(function (e) { compOfPiece[e.pi] = e.comp; });
    for (i = 0; i < idx.length; i++) {
      var sp = ps[idx[i]], role = null;
      if (sp.k === 'plate' || sp.k === 'wedge') {
        var cpp = comps[compOfPiece[idx[i]]];
        role = (cpp && cpp.xc < tailX && cpp.area < 0.6 * mainArea) ? 'tail' : 'wing';
      } else if (sp.k === 'ctrl') role = roleOf[idx[i]] || 'elevator';
      else if (sp.k === 'fin') role = 'fin';
      else if (sp.k === 'rudder') role = 'rudder';
      if (role && !seenPiece[idx[i]]) { seenPiece[idx[i]] = 1; st.surfaces.push({ x: sp.x, y: sp.y, z: sp.z, sx: sp.sx, sy: sp.sy, sz: sp.sz, role: role }); }
    }

    /* body drag from the shape */
    var cdSum = 0, dcx = 0, dcy = 0, dcz = 0, dragCells = [], flatFront = 0, frontTot = 0, foamFront = {}, skin = 0;
    var sideA = new Float64Array(GX), sideY = new Float64Array(GX), sideZ = new Float64Array(GX);
    var vertA = new Float64Array(GX), vertY = new Float64Array(GX), vertZ = new Float64Array(GX);
    for (z = 0; z < GZ; z++) for (y = 0; y < GY; y++) {
      var lastOcc = -1, base = GX * (y + GY * z);
      for (x = GX - 1; x >= 0; x--) {
        j = occ[base + x]; if (j < 0) continue;
        var pc = ps[j];
        if (x === GX - 1 || occ[base + x + 1] < 0) {
          var sh = 1;
          if (lastOcc >= 0) { var gap = lastOcc - x - 1; sh = Math.min(1, 0.3 + 0.12 * (gap - 1)); }
          var fcd = frontCd(pc), cd = fcd * sh;
          cdSum += cd; dcx += cd * (x + 1); dcy += cd * (y + 0.5); dcz += cd * (z + 0.5);
          dragCells.push({ x: x, y: y, z: z, cd: Math.round(cd * 100) / 100 });
          if (sh === 1 && typ[base + x] === 1) { frontTot++; if (fcd >= 0.9) flatFront++; }
          if (pc.k === 'foam' && sh > 0.5) foamFront[j] = 1;
        }
        if (x === 0 || occ[base + x - 1] < 0) { var rcd = rearCd(pc); cdSum += rcd; dcx += rcd * x; dcy += rcd * (y + 0.5); dcz += rcd * (z + 0.5); }
        lastOcc = x;
        if (typ[base + x] === 1 && pc.k !== 'tile') {
          var t0 = T(x, y + 1, z), t1b = T(x, y - 1, z), t2b = T(x, y, z + 1), t3 = T(x, y, z - 1);
          if (t0 === 0 || t0 === 4) skin += 0.006 * CA; if (t1b === 0 || t1b === 4) skin += 0.006 * CA;
          if (t2b === 0 || t2b === 4) skin += 0.006 * CAS; if (t3 === 0 || t3 === 4) skin += 0.006 * CAS;
        }
      }
    }
    // projected side (x-y) and plan (x-z) areas of the solid body per x slice (round pieces present less to cross-flow); one pass over the grid
    var pxf = new Float32Array(NP); for (i = 0; i < idx.length; i++) pxf[idx[i]] = PHYS[ps[idx[i]].k].xf || 1;
    var sLo = _sLo, sHi = _sHi, sXm = _sXm, vLo = _vLo, vHi = _vHi, vXm = _vXm;
    sLo.fill(-1); sXm.fill(0); vLo.fill(-1); vXm.fill(0);
    for (z = 0; z < GZ; z++) for (y = 0; y < GY; y++) {
      var b0 = GX * (y + GY * z), sb = GX * y, vb = GX * z;
      for (x = 0; x < GX; x++) {
        if (typ[b0 + x] !== 1) continue;
        var xv = pxf[occ[b0 + x]], si = sb + x, vi = vb + x;
        if (sLo[si] < 0) sLo[si] = z; sHi[si] = z; if (xv > sXm[si]) sXm[si] = xv;
        if (vLo[vi] < 0) vLo[vi] = y; vHi[vi] = y; if (xv > vXm[vi]) vXm[vi] = xv;
      }
    }
    for (y = 0; y < GY; y++) for (x = 0; x < GX; x++) {
      var si2 = GX * y + x; if (sLo[si2] < 0) continue;
      var xm = sXm[si2]; sideA[x] += CAS * xm; sideY[x] += CAS * xm * (y + 0.5); sideZ[x] += CAS * xm * ((sLo[si2] + sHi[si2] + 1) / 2);
    }
    for (z = 0; z < GZ; z++) for (x = 0; x < GX; x++) {
      var vi2 = GX * z + x; if (vLo[vi2] < 0) continue;
      var xm2 = vXm[vi2]; vertA[x] += CA * xm2; vertZ[x] += CA * xm2 * (z + 0.5); vertY[x] += CA * xm2 * ((vLo[vi2] + vHi[vi2] + 1) / 2);
    }
    var sideEls = [], vertEls = [];
    for (x = 0; x < GX; x++) {
      if (sideA[x] > 0) sideEls.push({ x: (x + 0.5), y: sideY[x] / sideA[x], z: sideZ[x] / sideA[x], A: sideA[x] });
      if (vertA[x] > 0) vertEls.push({ x: (x + 0.5), y: vertY[x] / vertA[x], z: vertZ[x] / vertA[x], A: vertA[x] });
    }
    var bodyCda = CAS * cdSum + skin;   // front/back faces are one layer tall; skin is already in m2
    var dragC = cdSum > 0 ? { x: dcx / cdSum, y: dcy / cdSum, z: dcz / cdSum } : { x: com.x, y: com.y, z: com.z };
    st.dragCells = dragCells;
    st.cda = Math.round((bodyCda + CD0 * (wingArea + finA)) * 1000) / 1000;

    /* engines */
    var engines = [], fuelBurn = 0, rubberN = 0, rocketT = 0, blockedProp = 0, blockedJet = 0, unowned = {}, drain = 0, chargeU = 0, batteries = 0, boostT = 0, ramjets = 0, blockedPush = 0, elecN = 0, kickers = 0;
    for (i = 0; i < idx.length; i++) if (ps[idx[i]].k === 'battery') { batteries++; chargeU += CHARGE_UNITS[Math.round(cellCount(ps[idx[i]]) * LY)] || 0; }
    var BLOCK = [0.25, 0.55, 0.8, 0.93];
    var balloons = [], springs = 0, chutes = 0, wheels = 0, wheelHigh = 0, pilots = [];
    for (i = 0; i < idx.length; i++) {
      var pe = ps[idx[i]], dk = KINDS[pe.k];
      if (pe.k === 'balloon') balloons.push({ pi: idx[i], x: pe.x + pe.sx / 2, y: pe.y + pe.sy / 2, z: pe.z + pe.sz / 2, f: PHYS.balloon.lift * MASS_K });
      else if (pe.k === 'spring') springs++;
      else if (pe.k === 'chute') chutes++;
      else if (pe.k === 'pilot') pilots.push(idx[i]);
      else if (pe.k === 'wheel' || pe.k === 'gear') { if (O(pe.x, pe.y - 1, pe.z) < 0 && pe.y <= minY + 3) wheels++; else wheelHigh++; }
      if (!dk.isEngine) continue;
      if (!ownsKind(state, pe.k)) { unowned[dk.name] = 1; continue; }
      var ph = PHYS[pe.k], effSum = 0, nf = 0;
      // free air: ahead (look 1), behind (-1), both (2, a ramjet's intake and nozzle) or none needed (0, a ducted fan)
      var looks = ph.look === 2 ? [1, -1] : ph.look ? [ph.look] : [];
      for (var lq = 0; lq < looks.length; lq++) for (var ez = pe.z; ez < pe.z + pe.sz; ez++) for (var ey = pe.y; ey < pe.y + pe.sy; ey++) {
        var e1 = 1;
        for (var kk = 0; kk < 4; kk++) {
          var xx = looks[lq] > 0 ? pe.x + pe.sx + kk : pe.x - 1 - kk;
          if (O(xx, ey, ez) >= 0) { e1 = BLOCK[kk]; break; }
        }
        effSum += e1; nf++;
      }
      var eff = nf ? effSum / nf : 1;
      if (eff < 0.7) { if (pe.k === 'pusher') blockedPush++; else if (ph.look > 0 || ph.look === 2) blockedProp++; else blockedJet++; }
      var runs = pe.k === 'rubber' ? 'spring' : pe.k === 'electric' ? 'battery' : (pe.k === 'rocket' || pe.k === 'booster') ? 'own' : 'fuel';
      engines.push({ pi: idx[i], k: pe.k, x: pe.x + pe.sx / 2, y: pe.y + pe.sy / 2, z: pe.z + pe.sz / 2, th: ph.thrust * MASS_K * eff, burn: ph.burn || 0, drain: ph.drain || 0, runs: runs, eff: eff });
      if (pe.k === 'rubber') rubberN++;
      if (pe.k === 'rocket') { rocketT = ROCKET_TIME; kickers++; }
      if (pe.k === 'booster') { boostT = BOOST_TIME; kickers++; }
      if (pe.k === 'ramjet') ramjets++;
      if (pe.k === 'electric') { elecN++; drain += ph.drain; }
      if (ph.burn) fuelBurn += ph.burn;
    }
    var rubberScale = rubberN > 0 ? Math.pow(rubberN, 0.6) / rubberN : 1;
    var thrust = 0;
    engines.forEach(function (e) { if (e.k === 'rubber') e.th *= rubberScale; if ((e.burn && !fuelU) || (e.drain && !chargeU) || e.k === 'ramjet') return; thrust += e.th; });
    st.thrust = Math.round(thrust);
    var bt = 0;
    if (fuelBurn > 0 && fuelU > 0) bt = fuelU / fuelBurn;
    if (rubberN) bt = Math.max(bt, RUBBER_TIME);
    if (rocketT) bt = Math.max(bt, rocketT);
    st.burnTime = Math.round(bt * 10) / 10;
    // v6.2: battery charge, every engine with what it runs on and for how long, and the longest run
    st.charge = chargeU;
    var tFuel = fuelBurn > 0 ? fuelU / fuelBurn : 0, tBat = drain > 0 ? chargeU / drain : 0, rt = 0;
    st.engines = engines.map(function (e) {
      var tm = e.runs === 'spring' ? RUBBER_TIME : e.runs === 'battery' ? tBat : e.runs === 'own' ? (e.k === 'rocket' ? ROCKET_TIME : BOOST_TIME) : tFuel;
      if (tm > rt) rt = tm;
      return { i: e.pi, k: e.k, thrust: e.k === 'ramjet' ? 0 : Math.round(e.th), blocked: Math.round((1 - e.eff) * 100) / 100, runs: e.runs, time: Math.round(tm * 10) / 10 };
    });
    st.runTime = Math.round(rt * 10) / 10;
    var mk = clamp(Math.pow(40 * MASS_K / Mt, 0.2), 0.6, 1.15);
    st.launchSpeed = Math.round((R.v * mk + 2.5 * Math.min(4, springs)) * 10) / 10;

    /* glide estimate for the flight assist */
    var mainK = mainComp ? mainComp.k : 0.3, mainAs = mainComp ? mainComp.as : 0.3, mainA = mainComp ? mainComp.a : 3;
    var parasite = CD0 + (bodyCda + CD0 * finA) / Math.max(wingArea, 0.05);
    var clBest = clamp(Math.sqrt(parasite / mainK), 0.25, 0.55 * mainA * mainAs);
    var vBest = wingArea > 0 ? clamp(Math.sqrt(2 * Mt * G / (RHO * wingArea * clBest)), 4, 60) : 15;
    var ldBest = clBest / (parasite + mainK * clBest * clBest);
    var liftZ = st.lift ? st.lift.z : com.z;
    st.sideBalance = st.lift ? Math.round((com.z - liftZ) * 100) / 100 : 0;

    /* warnings */
    var W = st.warnings, nl = st.loose.length;
    if (nl) {
      var looseKinds = {}, plateLoose = 0;
      st.loose.forEach(function (li) { looseKinds[ps[li].k] = 1; if (typeOf(ps[li].k) === 2) plateLoose++; });
      W.push((nl === 1 ? '1 piece is loose' : nl + ' pieces are loose') + '. Bricks hold only through studs: put a brick or plate above or below the joint.');
      if (plateLoose) W.push('Plates laid edge to edge do not hold each other: lay a second layer of plates across the seams.');
    }
    if (!hEls.length) W.push('No flat wing plates: it will drop like a brick. Add wing plates out to the sides.');
    else {
      var trimMaxed = Math.abs(dTrim) > TRIM_MAX * 0.9;
      if (st.margin < 0 || (trim !== null && trim > 0.3) || (trimMaxed && dTrim < 0 && trim === null))
        W.push('Tail-heavy: the balance point is behind the lift, so it rears up and flips. Move the wing back or add weight to the nose.');
      else if (trim === null || trim < -0.02) W.push('Nose-heavy: it will dive. Move the wing forward, weight back, or add plates at the tail.');
      var vL = Math.max(st.launchSpeed, 8);
      if (0.5 * RHO * vL * vL * wingArea * 0.9 < Mt * G * 0.75) W.push('Too heavy for its wings: it will sink fast. Add plates or use lighter bricks.');
      if (mainComp && mainComp.ar < 2.5 && mainComp.area > 0.5) W.push('Short, stubby wing: a long, thin wing of the same area glides much further. Spread the plates out sideways.');
      if (!st.hasElevator) W.push('No elevator: Up and Down will be weak. Add control plates at the tail, near the middle.');
      if (minSnap < WEAK_V) W.push('A wing joint is weak: it will snap above ' + Math.round(minSnap * 3.6) + ' km/h. Overlap the plates further across the joint, add a second layer, or a strut or brace.');
    }
    // lopsided: the lift centre is beside the balance point, or one wing reaches much further out than the other
    var tipL = 0, tipR = 0; comps.forEach(function (cp7) { if (cp7.area > 0.2) { tipR = Math.max(tipR, cp7.zmax + 1 - com.z); tipL = Math.max(tipL, com.z - cp7.zmin); } });
    if ((st.lift && Math.abs(liftZ - com.z) > 0.3) || Math.abs(tipR - tipL) > 1.5)
      W.push('Lopsided: the left and right sides are not balanced, so it will roll and spiral. Use mirror mode or even out the sides.');
    if (buried >= 3) W.push('Some plates are buried between other pieces and make no lift.');
    if (frontTot >= 2 && flatFront / frontTot > 0.6) W.push('Flat front: slopes or round caps facing forward cut air drag a lot.');
    Object.keys(unowned).forEach(function (n) { W.push('You do not own the ' + n + ' yet, so it will not run.'); });
    if (fuelBurn > 0 && !fuelU) W.push('The engines need fuel: add a fuel tank.');
    if (fuelU && !fuelBurn) W.push('Fuel tanks with no fuel engine are just dead weight.');
    if (blockedProp) W.push('A propeller has pieces right in front of it and loses pull. Leave open air ahead of it.');
    if (blockedJet) W.push('A jet or rocket has pieces right behind it and loses thrust. Leave open air behind it.');
    if (blockedPush) W.push('A pusher propeller has pieces right behind it and loses pull. Leave open air behind it.');
    if (elecN && !chargeU) W.push('The electric motor needs a battery pack: add one near the balance point.');
    if (batteries && !elecN) W.push('Battery packs with no electric motor are just dead weight.');
    if (ramjets && !kickers && st.launchSpeed < RAM_V) W.push('A ramjet only lights above ' + Math.round(RAM_V * 3.6) + ' km/h and this ramp launches at ' + Math.round(st.launchSpeed * 3.6) + ' km/h: add a rocket or booster, use a higher ramp, or dive to light it.');
    if (rubberN > 3) W.push('Extra rubber motors share one winding: each one adds less.');
    if (springs > 4) W.push('Only 4 launch springs count; the rest are dead weight.');
    if (wheelHigh) W.push('Wheels only help on the very bottom of the plane.');
    var foamList = Object.keys(foamFront).map(Number);
    if (foamList.length) W.push('Foam facing the wind breaks off above ' + Math.round(FOAM_SNAP * 3.6) + ' km/h.');
    foamList.forEach(function (fj) { var fp2 = ps[fj]; for (var yy = fp2.y; yy < fp2.y + fp2.sy; yy++) for (var z2 = fp2.z; z2 < fp2.z + fp2.sz; z2++) weak.push({ x: fp2.x + fp2.sx - 1, y: yy, z: z2 }); });
    st.canFly = st.n > 0 && nl === 0;

    var boxes = []; for (i = 0; i < idx.length; i++) { var bp = ps[idx[i]]; boxes.push([idx[i], bp.x, bp.y, bp.z, bp.sx, bp.sy, bp.sz]); }
    var jpairs = []; for (j = 0; j < NJ; j++) jpairs.push(J.a[j], J.b[j]);
    st._ = { M: M, S1: S1, S2: S2, FM: FM, FS1: FS1, FS2: FS2, tanks: tanks, pm: pm, pmom: pmom, hEls: hEls, fEls: fEls, sideEls: sideEls, vertEls: vertEls,
      bodyCda: bodyCda, dragC: dragC, engines: engines, fuelBurn: fuelBurn, drain: drain, springs: springs, chutes: Math.min(3, chutes), wheels: wheels,
      balloons: balloons, foamFront: foamList, boxes: boxes, dTrim: dTrim, kElev: kElev, vBest: vBest, gGlide: -Math.atan(1 / Math.max(ldBest, 1.5)),
      ldBest: ldBest, mainAs: mainAs, margin: st.margin, idx: idx, jpairs: jpairs, sub: strength.sub, pilots: pilots,
      halfSpanM: Math.max(0.5, halfSpan * CELL), comFull: com, snapMin: minSnap, ail: st.hasAileron,
      kinds: kinds, ps: ps, ctx: ctxKey(state) };
    return st;
  }

  /* Wing strength. Load flows from the wing tips to the root pieces (those crossing the balance point's column) along the
     strongest joints (a maximum spanning tree). Every piece P carries the part of the plane hanging on it (its subtree S).
     S bends about the outer edge of the joint that holds P; it is held by every joint between S and the rest, each stud
     resisting with its distance from that edge (so long overlaps, second layers, struts far out and braces count most).
     S snaps above KS * sqrt(holding / lift moment) m/s of air speed. Braces count as a direct link between the pieces at their ends. */
  var _hist = new Float64Array(0);
  function wingStrength(ps, idx, inBody, J, areaZ, com, NP, mid) {
    var vs = new Float64Array(NP).fill(V_FLUTTER * 4), brk = new Int32Array(NP).fill(-1), subOf = {};
    var NJ = J.a.length, j, i, k;
    // strength links: every joint not touching a brace, plus one link per brace between the pieces at its two ends
    var la = [], lb = [], lw = [], lwz = [], llo = [], lhi = [], isBrace = new Uint8Array(NP), braceEnds = {};
    for (j = 0; j < NJ; j++) {
      var A = J.a[j], B = J.b[j]; if (!inBody[A] || !inBody[B]) continue;
      if (ps[A].k === 'brace' || ps[B].k === 'brace') {
        var br = ps[A].k === 'brace' ? A : B; isBrace[br] = 1; (braceEnds[br] = braceEnds[br] || []).push(br === A ? B : A);
        continue;
      }
      la.push(A); lb.push(B); lw.push(J.w[j]); lwz.push(J.wz[j]); llo.push(J.zlo[j]); lhi.push(J.zhi[j]);
    }
    Object.keys(braceEnds).forEach(function (bk) {
      var e = braceEnds[bk], bp = ps[+bk], r = bp.r & 1;
      var zLow = r ? bp.z + bp.sz - 1 : bp.z, zHigh = r ? bp.z : bp.z + bp.sz - 1;
      // the link sits at the end farther from the middle of the plane
      var zf = Math.abs(zLow + 0.5 - com.z) > Math.abs(zHigh + 0.5 - com.z) ? zLow : zHigh;
      for (var a = 0; a < e.length; a++) for (var b2 = a + 1; b2 < e.length; b2++) {
        if (e[a] === e[b2]) continue;
        la.push(e[a]); lb.push(e[b2]); lw.push(J_BRACE); lwz.push(J_BRACE * (zf + 0.5)); llo.push(zf); lhi.push(zf + 1);
      }
    });
    var NL = la.length, L = { w: lw, wz: lwz, zlo: llo, zhi: lhi };
    // adjacency (CSR)
    var deg = new Int32Array(NP + 1);
    for (k = 0; k < NL; k++) { deg[la[k]]++; deg[lb[k]]++; }
    var st0 = new Int32Array(NP + 1); for (i = 0; i < NP; i++) st0[i + 1] = st0[i] + deg[i];
    var adjL = new Int32Array(2 * NL), fillp = st0.slice(0, NP);
    for (k = 0; k < NL; k++) { adjL[fillp[la[k]]++] = k; adjL[fillp[lb[k]]++] = k; }
    // roots: body pieces whose box crosses the balance point's column
    // roots: pieces that straddle the plane's middle line (on a row: cross that row; between rows: cross the line)
    var roots = [], bestR = -1, bestD = 1e9;
    for (i = 0; i < idx.length; i++) {
      var p = ps[idx[i]]; if (!inBody[idx[i]] || isBrace[idx[i]]) continue;
      if (p.z < mid && mid < p.z + p.sz) roots.push(idx[i]);
      var d = Math.abs(p.z + p.sz / 2 - com.z) + 0.3 * Math.abs(p.x + p.sx / 2 - com.x);
      if (d < bestD) { bestD = d; bestR = idx[i]; }
    }
    if (!roots.length && bestR >= 0) roots.push(bestR);
    // Prim (maximum spanning tree) from the roots, with a binary heap of [weight, link, to]
    var parent = new Int32Array(NP).fill(-2), plink = new Int32Array(NP).fill(-1), depth = new Int32Array(NP), order = [];
    var hw = [], hl = [], ht = [];
    function hpush(w, link, to) {
      var n = hw.length; hw.push(w); hl.push(link); ht.push(to);
      while (n > 0) { var pn = (n - 1) >> 1; if (hw[pn] >= hw[n]) break; swp(pn, n); n = pn; }
    }
    function swp(x, y) { var t = hw[x]; hw[x] = hw[y]; hw[y] = t; t = hl[x]; hl[x] = hl[y]; hl[y] = t; t = ht[x]; ht[x] = ht[y]; ht[y] = t; }
    function hpop() {
      var last = hw.length - 1; swp(0, last);
      var r = [hw.pop(), hl.pop(), ht.pop()], n = 0, H = hw.length;
      for (;;) { var l = 2 * n + 1, r2 = l + 1, m = n; if (l < H && hw[l] > hw[m]) m = l; if (r2 < H && hw[r2] > hw[m]) m = r2; if (m === n) break; swp(m, n); n = m; }
      return r;
    }
    function visit(v) {
      order.push(v);
      for (var t = st0[v]; t < st0[v + 1]; t++) { var lk = adjL[t], o = la[lk] === v ? lb[lk] : la[lk]; if (parent[o] === -2) hpush(lw[lk], lk, o); }
    }
    roots.forEach(function (rt) { if (parent[rt] === -2) { parent[rt] = -1; depth[rt] = 0; visit(rt); } });
    while (hw.length) {
      var hp = hpop(), to = hp[2]; if (parent[to] !== -2) continue;
      var lk = hp[1]; parent[to] = la[lk] === to ? lb[lk] : la[lk]; plink[to] = lk; depth[to] = depth[parent[to]] + 1; visit(to);
    }
    var n0 = order.length;
    // subtree lift per z column, bottom-up (only pieces that hold lifting area somewhere below them)
    if (_hist.length < NP * GZ) _hist = new Float64Array(NP * GZ * 2);
    var hist = _hist, has = new Uint8Array(NP);
    for (i = 0; i < n0; i++) { var v0 = order[i]; hist.fill(0, v0 * GZ, v0 * GZ + GZ); }
    for (i = n0 - 1; i >= 0; i--) {
      var v2 = order[i], own = areaZ[v2], o2 = v2 * GZ;
      if (own) { has[v2] = 1; for (k = 0; k < GZ; k++) hist[o2 + k] += own[k]; }
      var pv = parent[v2];
      if (pv >= 0 && has[v2]) { has[pv] = 1; var op = pv * GZ; for (k = 0; k < GZ; k++) hist[op + k] += hist[o2 + k]; }
    }
    // pivot and lift moment of every subtree that makes lift: it bends about the outer edge of the joint holding it
    var piv = new Float64Array(NP), mom = new Float64Array(NP), cap = new Float64Array(NP), need = new Uint8Array(NP);
    for (i = 0; i < n0; i++) {
      var P = order[i]; if (parent[P] < 0 || !has[P]) continue;
      var oP = P * GZ, tot = 0, zs = 0; for (k = 0; k < GZ; k++) { tot += hist[oP + k]; zs += hist[oP + k] * (k + 0.5); }
      if (tot < 1e-6) continue;
      var Lz = zs / tot, pl2 = plink[P], lo = llo[pl2], hi = lhi[pl2], pz, m = 0;
      if (Lz >= hi) { pz = hi; for (k = 0; k < GZ; k++) if (k + 0.5 > pz) m += hist[oP + k] * (k + 0.5 - pz); }
      else if (Lz <= lo) { pz = lo; for (k = 0; k < GZ; k++) if (k + 0.5 < pz) m += hist[oP + k] * (pz - k - 0.5); }
      else { pz = (lo + hi) / 2; var sm = 0; for (k = 0; k < GZ; k++) sm += hist[oP + k] * (k + 0.5 - pz); m = Math.abs(sm) + 0.05 * tot; }
      piv[P] = pz; mom[P] = m; need[P] = 1;
    }
    // holding: every link between a subtree and the rest. The tree link holds its child; any other link holds every subtree
    // on the tree path between its ends. Paths deeper than 40 are not followed: those subtrees count as strong.
    var trunc = new Uint8Array(NP);
    for (k = 0; k < NL; k++) {
      var a0 = la[k], b0 = lb[k]; if (parent[a0] === -2 || parent[b0] === -2) continue;
      if (plink[a0] === k || plink[b0] === k) { var ch = plink[a0] === k ? a0 : b0; if (need[ch]) cap[ch] += jLever(L, k, piv[ch]); continue; }
      var steps = 0, aa = a0, bb = b0;
      while (aa !== bb && steps < 40) {
        if (depth[aa] >= depth[bb]) { if (parent[aa] < 0) break; if (need[aa]) cap[aa] += jLever(L, k, piv[aa]); aa = parent[aa]; }
        else { if (parent[bb] < 0) break; if (need[bb]) cap[bb] += jLever(L, k, piv[bb]); bb = parent[bb]; }
        steps++;
      }
      if (aa !== bb) {
        if (steps >= 40) { trunc[aa] = 1; trunc[bb] = 1; }
        else {   // different roots: both chains up to their roots carry this link
          while (parent[aa] >= 0 && steps < 80) { if (need[aa]) cap[aa] += jLever(L, k, piv[aa]); aa = parent[aa]; steps++; }
          while (parent[bb] >= 0 && steps < 120) { if (need[bb]) cap[bb] += jLever(L, k, piv[bb]); bb = parent[bb]; steps++; }
          if (parent[aa] >= 0) trunc[aa] = 1; if (parent[bb] >= 0) trunc[bb] = 1;
        }
      }
    }
    for (i = 0; i < n0; i++) { var tv = order[i]; if (trunc[tv]) { var up = parent[tv]; while (up >= 0 && !trunc[up]) { trunc[up] = 1; up = parent[up]; } } }
    // snap speed of every lifting subtree; each piece snaps with the weakest subtree that contains it
    var own3 = new Float64Array(NP).fill(Infinity);
    for (i = 0; i < n0; i++) { var Q = order[i]; if (need[Q] && !trunc[Q] && mom[Q] > 1e-9) own3[Q] = KS * Math.sqrt(cap[Q] / mom[Q]); }
    var kids = {};
    for (i = 0; i < n0; i++) {
      var P2 = order[i], pp2 = parent[P2], inh = pp2 >= 0 ? vs[pp2] : V_FLUTTER * 4, inhB = pp2 >= 0 ? brk[pp2] : -1;
      if (own3[P2] < inh) { vs[P2] = own3[P2]; brk[P2] = P2; } else { vs[P2] = inh; brk[P2] = inhB; }
      if (pp2 >= 0) (kids[pp2] = kids[pp2] || []).push(P2);
    }
    // members of each part that can snap, for breaking it off whole in flight
    for (i = 0; i < n0; i++) {
      var sk = order[i]; if (brk[sk] !== sk) continue;
      var list = [], stack = [sk];
      while (stack.length && list.length < 4000) { var x2 = stack.pop(); list.push(x2); var kd = kids[x2]; if (kd) for (var t2 = 0; t2 < kd.length; t2++) stack.push(kd[t2]); }
      subOf[sk] = list;
    }
    return { vs: vs, brk: brk, sub: subOf };
  }

  // static pitch moment (cell units) of the horizontal elements at body angle of attack a, elevator setting dl
  function moment(els, cx, a, dl) {
    var m = 0, ac = clamp(a, -0.35, 0.35);
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      var inc = CAMBER - e.wake * (EPS0 + DWK * ac) + dl * e.psg;
      m += clf(a + inc, e.a, e.as) * e.A * (e.x - cx);
    }
    return m;
  }
  function ctrlTrim(els, cx) {
    var has = false; for (var i = 0; i < els.length; i++) if (els[i].psg) { has = true; break; }
    if (!has) return 0;
    var lo = -TRIM_MAX, hi = TRIM_MAX;
    if (moment(els, cx, TRIM_A, lo) > 0) return lo;
    if (moment(els, cx, TRIM_A, hi) < 0) return hi;
    for (var k = 0; k < 24; k++) { var mid = (lo + hi) / 2; if (moment(els, cx, TRIM_A, mid) > 0) hi = mid; else lo = mid; }
    return (lo + hi) / 2;
  }
  // how much elevator (rad) it takes to trim one radian less angle of attack (for the assist when flying fast); 0 without elevators
  function elevPerAlpha(els, cx, dTrim) {
    var has = false; for (var i = 0; i < els.length; i++) if (els[i].psg) { has = true; break; }
    if (!has) return 0;
    var lo = -0.6, hi = 0.6;
    if (moment(els, cx, 0, lo) > 0 || moment(els, cx, 0, hi) < 0) return 0;
    for (var k = 0; k < 30; k++) { var mid = (lo + hi) / 2; if (moment(els, cx, 0, mid) > 0) hi = mid; else lo = mid; }
    return clamp((dTrim - (lo + hi) / 2) / TRIM_A, 0, 3);
  }
  // the angle of attack that carries the weight at speed sp, for a plane trimmed at TRIM_A near its best glide speed vb
  function alphaFor(vb, sp) { return (TRIM_A + CAMBER) * (vb * vb) / Math.max(sp * sp, 1) - CAMBER; }
  // the angle of attack the plane settles at by itself (null: none in range)
  function trimAlpha(els, cx, dl) {
    if (!els.length) return null;
    var prev = moment(els, cx, -0.3, dl);
    for (var a = -0.28; a <= 0.6001; a += 0.02) {
      var m = moment(els, cx, a, dl);
      if (prev > 0 && m <= 0) return a - 0.02 * m / (m - prev);
      prev = m;
    }
    return prev > 0 ? 0.6 : null;
  }

  /* ---------------- flight ---------------- */
  function massProps(M, S1, S2) {
    M = Math.max(MIN_MASS, M);
    var c = [S1[0] / M, S1[1] / M, S1[2] / M];
    var jxx = S2[0] - M * c[0] * c[0], jyy = S2[1] - M * c[1] * c[1], jzz = S2[2] - M * c[2] * c[2];
    var jxy = S2[3] - M * c[0] * c[1], jxz = S2[4] - M * c[0] * c[2], jyz = S2[5] - M * c[1] * c[2];
    var fl = M * 0.02 + 0.01;
    var I = [jyy + jzz + fl, -jxy, -jxz, -jxy, jxx + jzz + fl, -jyz, -jxz, -jyz, jxx + jyy + fl];
    return { M: M, c: c, I: I, Iinv: inv3(I) };
  }
  function inv3(m) {
    var a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
    var A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
    if (!(Math.abs(det) > 1e-12 * Math.max(1, a * e * i))) return [1 / Math.max(a, 1e-6), 0, 0, 0, 1 / Math.max(e, 1e-6), 0, 0, 0, 1 / Math.max(i, 1e-6)];
    var id = 1 / det;
    return [A * id, -(b * i - c * h) * id, (b * f - c * e) * id, B * id, (a * i - c * g) * id, -(a * f - c * d) * id, C * id, -(a * h - b * g) * id, (a * e - b * d) * id];
  }
  function rotM(q) {
    var x = q[0], y = q[1], z = q[2], w = q[3];
    return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
      2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
  }

  function createFlight(stats, state) {
    state = state || {};
    var ch = chOf(state), es = effState(state);
    var S = stats && stats._;
    // stats made for another ramp or engine set (e.g. before a challenge was picked): analyse the same pieces again for this flight
    if (S && S.ps && S.ctx !== ctxKey(es)) { stats = analyze(S.ps, state); S = stats._; }
    var R = rampOf(es);
    var wth;
    if (ch) wth = makeWeather(ch.weather, ch.seed);
    else {
      wth = normWeather(state.weather) || mkW('clear', function () { return 0.5; }, 1);
      if (!state.weather) { wth.wind.x = 0; wth.gust = 0; }
    }
    var f = { x: 0, y: R.h, z: 0, vx: 0, vy: 0, vz: 0, q: [0, 0, 0, 1], pitch: 0, roll: 0, yaw: 0, wx: 0, wy: 0, wz: 0,
      t: 0, state: 'done', alt: R.h, speed: 0, fuel: 0, fuel0: 0, charge: 0, charge0: 0, engineOn: true, firing: {}, broken: {}, events: [],
      chute: false, balloon: 0, crash: false, soft: false, topSpeed: 0, maxAlt: R.h, ctl: { pitch: 0, roll: 0, yaw: 0 },
      weather: wth, air: { x: 0, y: 0, z: 0 }, challenge: ch, landX: null, airTime: null, _: null };
    if (!S || !stats.canFly) return f;
    // contact points: extreme corners of the piece boxes in many directions
    var corners = [];
    S.boxes.forEach(function (b) {
      for (var k = 0; k < 8; k++) corners.push([(b[1] + (k & 1 ? b[4] : 0)) * CELL, (b[2] + (k & 2 ? b[5] : 0)) * LAYER, (b[3] + (k & 4 ? b[6] : 0)) * CELL]);
    });
    var cpts = [], seen = {}, ND = 98;
    for (var di = 0; di < ND; di++) {
      var yy = 1 - 2 * (di + 0.5) / ND, rr = Math.sqrt(1 - yy * yy), ph = di * 2.39996;
      var dx = rr * Math.cos(ph), dz = rr * Math.sin(ph), best = -1, bv = -Infinity;
      for (var k2 = 0; k2 < corners.length; k2++) { var v = corners[k2][0] * dx + corners[k2][1] * yy + corners[k2][2] * dz; if (v > bv) { bv = v; best = k2; } }
      if (best >= 0 && !seen[best]) { seen[best] = 1; cpts.push(corners[best]); }
    }
    // joints between pieces (for pieces that fall off with a snapped one)
    var adj = {}, jp = S.jpairs;
    for (var j = 0; j < jp.length; j += 2) { var a = jp[j], b = jp[j + 1]; (adj[a] = adj[a] || {})[b] = 1; (adj[b] = adj[b] || {})[a] = 1; }
    var wActive = !!(wth.gust > 0 || wth.lift > 0 || wth.wind.x || wth.wind.z);
    var B = {
      S: S, M: S.M, S1: S.S1.slice(), S2: S.S2.slice(), tanks: S.tanks.map(function (t) { return { pi: t.pi, u: t.u, m: t.m, s1: t.s1, s2: t.s2, alive: true }; }),
      cpts: cpts, adj: adj, assist: state.assist !== false && !(ch && ch.limits.assistOff), ai: 0, n: 1, rt: 0, dec: 0, stalled: false, R: R, hasLift: S.hEls.length > 0,
      mp: null, ramp: R, pending: null, yaw0: 0, ctlS: { pitch: 0, roll: 0, yaw: 0 },
      w: wth, wActive: wActive, air: [0, 0, 0], airG: [0, 0, 0], inTh: false, inSink: false, gustT: -9, rain: wth.rain || 0, ayLP: 0
    };
    f._ = B;
    f.fuel = f.fuel0 = stats.fuel;
    f.charge = f.charge0 = stats.charge || 0;
    B.bt = -1; B.ramLit = false;
    updateMass(f);
    var a0 = 0.1, v0 = stats.launchSpeed;
    // a fast launch leaves the ramp nose a little down (the angle that carries the weight at that speed), not at a wing-snapping pull
    var p0 = a0 + (S.hEls.length ? clamp(alphaFor(S.vBest, v0), -0.08, 0) : 0);
    f.q = [0, 0, Math.sin(p0 / 2), Math.cos(p0 / 2)];
    f.vx = v0 * Math.cos(a0); f.vy = v0 * Math.sin(a0); f.vz = 0;
    f.y = R.h + groundDrop(f, rotM(f.q));
    f.alt = R.h; f.speed = v0; f.topSpeed = v0;
    f.balloon = S.balloons.length ? 1 : 0;
    f.state = 'air';
    angles(f, rotM(f.q));
    sampleAir(f, B, rotM(f.q));
    return f;
  }
  // recompute mass, balance point and inertia (after fuel burn or a piece falling off); keeps the motion of the body
  function updateMass(f) {
    var B = f._, phi = f.fuel0 > 0 ? clamp(f.fuel / f.fuel0, 0, 1) : 0;
    var M = B.M, S1 = B.S1.slice(), S2 = B.S2.slice();
    B.tanks.forEach(function (t) {
      if (!t.alive) return;
      M += t.m * phi; for (var i = 0; i < 3; i++) S1[i] += t.s1[i] * phi; for (i = 0; i < 6; i++) S2[i] += t.s2[i] * phi;
    });
    var mp = massProps(M, S1, S2), old = B.mp;
    if (old) {
      var dcB = [mp.c[0] - old.c[0], mp.c[1] - old.c[1], mp.c[2] - old.c[2]];
      if (Math.abs(dcB[0]) + Math.abs(dcB[1]) + Math.abs(dcB[2]) > 1e-9) {
        var Rm = rotM(f.q);
        var dw = [Rm[0] * dcB[0] + Rm[1] * dcB[1] + Rm[2] * dcB[2], Rm[3] * dcB[0] + Rm[4] * dcB[1] + Rm[5] * dcB[2], Rm[6] * dcB[0] + Rm[7] * dcB[1] + Rm[8] * dcB[2]];
        f.x += dw[0]; f.y += dw[1]; f.z += dw[2];
        var ww = [Rm[0] * f.wx + Rm[1] * f.wy + Rm[2] * f.wz, Rm[3] * f.wx + Rm[4] * f.wy + Rm[5] * f.wz, Rm[6] * f.wx + Rm[7] * f.wy + Rm[8] * f.wz];
        f.vx += ww[1] * dw[2] - ww[2] * dw[1]; f.vy += ww[2] * dw[0] - ww[0] * dw[2]; f.vz += ww[0] * dw[1] - ww[1] * dw[0];
      }
    }
    B.mp = mp;
    f.com = { x: mp.c[0] / CELL, y: mp.c[1] / LAYER, z: mp.c[2] / CELL };   // current balance point (x cells, y layers, z cells; moves as fuel burns or parts snap off)
  }
  function groundDrop(f, Rm) {
    var B = f._, c = B.mp.c, lo = 0, pts = B.cpts;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], wy = Rm[3] * (p[0] - c[0]) + Rm[4] * (p[1] - c[1]) + Rm[5] * (p[2] - c[2]);
      if (wy < lo) lo = wy;
    }
    return -lo;
  }
  function angles(f, Rm) {
    f.pitch = Math.asin(clamp(Rm[3], -1, 1));             // nose (col 0) height
    f.yaw = Math.atan2(Rm[6], Rm[0]);                      // + = heading toward +Z
    f.roll = Math.atan2(-Rm[5], Rm[4]);                    // + = right wing down
  }
  // the air at the plane this step, and how it changes along the wing (world frame, per metre of body Z)
  function sampleAir(f, B, Rm) {
    if (!B.wActive) { B.air[0] = B.air[1] = B.air[2] = 0; B.airG[0] = B.airG[1] = B.airG[2] = 0; f.air = { x: 0, y: 0, z: 0 }; return; }
    var w = B.w, a = airAt(w, f.x, f.y, f.z, f.t), hs = B.S.halfSpanM;
    var p = airAt(w, f.x + Rm[2] * hs, f.y + Rm[5] * hs, f.z + Rm[8] * hs, f.t), m = airAt(w, f.x - Rm[2] * hs, f.y - Rm[5] * hs, f.z - Rm[8] * hs, f.t);
    B.air[0] = a.x; B.air[1] = a.y; B.air[2] = a.z;
    B.airG[0] = (p.x - m.x) / (2 * hs); B.airG[1] = (p.y - m.y) / (2 * hs); B.airG[2] = (p.z - m.z) / (2 * hs);
    f.air = a;
    // events
    if (f.state === 'air') {
      if (a.y > 1.2 && !B.inTh && f.t > 0.5 && w.lift > 0) f.events.push('thermal');
      B.inTh = B.inTh ? a.y > 0.6 : a.y > 1.2;
      if (a.y < -1.0 && !B.inSink && f.t > 0.5) f.events.push('sink');
      B.inSink = B.inSink ? a.y < -0.5 : a.y < -1.0;
      if (w.gust >= 1.5) {
        var gx = a.x - w.wind.x, gz = a.z - w.wind.z, gm = Math.sqrt(gx * gx + a.y * a.y + gz * gz);
        if (gm > 0.85 * w.gust && f.t - B.gustT > 4) { f.events.push('gust'); B.gustT = f.t; }
      }
    }
  }

  function step(f, dt, input) {
    if (!f || f.state === 'done') return;
    var B = f._; if (!B) { f.state = 'done'; return; }
    dt = clamp(num(dt, 0), 0, 1 / 30);
    input = input || {};
    var ip = clamp(num(input.pitch, 0), -1, 1), ir = clamp(num(input.roll, 0), -1, 1), iy = clamp(num(input.yaw, 0), -1, 1);
    var n = Math.max(1, Math.ceil(dt * SUB - 1e-9)), h = dt / n;
    if (f.state === 'air') sampleAir(f, B, rotM(f.q));
    else f.air = { x: 0, y: 0, z: 0 };
    for (var k = 0; k < n && f.state !== 'done'; k++) sub(f, B, h, ip, ir, iy);
    var ok = isFinite(f.x) && isFinite(f.y) && isFinite(f.z) && isFinite(f.vx) && isFinite(f.vy) && isFinite(f.vz) &&
      isFinite(f.wx) && isFinite(f.wy) && isFinite(f.wz) && isFinite(f.q[0]) && isFinite(f.q[1]) && isFinite(f.q[2]) && isFinite(f.q[3]);
    if (!ok) {
      f.x = isFinite(f.x) ? f.x : 0; f.z = isFinite(f.z) ? f.z : 0; f.y = 0; f.vx = f.vy = f.vz = 0; f.wx = f.wy = f.wz = 0;
      f.q = [0, 0, 0, 1]; f.pitch = f.roll = f.yaw = 0; f.speed = 0; f.alt = 0; f.state = 'done'; f.crash = true;
    }
  }

  function sub(f, B, h, ip, ir, iy) {
    var S = B.S;
    f.t += h;
    var Rm = rotM(f.q);
    if (f.state === 'ground') { groundSub(f, B, h, Rm); return; }
    var mp = B.mp, M = mp.M, c = mp.c, I = mp.I;
    var vx = f.vx, vy = f.vy, vz = f.vz, wx = f.wx, wy = f.wy, wz = f.wz;
    var awx = B.air[0], awy = B.air[1], awz = B.air[2];
    var rvx = vx - awx, rvy = vy - awy, rvz = vz - awz;                 // velocity through the air
    var sp = Math.sqrt(rvx * rvx + rvy * rvy + rvz * rvz);
    // air velocity of the balance point in the body frame
    var ubx = Rm[0] * rvx + Rm[3] * rvy + Rm[6] * rvz, uby = Rm[1] * rvx + Rm[4] * rvy + Rm[7] * rvz, ubz = Rm[2] * rvx + Rm[5] * rvy + Rm[8] * rvz;
    // change of the air along the span, in the body frame (rising air under one wing rolls the plane)
    var G0 = B.airG, gbx = Rm[0] * G0[0] + Rm[3] * G0[1] + Rm[6] * G0[2], gby = Rm[1] * G0[0] + Rm[4] * G0[1] + Rm[7] * G0[2], gbz = Rm[2] * G0[0] + Rm[5] * G0[1] + Rm[8] * G0[2];
    var aBody = Math.atan2(-uby, Math.max(ubx, 0.1)), aCl = clamp(aBody, -0.35, 0.35);
    angles(f, Rm);
    var wetL = 1 - 0.2 * B.rain;
    B.ayLP += (awy - B.ayLP) * Math.min(1, h / 1.2);

    /* controls: player input plus the flight assist, through a smooth servo */
    var thrustNow = B.lastThrust || 0;
    var ap = 0, ar = 0, ay = 0;
    if (B.assist && B.hasLift && sp > 2) {
      // fly a little faster in gusty air; judge the climb against slowly changing rising air only (no pull-up into every gust)
      var vb = S.vBest * (1 + 0.08 * B.w.gust), gam = Math.asin(clamp((vy - B.ayLP) / Math.max(sp, 0.1), -1, 1));
      var mg = S.margin == null ? 0 : clamp(S.margin / 0.5, 0, 1);
      var gd = S.gGlide + clamp(0.6 * thrustNow / (M * G), 0, 0.2) + clamp(0.45 * (sp - vb) / vb, -0.3, 0.18);
      gd = clamp(gd, -0.4, 0.25);
      // gain falls with speed (the elevator bites harder when fast), but not so far that a fast launch zooms into a stall
      var e = gd - gam, gs = clamp(vb / Math.max(sp, 1), 0.25, 1.5);
      B.ai = clamp(B.ai + 0.35 * e * h * mg * (1 - Math.abs(ip)), -0.6, 0.6);
      ap = mg * gs * (2.2 * e - 0.9 * wz) + B.ai;
      // fast (a tall ramp, a dive): trim the elevator down toward the smaller angle of attack that still carries the weight, so it does not over-load the wing
      // (only while the wing feels more than 1.2 g, so a fast plane may still zoom gently)
      if (sp > vb && S.kElev && B.n > 1.2) ap -= clamp((B.n - 1.2) / 0.6, 0, 1) * clamp((TRIM_A - alphaFor(vb, sp)) * S.kElev / ELEV_DEF, 0, 0.8);
      // stall protection: below the best glide speed the assist never pulls the nose up (leaving rising air must not stall it)
      var capP = 3 * (sp - 0.92 * vb) / vb + 0.15;
      if (ap > capP) { ap = capP; if (B.ai > capP) B.ai = Math.max(capP, B.ai - h); }
      // wings level, gently back toward the runway line
      // steer halfway between heading and ground track (it crabs a little into a crosswind but still drifts),
      // with a turn rate that does not overshoot at low speed
      var gs2 = Math.sqrt(vx * vx + vz * vz), trk = gs2 > 2 ? Math.atan2(vz, vx) : f.yaw;
      var herr = f.yaw + 0.5 * wrapA(trk - f.yaw) + clamp(0.01 * f.z, -0.3, 0.3);
      var psiDot = -(Rm[3] * wx + Rm[4] * wy + Rm[5] * wz);                 // turn rate (+ toward +Z)
      var rateCmd = clamp(-0.35 * herr, -0.3, 0.3);                           // turn back gently, then bank to hold that turn rate
      var phiCmd = clamp(Math.atan(Math.max(sp, 4) / G * (rateCmd + 0.8 * (rateCmd - psiDot))), -0.35, 0.35);
      ar = -(1.6 * (f.roll - phiCmd) + 0.8 * wx);
      // yaw damper; without ailerons the rudder also steers, so a turn cannot wind up into a spiral
      ay = (S.ail ? 0.8 : 1.6) * wy * gs - (S.ail ? clamp(0.6 * herr, -0.5, 0.5) : clamp(1.2 * herr + 0.8 * f.roll, -0.8, 0.8));
    }
    var cp = clamp(ip + ap * (1 - Math.abs(ip)), -1, 1), cr = clamp(ir + ar * (1 - Math.abs(ir)), -1, 1), cy = clamp(iy + ay * (1 - Math.abs(iy)), -1, 1);
    var ks = Math.min(1, h * 14), cs = B.ctlS;
    cs.pitch += (cp - cs.pitch) * ks; cs.roll += (cr - cs.roll) * ks; cs.yaw += (cy - cs.yaw) * ks;
    f.ctl = { pitch: cs.pitch, roll: cs.roll, yaw: cs.yaw };
    var dP = S.dTrim + cs.pitch * ELEV_DEF, dR = cs.roll * AIL_DEF, dY = cs.yaw * RUD_DEF;

    var Fx = 0, Fy = 0, Fz = 0, Tx = 0, Ty = 0, Tz = 0, i, el, rx, ry, rz, lx, ly, lz, u2, a, cl, qa, L, D, fx, fy, fz;
    var cx = c[0], cyy = c[1], cz = c[2], loadF = Math.sqrt(Math.max(1, B.n));
    var stallW = 0, stallTot = 0;
    var hEls = S.hEls, broken = f.broken;
    for (i = 0; i < hEls.length; i++) {
      el = hEls[i]; if (broken[el.pi]) continue;
      rx = el.x * CELL - cx; ry = el.y * LAYER - cyy; rz = el.z * CELL - cz;
      lx = ubx + wy * rz - wz * ry - gbx * rz; ly = uby + wz * rx - wx * rz - gby * rz; lz = ubz + wx * ry - wy * rx - gbz * rz;
      u2 = Math.sqrt(lx * lx + ly * ly);
      if (u2 < 0.3) continue;
      if (u2 * loadF > el.vs) { snapPart(f, B, el.brk); continue; }
      var inc = CAMBER - el.wake * (EPS0 + DWK * aCl) + dP * el.psg + dR * el.rsg;
      a = Math.atan2(-ly, lx) + inc;
      cl = clf(a, el.a, el.as) * wetL;
      var sa = Math.abs(Math.sin(a)), ssn = Math.sin(el.as), ss = sa > ssn ? sa - ssn : 0;
      qa = 0.5 * RHO * u2 * u2 * el.A;
      L = qa * cl; D = qa * (CD0 + el.k * cl * cl + KP * ss * (ss + 0.3));
      fx = (-ly * L - lx * D) / u2; fy = (lx * L - ly * D) / u2;
      Fx += fx; Fy += fy; Tx -= rz * fy; Ty += rz * fx; Tz += rx * fy - ry * fx;
      if (!el.ctrl) { stallTot += el.A; if (Math.abs(wrapA(a)) > el.as) stallW += el.A; }
    }
    var fEls = S.fEls;
    for (i = 0; i < fEls.length; i++) {
      el = fEls[i]; if (broken[el.pi]) continue;
      rx = el.x * CELL - cx; ry = el.y * LAYER - cyy; rz = el.z * CELL - cz;
      lx = ubx + wy * rz - wz * ry - gbx * rz; ly = uby + wz * rx - wx * rz - gby * rz; lz = ubz + wx * ry - wy * rx - gbz * rz;
      u2 = Math.sqrt(lx * lx + lz * lz);
      if (u2 < 0.3) continue;
      a = Math.atan2(-lz, lx) + (el.rud ? dY * el.ysg : 0);
      cl = clf(a, el.a, el.as);
      var sa2 = Math.abs(Math.sin(a)), ssn2 = Math.sin(el.as), ss2 = sa2 > ssn2 ? sa2 - ssn2 : 0;
      qa = 0.5 * RHO * u2 * u2 * el.A;
      L = qa * cl; D = qa * (CD0 + el.k * cl * cl + KP * ss2 * (ss2 + 0.3));
      fx = (-lz * L - lx * D) / u2; fz = (lx * L - lz * D) / u2;
      Fx += fx; Fz += fz; Tx += ry * fz; Ty += rz * fx - rx * fz; Tz -= ry * fx;
    }
    // load factor felt by the wing (smoothed): bends long plates more in a pull-up
    var nNow = Math.sqrt(Fx * Fx + Fy * Fy + Fz * Fz) / (M * G);
    B.n += (nNow - B.n) * Math.min(1, h * 8);
    // stall event
    if (stallTot > 0) {
      var stl = stallW > 0.5 * stallTot;
      if (stl && !B.stalled && f.t > 0.5) f.events.push('stall');
      B.stalled = stl;
    }
    // body cross-flow: sides and top/bottom, per slice
    var k1 = 0.5 * RHO * CDX, sEls = S.sideEls;
    for (i = 0; i < sEls.length; i++) {
      el = sEls[i]; rx = el.x * CELL - cx; ry = el.y * LAYER - cyy; rz = el.z * CELL - cz;
      lz = ubz + wx * ry - wy * rx;
      fz = -k1 * el.A * Math.abs(lz) * lz;
      Fz += fz; Tx += ry * fz; Ty -= rx * fz;
    }
    var vEls = S.vertEls;
    for (i = 0; i < vEls.length; i++) {
      el = vEls[i]; rx = el.x * CELL - cx; ry = el.y * LAYER - cyy; rz = el.z * CELL - cz;
      ly = uby + wz * rx - wx * rz;
      fy = -k1 * el.A * Math.abs(ly) * ly;
      Fy += fy; Tx -= rz * fy; Tz += rx * fy;
    }
    // foam faces break at speed
    if (sp > FOAM_SNAP) for (i = 0; i < S.foamFront.length; i++) if (!broken[S.foamFront[i]]) markBreak(f, B, S.foamFront[i]);

    // engines
    f.firing = {};
    var burning = 0, hadFuel = f.fuel > 0, thrustSum = 0, draining = 0, hadCharge = f.charge > 0;
    if (f.engineOn) B.rt += h;
    if (B.bt < 0 && f.engineOn) B.bt = 0;               // a booster lights with the engines and then burns out whatever the switch says
    var btPrev = B.bt; if (B.bt >= 0) B.bt += h;
    for (i = 0; i < S.engines.length; i++) {
      var en = S.engines[i]; if (broken[en.pi]) continue;
      var th = 0;
      if (en.k === 'rubber') { if (f.engineOn && B.rt < RUBBER_TIME) th = en.th * (1 - 0.65 * B.rt / RUBBER_TIME); }
      else if (en.k === 'rocket') { if (f.engineOn && B.rt < ROCKET_TIME) th = en.th; }
      else if (en.k === 'booster') { if (B.bt >= 0 && B.bt < BOOST_TIME) th = en.th; if (btPrev < BOOST_TIME && B.bt >= BOOST_TIME) f.events.push('boostout'); }
      else if (en.k === 'electric') { if (f.engineOn && f.charge > 0) { th = en.th; draining += en.drain; } }
      else if (en.k === 'ramjet') {
        if (f.engineOn && f.fuel > 0 && sp >= (B.ramLit ? 0.85 * RAM_V : RAM_V)) {
          if (!B.ramLit) { B.ramLit = true; f.events.push('ramlight'); }
          th = en.th * Math.min(1.8, 0.7 + 0.9 * (sp - 0.85 * RAM_V) / (RAM_FULL - 0.85 * RAM_V)); burning += en.burn;
        } else B.ramLit = false;
      }
      else if (f.engineOn && f.fuel > 0) { th = en.th; burning += en.burn; }
      if (th > 0) {
        f.firing[en.pi] = true; thrustSum += th;
        ry = en.y * LAYER - cyy; rz = en.z * CELL - cz;
        Fx += th; Ty += ENG_T * rz * th; Tz -= ENG_T * ry * th;
      }
    }
    B.lastThrust = thrustSum;
    if (B.pending) { breakPieces(f, B, B.pending); B.pending = null; mp = B.mp; M = mp.M; }
    if (draining > 0) { f.charge = Math.max(0, f.charge - draining * h); if (hadCharge && f.charge <= 1e-9) { f.charge = 0; f.events.push('chargeout'); } }
    if (burning > 0) {
      f.fuel = Math.max(0, f.fuel - burning * h);
      if (hadFuel && f.fuel <= 1e-9) { f.fuel = 0; f.events.push('fuelout'); }
      updateMass(f); mp = B.mp; M = mp.M;
    }

    // pilot leaning (always there, faint) + angular damping
    var lean = PILOT * Math.min(1, sp / 12);
    Tx += cs.roll * lean * I[0] - DAMP0 * I[0] * wx;
    Ty += -cs.yaw * lean * I[4] - DAMP0 * I[4] * wy;
    Tz += cs.pitch * lean * I[8] - DAMP0 * I[8] * wz;

    // frontal drag torque (the force itself is applied implicitly below)
    var chutes = S.chutes;
    var alt0 = f.y - groundDrop(f, Rm);
    if (chutes && !f.chute && vy < -2.5 && alt0 < 6 && f.t > 1) { f.chute = true; f.events.push('chute'); }
    var cda = (S.bodyCda + (f.chute ? 12 * chutes : 0) + S.balloons.length * 0.6 * f.balloon) * (1 + 0.15 * B.rain);
    if (sp > V_THICK) { var xs = (sp - V_THICK) / 35; cda *= 1 + xs * xs; }
    var dq = 0.5 * RHO * sp * S.bodyCda;
    rx = S.dragC.x * CELL - cx; ry = S.dragC.y * LAYER - cyy; rz = S.dragC.z * CELL - cz;
    fx = -dq * ubx; fy = -dq * uby; fz = -dq * ubz;
    Tx += ry * fz - rz * fy; Ty += rz * fx - rx * fz; Tz += rx * fy - ry * fx;
    if (f.chute) { // an open parachute hangs the plane level
      Tx -= (f.roll * 4 + wx * 2) * I[0]; Tz -= (f.pitch * 4 + wz * 2) * I[8];
    }

    // world forces
    var Fwx = Rm[0] * Fx + Rm[1] * Fy + Rm[2] * Fz, Fwy = Rm[3] * Fx + Rm[4] * Fy + Rm[5] * Fz, Fwz = Rm[6] * Fx + Rm[7] * Fy + Rm[8] * Fz;
    Fwy -= M * G * (1 + 0.1 * B.rain);   // a wet plane carries water
    if (S.balloons.length) {
      f.balloon = Math.max(0, 1 - f.t / BALLOON_LIFE);
      for (i = 0; i < S.balloons.length; i++) {
        var bl = S.balloons[i]; if (broken[bl.pi]) continue;
        var bf = bl.f * f.balloon; Fwy += bf;
        rx = bl.x * CELL - cx; ry = bl.y * LAYER - cyy; rz = bl.z * CELL - cz;
        var bx = Rm[3] * bf, by = Rm[4] * bf, bz = Rm[5] * bf;   // world up in the body frame
        Tx += ry * bz - rz * by; Ty += rz * bx - rx * bz; Tz += rx * by - ry * bx;
      }
    }
    var axw = Fwx / M, ayw = Fwy / M, azw = Fwz / M, am = Math.sqrt(axw * axw + ayw * ayw + azw * azw);
    if (am > 400) { axw *= 400 / am; ayw *= 400 / am; azw *= 400 / am; }
    vx += axw * h; vy += ayw * h; vz += azw * h;
    // body drag acts on the velocity through the air (implicit, always stable)
    var kd = 0.5 * RHO * sp * cda / M * h;
    vx = awx + (vx - awx) / (1 + kd); vy = awy + (vy - awy) / (1 + kd); vz = awz + (vz - awz) / (1 + kd);
    var gsp = Math.sqrt(vx * vx + vy * vy + vz * vz);
    if (gsp > 300) { vx *= 300 / gsp; vy *= 300 / gsp; vz *= 300 / gsp; gsp = 300; }
    f.vx = vx; f.vy = vy; f.vz = vz;
    f.x += vx * h; f.y += vy * h; f.z += vz * h;

    // rotation: dw = I^-1 (T - w x Iw)
    var Iv = mp.I, Ii = mp.Iinv;
    var Lx = Iv[0] * wx + Iv[1] * wy + Iv[2] * wz, Ly = Iv[3] * wx + Iv[4] * wy + Iv[5] * wz, Lz = Iv[6] * wx + Iv[7] * wy + Iv[8] * wz;
    var gx = Tx - (wy * Lz - wz * Ly), gy = Ty - (wz * Lx - wx * Lz), gz = Tz - (wx * Ly - wy * Lx);
    var dwx = (Ii[0] * gx + Ii[1] * gy + Ii[2] * gz) * h, dwy = (Ii[3] * gx + Ii[4] * gy + Ii[5] * gz) * h, dwz = (Ii[6] * gx + Ii[7] * gy + Ii[8] * gz) * h;
    var WMAX = 12, DMAX = 1.5;
    wx = clamp(wx + clamp(dwx, -DMAX, DMAX), -WMAX, WMAX);
    wy = clamp(wy + clamp(dwy, -DMAX, DMAX), -WMAX, WMAX);
    wz = clamp(wz + clamp(dwz, -DMAX, DMAX), -WMAX, WMAX);
    f.wx = wx; f.wy = wy; f.wz = wz;
    var q = f.q, qx = q[0], qy = q[1], qz = q[2], qw = q[3], hh = 0.5 * h;
    var nx = qx + hh * (qw * wx + qy * wz - qz * wy), ny = qy + hh * (qw * wy + qz * wx - qx * wz),
      nz = qz + hh * (qw * wz + qx * wy - qy * wx), nw = qw - hh * (qx * wx + qy * wy + qz * wz);
    var qn = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw) || 1;
    f.q = [nx / qn, ny / qn, nz / qn, nw / qn];

    Rm = rotM(f.q);
    angles(f, Rm);
    f.speed = gsp;
    var alt = f.y - groundDrop(f, Rm);
    f.alt = alt;
    if (gsp > f.topSpeed) f.topSpeed = gsp;
    if (alt > f.maxAlt) f.maxAlt = alt;
    if (alt <= 0) touchdown(f, B, Rm);
    if (f.state === 'air' && f.t > T_MAX) { f.state = 'done'; f.airTime = f.t; }
  }

  function touchdown(f, B, Rm) {
    var hs = Math.sqrt(f.vx * f.vx + f.vz * f.vz);
    var fwd = f.vx * Rm[0] + f.vz * Rm[6];
    var hard = f.vy < -7.5 || (!f.chute && (f.pitch < -0.55 || Math.abs(f.pitch) > 1.0 || Math.abs(f.roll) > 0.8 || (fwd < 0 && hs > 2)));
    f.crash = hard;
    f.soft = !hard && (f.vy > -3 || (f.chute && f.vy > -6)) && Math.abs(f.pitch) < 0.35 && Math.abs(f.roll) < 0.35;
    if (hard) { f.vx *= 0.35; f.vz *= 0.35; B.dec = 12; }
    else B.dec = B.S.wheels ? 0.8 : 4.5;
    f.state = 'ground'; f.vy = 0; f.wx = f.wy = f.wz = 0; f.firing = {};
    if (f.landX == null) { f.landX = f.x; f.airTime = f.t; }   // where and when it first touched the ground (challenges judge these)
    B.yaw0 = f.yaw;
    f.y = groundDrop(f, Rm); f.alt = 0;
    f.air = { x: 0, y: 0, z: 0 };
    f.events.push(hard ? 'crash' : 'land');
  }
  function groundSub(f, B, h, Rm) {
    f.firing = {};
    var hs = Math.sqrt(f.vx * f.vx + f.vz * f.vz);
    var dv = (B.dec + 0.01 * hs * hs) * h;
    if (hs <= 0.3 || hs <= dv) { f.vx = f.vz = 0; f.state = 'done'; f.speed = 0; return; }
    var s = (hs - dv) / hs; f.vx *= s; f.vz *= s; f.vy = 0;
    f.x += f.vx * h; f.z += f.vz * h;
    // settle level, keep heading
    var t = [0, -Math.sin(B.yaw0 / 2), 0, Math.cos(B.yaw0 / 2)], q = f.q, d = q[0] * t[0] + q[1] * t[1] + q[2] * t[2] + q[3] * t[3];
    var sg2 = d < 0 ? -1 : 1, kq = Math.min(1, h * 5);
    var nq = [q[0] + (sg2 * t[0] - q[0]) * kq, q[1] + (sg2 * t[1] - q[1]) * kq, q[2] + (sg2 * t[2] - q[2]) * kq, q[3] + (sg2 * t[3] - q[3]) * kq];
    var nl = Math.sqrt(nq[0] * nq[0] + nq[1] * nq[1] + nq[2] * nq[2] + nq[3] * nq[3]) || 1;
    f.q = [nq[0] / nl, nq[1] / nl, nq[2] / nl, nq[3] / nl];
    Rm = rotM(f.q); angles(f, Rm);
    f.y = groundDrop(f, Rm); f.alt = 0; f.speed = hs - dv;
    if (f.t > T_MAX + 30) f.state = 'done';
  }

  function markBreak(f, B, pi) {
    if (f.broken[pi]) return;
    f.broken[pi] = true;
    (B.pending = B.pending || []).push(pi);
  }
  // a wing part gives way: the whole part hanging on that joint goes
  function snapPart(f, B, pi) {
    var list = B.S.sub[pi];
    if (!list) { markBreak(f, B, pi); return; }
    for (var i = 0; i < list.length; i++) markBreak(f, B, list[i]);
  }
  function breakPieces(f, B, first) {
    var S = B.S, lost = first.slice();
    // whatever is no longer joined to the biggest part falls off too
    var alive = S.idx.filter(function (j) { return !f.broken[j]; }), comp = {}, best = null, bestM = -1;
    alive.forEach(function (st) {
      if (comp[st] != null) return;
      var id = st, stack = [st], mass = 0; comp[st] = id;
      while (stack.length) {
        var a = stack.pop(); mass += S.pm[a] || 0;
        var nb = B.adj[a]; if (!nb) continue;
        for (var k in nb) { var b = +k; if (!f.broken[b] && comp[b] == null) { comp[b] = id; stack.push(b); } }
      }
      if (mass > bestM) { bestM = mass; best = id; }
    });
    alive.forEach(function (j) { if (comp[j] !== best) { f.broken[j] = true; lost.push(j); } });
    lost.forEach(function (p) {
      var m = S.pm[p] || 0, mm = S.pmom, po = p * 9;
      if (!(m > 0)) return;
      B.M -= m;
      for (var i = 0; i < 3; i++) B.S1[i] -= mm[po + i];
      for (i = 0; i < 6; i++) B.S2[i] -= mm[po + 3 + i];
      B.tanks.forEach(function (t) {
        if (t.pi === p && t.alive) {
          var tot = 0; B.tanks.forEach(function (t2) { if (t2.alive) tot += t2.u; });
          f.fuel = Math.max(0, f.fuel - f.fuel * t.u / Math.max(tot, 1e-9)); f.fuel0 = Math.max(0, f.fuel0 - f.fuel0 * t.u / Math.max(tot, 1e-9));
          t.alive = false;
        }
      });
    });
    if (B.M < MIN_MASS) B.M = MIN_MASS;
    updateMass(f);
    for (var e = 0; e < Math.min(Math.max(1, Math.ceil(first.length / 4)), 8); e++) f.events.push('snap');
  }

  function pilotsAboard(f) {
    var B = f && f._; if (!B || !B.S || !B.S.pilots) return 0;
    var n = 0; B.S.pilots.forEach(function (pi) { if (!f.broken || !f.broken[pi]) n++; });
    return n;
  }
  function payout(f) {
    if (!f) return 0;
    var d = Math.max(0, num(f.x, 0));
    var bonus = f.weather ? clamp(num(f.weather.bonus, 1), 1, 3) : 1;
    var coins = Math.floor(d / 4 * (f.soft ? 1.25 : 1) * bonus);
    if (f.soft && !f.crash && pilotsAboard(f) > 0) coins += PILOT_BONUS;
    return Math.max(0, coins);
  }

  function tip(f, stats) {
    if (!stats || !stats.n) return 'Build a plane first: bricks for the body and wing plates spread out to both sides.';
    if (stats.loose && stats.loose.length) return 'Some pieces are loose: bricks hold only through studs, so put a brick or plate above or below each joint and lay wing plates in two overlapping layers.';
    if (!stats.canFly) return 'Join every piece to the rest of the plane before you launch.';
    var W = stats.warnings || [], w = f && f.weather;
    function has(re) { for (var i = 0; i < W.length; i++) if (re.test(W[i])) return true; return false; }
    if (!stats.wingArea) return 'Without flat wing plates it drops like a stone: add long rows of plates out to both sides.';
    if (f && f.broken && Object.keys(f.broken).length) return w && (w.storm || w.gust >= 2) ? 'The gusts snapped part of a wing: overlap the plates further across each joint, add a second layer, or a brace from the body.' :
      'Part of a wing snapped off at speed: overlap the plates further across each joint, add a second layer, or a strut or brace.';
    if (has(/^Lopsided/)) return 'One side is heavier or lifts more, so it rolls and spirals: turn on mirror mode and even out the sides.';
    if (has(/^Tail-heavy/)) return 'It is tail-heavy: move the wing back or add metal to the nose, then watch the balance bar.';
    if (has(/^Nose-heavy/)) return 'It is nose-heavy: move the wing forward or the weight back for a flatter glide.';
    if (has(/^Too heavy/)) return 'The wings are too small for the weight: make them longer or use lighter bricks.';
    if (has(/^Short, stubby/)) return 'Stretch the wing out sideways: a long, thin wing glides much further than a short, wide one.';
    if (has(/need fuel/)) return 'Your engines have no fuel: add a fuel tank near the balance point.';
    if (has(/do not own/)) return 'Buy that engine in the shop, or swap it for a free rubber motor.';
    if (has(/^A propeller|^A jet/)) return 'Clear the air around your engines: propellers need space ahead, jets need space behind.';
    if (has(/^A wing joint is weak/)) return 'A wing joint is weak: overlap the plates further across it, or add a strut or brace, before you fly fast.';
    if (has(/^Flat front/)) return 'Give it a pointed nose with slopes or round caps: a flat front wastes speed.';
    if (has(/^No elevator/)) return 'Add control plates at the tail, near the middle, so Up and Down can steer it.';
    if (f && f.crash) return 'That landing was hard: ease the nose up gently just before the ground, and keep the wings level.';
    if (w && (w.id === 'crosswind' || w.id === 'stormcross') && f && Math.abs(f.z) > 25) return 'The crosswind pushed you sideways: a bigger fin at the tail and Flight assist help you hold the line.';
    if (f && Math.abs(f.z) > 60) return 'It drifted far to the side: keep the wings level with the roll keys or turn on Flight assist.';
    if (w && w.id === 'headwind') return 'A headwind eats distance: a sleeker, slightly heavier plane loses less. Try again when the wind turns.';
    if (w && w.lift > 0) return 'Rising air lifts you under the clouds: steer for them, and a light plane with a long wing climbs best.';
    if (w && w.rain > 0.3) return 'Rain makes the plane heavier and the wings weaker: a bigger wing helps in wet weather.';
    if (!stats.thrust) return 'Add a rubber motor at the nose with open air in front of it for a stronger start.';
    if (f && f.soft && pilotsAboard(f) === 0) return 'Lovely soft landing! Put a pilot on board for bonus coins, or try a taller ramp.';
    if (f && f.soft) return 'Lovely soft landing! A taller ramp or a stronger engine will take you further.';
    if (stats.aspect && stats.aspect < 6) return 'A longer, thinner wing (two overlapping layers of plates) will stretch your glide.';
    return 'A sleeker nose, a longer wing and a taller ramp will all stretch your flight.';
  }

  /* ---------------- v6: quick-build shapes (pure generators) and the loose-piece fixer ---------------- */
  // Every generator returns plain pieces {k,x,y,z,sx,sy,sz,r,u,c[,g]}; heights in layers. Mirrored about the middle line of params.axis
  // (0: the stud row CZ, 1: the line between rows CZ and CZ+1). The right half is built, then mirrored (mirrorPiece(p, axis)).
  var PL_R = {}, PL_FP = [], WG_OK = {};
  KINDS.plate.sizes.forEach(function (s) { var k0 = s[0] + ',' + s[2]; if (PL_R[k0] == null) PL_FP.push([s[0], s[2]]); PL_R[k0] = 0; });
  KINDS.plate.sizes.forEach(function (s) { var k1 = s[2] + ',' + s[0]; if (PL_R[k1] == null) { PL_R[k1] = 1; PL_FP.push([s[2], s[0]]); } });
  PL_FP.sort(function (a, b) { return b[0] * b[1] - a[0] * a[1] || b[1] - a[1]; });
  KINDS.wedge.sizes.forEach(function (s) { WG_OK[s[0] + ',' + s[2]] = 1; });
  // straight wedge families (same slope dx/w), shallow to steep
  var WFAM = [[[3, 6], [2, 4]], [[2, 3]], [[3, 4]], [[2, 2]], [[4, 3]], [[3, 2]], [[6, 3], [4, 2]]];
  function plateP(x, y, z, dx, dz, c) { return { k: 'plate', x: x, y: y, z: z, sx: dx, sy: 1, sz: dz, r: PL_R[dx + ',' + dz] | 0, u: 0, c: c }; }
  function tagAll(ps, g) { if (typeof g === 'string' && g) ps.forEach(function (p) { p.g = g.slice(0, 40); }); return ps; }
  function withMirrors(half, centre, axis) {
    var out = centre.slice();
    half.forEach(function (p) { out.push(p); var m = mirrorPiece(p, axis); if (m) { if (p.g != null) m.g = p.g; out.push(m); } });
    return out;
  }

  /* attachment groups by the stud rule (the same joints analyze uses), fast for a few hundred pieces: -> { root:Int32Array, body: root of the heaviest group } */
  var _gm = new Int32Array(NC).fill(-1);
  function attachGroups(ps) {
    var n = ps.length, uf = new Int32Array(n), cells = [], i, t, c, b;
    for (i = 0; i < n; i++) uf[i] = i;
    function find(a) { while (uf[a] !== a) { uf[a] = uf[uf[a]]; a = uf[a]; } return a; }
    function uni(a, b2) { a = find(a); b2 = find(b2); if (a !== b2) uf[a] = b2; }
    var ok = new Uint8Array(n);
    for (i = 0; i < n; i++) {
      var p = ps[i]; if (!validPiece(p)) continue;
      var cc = cellsOf(p, []), clash = false;
      for (t = 0; t < cc.length; t++) if (_gm[cc[t]] >= 0) { clash = true; break; }
      if (clash) continue;
      ok[i] = 1; for (t = 0; t < cc.length; t++) { _gm[cc[t]] = i; cells.push(cc[t]); }
    }
    for (t = 0; t < cells.length; t++) {
      c = cells[t]; var a0 = _gm[c], x = c % GX, y = ((c / GX) | 0) % GY, z = (c / (GX * GY)) | 0;
      if (y + 1 < GY && (b = _gm[c + GX]) >= 0 && b !== a0 && studHold(ps[a0], ps[b]) > 0) uni(a0, b);
      if (x + 1 < GX && (b = _gm[c + 1]) >= 0 && b !== a0 && (sideHold(ps[a0], 0) > 0 || sideHold(ps[b], 2) > 0)) uni(a0, b);
      if (z + 1 < GZ && (b = _gm[c + GX * GY]) >= 0 && b !== a0 && (sideHold(ps[a0], 1) > 0 || sideHold(ps[b], 3) > 0)) uni(a0, b);
    }
    for (t = 0; t < cells.length; t++) _gm[cells[t]] = -1;
    var root = new Int32Array(n), gm = {}, body = -1, bm = -1;
    for (i = 0; i < n; i++) { root[i] = ok[i] ? find(i) : -1; if (ok[i]) gm[root[i]] = (gm[root[i]] || 0) + pieceMass(ps[i]); }
    for (i = 0; i < n; i++) if (ok[i]) { var r0 = root[i]; if (gm[r0] > bm + 1e-9 || (Math.abs(gm[r0] - bm) <= 1e-9 && r0 < body)) { bm = gm[r0]; body = r0; } }
    return { root: root, body: body, ok: ok };
  }
  function looseCount(ps) { var g = attachGroups(ps), n = 0; for (var i = 0; i < ps.length; i++) if (g.ok[i] && g.root[i] !== g.body) n++; return n; }

  /* ---------- parameter tables ---------- */
  // each param: {min,max,step,def,label,unit} plus type ('int'|'bool'|'choice'|'color'), options (choice), hint. Units: 'stud' (one cell, CELL m), 'layer' (one plate height),
  // 'brick' (three layers), 'cell'. order = the order to show them.
  function I(min, max, step, def, label, unit, hint) { return { type: 'int', min: min, max: max, step: step, def: def, label: label, unit: unit, hint: hint || '' }; }
  function Bo(def, label, hint) { return { type: 'bool', min: 0, max: 1, step: 1, def: def, label: label, unit: '', hint: hint || '' }; }
  function Ch(opts, def, label, hint) { return { type: 'choice', options: opts, min: 0, max: opts.length - 1, step: 1, def: def, label: label, unit: '', hint: hint || '' }; }
  function Co(def, label) { return { type: 'color', min: 0, max: COLORS.length - 1, step: 1, def: def, label: label, unit: '' }; }
  // defaults: together they make a good plane (a slim foam glider with a long, slightly tapered high wing); see test_a
  var SH_DEF = { bodyX0: 4, bodyLen: 20, bodyY: 0, wingX: 9, wingY: 4, tailX: 5 };
  function shapeRanges(type, axis) {
    var a = axisOf(axis), o;
    if (type === 'wing') o = { label: 'Wing', order: ['span', 'chord', 'tip', 'sweep', 'ailerons', 'root', 'x', 'y', 'c', 'c2'], params: {
      x: I(0, GX - 1, 1, SH_DEF.wingX + 2 * a, 'Front edge at the root', 'cell', 'x cell of the root\'s leading edge (the wing reaches back from it)'),
      y: I(0, GY - 2, 1, SH_DEF.wingY, 'Height', 'layer', 'layer of the lower plate layer (the centre plate sits on the body here)'),
      span: I(a ? 4 : 5, a ? 28 : 29, 2, a ? 28 : 29, 'Wingspan', 'stud', a ? 'even: centred on the line between two rows' : 'odd: centred on the middle row'),
      chord: I(2, 6, 1, 2, 'Depth at the root', 'stud'),
      tip: I(1, 6, 1, 2, 'Depth at the tip', 'stud', 'at most the root depth: smaller makes a tapered wing'),
      sweep: I(0, 8, 1, 0, 'Sweep back', 'stud', 'how far the tip\'s front edge sits behind the root\'s'),
      ailerons: Bo(true, 'Ailerons', 'control plates on the outer back edge for roll (wings of 7 studs or more)'),
      root: Bo(true, 'Root layer', 'a short third layer under the root: a much stronger wing'),
      c: Co(10, 'Colour'), c2: Co(0, 'Tip colour') } };
    else if (type === 'body') o = { label: 'Body', order: ['len', 'w', 'h', 'nose', 'tail', 'cockpit', 'mat', 'x0', 'y', 'c'], params: {
      x0: I(0, GX - 6, 1, SH_DEF.bodyX0, 'Tail end', 'cell', 'x cell of the back end (the nose is len cells ahead)'),
      len: I(6, 34, 1, SH_DEF.bodyLen, 'Length', 'stud'),
      y: I(0, GY - 4, 1, SH_DEF.bodyY, 'Height above the plate', 'layer'),
      w: a ? { type: 'choice', options: [2, 4], min: 2, max: 4, step: 2, def: 2, label: 'Width', unit: 'stud', hint: 'centred on the line between two rows' } :
        { type: 'choice', options: [1, 3], min: 1, max: 3, step: 2, def: 1, label: 'Width', unit: 'stud', hint: 'centred on the middle row' },
      h: I(1, 3, 1, 1, 'Height', 'brick'),
      nose: Ch(['flat', 'slope', 'curve', 'cone'], 'cone', 'Nose'),
      tail: Ch(['flat', 'slope', 'curve', 'cone'], 'curve', 'Tail'),
      cockpit: Bo(true, 'Cockpit'),
      mat: Ch(['brick', 'foam'], 'foam', 'Material', 'foam is much lighter'),
      c: Co(6, 'Colour') } };
    else if (type === 'tail') o = { label: 'Tail', order: ['span', 'chord', 'fin', 'elevator', 'rudder', 'x', 'y', 'c', 'c2'], params: {
      x: I(0, GX - 1, 1, SH_DEF.tailX, 'Front edge', 'cell', 'x cell of the tailplane\'s leading edge'),
      y: I(0, GY - 2, 1, SH_DEF.wingY, 'Height', 'layer', 'layer of the tailplane\'s lower layer'),
      span: I(a ? 2 : 5, a ? 14 : 15, 2, a ? 10 : 11, 'Tailplane span', 'stud', a ? '' : 'odd; 3 cannot hold together with studs, so 5 is the least'),
      chord: I(2, 4, 1, 2, 'Tailplane depth', 'stud'),
      fin: I(0, 4, 1, 2, 'Fin height', 'brick', a ? 'two fins, one at each tailplane tip' : 'one fin in the middle'),
      elevator: Bo(true, 'Elevators'),
      rudder: Bo(true, 'Rudder', 'needs a fin'),
      c: Co(10, 'Colour'), c2: Co(0, 'Control colour') } };
    else return null;
    o.axis = a;
    return o;
  }
  var SHAPES = { wing: shapeRanges('wing', 0), body: shapeRanges('body', 0), tail: shapeRanges('tail', 0) };
  // parameters clamped into range (span parity by axis, tip <= chord), defaults for anything missing
  function normShape(type, params) {
    params = params && typeof params === 'object' ? params : {};
    var a = axisOf(params.axis), R = shapeRanges(type, a), o = { axis: a };
    if (!R) return null;
    Object.keys(R.params).forEach(function (k) {
      var d = R.params[k], v = params[k];
      if (d.type === 'bool') o[k] = v == null ? d.def : !!v;
      else if (d.type === 'choice') o[k] = d.options.indexOf(v) >= 0 ? v : (d.options.indexOf(+v) >= 0 ? +v : d.def);
      else { v = Math.round(num(v, d.def)); o[k] = clamp(v, d.min, d.max); if (d.step === 2 && ((o[k] - d.min) & 1)) o[k] = o[k] - 1 >= d.min ? o[k] - 1 : o[k] + 1; }
    });
    if (type === 'wing' || type === 'tail') { if (o.tip != null) o.tip = Math.min(o.tip, o.chord); }
    if (typeof params.g === 'string' && params.g) o.g = params.g.slice(0, 40);
    return o;
  }

  /* ---------- wing and tailplane ---------- */
  // a straight chain of wedges (one slope family) dropping D cells over at most n columns: [[dx,w],...] inner first, or null
  function wchain(D, n) {
    var best = null, bestCols = -1;
    for (var f = 0; f < WFAM.length; f++) {
      var A = WFAM[f][0], B = WFAM[f][1], segs = null;
      if ((D * A[1]) % A[0]) continue;
      var cols = D * A[1] / A[0]; if (cols > n || cols <= bestCols) continue;
      if (!B) { if (D % A[0]) continue; segs = []; for (var i = 0; i < D / A[0]; i++) segs.push([A[0], A[1]]); }
      else for (var na = Math.floor(D / A[0]); na >= 0; na--) {
        var rest = D - na * A[0]; if (rest % B[0]) continue;
        var nb = rest / B[0]; segs = [];
        while (na > 0 || nb > 0) { if (na > 0) { segs.push([A[0], A[1]]); na--; } if (nb > 0) { segs.push([B[0], B[1]]); nb--; } }
        break;
      }
      if (segs) { best = segs; bestCols = cols; }
    }
    return best;
  }
  // the biggest drop D' <= D a chain can do within n columns; the rest J becomes a plain step
  function edgePlan(D, n) {
    for (var d = D; d > 0; d--) { var c = n > 0 ? wchain(d, n) : null; if (c) return { segs: c, J: D - d }; }
    return { segs: [], J: D };
  }
  var _wk = {};
  function wedgeOffs(sx, sz, r) { return shapeOffs({ k: 'wedge', sx: sx, sy: 1, sz: sz, r: r }); }
  // cells of a wedge's box lying wholly inside its triangle (local [dx,dz] pairs)
  function wedgeFull(sx, sz, r) {
    var key = sx + ',' + sz + ',' + r; if (_wk[key]) return _wk[key];
    var o = [];
    for (var i = 0; i < sx; i++) for (var j = 0; j < sz; j++) {
      var fi = (r === 0 || r === 1) ? i : sx - 1 - i, fj = (r === 0 || r === 3) ? j : sz - 1 - j;
      if ((fi + 1) / sx + (fj + 1) / sz <= 1 + 1e-9) o.push(i, j);
    }
    return (_wk[key] = o);
  }
  function widthsFor(d, a) {
    var out = []; for (var w = 10; w >= 1; w--) if (PL_R[d + ',' + w] != null && (w & 1) === (a ? 0 : 1)) out.push(w);
    return out;
  }
  // decompositions of a chord into chordwise parts that have a centred plate (front part first), up to 3 parts
  var _dec = {};
  function chordParts(C, a) {
    var key = C + ',' + a; if (_dec[key]) return _dec[key];
    var parts = [1, 2, 3, 4, 5, 6].filter(function (d) { return widthsFor(d, a).length > 0; }), out = [];
    (function rec(left, cur) {
      if (!left) { out.push(cur.slice()); return; }
      if (cur.length >= 3) return;
      parts.forEach(function (d) { if (d <= left) { cur.push(d); rec(left - d, cur); cur.pop(); } });
    })(C, []);
    out.sort(function (p, q) { return p.length - q.length; });
    return (_dec[key] = out);
  }

  // o: normalized params (span, chord, tip, sweep, ailerons, root, x, y, c, c2, axis). Returns {pieces, info} or null.
  function wingCore(o, tail) {
    var a = o.axis, h = a ? o.span / 2 : (o.span - 1) / 2, j0 = a ? 1 : 0, jFirst = j0 + 1, C = o.chord, T = Math.min(o.tip, C);
    var Na = 0;
    if (o.ailerons) {
      var hh = h + 0.5 - 0.5 * a;   // half span measured from the middle line
      Na = Math.min(6, Math.max(1, Math.round(0.45 * h)), Math.floor(2 * (hh - 3)), Math.floor(1.2 * hh), h - jFirst);
      if (Na < 1) Na = 0;
    }
    // the asked shape first; if it cannot be built stud-legal (tiny or very thin tapered wings), less sweep, then less taper
    for (var S = o.sweep; S >= 0; S--) for (var T2 = T; T2 <= C; T2++) for (var mode = 2; mode >= 0; mode--) {
      var r = wingTry(o, a, h, j0, jFirst, C, T2, S, Na, mode >= 1, mode >= 2, tail);
      if (r) return r;
    }
    // last resorts for a few short, deep wings: the root layer, then a shallower wing
    if (!o.root && !tail) { var o2 = {}; for (var k in o) o2[k] = o[k]; o2.root = true; return wingCore(o2, tail); }
    if (C > 2) { var o3 = {}; for (var k3 in o) o3[k3] = o[k3]; o3.chord = C - 1; o3.tip = Math.min(o3.tip, C - 1); return wingCore(o3, tail); }
    return null;
  }
  var X0R = 20;   // the root's front cell while laying out (shifted to params.x at the end)
  function wingTry(o, a, h, j0, jFirst, C, T, S, Na, leW, teW, tail) {
    var NJ = h + 1, F = new Int32Array(NJ), B = new Int32Array(NJ), j, k, s, lv;
    // when the trailing edge sweeps back too, both edges sweep before the ailerons and the aileron panel stays straight (no bulge)
    var leEnd = Na > 0 && S + T - C > 0 ? h - Na : h, nAvail = leEnd - jFirst + 1, wedges = [];
    if (S > 0 && nAvail <= 0) return null;
    // leading edge (front faces of the rectangular part, per column)
    for (j = 0; j < NJ; j++) F[j] = X0R + 1;
    if (S > 0) {
      if (leW) {
        var pl = edgePlan(S, nAvail), cols = 0; pl.segs.forEach(function (q) { cols += q[1]; });
        var js = cols ? leEnd - cols + 1 : jFirst + (nAvail >> 1);
        lv = X0R + 1 - pl.J;
        for (j = js; j <= h; j++) F[j] = lv;
        for (s = 0; s < pl.segs.length; s++) {
          var dx = pl.segs[s][0], w = pl.segs[s][1];
          for (j = js; j < js + w; j++) F[j] = lv - dx;
          wedges.push({ k: 'wedge', x: lv - dx, j: js, sx: dx, dz: w, r: 0 });
          lv -= dx; js += w;
        }
        for (j = js; j <= h; j++) F[j] = lv;
      } else for (j = jFirst; j <= h; j++) F[j] = X0R + 1 - Math.round(S * (Math.min(j, leEnd) - jFirst + 1) / nAvail);
    }
    // trailing edge (back faces), straight under the ailerons
    var DT = S + T - C, dir = DT > 0 ? -1 : 1, D = Math.abs(DT), hT = h - Na, nT = hT - jFirst + 1, b0 = X0R + 1 - C, bEnd = X0R + 1 - S - T;
    var leStart = h + 1; for (j = h; j >= jFirst; j--) if (F[j] !== X0R + 1) leStart = j;
    for (j = 0; j < NJ; j++) B[j] = b0;
    if (D > 0) {
      if (nT <= 0) return null;
      if (teW) {
        var pt = edgePlan(D, nT), colsT = 0; pt.segs.forEach(function (q) { colsT += q[1]; });
        // a plain step goes where the leading edge starts to sweep (so the wing never gets deeper outboard), else half way
        var jt = colsT ? hT - colsT + 1 : (leStart <= h ? Math.min(leStart, hT + 1) : jFirst + (nT >> 1));
        lv = b0 + dir * pt.J;
        for (j = jt; j <= h; j++) B[j] = lv;
        for (s = 0; s < pt.segs.length; s++) {
          var tdx = pt.segs[s][0], tw = pt.segs[s][1];
          if (dir < 0) { for (j = jt; j < jt + tw; j++) B[j] = lv; wedges.push({ k: 'wedge', x: lv - tdx, j: jt, sx: tdx, dz: tw, r: 2 }); lv -= tdx; }
          else { for (j = jt; j < jt + tw; j++) B[j] = lv + tdx; wedges.push({ k: 'wedge', x: lv, j: jt, sx: tdx, dz: tw, r: 3 }); lv += tdx; }
          jt += tw;
        }
        for (j = jt; j <= h; j++) B[j] = lv;
      } else {   // stepped: the depth shrinks evenly from the root to where the ailerons start, following the leading edge's steps
        var cEnd = F[hT] - bEnd;
        for (j = jFirst; j <= h; j++) B[j] = j > hT ? bEnd : Math.min(F[j] - 1, Math.max(Math.min(b0, bEnd), F[j] - Math.round(C + (cEnd - C) * (j - jFirst + 1) / nT)));
      }
    }
    for (j = j0; j <= h; j++) {
      if (F[j] - B[j] < 1) return null;
    }
    // layer grids over the right half: -2 outside, -1 to fill, >= 0 piece id
    var G = NJ * GX, oL = new Int16Array(G).fill(-2), oU = new Int16Array(G).fill(-2), Lp = [], Up = [];
    for (j = j0; j <= h; j++) for (k = B[j]; k < F[j]; k++) { oL[j * GX + k] = -1; oU[j * GX + k] = -1; }
    for (s = 0; s < wedges.length; s++) {
      var wq = wedges[s], off = wedgeOffs(wq.sx, wq.dz, wq.r), id = Up.length, t;
      Up.push(wq);
      for (t = 0; t < off.length; t += 3) { var gi = (wq.j + off[t + 2]) * GX + wq.x + off[t]; if (oU[gi] !== -2) return null; oU[gi] = id; }
      var fo = wedgeFull(wq.sx, wq.dz, wq.r);
      for (t = 0; t < fo.length; t += 2) { var gl = (wq.j + fo[t + 1]) * GX + wq.x + fo[t]; if (oL[gl] !== -2) return null; oL[gl] = -1; }
    }
    // centre plates (one symmetric piece per chordwise part)
    function centreOpt(own, parts, big) {
      var top = F[j0] - 1, list = [];
      for (var q = 0; q < parts.length; q++) {
        var d = parts[q], ws = widthsFor(d, a), pick = -1;
        for (var wi = 0; wi < ws.length; wi++) {
          var W = big ? ws[wi] : ws[ws.length - 1 - wi], kc = a ? W / 2 : (W - 1) / 2, fits = kc <= h;
          for (var jj = j0; jj <= kc && fits; jj++) for (var xx = top - d + 1; xx <= top; xx++) if (own[jj * GX + xx] !== -1) { fits = false; break; }
          if (fits) { pick = W; break; }
        }
        if (pick < 0) return null;
        list.push({ k: 'plate', x: top - d + 1, j: j0, sx: d, dz: a ? pick / 2 : (pick + 1) / 2, W: pick, centre: true });
        top -= d;
      }
      return list;
    }
    function put(own, list, p, id) { for (var jj = p.j; jj < p.j + p.dz; jj++) for (var xx = p.x; xx < p.x + p.sx; xx++) own[jj * GX + xx] = id; }
    function spanOf(list) { return list.map(function (p) { return p.centre ? [p.j - p.dz - 5, p.j + p.dz - 1] : [p.j, p.j + p.dz - 1]; }); }
    // greedy tiler: from the root outward, front to back; seams that would line up with the other layer's seams are avoided
    function tile(own, list, oth, othList) {
      var span = oth ? spanOf(othList) : null, isC = oth ? othList.map(function (p) { return !!p.centre; }) : null;
      for (var jj = Math.max(j0, 1); jj <= h; jj++) for (var x = GX - 1; x >= 0; x--) {
        if (own[jj * GX + x] !== -1) continue;
        var bf = -1, bs = -1e9;
        for (var f = 0; f < PL_FP.length; f++) {
          var dx = PL_FP[f][0], dz = PL_FP[f][1]; if (x - dx + 1 < 0 || jj + dz - 1 > h) continue;
          var ok = true, q, xx, A, Bb;
          for (q = jj; q < jj + dz && ok; q++) for (xx = x - dx + 1; xx <= x; xx++) if (own[q * GX + xx] !== -1) { ok = false; break; }
          if (!ok) continue;
          var sc = dx * dz + 1.5 * dz;
          if (oth) {
            var coin = 0, coinC = 0, bond = 0, nb = 0, jo = jj + dz;
            for (xx = x - dx + 1; xx <= x; xx++) {
              if (jo <= h && own[jo * GX + xx] !== -2) {
                A = oth[(jo - 1) * GX + xx]; Bb = oth[jo * GX + xx];
                if (A === -1 || Bb === -1) { /* not laid yet */ } else if (A < 0 || A !== Bb) coin++; else { bond += Math.min(jo - span[A][0], span[A][1] + 1 - jo); nb++; }
              }
              if (jj > j0 && own[(jj - 1) * GX + xx] !== -2) { A = oth[(jj - 1) * GX + xx]; Bb = oth[jj * GX + xx]; if (A !== -1 && Bb !== -1 && (A < 0 || A !== Bb)) coin++; }
              else if (jj === j0 && a) { Bb = oth[jj * GX + xx]; if (Bb < 0 || !isC[Bb]) coin++; }
            }
            for (q = jj; q < jj + dz; q++) {
              if (own[q * GX + x + 1] > -2) { A = oth[q * GX + x]; Bb = oth[q * GX + x + 1]; if (A < 0 || A !== Bb) coinC++; }
              if (x - dx >= 0 && own[q * GX + x - dx] > -2) { A = oth[q * GX + x - dx + 1]; Bb = oth[q * GX + x - dx]; if (A < 0 || A !== Bb) coinC++; }
            }
            sc += -6 * coin - 2 * coinC + 1.2 * (nb ? Math.min(bond / nb, 4) : 0);
          } else if (x - dx < 0 || own[jj * GX + x - dx] === -2) sc += 6;   // the whole depth in one plate
          if (sc > bs) { bs = sc; bf = f; }
        }
        var p = { k: 'plate', x: x - PL_FP[bf][0] + 1, j: jj, sx: PL_FP[bf][0], dz: PL_FP[bf][1] };
        put(own, list, p, list.length); list.push(p);
      }
    }
    // L: the widest centre plates, then the half
    var decs = chordParts(C, a);
    function centreList(own) {   // distinct centre options, widest first
      var seen = {}, out = [];
      decs.forEach(function (pp) { [true, false].forEach(function (big) { var op = centreOpt(own, pp, big); if (!op) return; var key = op.map(function (p) { return p.sx + 'x' + p.W; }).join(); if (!seen[key]) { seen[key] = 1; op.key = key; op.area = 0; op.forEach(function (p) { op.area += p.W * p.sx; }); out.push(op); } }); });
      out.sort(function (p, q) { return q.area - p.area || p.length - q.length; });
      return out;
    }
    var Lcs = centreList(oL), Ucs = centreList(oU);
    if (!Lcs.length || !Ucs.length) return null;
    // ailerons (in the lower layer, clipped to its straight trailing edge)
    var ail = [];
    if (Na > 0) {
      var ax = B[h] - 1, jz = h - Na + 1, left = Na;
      while (left > 0) { var ln = left >= 6 ? 6 : left >= 4 ? 4 : left; ail.push({ k: 'ctrl', x: ax, j: jz, sx: 1, dz: ln }); jz += ln; left -= ln; }
    }
    var yL = clamp(o.y | 0, 0, GY - 2), rootUp = yL === 0;
    // candidates: lower centre (widest first) x upper centre (narrowest first) x how the upper layer is laid; keep the strongest that holds together
    var cands = [];
    Lcs.forEach(function (lc, li) { Ucs.slice().reverse().forEach(function (uc) { if (uc.key !== lc.key) for (var um = 0; um < 2; um++) cands.push([lc, uc, um, li]); }); });
    cands.sort(function (p, q) { return p[3] - q[3] || p[2] - q[2]; });
    var best = null, found = 0;
    for (var ci = 0; ci < cands.length && ci < 24 && found < 3; ci++) {
      var lc = cands[ci][0], cu = cands[ci][1], um = cands[ci][2];
      // the upper layer first (its wedges are fixed), then the lower layer lays its plates across the upper layer's seams
      var oU2 = oU.slice(), Up2 = Up.slice(), oL2 = oL.slice(), Lp2 = [];
      lc.forEach(function (p) { put(oL2, Lp2, p, Lp2.length); Lp2.push(p); });
      cu.forEach(function (p) { put(oU2, Up2, p, Up2.length); Up2.push(p); });
      if (um) tile(oU2, Up2, oL2, Lp2); else tile(oU2, Up2, null, null);
      tile(oL2, Lp2, oU2, Up2);
      // root layer: one long plate per side beside the body, under the back of the root, across the lower layer's first seams
      // (over the top when the wing sits on the plate)
      var Rp = [], oR = null;
      if (o.root) {
        var base = rootUp ? oU2 : oL2, baseP = rootUp ? Up2 : Lp2, jr0 = 2 + a, rds = [C, C >= 4 ? 4 : 2, 2];
        oR = new Int16Array(G).fill(-2);
        for (var ri = 0; ri < 9 && !Rp.length; ri++) for (var rw = 10; rw >= (ri < 6 ? 4 : 2) && !Rp.length; rw--) {
          var rd = rds[Math.floor(ri / 3)];
          if (PL_R[rd + ',' + rw] == null || jr0 + rw - 1 > h) continue;
          var fitR = true;
          for (j = jr0; j < jr0 + rw && fitR; j++) for (k = b0; k < b0 + rd; k++) { var bi = base[j * GX + k]; if (bi < 0 || baseP[bi].k !== 'plate') { fitR = false; break; } }
          if (fitR) { var rp = { k: 'plate', x: b0, j: jr0, sx: rd, dz: rw, R: 1 }; put(oR, Rp, rp, 0); Rp.push(rp); }
        }
      }
      var res = { Lp: Lp2, Up: Up2, Rp: Rp, oL: oL2, oU: oU2, oR: oR, rootUp: rootUp };
      var sc2 = wingCheck(res, ail);
      if (sc2 >= 0) { found++; if (!best || sc2 > best.sc) { best = res; best.sc = sc2; } }
    }
    if (!best) return null;
    // connectivity and a strength estimate over the right half (the centre pieces join the halves)
    function wingCheck(res, ail) {
      var nl = res.Lp.length, nu = res.Up.length, nr = res.Rp.length, n = nl + nu + nr + ail.length, uf = new Int32Array(n), q;
      for (q = 0; q < n; q++) uf[q] = q;
      function fd(v) { while (uf[v] !== v) { uf[v] = uf[uf[v]]; v = uf[v]; } return v; }
      function un(p, q2) { p = fd(p); q2 = fd(q2); if (p !== q2) uf[p] = q2; }
      for (var c = 0; c < G; c++) {
        var l = res.oL[c], u = res.oU[c];
        if (l >= 0 && u >= 0) un(l, nl + u);
        if (res.oR && res.oR[c] >= 0) { var bb = res.rootUp ? u : l; if (bb >= 0) un(nl + nu + res.oR[c], res.rootUp ? nl + bb : bb); }
      }
      for (q = 0; q < ail.length; q++) { var ap = ail[q], hit = -1; for (var jj = ap.j; jj < ap.j + ap.dz; jj++) { var lc = res.oL[jj * GX + ap.x + 1]; if (lc >= 0) { un(nl + nu + nr + q, lc); hit = 1; } } if (hit < 0) return -1; }
      var r0 = fd(0);
      for (q = 0; q < n; q++) if (fd(q) !== r0) return -1;
      return halfSnap(res, ail);
    }
    // the game's own wing-strength rule (wingStrength) run on the right half: the slowest snap speed of any part (m/s)
    function halfSnap(res, ail) {
      var ps = [], lay = [], i, c, jj, xx;
      function zOf(p) { return p.centre ? (a ? CZ + 1 - p.dz : CZ - (p.dz - 1)) : CZ + p.j; }
      [res.Lp, res.Up, res.Rp, ail].forEach(function (lst, li) { lst.forEach(function (p) { ps.push({ k: p.k, x: p.x, sx: p.sx, z: zOf(p), sz: p.centre ? p.W : p.dz }); lay.push(li); }); });
      var nl = res.Lp.length, nu = res.Up.length, nr = res.Rp.length, NP = ps.length, idx = [], inB = new Uint8Array(NP).fill(1), areaZ = {};
      for (i = 0; i < NP; i++) idx.push(i);
      var J = { a: [], b: [], w: [], wz: [], zlo: [], zhi: [] }, key = {};
      function face(p, q, w, z) {
        var lo = p < q ? p : q, hi = p < q ? q : p, kk = lo * 4096 + hi, e = key[kk];
        if (e == null) { e = key[kk] = J.a.length; J.a.push(lo); J.b.push(hi); J.w.push(0); J.wz.push(0); J.zlo.push(1e9); J.zhi.push(-1e9); }
        J.w[e] += w; J.wz[e] += w * (z + 0.5); if (z < J.zlo[e]) J.zlo[e] = z; if (z + 1 > J.zhi[e]) J.zhi[e] = z + 1;
      }
      function area(p, z, v) { var az = areaZ[p] || (areaZ[p] = new Float64Array(GZ)); az[z] += v; }
      for (jj = j0; jj <= h; jj++) for (xx = 0; xx < GX; xx++) {
        c = jj * GX + xx; var l = res.oL[c], u = res.oU[c], r = res.oR ? res.oR[c] : -1, z = CZ + jj;
        if (l >= 0 && u >= 0) face(l, nl + u, J_STUD, z);
        if (r >= 0) { var bb = res.rootUp ? (u >= 0 ? nl + u : -1) : l; if (bb >= 0) face(nl + nu + r, bb, J_STUD, z); }
        var top = res.rootUp && r >= 0 ? nl + nu + r : u >= 0 ? nl + u : l >= 0 ? l : -1;
        if (top >= 0) area(top, z, 1);
        if (l >= 0 && top !== l) area(l, z, 0.1); if (u >= 0 && top !== nl + u) area(nl + u, z, 0.1); if (r >= 0 && top !== nl + nu + r) area(nl + nu + r, z, 0.1);
      }
      ail.forEach(function (p, q) { var id = nl + nu + nr + q; for (jj = p.j; jj < p.j + p.dz; jj++) { area(id, CZ + jj, 1); var lc = res.oL[jj * GX + p.x + 1]; if (lc >= 0) face(id, lc, J_CLIP, CZ + jj); } });
      var mid = CZ + 0.5 + 0.5 * a, st = wingStrength(ps, idx, inB, J, areaZ, { x: X0R, y: 0, z: mid }, NP, mid), mn = V_FLUTTER;
      for (i = 0; i < NP; i++) if (areaZ[i] && st.vs[i] < mn) mn = st.vs[i];
      return mn;
    }
    // to pieces: shift x to params.x (clamped into the grid), layers, colours, mirror
    var yU = yL + 1, yR = rootUp ? yL + 2 : yL - 1, all = [];
    best.Lp.forEach(function (p) { p.y = yL; all.push(p); });
    best.Up.forEach(function (p) { p.y = yU; all.push(p); });
    best.Rp.forEach(function (p) { p.y = yR; all.push(p); });
    ail.forEach(function (p) { p.y = yL; p.ail = 1; all.push(p); });
    var mnx = 99, mxx = -99; all.forEach(function (p) { mnx = Math.min(mnx, p.x); mxx = Math.max(mxx, p.x + p.sx - 1); });
    var X = clamp(o.x | 0, X0R - mnx, GX - 1 - (mxx - X0R)), sh = X - X0R, tipFrom = h - Math.max(1, h >> 2) + 1;
    var centre = [], half = [];
    all.forEach(function (p) {
      var c = p.ail || (!p.centre && p.j >= tipFrom && !tail) ? o.c2 : o.c, q;
      if (p.centre) q = { k: 'plate', x: p.x + sh, y: p.y, z: a ? CZ + 1 - p.dz : CZ - (p.dz - 1), sx: p.sx, sy: 1, sz: p.W, r: PL_R[p.sx + ',' + p.W] | 0, u: 0, c: c };
      else q = { k: p.k, x: p.x + sh, y: p.y, z: CZ + p.j, sx: p.sx, sy: 1, sz: p.dz, r: p.k === 'plate' ? PL_R[p.sx + ',' + p.dz] | 0 : (p.r | 0), u: 0, c: c };
      (p.centre ? centre : half).push(q);
    });
    var pieces = withMirrors(half, centre, a);
    return { pieces: pieces, info: { h: h, xFront: X, xBack: X - C + 1, tipBack: B[h] + sh, yL: yL, yU: yU, a: a, Na: Na, sweep: S } };
  }

  function makeWing(params) {
    var o = normShape('wing', params), r = wingCore(o, false);
    return r ? tagAll(r.pieces, o.g) : [];
  }


  /* ---------- body ---------- */
  // lengths a kind offers for a lane w studs wide and one brick (3 layers) tall: { len: r }
  var _lens = {};
  function laneLens(k, w) {
    var key = k + ',' + w; if (_lens[key]) return _lens[key];
    var o = {}, d = KINDS[k];
    d.sizes.forEach(function (s) { if (s[1] !== 3) return; if (s[2] === w) o[s[0]] = 0; else if (d.swap && s[0] === w && o[s[2]] == null) o[s[2]] = 1; });
    return (_lens[key] = o);
  }
  // fill a run of length L with lengths from 'lens' (keys), avoiding seams at forbidden offsets; fewest pieces -> [len,...] or null
  function fillRun(L, lens, forbid) {
    var ks = Object.keys(lens).map(Number).sort(function (p, q) { return q - p; }), best = new Int32Array(L + 1).fill(1e6), from = new Int32Array(L + 1).fill(-1);
    best[0] = 0;
    for (var i = 1; i <= L; i++) {
      if (i < L && forbid[i]) continue;   // a seam may not fall here
      for (var t = 0; t < ks.length; t++) { var l = ks[t]; if (l <= i && best[i - l] + 1 < best[i]) { best[i] = best[i - l] + 1; from[i] = l; } }
    }
    if (best[L] >= 1e6) return null;
    var out = [], p = L; while (p > 0) { out.push(from[p]); p -= from[p]; }
    return out.reverse();
  }
  var NOSE_K = { slope: 'slope', curve: 'curve', cone: 'cone' };
  function makeBody(params) {
    var o = normShape('body', params), r = bodyTry(o, o.nose, o.tail) || bodyTry(o, 'flat', o.tail) || bodyTry(o, o.nose, 'flat') || bodyTry(o, 'flat', 'flat');
    return r ? tagAll(r, o.g) : [];
  }
  function bodyTry(o, noseT, tailT) {
    var a = o.axis, len = clamp(o.len, 6, Math.min(34, GX)), x0 = clamp(o.x0, 0, GX - len), w = o.w, h = o.h, mat = o.mat === 'brick' ? 'brick' : 'foam';
    // lanes: [z of the lane's low side, width]; the right half and the middle only, mirrored at the end
    var lanes = a ? (w === 2 ? [[CZ, 2]] : [[CZ + 1, 2]]) : (w === 1 ? [[CZ, 1]] : [[CZ, 1], [CZ + 1, 1]]);
    var multi = w > 2 || (a && w === 4);
    var binder = h === 1 || multi, layers = 3 * h + (binder ? 1 : 0);
    var y0 = clamp(o.y, 0, GY - layers);
    // layer of each course; the binder (thin plates across the whole width) is under course 0 when h = 1, else between courses 0 and 1
    var cy = [], by = -1;
    if (h === 1) { by = y0; cy.push(y0 + 1); } else { cy.push(y0); if (binder) { by = y0 + 3; cy.push(y0 + 4); if (h === 3) cy.push(y0 + 7); } else { cy.push(y0 + 3); if (h === 3) cy.push(y0 + 6); } }
    var out = [], c = o.c;
    function lanePieces(lz, lw, course, nk, tk, nl, tl, forbid) {   // one lane of one course; returns seams (offsets from x0) or null
      var ps = [], y = cy[course], a0 = tl, a1 = len - nl, run = fillRun(a1 - a0, laneLens(mat, lw), forbid.map(function (f, i) { return i - a0 >= 0 ? f : 0; }).slice(a0));
      if (!run) return null;
      var seams = [];
      if (tl) { ps.push({ k: tk.k, x: x0, y: y, z: lz, sx: tl, sy: 3, sz: lw, r: 2, u: tk.u, c: c }); seams.push(tl); }
      var px = a0; run.forEach(function (l, i) { ps.push({ k: mat, x: x0 + px, y: y, z: lz, sx: l, sy: 3, sz: lw, r: laneLens(mat, lw)[l], u: 0, c: c }); px += l; if (px < len) seams.push(px); });
      if (nl) ps.push({ k: nk.k, x: x0 + len - nl, y: y, z: lz, sx: nl, sy: 3, sz: lw, r: 0, u: nk.u, c: c });
      return { ps: ps, seams: seams };
    }
    // end pieces per course: [kind, u] and wanted length (adjacent courses differ so the ends hold through each other)
    function endPiece(type, course, lw, isNose) {
      if (type === 'flat') return null;
      var top = course === h - 1, bot = course === 0, k, u = 0;
      if (h === 1) { k = type === 'cone' ? (lw === 1 ? 'cone' : 'curve') : type; u = isNose ? 0 : 0; if (!isNose && type !== 'cone') u = 1; }
      else if (top) { if (!isNose) return null; k = type === 'cone' ? (lw === 1 ? 'cone' : 'curve') : type; }
      else if (bot) { k = type === 'cone' ? (lw === 1 && !isNose ? 'cone' : 'curve') : type; u = k === 'cone' ? 0 : 1; }
      else { k = lw === 1 ? 'cone' : 'curve'; }
      var lens = laneLens(k, lw), want = isNose ? (top ? 3 : bot ? 2 : 4) : (bot ? 3 : 2), best = 0;
      Object.keys(lens).map(Number).forEach(function (l) { if (!best || Math.abs(l - want) < Math.abs(best - want) || (Math.abs(l - want) === Math.abs(best - want) && l > best)) best = l; });
      if (!best || best > len / 3) return null;
      return { k: k, u: u, l: best };
    }
    // the binder layer: thin plates across the whole width (one piece per run when the width allows, else one per lane)
    var bSeams = {};
    if (binder) {
      var bw = w, blen = laneLens('plate', bw), bz = a ? CZ + 1 - w / 2 : CZ - (w - 1) / 2;
      var pl = {}; KINDS.plate.sizes.forEach(function (s) { if (s[2] === bw) pl[s[0]] = 0; else if (s[0] === bw && pl[s[2]] == null) pl[s[2]] = 1; });
      var run0 = Object.keys(pl).length ? fillRun(len, pl, []) : null;
      if (run0) { var bx = 0; run0.forEach(function (l) { out.push(plateP(x0 + bx, by, bz, l, bw, c)); bx += l; if (bx < len) bSeams[bx] = 1; }); }
      else {   // 3 wide: 6x3 plates, the rest per lane
        var bx2 = 0;
        while (bx2 + 6 <= len) { out.push(plateP(x0 + bx2, by, bz, 6, 3, c)); bx2 += 6; if (bx2 < len) bSeams[bx2] = 1; }
        if (bx2 < len) { var rest = fillRun(len - bx2, { 1: 0, 2: 0, 4: 0 }, []); lanes.forEach(function (ln) { var xx = bx2; rest.forEach(function (l) { out.push(plateP(x0 + xx, by, ln[0], l, 1, c)); xx += l; if (xx < len) bSeams[xx] = 1; }); }); }
      }
    }
    // courses, bottom up: every seam avoids the seams of the layer just below
    var below = bSeams, belowIsBinder = h === 1;
    for (var k = 0; k < h; k++) {
      var nk = endPiece(noseT, k, lanes[0][1], true), tk = endPiece(tailT, k, lanes[0][1], false);
      var forb = []; for (var q = 0; q <= len; q++) forb.push(below[q] ? 1 : 0);
      if (k === 1 && binder && h > 1) for (q = 0; q <= len; q++) if (bSeams[q]) forb[q] = 1;
      var mine = {};
      for (var li = 0; li < lanes.length; li++) {
        var lr = lanePieces(lanes[li][0], lanes[li][1], k, nk, tk, nk ? nk.l : 0, tk ? tk.l : 0, forb);
        if (!lr) return null;
        lr.ps.forEach(function (p) { out.push(p); }); lr.seams.forEach(function (sm) { mine[sm] = 1; });
      }
      // the next course must also avoid the binder seams when the binder lies right under it
      below = mine; if (k === 0 && binder && h > 1) { for (var bs in bSeams) below[bs] = 1; }
    }
    if (o.cockpit) {
      var top = cy[h - 1] + 3, nkT = endPiece(noseT, h - 1, lanes[0][1], true), gl = 3, gx = x0 + len - (nkT ? nkT.l : 0) - gl - 1;
      var gw = a ? 2 : 1;
      if (top + 3 <= GY && gx >= x0) out.push({ k: 'glass', x: gx, y: top, z: a ? CZ : CZ, sx: gl, sy: 3, sz: gw, r: 0, u: 0, c: 0 });
    }
    var half = [], centre = [];
    out.forEach(function (p) { if (!KINDS[p.k].colorable) p.c = 0; var m = mirrorPiece(p, a); (m ? half : centre).push(p); });
    var res = withMirrors(half, centre, a);
    if (looseCount(res)) return null;
    return res;
  }

  /* ---------- tail: a two-layer tailplane (the wing builder without sweep, taper or ailerons), elevators, fin(s) and rudder(s) ---------- */
  function makeTail(params) {
    var o = normShape('tail', params), a = o.axis;
    var wo = { axis: a, span: o.span, chord: o.chord, tip: o.chord, sweep: 0, ailerons: false, root: false, x: o.x, y: o.y, c: o.c, c2: o.c };
    var r, inf, ps, half = [], centre = [];
    if (a && o.span === 2) {   // the narrowest even tailplane: two middle columns, two layers laid across each other
      var X = clamp(o.x, o.chord - 1, GX - 1), xb0 = X - o.chord + 1, y = clamp(o.y, 0, GY - 2), Lp = { 2: [2], 3: [2, 1], 4: [4] }[o.chord], Upp = { 2: [1, 1], 3: [1, 2], 4: [2, 2] }[o.chord];
      ps = []; [[Lp, y], [Upp, y + 1]].forEach(function (L) { var xx = X + 1; L[0].forEach(function (d) { xx -= d; ps.push(plateP(xx, L[1], CZ, d, 2, o.c)); }); });
      inf = { h: 1, xBack: xb0, yL: y, yU: y + 1 };
    } else {
      r = wingCore(wo, true); if (!r) return [];
      inf = r.info; ps = r.pieces;
    }
    var xb = inf.xBack, h = inf.h;
    if (o.elevator && xb - 1 >= 0) {
      if (a && o.span === 2) centre.push({ k: 'ctrl', x: xb - 1, y: inf.yL, z: CZ, sx: 1, sy: 1, sz: 2, r: 0, u: 0, c: o.c2 });
      else { var le = Math.min(4, h); if (le >= 1) half.push({ k: 'ctrl', x: xb - 1, y: inf.yL, z: CZ + 1, sx: 1, sy: 1, sz: le, r: 0, u: 0, c: o.c2 }); }
    }
    var fh = o.fin;
    if (fh > 0 && inf.yU + 1 + 3 * fh <= GY) {
      var fl = { 1: [2, 1], 2: [3, 2], 3: [3, 4, 2], 4: [4] }[fh], fx = 0;
      fl.forEach(function (l) { if (!fx && (l <= o.chord || l === fl[fl.length - 1])) fx = l; });
      var fz = a ? CZ + Math.max(1, Math.min(h, o.span / 2)) : CZ, fy = inf.yU + 1;
      // twin fins (axis 1) stand one stud back over the trailing edge, so they bury little of the tailplane
      var fin = { k: 'fin', x: a && fx >= 2 && xb >= 2 ? xb - 1 : xb, y: fy, z: fz, sx: fx, sy: 3 * fh, sz: 1, r: 0, u: 0, c: o.c };
      if (fin.x + fin.sx > GX) fin.x = GX - fin.sx;
      (a ? half : centre).push(fin);
      if (o.rudder && fin.x - 1 >= 0) (a ? half : centre).push({ k: 'rudder', x: fin.x - 1, y: fy, z: fz, sx: 1, sy: 3 * Math.min(3, fh), sz: 1, r: 0, u: 0, c: o.c2 });
    }
    var res = ps.concat(withMirrors(half, centre, a));
    if (looseCount(res)) return tagAll(ps, o.g);
    return tagAll(res, o.g);
  }


  /* ---------- lockLoose: covering plates over the seams of loose pieces ---------- */
  // Never moves or removes a piece; adds plates (mirror pairs about state.axis) above or below seams so loose pieces join the body.
  var LL_FP = PL_FP.slice().sort(function (p, q) { return q[0] * q[1] - p[0] * p[1]; });
  function lockLoose(pieces, state) {
    var axis = axisOf(state && state.axis), src = Array.isArray(pieces) ? pieces : [];
    var W = src.map(function (p) { return p; }), added = [], n0 = W.length;
    var occ = new Int16Array(NC).fill(-1), ok = new Uint8Array(4096), i, t;
    var uf = [], mass = [];
    function fd(v) { while (uf[v] !== v) { uf[v] = uf[uf[v]]; v = uf[v]; } return v; }
    function un(p, q) { p = fd(p); q = fd(q); if (p !== q) { uf[p] = q; mass[q] += mass[p]; } }
    // occupancy and stud joints of the given pieces (invalid or overlapping ones are ignored, as analyze does)
    for (i = 0; i < W.length && i < 4000; i++) {
      uf.push(i); mass.push(0);
      var p = W[i]; if (!validPiece(p)) continue;
      var cc = cellsOf(p, []), clash = false;
      for (t = 0; t < cc.length; t++) if (occ[cc[t]] >= 0) { clash = true; break; }
      if (clash) continue;
      ok[i] = 1; mass[i] = pieceMass(p);
      for (t = 0; t < cc.length; t++) occ[cc[t]] = i;
    }
    function joinCells(id) {   // union a piece with everything it holds by studs or clips
      var p = W[id], cc = cellsOf(p, []);
      for (var u = 0; u < cc.length; u++) {
        var c = cc[u], x = c % GX, y = ((c / GX) | 0) % GY, z = (c / (GX * GY)) | 0, b;
        if (y + 1 < GY && (b = occ[c + GX]) >= 0 && b !== id && studHold(p, W[b]) > 0) un(id, b);
        if (y > 0 && (b = occ[c - GX]) >= 0 && b !== id && studHold(W[b], p) > 0) un(id, b);
        var nb = [x + 1 < GX ? c + 1 : -1, z + 1 < GZ ? c + GX * GY : -1, x > 0 ? c - 1 : -1, z > 0 ? c - GX * GY : -1];
        for (var d = 0; d < 4; d++) if (nb[d] >= 0 && (b = occ[nb[d]]) >= 0 && b !== id && (sideHold(p, d) > 0 || sideHold(W[b], (d + 2) & 3) > 0)) un(id, b);
      }
    }
    for (i = 0; i < W.length; i++) if (ok[i]) joinCells(i);
    function bodyRoot() { var br = -1, bm = -1; for (var q = 0; q < W.length; q++) { if (!ok[q] || fd(q) !== q) continue; if (mass[q] > bm + 1e-9) { bm = mass[q]; br = q; } } return br; }
    function looseList() { var br = bodyRoot(), out = []; for (var q = 0; q < W.length; q++) if (ok[q] && fd(q) !== br) out.push(q); return out; }
    var start = looseList().length;
    // a symmetric plane stays symmetric: then only mirror pairs (or centred plates) are added
    var symIn = true, keys = {};
    for (i = 0; i < n0; i++) if (ok[i]) keys[W[i].k + ',' + W[i].x + ',' + W[i].y + ',' + W[i].z + ',' + W[i].sx + ',' + W[i].sy + ',' + W[i].sz] = 1;
    for (i = 0; i < n0 && symIn; i++) if (ok[i]) { var mi = mirrorPiece(W[i], axis); if (mi && !keys[mi.k + ',' + mi.x + ',' + mi.y + ',' + mi.z + ',' + mi.sx + ',' + mi.sy + ',' + mi.sz]) symIn = false; }
    // groups a plate at rectangle (x,y,z,dx,dz) would join: pieces right under it (not tiles) and right over it
    var tmark = new Int32Array(8192), tst = 0, tl = [];
    function touched(x, y, z, dx, dz) {
      tst++; tl.length = 0;
      for (var zz = z; zz < z + dz; zz++) for (var xx = x; xx < x + dx; xx++) {
        var c = cidx(xx, y, zz), b;
        if (y > 0 && (b = occ[c - GX]) >= 0 && W[b].k !== 'tile') { var r = fd(b); if (tmark[r] !== tst) { tmark[r] = tst; tl.push(r); } }
        if (y + 1 < GY && (b = occ[c + GX]) >= 0) { var r2 = fd(b); if (tmark[r2] !== tst) { tmark[r2] = tst; tl.push(r2); } }
      }
      return tl.length > 1 ? tl : null;
    }
    function free(x, y, z, dx, dz, also) {
      if (x < 0 || z < 0 || y < 0 || x + dx > GX || z + dz > GZ || y >= GY) return false;
      for (var zz = z; zz < z + dz; zz++) for (var xx = x; xx < x + dx; xx++) {
        if (occ[cidx(xx, y, zz)] >= 0) return false;
        if (also && xx >= also.x && xx < also.x + also.sx && zz >= also.z && zz < also.z + also.sz) return false;
      }
      return true;
    }
    function gainOf(g, br) {   // pieces that would join the body (or, failing that, a merge of loose groups: a small step)
      if (!g || g.indexOf(br) < 0) return 0;
      var s = 0; for (var k = 0; k < g.length; k++) if (g[k] !== br) s += sizes[g[k]];
      return s;
    }
    var sizes = null;
    var guard = 0;
    for (;;) {
      if (++guard > 300) break;
      var br = bodyRoot(), lo = looseList(); if (!lo.length) break;
      sizes = new Float64Array(W.length + 2); for (i = 0; i < W.length; i++) if (ok[i] && i < n0) sizes[fd(i)]++;
      // loose groups near the body (a cell of theirs within one step of a body cell, layers included): only they can be locked
      var near = {};
      for (var li0 = 0; li0 < lo.length; li0++) {
        var r0 = fd(lo[li0]); if (near[r0]) continue;
        var pc0 = cellsOf(W[lo[li0]], []);
        for (var u0 = 0; u0 < pc0.length && !near[r0]; u0++) {
          var cx = pc0[u0] % GX, cy = ((pc0[u0] / GX) | 0) % GY, cz = (pc0[u0] / (GX * GY)) | 0;
          for (var ddx = -1; ddx <= 1 && !near[r0]; ddx++) for (var ddy = -1; ddy <= 1 && !near[r0]; ddy++) for (var ddz = -1; ddz <= 1; ddz++) {
            var X1 = cx + ddx, Y1 = cy + ddy, Z1 = cz + ddz; if (X1 < 0 || Y1 < 0 || Z1 < 0 || X1 >= GX || Y1 >= GY || Z1 >= GZ) continue;
            var o1 = occ[cidx(X1, Y1, Z1)]; if (o1 >= 0 && fd(o1) === br) { near[r0] = 1; break; }
          }
        }
      }
      // seams: a loose piece's cell beside a cell of a piece in another group, on the same layer (a few cell pairs per pair of pieces)
      var best = null, seen = {}, pairs = {}, cands = [];
      for (var li = 0; li < lo.length && li < 1500; li++) {
        var P = W[lo[li]], pr = fd(lo[li]); if (!near[pr]) continue;
        var pc = cellsOf(P, []);
        for (t = 0; t < pc.length; t++) {
          var c0 = pc[t], x0 = c0 % GX, y0 = ((c0 / GX) | 0) % GY, z0 = (c0 / (GX * GY)) | 0;
          var nbs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
          for (var d = 0; d < 4; d++) {
            var nx = x0 + nbs[d][0], nz = z0 + nbs[d][1]; if (nx < 0 || nz < 0 || nx >= GX || nz >= GZ) continue;
            var q = occ[cidx(nx, y0, nz)]; if (q < 0 || fd(q) === pr || !near[fd(q)] && fd(q) !== br) continue;   // a seam against the body or a piece near it
            // a cover above the seam (layer y0+1, studs into P's top) when P's top is here, or below it (layer y0-1) when P's bottom is here
            var lays = [];
            if (y0 === P.y + P.sy - 1 && W[lo[li]].k !== 'tile') lays.push(y0 + 1);
            if (y0 === P.y) lays.push(y0 - 1);
            for (var lk = 0; lk < lays.length; lk++) {
              var ly = lays[lk], skey = Math.min(c0, cidx(nx, y0, nz)) + ',' + Math.max(c0, cidx(nx, y0, nz)) + ',' + ly, pk = lo[li] + ',' + q + ',' + ly;
              if (seen[skey] || (pairs[pk] || 0) >= 3) continue; seen[skey] = 1; pairs[pk] = (pairs[pk] || 0) + 1;
              for (var f = 0; f < LL_FP.length; f++) {
                var dx = LL_FP[f][0], dz = LL_FP[f][1], xa = Math.max(x0, nx) - dx + 1, xb = Math.min(x0, nx), za = Math.max(z0, nz) - dz + 1, zb = Math.min(z0, nz);
                // across the seam the plate is centred on it (give or take a stud)
                if (nx !== x0) { var cxm = Math.round((x0 + nx + 1) / 2 - dx / 2); xa = Math.max(xa, cxm - 1); xb = Math.min(xb, cxm + 1); }
                else { var czm = Math.round((z0 + nz + 1) / 2 - dz / 2); za = Math.max(za, czm - 1); zb = Math.min(zb, czm + 1); }
                for (var px = xa; px <= xb; px++) for (var pz = za; pz <= zb; pz++) {
                  if (!free(px, ly, pz, dx, dz)) continue;
                  var gn = gainOf(touched(px, ly, pz, dx, dz), br); if (gn <= 0) continue;
                  var cand = plateP(px, ly, pz, dx, dz, P.c | 0), m = mirrorPiece(cand, axis), gm = 0, sym = 1;
                  if (m) {
                    if (free(m.x, m.y, m.z, m.sx, m.sz, cand)) gm = gainOf(touched(m.x, m.y, m.z, m.sx, m.sz), br);
                    else sym = 0;
                  }
                  if (!sym && symIn) continue;
                  // prefer: more pieces joined, symmetric, fewer and larger plates, centred on the seam
                  var sup = 0; for (var sz2 = pz; sz2 < pz + dz; sz2++) for (var sx2 = px; sx2 < px + dx; sx2++) { var cs = cidx(sx2, ly, sz2); if ((ly > 0 && occ[cs - GX] >= 0) || (ly + 1 < GY && occ[cs + GX] >= 0)) sup++; }
                  var score = (gn + gm) * 100 + sym * 50 + sup - 3 * (dx * dz - sup) - Math.abs(px + dx / 2 - (x0 + nx + 1) / 2) - Math.abs(pz + dz / 2 - (z0 + nz + 1) / 2);
                  cands.push({ score: score, p: cand, m: m && sym ? m : null });
                  if (!best || score > best.score) best = cands[cands.length - 1];
                }
              }
            }
          }
        }
      }
      if (!best) break;
      // the best cover first, then any other that still joins something to the body and does not clash (fewer rounds on big planes)
      cands.sort(function (p, q) { return q.score - p.score; });
      for (var cj = 0; cj < cands.length && cj < 400; cj++) {
        var cd = cands[cj], b2 = bodyRoot();
        if (!free(cd.p.x, cd.p.y, cd.p.z, cd.p.sx, cd.p.sz) || (cd.m && !free(cd.m.x, cd.m.y, cd.m.z, cd.m.sx, cd.m.sz, cd.p))) continue;
        var tg = touched(cd.p.x, cd.p.y, cd.p.z, cd.p.sx, cd.p.sz), useful = tg && tg.indexOf(b2) >= 0;
        if (!useful && cd.m) { tg = touched(cd.m.x, cd.m.y, cd.m.z, cd.m.sx, cd.m.sz); useful = tg && tg.indexOf(b2) >= 0; }
        if (!useful) continue;
        [cd.p, cd.m].forEach(function (np) {
          if (!np) return;
          var id = W.length; W.push(np); added.push(np); uf.push(id); mass.push(pieceMass(np)); ok[id] = 1;
          cellsOf(np, []).forEach(function (c) { occ[c] = id; });
          joinCells(id);
        });
      }
    }
    var left = looseList().length;
    return { pieces: W.slice(), added: added, fixed: Math.max(0, start - left), left: left };
  }

  BF.core = {
    GX: GX, GY: GY, GZ: GZ, CZ: CZ, CELL: CELL, COLORS: COLORS, KINDS: KINDS, KIND_ORDER: KIND_ORDER, GROUPS: GROUPS,
    RAMPS: RAMPS, TEMPLATES: TEMPLATES, WEATHERS: WEATHERS,
    defaultState: defaultState, sanitize: sanitize, pieceCells: pieceCells, canPlace: canPlace, occupancy: occupancy,
    mirrorPiece: mirrorPiece, attaches: attaches, analyze: analyze, createFlight: createFlight, step: step, payout: payout, tip: tip,
    rollWeather: rollWeather, airAt: airAt, thermals: thermals,
    LY: LY, LAYER: LAYER, CHALLENGES: CHALLENGES, challengeCheck: challengeCheck, makeWeather: makeWeather, finishFlight: finishFlight,
    challengeValue: challengeValue, medalTotal: medalTotal,
    axisZ: axisZ, SHAPES: SHAPES, shapeRanges: shapeRanges, normShape: normShape, makeWing: makeWing, makeBody: makeBody, makeTail: makeTail, lockLoose: lockLoose
  };
})();
if (typeof module !== 'undefined') module.exports = BF.core;
