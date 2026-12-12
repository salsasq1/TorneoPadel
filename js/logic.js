// Lógica pura del torneo: sorteo, calendario, marcadores, clasificación y geografía.
import { PLACES } from './geo.js';

// ── Aleatoriedad criptográfica (sorteo justo) ──
function rnd(n) {
  const c = globalThis.crypto;
  if (c && c.getRandomValues) {
    const a = new Uint32Array(1);
    const lim = Math.floor(0x100000000 / n) * n;
    do { c.getRandomValues(a); } while (a[0] >= lim);
    return a[0] % n;
  }
  return Math.floor(Math.random() * n);
}
export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ── Sorteo de parejas ──
// Devuelve { pairs:[{id,a,b}], bench:[playerId] } — si son impares, uno queda de reserva.
// Niveles autodeclarados (1–5). Descripciones comunes para todos.
export const LEVELS = [
  [1, 'Iniciación', 'Nunca he jugado o solo alguna vez suelta.'],
  [2, 'Básico', 'Juego de vez en cuando; peloteo, pero me cuesta la pared.'],
  [3, 'Intermedio', 'Juego a menudo; uso las paredes, bandeja y voleas con cierta soltura.'],
  [4, 'Avanzado', 'Juego mucho; domino los golpes y he jugado ligas o torneos amateur.'],
  [5, 'Muy avanzado', 'Nivel de competición; víbora, por 3, defensas de pared sin problema.']
];
export const lvl = p => Math.min(5, Math.max(1, Math.round(+(p?.nivel) || 3)));

// ── Sorteo de parejas EQUILIBRADO ──
// 1) Se barajan los jugadores (azar entre los del mismo nivel).
// 2) Se ordenan por nivel y se empareja el más fuerte con el más flojo, el 2.º con el penúltimo…
//    Así se minimiza la diferencia entre la pareja más fuerte y la más débil.
// 3) Si son impares, queda de reserva el del medio (nivel intermedio, el mejor sustituto).
// 4) El orden de las parejas se baraja para que la revelación no vaya de la más fuerte a la más débil.
// players: [{id, nivel}]
export function drawPairs(players) {
  const s = shuffle(players).sort((x, y) => lvl(y) - lvl(x));
  const bench = [];
  if (s.length % 2) bench.push(s.splice(Math.floor(s.length / 2), 1)[0].id);
  const raw = [];
  for (let i = 0; i < s.length / 2; i++) raw.push([s[i].id, s[s.length - 1 - i].id]);
  const pairs = shuffle(raw).map(([a, b], i) => ({ id: 'p' + (i + 1), a, b }));
  return { pairs, bench };
}

export function suggestGroups(nPairs) {
  if (nPairs <= 6) return 1;              // liga única
  return Math.ceil(nPairs / 5);           // grupos de 4–5 parejas
}

// Reparte las parejas en G grupos equilibrados por nivel total (reparto en serpiente).
// strength: { pairId: suma de niveles }
export function makeGroups(pairIds, G, strength = {}) {
  G = Math.max(1, Math.min(G, Math.floor(pairIds.length / 2) || 1));
  const order = shuffle(pairIds).sort((a, b) => (strength[b] || 0) - (strength[a] || 0));
  const groups = Array.from({ length: G }, (_, i) => ({ name: String.fromCharCode(65 + i), pairIds: [] }));
  order.forEach((p, i) => { const r = Math.floor(i / G), k = i % G; groups[r % 2 ? G - 1 - k : k].pairIds.push(p); });
  groups.forEach(g => (g.pairIds = shuffle(g.pairIds)));
  return groups;
}

// Todos contra todos (método del círculo) → jornadas.
export function roundRobin(pairIds) {
  const t = pairIds.slice();
  if (t.length % 2) t.push(null);
  const n = t.length, out = [];
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < n / 2; i++) {
      const x = t[i], y = t[n - 1 - i];
      if (x && y) out.push({ round: r + 1, pa: r % 2 ? y : x, pb: r % 2 ? x : y });
    }
    t.splice(1, 0, t.pop());
  }
  return out;
}

export function buildMatches(draw) {
  const pairById = Object.fromEntries(draw.pairs.map(p => [p.id, p]));
  const list = [];
  for (const g of draw.groups) {
    for (const m of roundRobin(g.pairIds)) {
      const A = pairById[m.pa], B = pairById[m.pb];
      list.push({
        id: `m-${g.name}-${m.pa}-${m.pb}`, group: g.name, round: m.round,
        pa: m.pa, pb: m.pb, players: [A.a, A.b, B.a, B.b],
        status: 'pending', sets: [], plan: null, updatedAt: Date.now()
      });
    }
  }
  return list;
}

// ── Marcadores ──
// Siempre se juegan 3 sets. Gana quien suma MÁS JUEGOS en total (no se admite empate a juegos).
// sets: [[juegosA, juegosB], [..], [..]]
export const N_SETS = 3;
export function parseSets(sets) {
  const raw = (sets || []).filter(s => s && !(s[0] === '' && s[1] === '') && s[0] != null && s[1] != null);
  if (raw.length !== N_SETS) return { ok: false, error: 'Se juegan siempre 3 sets: rellena los tres.' };
  const clean = raw.map(s => [+s[0], +s[1]]);
  for (const [a, b] of clean) if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a > 20 || b > 20) return { ok: false, error: 'Revisa los juegos de cada set (números enteros de 0 a 20).' };
  const ga = clean.reduce((t, s) => t + s[0], 0), gb = clean.reduce((t, s) => t + s[1], 0);
  if (ga === gb) return { ok: false, error: `Empate a ${ga} juegos: no se admite. Jugad un juego o tie-break extra y sumadlo al tercer set.` };
  const wa = clean.filter(s => s[0] > s[1]).length, wb = clean.filter(s => s[1] > s[0]).length;
  return { ok: true, sets: clean, winner: ga > gb ? 'A' : 'B', ga, gb, wa, wb };
}
export const setsText = sets => (sets || []).map(s => `${s[0]}-${s[1]}`).join('  ');
export const gamesTotal = sets => (sets || []).reduce((t, s) => [t[0] + (+s[0] || 0), t[1] + (+s[1] || 0)], [0, 0]);

// ── Calendario por jornadas ──
// La jornada 1 empieza en config.leagueStart y dura como máximo `roundDays` días (20 por defecto).
// La siguiente empieza cuando se cierran todos los partidos de la anterior (o al vencer su plazo).
const DAY = 864e5;
export function schedule(matches, config, draw, now = Date.now()) {
  const days = +(config?.roundDays || 20);
  const rounds = [...new Set(matches.map(m => m.round))].sort((a, b) => a - b);
  let start = +(config?.leagueStart || draw?.publishedAt || draw?.createdAt || now);
  const out = [];
  let known = true;
  for (const r of rounds) {
    const ms = matches.filter(m => m.round === r);
    const end = start + days * DAY;
    const allConfirmed = ms.every(m => m.status === 'confirmed');
    const done = known && (allConfirmed || now >= end);
    const doneAt = allConfirmed ? Math.min(end, Math.max(start, ...ms.map(m => +(m.confirmedAt || m.updatedAt || start)))) : end;
    const state = !known ? 'future' : done ? 'past' : now >= start ? 'current' : 'future';
    out.push({ round: r, start, end, done, doneAt, state, estimated: !known });
    if (!done) known = false;            // las siguientes son estimaciones (si se agota el plazo completo)
    start = done ? doneAt : end;
  }
  return out;
}
export const windowOf = (sched, round) => sched.find(w => w.round === round);
// Un partido está vencido si su jornada ha cerrado y el resultado no está confirmado.
export const isExpired = (m, sched) => { const w = windowOf(sched, m.round); return !!w && w.done && m.status !== 'confirmed'; };

// ── Clasificación ──
// Orden: juegos a favor, diferencia de juegos, partidos ganados, enfrentamiento directo.
// Un partido vencido sin jugar cuenta como 0 juegos para ambas parejas.
export function standings(group, matches, sched, uptoRound = Infinity) {
  const rows = Object.fromEntries(group.pairIds.map(id => [id, { id, pj: 0, pg: 0, pp: 0, nj: 0, jf: 0, jc: 0 }]));
  const h2h = {};
  for (const m of matches) {
    if (m.group !== group.name || m.round > uptoRound) continue;
    const A = rows[m.pa], B = rows[m.pb]; if (!A || !B) continue;
    if (m.status !== 'confirmed') { if (isExpired(m, sched)) { A.nj++; B.nj++; } continue; }
    const r = parseSets(m.sets); if (!r.ok) continue;
    A.pj++; B.pj++;
    A.jf += r.ga; A.jc += r.gb; B.jf += r.gb; B.jc += r.ga;
    const W = r.winner === 'A' ? A : B, L = r.winner === 'A' ? B : A;
    W.pg++; L.pp++; h2h[W.id + '>' + L.id] = true;
  }
  return Object.values(rows).sort((x, y) =>
    (y.jf - x.jf) || ((y.jf - y.jc) - (x.jf - x.jc)) || (y.pg - x.pg) ||
    (h2h[x.id + '>' + y.id] ? -1 : h2h[y.id + '>' + x.id] ? 1 : 0));
}

// ── Geografía ──
export function coordsOf(placeName) { const c = PLACES[placeName]; return c ? { lat: c[0], lng: c[1] } : null; }
export function haversine(a, b) {
  const R = 6371, toR = x => x * Math.PI / 180;
  const dLat = toR(b.lat - a.lat), dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function centroid(pts) {
  const v = pts.filter(Boolean);
  if (!v.length) return null;
  return { lat: v.reduce((s, p) => s + p.lat, 0) / v.length, lng: v.reduce((s, p) => s + p.lng, 0) / v.length };
}
export function nearestPlace(pt) {
  let best = null, bd = Infinity;
  for (const [name, c] of Object.entries(PLACES)) { const d = haversine(pt, { lat: c[0], lng: c[1] }); if (d < bd) { bd = d; best = name; } }
  return best;
}
// Ordena sedes por equidad: minimiza el trayecto del que más lejos vive, luego el total.
export function rankVenues(venues, homes, mid) {
  const h = homes.filter(Boolean);
  return venues.filter(v => isFinite(v.lat) && isFinite(v.lng)).map(v => {
    const d = h.map(p => haversine(p, v));
    return { v, max: Math.max(...d), sum: d.reduce((s, x) => s + x, 0), toMid: mid ? haversine(mid, v) : 0, each: d };
  }).sort((a, b) => (a.max - b.max) || (a.sum - b.sum));
}
// Distancia en línea recta → estimación por carretera (factor de rodeo típico).
export const roadKm = km => Math.round(km * 1.3);
export const driveMin = km => Math.max(5, Math.round(roadKm(km) / 40 * 60));

export function effectiveStatus(config, now = Date.now()) {
  if (!config) return 'setup';
  if (config.status === 'registration' && config.regDeadline && now >= config.regDeadline) return 'closed';
  return config.status || 'setup';
}

// Extrae coordenadas de un enlace de Google Maps (o de "40.31, -3.72"). Devuelve null si no hay.
export function parseLatLng(text) {
  const t = String(text || '');
  const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i, /^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/];
  for (const p of pats) {
    const m = t.match(p);
    if (m) { const lat = +m[1], lng = +m[2]; if (lat > 39.5 && lat < 41.5 && lng > -5 && lng < -2.8) return { lat, lng }; }
  }
  return null;
}
