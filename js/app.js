import { FIREBASE_CONFIG, ADMIN_EMAIL } from './config.js';
import { PLACES, OUTLINE, DEFAULT_VENUES } from './geo.js';
import * as L from './logic.js';
import { createLocalStore } from './store-local.js';

{
// ───────────────────────── utilidades ─────────────────────────
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (typeof u === 'string' && /^https:\/\//i.test(u)) ? u : null;
const fmtDate = ms => new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(ms);
const fmtShort = ms => new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);
const pad2 = n => String(n).padStart(2, '0');
const toLocalInput = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const VIEWS_OK = ['inicio', 'inscritos', 'sorteo', 'liga', 'calendario', 'partidos', 'admin'];

let store, S = null, view = 'inicio', modalId = null, lastRevealed = null, demoOpen = false, booted = false;
let mapQueue = null, accessCode = null, calYear = null, calDay = null, calMine = false;
const originByMatch = {};

function toast(msg, bad = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 3800);
}
async function run(fn, ok) { try { await fn(); if (ok) toast(ok); } catch (e) { console.error(e); toast(e?.message || String(e), true); } }
function armed(el) { // confirmación en dos pulsaciones (los diálogos del navegador no siempre están permitidos)
  if (el.dataset.armed) return true;
  const txt = el.textContent; el.dataset.armed = '1'; el.textContent = '¿Seguro? Pulsa otra vez';
  setTimeout(() => { delete el.dataset.armed; el.textContent = txt; }, 3500);
  return false;
}

// ───────────────────────── datos derivados ─────────────────────────
const byId = () => Object.fromEntries(S.players.map(p => [p.id, p]));
const P = id => byId()[id];
const nick = id => P(id)?.nick || 'Jugador eliminado';
const fullName = p => { if (!p) return ''; const pv = S.priv?.[p.id]; return pv ? [p.nombre, pv.ap1, pv.ap2].filter(Boolean).join(' ') : `${p.nombre}${p.inicial ? ' ' + p.inicial + '.' : ''}`; };
const officePoint = () => { const o = S.config?.office; if (o && isFinite(o.lat)) return o; const c = L.coordsOf('Getafe'); return { label: 'la oficina (Getafe)', muni: 'Getafe', ...c }; };
const status = () => L.effectiveStatus(S.config);
const pairById = id => S.draw?.pairs.find(p => p.id === id);
const pairLabel = id => { const p = pairById(id); return p ? `${nick(p.a)} & ${nick(p.b)}` : '—'; };
const myPair = () => S.me && S.draw ? S.draw.pairs.find(p => p.a === S.me || p.b === S.me) : null;
const sched = () => L.schedule(S.matches, S.config, S.draw);
const fmtDay = ms => new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' }).format(ms);
const fmtDayLong = ms => new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).format(ms);
const windowText = w => w ? `${fmtDay(w.start)} – ${fmtDay(w.end - 1)}${w.estimated ? ' (estimado)' : ''}` : '';
const ROUND_COLORS = ['#1f4fbf', '#d9532b', '#0f8a6a', '#8b5cf6', '#c28a00', '#d6336c', '#0e7490', '#5c6b00'];
const roundColor = r => ROUND_COLORS[(r - 1) % ROUND_COLORS.length];
const lvIcon = (n, cls = 'lvi') => `<img class="${cls}" src="img/nivel-${n}.png" alt="Nivel ${n}" title="Nivel ${n}: ${esc(L.LEVELS[n - 1][1])}" width="96" height="96" loading="lazy">`;
const lvBadge = p => lvIcon(L.lvl(p));
const pairIcons = id => { const pr = pairById(id); return pr ? `${lvBadge(P(pr.a))}${esc(nick(pr.a))} & ${lvBadge(P(pr.b))}${esc(nick(pr.b))}` : '—'; };
const pairStrength = () => Object.fromEntries((S.draw?.pairs || []).map(pr => [pr.id, L.lvl(P(pr.a)) + L.lvl(P(pr.b))]));
const levelSelect = (id, cur, act, pid) => `<select id="${id}" data-act-change="${act}" ${pid ? `data-id="${esc(pid)}"` : ''} style="width:auto;min-height:38px">${L.LEVELS.map(([n, t]) => `<option value="${n}"${n === cur ? ' selected' : ''}>${n} · ${t}</option>`).join('')}</select>`;
const allVenues = () => [...DEFAULT_VENUES, ...(S.venues || [])];
const sideOf = (m, p) => (m.players[0] === p || m.players[1] === p) ? 'A' : (m.players.includes(p) ? 'B' : null);
const initials = s => (s || '?').trim().slice(0, 2).toUpperCase();
const muniShort = m => String(m || '').replace('Madrid · ', 'Madrid (') + (String(m || '').startsWith('Madrid · ') ? ')' : '');

function muniOptions(sel = '') {
  const names = Object.keys(PLACES);
  const cap = names.filter(n => n.startsWith('Madrid · ')).sort((a, b) => a.localeCompare(b, 'es'));
  const rest = names.filter(n => !n.startsWith('Madrid · ')).sort((a, b) => a.localeCompare(b, 'es'));
  const o = n => `<option value="${esc(n)}"${n === sel ? ' selected' : ''}>${esc(n.replace('Madrid · ', ''))}</option>`;
  return `<option value="">Elige tu municipio…</option><optgroup label="Madrid capital (distrito)">${cap.map(o).join('')}</optgroup><optgroup label="Resto de la Comunidad">${rest.map(o).join('')}</optgroup>`;
}

// ───────────────────────── mapa SVG ─────────────────────────
const K = Math.cos(40.42 * Math.PI / 180);
const px = (lat, lng) => [(lng + 4.7) * K * 1000, (41.25 - lat) * 1000];
const OUT_D = 'M' + OUTLINE.map(([lng, lat]) => px(lat, lng).map(v => v.toFixed(1)).join(',')).join('L') + 'Z';
const OUT_BOX = (() => { const xs = [], ys = []; OUTLINE.forEach(([lng, lat]) => { const [x, y] = px(lat, lng); xs.push(x); ys.push(y); }); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; })();

function box(points, pad, ratio) {
  let [x0, y0, x1, y1] = points.length ? [Infinity, Infinity, -Infinity, -Infinity] : OUT_BOX;
  points.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  let w = x1 - x0, h = y1 - y0;
  if (w / h < ratio) { const nw = h * ratio; x0 -= (nw - w) / 2; w = nw; } else { const nh = w / ratio; y0 -= (nh - h) / 2; h = nh; }
  return [x0, y0, w, h];
}
function label(x, y, s, txt, color, halo, anchor = 'start', size = 14, weight = 700) {
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" style="font:${weight} ${size * s}px Barlow,sans-serif;fill:${color};paint-order:stroke;stroke:${halo};stroke-width:${4 * s}px;stroke-linejoin:round">${esc(txt)}</text>`;
}


// Coloca etiquetas evitando solapes: prueba derecha, izquierda, arriba y abajo de cada punto.
function placeLabels(items, s, vb, color, halo, size = 14) {
  const boxes = [], out = [];
  const [bx, by, bw, bh] = vb;
  items.forEach(it => { const r = it.r || 6 * s; boxes.push([it.x - r, it.y - r, it.x + r, it.y + r]); });
  for (const it of items) {
    const fs = size * s, w = it.txt.length * fs * 0.56, h = fs * 1.1, r = (it.r || 6 * s) + 4 * s;
    const cands = [[it.x + r, it.y + fs * 0.35, 'start', it.x + r, it.y - h / 2], [it.x - r, it.y + fs * 0.35, 'end', it.x - r - w, it.y - h / 2],
      [it.x, it.y - r - 2 * s, 'middle', it.x - w / 2, it.y - r - h], [it.x, it.y + r + fs, 'middle', it.x - w / 2, it.y + r]];
    let fallback = null, done = false;
    for (const [tx, ty, an, x0, y0] of cands) {
      const bb = [x0, y0, x0 + w, y0 + h];
      if (bb[0] < bx || bb[2] > bx + bw || bb[1] < by || bb[3] > by + bh) continue;
      const hits = boxes.filter(o => !(bb[2] < o[0] || bb[0] > o[2] || bb[3] < o[1] || bb[1] > o[3])).length;
      if (!fallback || hits < fallback[4]) fallback = [tx, ty, an, bb, hits];
      if (hits) continue;
      boxes.push(bb); out.push(label(tx, ty, s, it.txt, color, halo, an, size)); done = true; break;
    }
    if (!done && it.force && fallback) { boxes.push(fallback[3]); out.push(label(fallback[0], fallback[1], s, it.txt, color, halo, fallback[2], size)); }
  }
  return out.join('');
}

function heroMap() {
  const [x0, y0, w, h] = box([], 40, 1 / 1.02);
  const s = w / 520;
  const counts = {};
  S.players.forEach(p => { if (PLACES[p.municipio]) counts[p.municipio] = (counts[p.municipio] || 0) + 1; });
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const [mx, my] = px(40.4168, -3.7038);
  let out = `<svg viewBox="${x0} ${y0} ${w} ${h}" role="img" aria-label="Mapa de la Comunidad de Madrid con los municipios de los inscritos">
    <path d="${OUT_D}" style="fill:rgba(255,255,255,.07);stroke:#fff;stroke-width:2.5px;stroke-linejoin:round" vector-effect="non-scaling-stroke"/>
    <circle cx="${mx}" cy="${my}" r="${34 * s}" style="fill:none;stroke:rgba(255,255,255,.45);stroke-width:1.5px;stroke-dasharray:4 4" vector-effect="non-scaling-stroke"/>`;
  entries.forEach(([m, c]) => {
    const [x, y] = px(...PLACES[m]);
    out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${((5 + 3 * Math.sqrt(c - 1)) * s).toFixed(1)}" style="fill:#d8f03a;stroke:#0f2a6b;stroke-width:2px" vector-effect="non-scaling-stroke"><title>${esc(m)}: ${c}</title></circle>`;
  });
  out += placeLabels(entries.slice(0, 8).map(([m, c]) => { const [x, y] = px(...PLACES[m]); return { x, y, r: (5 + 3 * Math.sqrt(c - 1)) * s, txt: `${m.replace('Madrid · ', '')}${c > 1 ? ' · ' + c : ''}` }; }), s, [x0, y0, w, h], '#fff', '#1f4fbf', 15);
  if (!entries.length) out += label(mx, my - 46 * s, s, 'Cada inscrito aparecerá aquí', '#dfe7ff', '#1f4fbf', 'middle', 16, 600);
  else out += label(mx, my - 40 * s, s, 'Madrid', 'rgba(255,255,255,.8)', '#1f4fbf', 'middle', 13, 600);
  return out + '</svg>';
}

// Respaldo SVG del mapa del partido (si no cargan las teselas): incluye pueblos de referencia.
function svgMap(d) {
  const pts = [...(d.hideHomes ? [] : d.homes), ...d.venues, ...d.props, d.mid, d.office].filter(Boolean).map(p => px(p.lat, p.lng));
  const [x0, y0, w, h] = box(pts, 45, 1.5);
  const s = w / 430;
  let out = `<svg viewBox="${x0} ${y0} ${w} ${h}" role="img" aria-label="Mapa esquemático del punto de encuentro">
    <rect x="${x0}" y="${y0}" width="${w}" height="${h}" style="fill:var(--soft)"/>
    <path d="${OUT_D}" style="fill:none;stroke:var(--court);stroke-width:2px;opacity:.6" vector-effect="non-scaling-stroke"/>`;
  // pueblos de referencia dentro de la vista
  const ref = Object.entries(PLACES).filter(([n]) => !n.startsWith('Madrid · ')).map(([n, c]) => ({ n, xy: px(c[0], c[1]) }))
    .filter(r => r.xy[0] > x0 && r.xy[0] < x0 + w && r.xy[1] > y0 && r.xy[1] < y0 + h);
  const [cx, cy] = px(40.4168, -3.7038);
  if (cx > x0 && cx < x0 + w && cy > y0 && cy < y0 + h) ref.push({ n: 'Madrid', xy: [cx, cy] });
  ref.forEach(r => out += `<circle cx="${r.xy[0]}" cy="${r.xy[1]}" r="${2.5 * s}" style="fill:var(--muted);opacity:.6"/>`);
  const marks = [], labs = [];
  if (!d.hideHomes) {
    const byPlace = {};
    d.homes.forEach(hm => (byPlace[hm.lat + ',' + hm.lng] ||= []).push(hm));
    Object.values(byPlace).forEach(list => {
      const [x, y] = px(list[0].lat, list[0].lng);
      if (d.mid) { const [c, e] = px(d.mid.lat, d.mid.lng); list.forEach(hm => out += `<line x1="${x}" y1="${y}" x2="${c}" y2="${e}" style="stroke:var(--${hm.color});stroke-width:1.5px;stroke-dasharray:5 4;opacity:.7" vector-effect="non-scaling-stroke"/>`); }
      list.forEach((hm, j) => marks.push(`<circle cx="${x + (j - (list.length - 1) / 2) * 9 * s}" cy="${y}" r="${8 * s}" style="fill:var(--${hm.color});stroke:var(--bg);stroke-width:2.5px" vector-effect="non-scaling-stroke"/>`));
      labs.push({ force: true, x, y, r: (8 + 4.5 * (list.length - 1)) * s, txt: list.map(hm => hm.label.split(' · ')[0]).join(', ') + ' · ' + list[0].label.split(' · ')[1] });
    });
  }
  const placed = [];
  const sq = (p, fill, ink) => {
    let [x, y] = px(p.lat, p.lng); const z = 10 * s;
    while (placed.some(([a, b]) => Math.abs(a - x) < 2.2 * z && Math.abs(b - y) < 2.2 * z)) x += 2.3 * z;
    placed.push([x, y]); labs.push({ x, y, r: z, txt: '' });
    marks.push(`<rect x="${x - z * (p.n.length > 1 ? 1.3 : 1)}" y="${y - z}" width="${2 * z * (p.n.length > 1 ? 1.3 : 1)}" height="${2 * z}" rx="${4 * s}" style="fill:${p.sel ? 'var(--court)' : fill};stroke:#0f2a6b;stroke-width:1.5px" vector-effect="non-scaling-stroke"/><text x="${x}" y="${y + 5 * s}" text-anchor="middle" style="font:800 ${14 * s}px 'Barlow Condensed',Barlow,sans-serif;fill:${p.sel ? '#fff' : ink}">${esc(p.n)}</text>`);
  };
  if (d.office) { const [ox, oy] = px(d.office.lat, d.office.lng); sq({ ...d.office, n: 'T', sel: true }); labs.push({ force: true, x: ox, y: oy, r: 12 * s, txt: d.office.label }); }
  d.props.forEach(v => sq(v, '#8b5cf6', '#fff'));
  d.venues.forEach(v => sq(v, '#d8f03a', '#1b2400'));
  if (d.mid) { const [x, y] = px(d.mid.lat, d.mid.lng); marks.push(`<circle cx="${x}" cy="${y}" r="${13 * s}" style="fill:none;stroke:var(--ink);stroke-width:2px" vector-effect="non-scaling-stroke"/><circle cx="${x}" cy="${y}" r="${4.5 * s}" style="fill:var(--ink)"/>`); labs.push({ x, y, r: 13 * s, txt: '' }); }
  out += marks.join('');
  // primero etiquetas importantes, luego pueblos de referencia donde quepan
  const strong = placeLabels(labs, s, [x0, y0, w, h], 'var(--ink)', 'var(--bg)', 14).replace(/<text[^>]*><\/text>/g, '');
  const used = labs.map(l => ({ x: l.x, y: l.y, r: l.r, txt: '' }));
  const refLabels = placeLabels([...used, ...ref.map(r => ({ x: r.xy[0], y: r.xy[1], r: 3 * s, txt: r.n }))], s, [x0, y0, w, h], 'var(--muted)', 'var(--soft)', 12).replace(/<text[^>]*><\/text>/g, '');
  return out + refLabels + strong + '</svg>';
}

// ───────────────────────── mapa real (Leaflet) ─────────────────────────
let lmap = null, lmapEl = null, lLayer = null, lFitKey = null, tilesBroken = false;
function mountMap(slot, d) {
  const LF = window.L;
  if (!LF || tilesBroken) { slot.innerHTML = svgMap(d); slot.classList.add('svg'); return; }
  if (!lmapEl) { lmapEl = document.createElement('div'); lmapEl.className = 'lmap'; lmapEl.style.cssText = 'position:absolute;top:0;left:0;right:0;bottom:0'; }
  slot.appendChild(lmapEl);
  if (!lmap) {
    lmap = LF.map(lmapEl, { scrollWheelZoom: false, attributionControl: true });
    lmap.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
    const esriAttr = '© Esri, Maxar · © OpenStreetMap';
    const hybrid = LF.layerGroup([
      LF.tileLayer(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: esriAttr }),
      LF.tileLayer(ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 }),
      LF.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 })
    ]);
    const layers = {
      'Satélite con calles': hybrid,
      'Relieve': LF.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, subdomains: 'abc', attribution: 'Mapa © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA) · Datos © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }),
      'Calles': LF.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }),
    };
    let ok = 0, bad = 0;
    const watch = l => l.on('tileload', () => ok++).on('tileerror', () => { bad++; if (bad >= 4 && ok === 0 && !tilesBroken) { tilesBroken = true; if (modalId) renderModal(false); } });
    Object.values(layers).forEach(l => l.eachLayer ? l.eachLayer(watch) : watch(l));
    hybrid.addTo(lmap);
    LF.control.layers(layers, null, { collapsed: false, position: 'topright' }).addTo(lmap);
    lLayer = LF.layerGroup().addTo(lmap);
  }
  lLayer.clearLayers();
  const icon = (cls, txt) => LF.divIcon({ className: '', html: `<div class="mk ${cls}">${esc(txt)}</div>`, iconSize: null });
  const bounds = [];
  if (!d.hideHomes) d.homes.forEach((h, i) => {
    const off = d.homes.slice(0, i).filter(o => o.lat === h.lat && o.lng === h.lng).length;
    const ll = [h.lat, h.lng + off * 0.004];
    LF.circleMarker(ll, { radius: 9, color: '#fff', weight: 3, fillColor: h.color === 'a' ? '#1f4fbf' : '#d9532b', fillOpacity: 1 })
      .bindTooltip(esc(h.label.split(' · ')[0]), { permanent: true, direction: 'auto', offset: [8, 0], className: 'mtip' }).addTo(lLayer);
    if (d.mid) LF.polyline([ll, [d.mid.lat, d.mid.lng]], { color: h.color === 'a' ? '#1f4fbf' : '#d9532b', weight: 2, dashArray: '6 6', opacity: .8 }).addTo(lLayer);
    bounds.push(ll);
  });
  if (d.mid) { LF.marker([d.mid.lat, d.mid.lng], { icon: icon('mid', ''), interactive: false }).addTo(lLayer); bounds.push([d.mid.lat, d.mid.lng]); }
  if (d.office) { LF.marker([d.office.lat, d.office.lng], { icon: icon('off', 'T') }).bindTooltip(esc(d.office.label), { permanent: true, direction: 'right', offset: [14, 0], className: 'mtip' }).addTo(lLayer); bounds.push([d.office.lat, d.office.lng]); }
  d.venues.forEach(v => { LF.marker([v.lat, v.lng], { icon: icon('ven' + (v.sel ? ' sel' : ''), v.n), zIndexOffset: 100 }).bindTooltip(esc(v.n + '. ' + v.name)).addTo(lLayer); bounds.push([v.lat, v.lng]); });
  d.props.forEach(v => { LF.marker([v.lat, v.lng], { icon: icon('prop' + (v.sel ? ' sel' : ''), v.n), zIndexOffset: 200 }).bindTooltip(esc(v.n + '. ' + v.name)).addTo(lLayer); bounds.push([v.lat, v.lng]); });
  lmap.invalidateSize();
  if (lFitKey !== d.key && bounds.length) { lmap.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 }); lFitKey = d.key; }
  setTimeout(() => lmap.invalidateSize(), 60);
}

// ───────────────────────── vistas ─────────────────────────
function countdownCells(deadline) {
  const d = Math.max(0, deadline - Date.now());
  const v = [Math.floor(d / 864e5), Math.floor(d / 36e5) % 24, Math.floor(d / 6e4) % 60, Math.floor(d / 1e3) % 60];
  return ['días', 'horas', 'min', 'seg'].map((u, i) => `<div class="cell"><b data-cd="${i}">${pad2(v[i])}</b><span>${u}</span></div>`).join('');
}

const STATUS_TXT = {
  setup: ['Inscripción aún no abierta', 'El organizador abrirá la inscripción en breve. Vuelve por aquí con este mismo enlace.'],
  registration: ['Inscripción abierta', 'Apúntate con tu nombre, tu mote de pádel y tu municipio. Cuando acabe la cuenta atrás, sortearemos las parejas en directo.'],
  closed: ['Inscripción cerrada', 'Ya estamos todos. El sorteo de parejas se hará en directo: estate atento.'],
  draw: ['Sorteo en directo', 'Las parejas se están revelando ahora mismo. Entra en la pestaña Sorteo para verlo.'],
  league: ['Liga en juego', 'Cada pareja juega contra todas las de su grupo, una jornada cada vez. Sube tus resultados y la clasificación por juegos a favor se actualiza sola.'],
  finished: ['Torneo finalizado', 'Gracias por jugar. Aquí queda la clasificación final.']
};

function vGate() {
  return `<section class="hero" style="min-height:70vh"><div class="wrap" style="grid-template-columns:1fr;max-width:620px">
    <div><div class="kicker"><i></i>Acceso privado</div><h1>Torneo de pádel</h1>
    <p class="lead">Esta web es solo para el equipo. Escribe el código que te ha pasado el organizador.</p>
    <form id="gateForm" class="row" style="align-items:stretch"><input id="gCode" required maxlength="24" autocomplete="off" placeholder="Código del equipo" style="flex:1;min-width:180px;background:#fff;color:#0d1630;border-color:#fff">
    <button class="btn ball" type="submit">Entrar</button></form><div class="err" id="gErr" style="color:#ffd2cc;margin-top:8px"></div>
    <p class="small" style="margin-top:20px"><a href="#" data-act="admin-in" style="color:#dfe7ff">Soy el organizador</a></p></div></div></section>`;
}

function vInicio() {
  const st = status(), cfg = S.config || {}, n = S.players.length;
  const [kick, lead] = STATUS_TXT[st] || STATUS_TXT.setup;
  const munis = new Set(S.players.map(p => p.municipio)).size;
  const showCd = st === 'registration' && cfg.regDeadline;
  let cta = '';
  if (st === 'registration' && !S.me) cta = `<a class="btn ball" href="#apuntarse">Inscribirme</a>`;
  else if (st === 'draw') cta = `<a class="btn ball" href="#sorteo">Ver el sorteo</a>`;
  else if (st === 'league' || st === 'finished') cta = `<a class="btn ball" href="#liga">Clasificación</a>` + (S.me ? ` <a class="btn ghost" href="#partidos">Mis partidos</a>` : '');
  const hero = `<section class="hero"><div class="wrap">
    <div>
      <div class="kicker"><i></i>${esc(kick)}${showCd ? ' · cierra en' : ''}</div>
      <h1>${esc(cfg.title || 'Torneo de pádel')}</h1>
      ${showCd ? `<div class="board" style="margin-top:18px" aria-label="Cuenta atrás">${countdownCells(cfg.regDeadline)}</div>
        <p class="lead" style="margin-top:12px">Cierre: ${esc(fmtDate(cfg.regDeadline))}.</p>` : `<p class="lead">${esc(lead)}</p>`}
      <div class="row">${cta}</div>
      <div class="stats"><div><b class="num">${n}</b><span>inscritos</span></div><div><b class="num">${Math.floor(n / 2)}</b><span>parejas posibles</span></div><div><b class="num">${munis}</b><span>municipios</span></div></div>
    </div>
    <div class="mapbox">${heroMap()}</div>
  </div></section>`;

  let body = '';
  if (S.me) {
    const p = P(S.me), pr = myPair();
    body += `<div class="card"><div class="player"><div class="av">${esc(initials(p.nick))}</div><div><div class="nick">${esc(p.nick)} ${lvBadge(p)}</div><div class="muted small">${esc(fullName(p))} · ${esc(muniShort(p.municipio))}</div></div></div>
      ${status() === 'registration' ? `<label class="row small" style="gap:8px;margin-top:12px">Mi nivel ${levelSelect('myLevel', L.lvl(p), 'my-level')}</label>` : ''}
      <p class="small" style="margin-top:14px">Estás inscrito. ${pr && S.draw.revealed >= S.draw.pairs.length ? `Tu pareja es <b>${esc(nick(pr.a === S.me ? pr.b : pr.a))}</b>.` : 'Tu pareja se decidirá en el sorteo.'}</p>
      ${nextMatchHtml()}
      <div class="row"><button class="btn ghost sm" data-act="forget">Este no soy yo</button>${status() === 'registration' ? '<button class="btn danger sm" data-act="del-me">Borrar mi inscripción</button>' : ''}</div></div>`;
  } else if (st === 'registration') {
    body += regForm();
  } else {
    body += `<div class="card flat"><h3>La inscripción no está abierta</h3><p class="muted">${esc(lead)}</p></div>`;
  }
  if (!S.me && S.players.length) body += recoverForm();
  body += `<div class="card flat"><h3>Cómo funciona</h3><ol class="small" style="margin:0;padding-left:20px">
    <li><b>Inscripción</b> con nombre, mote y municipio. Eliges un PIN para entrar desde otro dispositivo.</li>
    <li><b>Cuenta atrás</b>: cuando llega a cero se cierra la inscripción.</li>
    <li><b>Sorteo en directo</b>: parejas al azar y reparto en grupos.</li>
    <li><b>Liga por jornadas</b>: cada jornada tiene un plazo máximo de ${+(S.config?.roundDays || 20)} días; cuando acaba, se publica cómo va la clasificación y empieza la siguiente. Siempre 3 sets y gana quien suma más juegos; la tabla va por juegos a favor.</li>
    <li><b>Punto de encuentro</b>: para cada partido, sedes equidistantes para los 4 (o cerca del trabajo) y propuestas de los jugadores. Un jugador sube el resultado y la pareja rival lo confirma.</li></ol></div>`;
  return hero + `<section class="band"><div class="wrap grid g2">${body}</div></section>`;
}

function nextMatchHtml() {
  if (!S.me || !S.matches.length) return '';
  const sc = sched();
  const mine = S.matches.filter(m => m.players.includes(S.me) && m.status !== 'confirmed' && !L.isExpired(m, sc)).sort((a, b) => a.round - b.round);
  if (!mine.length) return `<p class="small">No tienes partidos pendientes.</p>`;
  const m = mine[0], s = sideOf(m, S.me), rival = s === 'A' ? m.pb : m.pa, w = L.windowOf(sc, m.round);
  const needs = m.status === 'reported' && m.reportedSide !== s;
  return `<div class="note" style="margin-bottom:14px">${needs ? '<b>Tienes un resultado por confirmar</b> contra' : 'Próximo partido contra'} <b>${esc(pairLabel(rival))}</b>${w ? ` · jornada ${m.round}, ${w.state === 'future' ? 'se juega del ' + esc(windowText(w)) : '<b>plazo hasta el ' + esc(fmtDayLong(w.end - 1)) + '</b>'}` : ''}. <a href="#" data-act="open" data-id="${esc(m.id)}">Ver partido y punto de encuentro</a></div>`;
}

function regForm() {
  return `<form class="card" id="regForm" autocomplete="off"><h2 id="apuntarse">Inscríbete</h2>
    <div class="fr">
      <label class="f"><span>Nombre</span><input id="rNombre" required maxlength="40"></label>
      <label class="f"><span>Primer apellido</span><input id="rAp1" required maxlength="40"></label>
      <label class="f"><span>Segundo apellido</span><input id="rAp2" maxlength="40"></label>
    </div>
    <div class="fr">
      <label class="f"><span>Mote de pádel</span><input id="rNick" required maxlength="24" placeholder="Ej.: La Pared"></label>
      <label class="f"><span>Municipio donde vives</span><select id="rMuni" required>${muniOptions()}</select></label>
    </div>
    <fieldset class="levels"><legend>Tu nivel de pádel <span class="muted small" style="font-weight:500">— sé sincero: sirve para hacer parejas equilibradas</span></legend>
      ${L.LEVELS.map(([n, t, d]) => `<label class="lvopt"><input type="radio" name="rNivel" id="rNivel${n}" value="${n}"><span>${lvIcon(n, 'lvbig')}<strong>Nivel ${n} · ${t}</strong><em>${d}</em></span></label>`).join('')}
    </fieldset>
    <label class="f" style="max-width:260px"><span>PIN de 4 cifras</span><input id="rPin" required inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="••••"></label>
    <p class="tiny muted">Tus <b>apellidos solo los ve el organizador</b>; el resto del equipo verá tu nombre, la inicial y tu mote. Del sitio donde vives solo se guarda el municipio (o distrito), nunca la dirección, y solo para calcular un punto de encuentro justo. El PIN te permite entrar desde otro móvil y confirmar resultados; no lo compartas.</p>
    <div class="err" id="rErr"></div>
    <button class="btn primary" type="submit">Inscribirme</button></form>`;
}
function recoverForm() {
  const opts = S.players.slice().sort((a, b) => a.nick.localeCompare(b.nick, 'es')).map(p => `<option value="${esc(p.id)}">${esc(p.nick)} — ${esc(fullName(p))}</option>`).join('');
  return `<form class="card flat" id="recForm"><h3>¿Ya te inscribiste en otro dispositivo?</h3>
    <div class="fr"><label class="f"><span>Soy</span><select id="kPlayer" required><option value="">Elige tu nombre…</option>${opts}</select></label>
    <label class="f"><span>PIN</span><input id="kPin" required inputmode="numeric" maxlength="6"></label></div>
    <div class="err" id="kErr"></div><button class="btn ghost" type="submit">Vincular este dispositivo</button></form>`;
}

function vInscritos() {
  const list = S.players.slice().sort((a, b) => a.createdAt - b.createdAt);
  if (!list.length) return `<section class="band"><div class="wrap empty"><b>Todavía no hay nadie</b>Comparte el enlace con tu equipo para que se apunten.</div></section>`;
  return `<section class="band"><div class="wrap"><h2>${list.length} inscrito${list.length === 1 ? '' : 's'}</h2>
    <div class="grid g3">${list.map(p => `<div class="card${p.id === S.me ? '' : ' flat'}"><div class="player"><div class="av">${esc(initials(p.nick))}</div><div><div class="nick">${esc(p.nick)} ${lvBadge(p)}${p.id === S.me ? ' <span class="tag ok">Tú</span>' : ''}</div><div class="muted small">${esc(fullName(p))}</div><div class="tiny muted">${esc(muniShort(p.municipio))}</div></div></div></div>`).join('')}</div></div></section>`;
}

function pairCard(pr, i, hidden) {
  if (hidden) return `<div class="pair hidden" data-pair="${i}"><b>?</b></div>`;
  const a = P(pr.a), b = P(pr.b);
  return `<div class="pair" data-pair="${i}"><div class="lbl">Pareja ${i + 1}</div><div class="who">
    <div>${lvIcon(L.lvl(a), 'lvp')}<span data-n>${esc(a?.nick || '—')}</span><small>${esc(fullName(a))}</small></div>
    <div>${lvIcon(L.lvl(b), 'lvp')}<span data-n>${esc(b?.nick || '—')}</span><small>${esc(fullName(b))}</small></div></div>
    <div class="psum">Nivel de la pareja <b>${L.lvl(a) + L.lvl(b)}</b></div></div>`;
}

function vSorteo() {
  const st = status(), d = S.draw;
  if (!d) {
    let adm = '';
    if (S.isAdmin) adm = `<div class="card" style="max-width:620px;margin:20px auto 0;text-align:left"><h3>Hacer el sorteo</h3>
      <p class="small">Se formarán ${Math.floor(S.players.length / 2)} parejas <b>equilibradas por nivel</b>: el más fuerte con el más flojo, el segundo con el penúltimo…, y al azar entre jugadores del mismo nivel${S.players.length % 2 ? '. Como sois impares, 1 persona de nivel intermedio quedará de reserva' : ''}.</p>
      <p class="small">Niveles inscritos: ${L.LEVELS.map(([n]) => [n, S.players.filter(p => L.lvl(p) === n).length]).filter(x => x[1]).map(([n, c]) => `<b>${c}</b>×N${n}`).join(' · ')}. Puedes corregir niveles en Organizador → Inscritos antes de sortear.</p><p class="small"> ${st === 'registration' ? '<b>La inscripción sigue abierta: al sortear se cerrará.</b>' : ''}</p>
      <button class="btn primary" data-act="draw-make" ${S.players.length < 4 ? 'disabled' : ''}>Sortear parejas</button>${S.players.length < 4 ? '<p class="tiny muted" style="margin-top:8px">Hacen falta al menos 4 inscritos.</p>' : ''}</div>`;
    return `<section class="band"><div class="wrap empty"><b>Aún no hay sorteo</b>${st === 'registration' ? 'Se hará en directo cuando termine la cuenta atrás.' : 'El organizador lo lanzará en directo.'}${adm}</div></section>`;
  }
  const total = d.pairs.length, rev = Math.min(d.revealed || 0, total);
  let html = `<section class="band stage"><div class="wrap">
    <div class="row" style="justify-content:space-between;margin-bottom:14px"><h2 style="margin:0">Parejas</h2><span class="tag ${rev === total ? 'ok' : 'warn'}">${rev} de ${total} reveladas</span></div>
    <div class="grid g3">${d.pairs.map((pr, i) => pairCard(pr, i, i >= rev)).join('')}</div>
    ${rev === total && d.bench?.length ? `<p class="note" style="margin-top:16px">${d.bench.map(id => `<b>${esc(nick(id))}</b>`).join(', ')} queda de reserva (somos impares). Entrará si alguien se cae.</p>` : ''}`;
  if (d.groupsRevealed) {
    html += `<h2 style="margin-top:34px">${d.groups.length === 1 ? 'Liga única' : 'Grupos'}</h2><div class="grid g3">${d.groups.map(g => `<div class="group"><h3>${d.groups.length === 1 ? 'Todos contra todos' : 'Grupo ' + esc(g.name)}</h3><ol>${g.pairIds.map(id => `<li>${pairIcons(id)}</li>`).join('')}</ol></div>`).join('')}</div>
      <p style="margin-top:16px"><a class="btn primary" href="#liga">Ver calendario y clasificación</a></p>`;
  }
  html += '</div></section>';
  if (S.isAdmin && !d.groupsRevealed) {
    const maxG = Math.max(1, Math.floor(total / 2));
    const gOpts = Array.from({ length: maxG }, (_, i) => i + 1).map(g => `<option value="${g}"${g === d.groups.length ? ' selected' : ''}>${g === 1 ? 'Liga única' : g + ' grupos'}</option>`).join('');
    html += `<div class="adminbar"><div class="wrap row">
      ${rev < total ? `<button class="btn ball" data-act="draw-next">Revelar siguiente pareja</button><button class="btn ghost" style="color:#fff;border-color:rgba(255,255,255,.5)" data-act="draw-all">Revelar todas</button>`
        : `<label class="row small" style="gap:8px">Formato <select id="gCount" style="width:auto;min-height:40px" data-act-change="draw-groups">${gOpts}</select></label><button class="btn ball" data-act="draw-publish">Revelar grupos y crear partidos</button>`}
      ${rev === 0 ? `<button class="btn ghost" style="color:#fff;border-color:rgba(255,255,255,.5)" data-act="draw-redo">Repetir sorteo</button>` : ''}
      <button class="btn ghost" style="color:#fff;border-color:rgba(255,255,255,.5);margin-left:auto" data-act="fullscreen">Pantalla completa</button></div></div>`;
  }
  return html;
}

function matchRow(m, sc = sched()) {
  const r = L.parseSets(m.sets), done = m.status === 'confirmed' && r.ok, exp = L.isExpired(m, sc), w = L.windowOf(sc, m.round);
  const tag = exp ? '<span class="tag bad">No jugado · 0 juegos</span>' : ({ pending: '<span class="tag">Por jugar</span>', reported: '<span class="tag warn">Pendiente de confirmar</span>', confirmed: '<span class="tag ok">Confirmado</span>', disputed: '<span class="tag bad">En disputa</span>' }[m.status] || '');
  const mine = S.me && m.players.includes(S.me);
  const plan = m.plan ? `<span>${esc(m.plan.venueName || 'Sede por decidir')}${m.plan.when ? ' · ' + esc(fmtShort(new Date(m.plan.when).getTime())) : ''}</span>` : '';
  const dl = !done && !exp && w ? `<span>${w.state === 'future' ? 'Se juega del ' + esc(windowText(w)) : 'Plazo: hasta el ' + esc(fmtDay(w.end - 1))}</span>` : '';
  return `<button class="match" data-act="open" data-id="${esc(m.id)}">
    <span class="side ${done && r.winner === 'A' ? 'win' : ''}">${esc(pairLabel(m.pa))}</span>
    <span class="mid">${done ? `${r.ga} – ${r.gb}<small>${esc(L.setsText(m.sets))}</small>` : m.sets?.length ? esc(L.setsText(m.sets)) : 'vs'}</span>
    <span class="side r ${done && r.winner === 'B' ? 'win' : ''}">${esc(pairLabel(m.pb))}</span>
    <span class="meta">${tag}${mine ? '<span class="tag ok">Juegas tú</span>' : ''}${dl}${plan}</span></button>`;
}

function ladder(g, upto, sc) {
  const rows = L.standings(g, S.matches, sc, upto), max = Math.max(1, ...rows.map(r => r.jf)), mp = myPair()?.id;
  return `<ol class="ladder">${rows.map((r, i) => `<li class="${i === 0 && r.jf ? 'first' : ''}${r.id === mp ? ' me' : ''}"><span class="pos">${i + 1}</span><span class="who">${esc(pairLabel(r.id))}</span><span class="bar"><i style="width:${(r.jf / max * 100).toFixed(1)}%"></i></span><b class="num">${r.jf}</b></li>`).join('')}</ol>`;
}

function vLiga() {
  if (!S.draw?.groupsRevealed || !S.matches.length) return `<section class="band"><div class="wrap empty"><b>La liga empieza tras el sorteo</b>Aquí verás la clasificación y el calendario de cada grupo.</div></section>`;
  const sc = sched(), cur = sc.find(w => w.state === 'current'), lastDone = [...sc].reverse().find(w => w.done);
  const played = S.matches.filter(m => m.status === 'confirmed').length;
  const mp = myPair()?.id, multi = S.draw.groups.length > 1;
  let html = `<section class="band"><div class="wrap">`;
  html += `<div class="card" style="margin-bottom:18px;border-color:var(--court)"><div class="row" style="justify-content:space-between">
      <h3 style="margin:0">${cur ? `Jornada ${cur.round} en juego` : lastDone && lastDone.round === sc[sc.length - 1].round ? 'Liga terminada' : 'Próxima jornada'}</h3>
      <span class="tag">${played} de ${S.matches.length} partidos jugados</span></div>
      ${cur ? `<p style="margin:8px 0 0">Plazo para jugarla: <b>${esc(fmtDayLong(cur.start))}</b> a <b>${esc(fmtDayLong(cur.end - 1))}</b> (máx. ${+(S.config?.roundDays || 20)} días). Si un partido no se juega en plazo, cuenta 0 juegos para las dos parejas.</p>` : ''}
      <p class="small" style="margin:8px 0 0"><a href="#calendario">Ver calendario completo</a></p></div>`;
  if (lastDone) {
    html += `<div class="card" style="margin-bottom:18px"><h2>Así va la liga tras la jornada ${lastDone.round}</h2>
      <div class="grid g2">${S.draw.groups.map(g => `<div>${multi ? `<h4 style="margin:0 0 6px">Grupo ${esc(g.name)}</h4>` : ''}${ladder(g, lastDone.round, sc)}</div>`).join('')}</div></div>`;
  }
  html += `<div class="row" style="justify-content:space-between;margin:8px 0"><h2 style="margin:0">Clasificación</h2></div>
    <p class="small muted">Se juegan siempre 3 sets y gana el partido quien suma más juegos. La tabla se ordena por <b>juegos a favor</b>; si hay empate, por diferencia de juegos, partidos ganados y enfrentamiento directo. Solo cuentan resultados confirmados.</p>`;
  for (const g of S.draw.groups) {
    const rows = L.standings(g, S.matches, sc);
    const ms = S.matches.filter(m => m.group === g.name).sort((a, b) => a.round - b.round || a.id.localeCompare(b.id));
    const rounds = [...new Set(ms.map(m => m.round))];
    html += `<div class="card" style="margin-top:18px"><h3>${multi ? 'Grupo ' + esc(g.name) : 'Liga única'}</h3>
      <div class="scroll"><table><thead><tr><th class="n">#</th><th>Pareja</th><th class="n">PJ</th><th class="n">PG</th><th class="n hide-s">PP</th><th class="n hide-s">NJ</th><th class="n hide-s">JC</th><th class="n hide-s">Dif.</th><th class="n">Juegos a favor</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr class="${i === 0 && r.jf ? 'lead' : ''}"><td class="n">${i + 1}</td><td style="${r.id === mp ? 'font-weight:700' : ''}">${esc(pairLabel(r.id))}</td><td class="n">${r.pj}</td><td class="n">${r.pg}</td><td class="n hide-s">${r.pp}</td><td class="n hide-s">${r.nj}</td><td class="n hide-s">${r.jc}</td><td class="n hide-s">${r.jf - r.jc > 0 ? '+' : ''}${r.jf - r.jc}</td><td class="n pts">${r.jf}</td></tr>`).join('')}
      </tbody></table></div><p class="tiny muted">PJ jugados · PG ganados · PP perdidos · NJ no jugados en plazo · JC juegos en contra.</p>
      ${rounds.map(rd => { const w = L.windowOf(sc, rd); return `<h4 style="margin:18px 0 8px">Jornada ${rd} <span class="tiny muted" style="font-weight:500">· ${esc(windowText(w))}</span></h4><div class="grid" style="gap:8px">${ms.filter(m => m.round === rd).map(m => matchRow(m, sc)).join('')}</div>`; }).join('')}</div>`;
  }
  return html + '</div></section>';
}

// Calendario anual: ventanas de cada jornada y partidos con fecha acordada.
function vCalendario() {
  if (!S.draw?.groupsRevealed || !S.matches.length) return `<section class="band"><div class="wrap empty"><b>Aún no hay calendario</b>Aparecerá en cuanto se publiquen los grupos.</div></section>`;
  const sc = sched();
  const base = new Date(sc[0]?.start || Date.now()), off = calYear || 0;   // calYear = desplazamiento en meses
  const m0 = new Date(base.getFullYear(), base.getMonth() + off, 1);
  const span = `${new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(m0)} – ${new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(new Date(m0.getFullYear(), m0.getMonth() + 11, 1))}`;
  const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const list = S.matches.filter(m => !calMine || (S.me && m.players.includes(S.me)));
  const byDay = {};
  list.forEach(m => { if (m.plan?.when) { const d = new Date(m.plan.when); (byDay[dayKey(d)] ||= []).push(m); } });
  const roundAt = t => sc.find(w => t >= w.start && t < w.end);
  const today = dayKey(new Date());
  const months = Array.from({ length: 12 }, (_, i) => {
    const first = new Date(m0.getFullYear(), m0.getMonth() + i, 1), year = first.getFullYear(), mo = first.getMonth();
    const nd = new Date(year, mo + 1, 0).getDate(), lead = (first.getDay() + 6) % 7;
    let cells = '<span class="dow">L</span><span class="dow">M</span><span class="dow">X</span><span class="dow">J</span><span class="dow">V</span><span class="dow">S</span><span class="dow">D</span>' + '<span></span>'.repeat(lead);
    for (let d = 1; d <= nd; d++) {
      const date = new Date(year, mo, d), k = dayKey(date), w = roundAt(date.getTime() + 12 * 36e5), ms = byDay[k] || [];
      const mineHere = ms.some(m => S.me && m.players.includes(S.me));
      cells += `<button class="day${k === today ? ' today' : ''}${calDay === k ? ' sel' : ''}${ms.length ? ' has' : ''}${mineHere ? ' mine' : ''}" data-act="cal-day" data-k="${k}" style="${w ? `--rc:${roundColor(w.round)}` : ''}" ${w ? `data-r="${w.round}"` : ''} aria-label="${esc(fmtDayLong(date))}${w ? ', jornada ' + w.round : ''}${ms.length ? ', ' + ms.length + ' partido(s)' : ''}">${d}</button>`;
    }
    return `<div class="month"><h4>${esc(new Intl.DateTimeFormat('es-ES', { month: 'long' }).format(first))} <span class="muted" style="font-weight:600">${year}</span></h4><div class="mgrid">${cells}</div></div>`;
  }).join('');
  let detail = '';
  if (calDay) {
    const [y, mo, d] = calDay.split('-').map(Number), date = new Date(y, mo, d), w = roundAt(date.getTime() + 12 * 36e5);
    const ms = byDay[calDay] || [];
    detail = `<div class="card" style="margin-top:18px"><h3>${esc(fmtDayLong(date).replace(/^./, c => c.toUpperCase()))}</h3>
      <p class="small muted">${w ? `Dentro de la jornada ${w.round} (${esc(windowText(w))}).` : 'Fuera de las jornadas del torneo.'}</p>
      ${ms.length ? `<div class="grid" style="gap:8px">${ms.map(m => matchRow(m, sc)).join('')}</div>` : '<p class="muted">Ningún partido con fecha acordada este día.</p>'}</div>`;
  }
  const undated = list.filter(m => !m.plan?.when && m.status !== 'confirmed' && !L.isExpired(m, sc)).sort((a, b) => a.round - b.round);
  return `<section class="band"><div class="wrap">
    <div class="row" style="justify-content:space-between;margin-bottom:12px"><div><h2 style="margin:0">Calendario del torneo</h2><p class="small muted" style="margin:4px 0 0">12 meses: ${esc(span)}</p></div>
      <div class="row"><div class="seg"><button class="${calMine ? '' : 'on'}" data-act="cal-mine" data-v="0">Todos</button><button class="${calMine ? 'on' : ''}" data-act="cal-mine" data-v="1" ${S.me ? '' : 'disabled'}>Solo los míos</button></div>
      <button class="btn sm ghost" data-act="cal-year" data-d="-6" aria-label="Seis meses antes">‹ Antes</button><button class="btn sm ghost" data-act="cal-year" data-d="6" aria-label="Seis meses después">Después ›</button></div></div>
    <div class="row small" style="gap:14px;margin-bottom:14px">${sc.map(w => `<span class="legend"><i style="background:${roundColor(w.round)}"></i>Jornada ${w.round}: ${esc(windowText(w))}${w.state === 'current' ? ' · <b>en juego</b>' : w.state === 'past' ? ' · cerrada' : ''}</span>`).join('')}<span class="legend"><i class="dot"></i>Partido con fecha</span></div>
    <div class="cal">${months}</div>
    ${detail}
    ${undated.length ? `<div class="card flat" style="margin-top:18px"><h3>Pendientes de poner fecha (${undated.length})</h3><p class="small muted">Abrid el partido y guardad día y hora en «Plan» para que aparezcan en el calendario.</p><div class="grid" style="gap:8px">${undated.map(m => matchRow(m, sc)).join('')}</div></div>` : ''}
  </div></section>`;
}

function vPartidos() {
  if (!S.me) return `<section class="band"><div class="wrap"><div class="empty"><b>¿Quién eres?</b>Inscríbete o vincula este dispositivo para ver tus partidos.</div><div class="grid g2">${status() === 'registration' ? regForm() : ''}${S.players.length ? recoverForm() : ''}</div></div></section>`;
  const pr = myPair();
  const mine = S.matches.filter(m => m.players.includes(S.me)).sort((a, b) => a.round - b.round);
  if (!mine.length) return `<section class="band"><div class="wrap empty"><b>Aún no tienes partidos</b>${pr && S.draw.revealed >= S.draw.pairs.length ? `Tu pareja: <b>${esc(pairLabel(pr.id))}</b>. Los partidos aparecerán al revelar los grupos.` : 'Aparecerán aquí después del sorteo.'}</div></section>`;
  const todo = mine.filter(m => m.status === 'reported' && m.reportedSide !== sideOf(m, S.me));
  return `<section class="band"><div class="wrap"><h2>Mis partidos</h2><p class="muted">Pareja: <b>${esc(pairLabel(pr?.id))}</b>. Pulsa un partido para ver el punto de encuentro, proponer sede y subir el resultado.</p>
    ${todo.length ? `<p class="note"><b>${todo.length} resultado${todo.length > 1 ? 's' : ''} por confirmar.</b> Revísalo y confírmalo para que cuente en la clasificación.</p>` : ''}
    <div class="grid" style="gap:10px">${mine.map(m => matchRow(m)).join('')}</div></div></section>`;
}

function vAdmin() {
  if (!S.isAdmin) {
    return `<section class="band"><div class="wrap" style="max-width:640px"><div class="card"><h2>Acceso del organizador</h2>
      <p class="muted">Solo el organizador puede abrir la inscripción, lanzar el sorteo y corregir resultados.</p>
      ${store.mode === 'firebase' ? `<button class="btn primary" data-act="admin-in">Entrar con Google</button>` : `<button class="btn primary" data-act="admin-in">Entrar como organizador (demo)</button>`}
      ${S.user?.email && !S.isAdmin && store.mode === 'firebase' ? `<p class="tiny muted" style="margin-top:10px">Sesión actual: ${esc(S.user.email)} (no es la cuenta de organizador).</p>` : ''}</div></div></section>`;
  }
  const st = status(), cfg = S.config || {};
  const link = location.href.split('#')[0];
  let stateBox = '';
  if (st === 'setup') stateBox = `<p>La inscripción está cerrada al público. Ábrela cuando hayas compartido el enlace.</p><button class="btn primary" data-act="open-reg">Abrir inscripción</button>`;
  else if (st === 'registration') stateBox = `<p>Inscripción <b>abierta</b>${cfg.regDeadline ? ` hasta el ${esc(fmtDate(cfg.regDeadline))}` : ' sin fecha de cierre'}.</p>
      <div class="fr"><label class="f"><span>Cierre de la inscripción</span><input type="datetime-local" id="aDeadline" value="${cfg.regDeadline ? toLocalInput(cfg.regDeadline) : ''}"></label></div>
      <div class="row"><button class="btn primary" data-act="set-deadline">${cfg.regDeadline ? 'Cambiar cierre' : 'Iniciar cuenta atrás'}</button>
      ${cfg.regDeadline ? '<button class="btn ghost" data-act="clear-deadline">Quitar cuenta atrás</button>' : ''}
      <button class="btn danger" data-act="close-now">Cerrar ya</button></div>`;
  else if (st === 'closed') stateBox = `<p>Inscripción <b>cerrada</b> con ${S.players.length} jugadores. Toca sortear.</p><div class="row"><a class="btn primary" href="#sorteo">Ir al sorteo en directo</a><button class="btn ghost" data-act="reopen">Reabrir inscripción</button></div>`;
  else if (st === 'draw') stateBox = `<p>Sorteo en curso.</p><a class="btn primary" href="#sorteo">Ir al sorteo</a>`;
  else if (st === 'league') stateBox = `<p>Liga en juego: ${S.matches.filter(m => m.status === 'confirmed').length} de ${S.matches.length} partidos confirmados.</p><button class="btn ghost" data-act="finish">Dar el torneo por finalizado</button>`;
  else stateBox = `<p>Torneo finalizado.</p><button class="btn ghost" data-act="unfinish">Reabrir la liga</button>`;

  const attention = S.matches.filter(m => m.status === 'disputed' || m.status === 'reported');
  const pl = S.players.slice().sort((a, b) => a.createdAt - b.createdAt);
  const custom = S.venues || [];
  return `<section class="band"><div class="wrap grid g2">
    <div class="card"><h2>Estado del torneo</h2>${stateBox}</div>
    <form class="card" id="cfgForm"><h2>Ajustes</h2>
      <label class="f"><span>Nombre del torneo</span><input id="aTitle" maxlength="60" value="${esc(cfg.title || '')}" placeholder="Torneo de pádel"></label>
      <div class="fr"><label class="f"><span>Días máximos por jornada</span><input id="aDays" type="number" min="3" max="60" value="${esc(cfg.roundDays ?? 20)}"></label>
      <label class="f"><span>Inicio de la jornada 1</span><input id="aStart" type="datetime-local" value="${cfg.leagueStart ? toLocalInput(cfg.leagueStart) : ''}"></label></div>
      <p class="tiny muted" style="margin-top:-6px">El inicio se fija solo al publicar los grupos; cámbialo aquí si queréis empezar otro día.</p>
      <h3 style="margin-top:8px">Salida del trabajo</h3>
      <p class="tiny muted">Punto desde el que se calculan las sedes cuando se juega al salir de la oficina.</p>
      <div class="fr"><label class="f"><span>Nombre</span><input id="aOffLabel" maxlength="40" value="${esc(cfg.office?.label || 'la oficina (Getafe)')}"></label>
      <label class="f"><span>Municipio</span><select id="aOffMuni">${muniOptions(cfg.office?.muni || 'Getafe')}</select></label></div>
      <label class="f"><span>Enlace de Google Maps de la oficina (opcional, para ubicarla exacta)</span><input id="aOffUrl" maxlength="300" value="${esc(cfg.office?.url || '')}"></label>
      <button class="btn primary" type="submit">Guardar ajustes</button></form>
    <div class="card"><h2>Acceso privado</h2>
      <p class="small">Sin este código nadie ve nada: ni inscritos, ni partidos. Pásalo por un canal distinto al del enlace (en persona o por el chat del equipo). Si se filtra, cámbialo: quien ya entró sigue dentro y los nuevos necesitarán el código nuevo.</p>
      ${accessCode === null ? '<p class="muted small">Cargando código…</p>' : `<div class="fr"><label class="f"><span>Código del equipo</span><input id="aCode" maxlength="24" value="${esc(accessCode)}" placeholder="Sin código: nadie puede entrar"></label></div>
      <div class="row"><button class="btn primary" data-act="save-code">Guardar código</button><button class="btn ghost" data-act="gen-code">Generar uno</button></div>
      ${accessCode ? '' : '<p class="note small" style="margin-top:12px"><b>Aún no hay código.</b> Créalo antes de compartir el enlace.</p>'}`}
      <h3 style="margin-top:20px">Enlace</h3>
      <input readonly value="${esc(link)}" id="aLink"><div class="row" style="margin-top:10px"><button class="btn ghost" data-act="copy-link">Copiar enlace</button></div>
      ${store.mode === 'demo' ? '<p class="note small" style="margin-top:12px">Estás en <b>modo demo</b>: los datos solo existen en este navegador. Conecta Firebase (ver LEEME) para que el enlace funcione para todos.</p>' : ''}</div>
    <div class="card"><h2>Resultados a revisar</h2>${attention.length ? `<div class="grid" style="gap:8px">${attention.map(m => matchRow(m)).join('')}</div>` : '<p class="muted">Nada pendiente.</p>'}</div>
  </div><div class="wrap" style="margin-top:16px">
    <div class="card"><h2>Inscritos (${pl.length})</h2>${pl.length ? `<table class="stack"><thead><tr><th>Mote</th><th>Nombre completo (solo tú)</th><th>Municipio</th><th>Nivel</th><th>PIN</th><th></th></tr></thead><tbody>
      ${pl.map(p => `<tr><td><b>${esc(p.nick)}</b></td><td>${esc(fullName(p))}</td><td>${esc(muniShort(p.municipio))}</td><td>${S.draw ? lvBadge(p) : levelSelect('aLvl-' + p.id, L.lvl(p), 'adm-level', p.id)}</td><td><button class="btn sm ghost" data-act="show-pin" data-id="${esc(p.id)}">Ver</button></td><td><button class="btn sm danger" data-act="del-player" data-id="${esc(p.id)}" ${S.draw ? 'disabled title="Ya hay sorteo"' : ''}>Eliminar</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nadie todavía.</p>'}</div>
    <div class="grid g2" style="margin-top:16px">
      <form class="card" id="venueForm"><h2>Añadir sede</h2><p class="small muted">Hay ${DEFAULT_VENUES.length} clubes precargados. Añade aquí polideportivos o clubes que conozcáis.</p>
        <label class="f"><span>Nombre</span><input id="vName" required maxlength="60"></label>
        <div class="fr"><label class="f"><span>Municipio</span><select id="vMuni" required>${muniOptions()}</select></label><label class="f"><span>Dirección</span><input id="vAddr" maxlength="80"></label></div>
        <div class="fr"><label class="f"><span>Web de reserva (https://…)</span><input id="vUrl" type="url" maxlength="200"></label><label class="f"><span>Teléfono</span><input id="vPhone" maxlength="20"></label></div>
        <button class="btn primary" type="submit">Añadir sede</button>
        ${custom.length ? `<div style="margin-top:14px">${custom.map(v => `<div class="row" style="justify-content:space-between;border-top:1px solid var(--line);padding:8px 0"><span><b>${esc(v.name)}</b> <span class="muted small">${esc(muniShort(v.muni))}</span></span><button type="button" class="btn sm danger" data-act="del-venue" data-id="${esc(v.id)}">Quitar</button></div>`).join('')}</div>` : ''}</form>
      <div class="card"><h2>Zona delicada</h2><p class="small">Anula el sorteo y borra todos los partidos y resultados. Los inscritos se mantienen.</p>
        <button class="btn danger" data-act="reset-draw" ${S.draw ? '' : 'disabled'}>Anular sorteo</button>
        <p class="small" style="margin-top:20px">Sesión de organizador: ${esc(S.user?.email || '')}</p><button class="btn ghost sm" data-act="admin-out">Cerrar sesión</button></div>
    </div></div></section>`;
}

// ───────────────────────── detalle de partido (modal) ─────────────────────────
function setsInputs(prefix, m, sets = []) {
  return `<div class="sets">${[0, 1, 2].map(i => `<div class="set"><b>Set ${i + 1}</b>
    <input id="${prefix}${i}a" inputmode="numeric" maxlength="2" aria-label="Set ${i + 1}, ${esc(pairLabel(m.pa))}" value="${sets[i] ? esc(sets[i][0]) : ''}">
    <input id="${prefix}${i}b" inputmode="numeric" maxlength="2" aria-label="Set ${i + 1}, ${esc(pairLabel(m.pb))}" value="${sets[i] ? esc(sets[i][1]) : ''}"></div>`).join('')}</div>
    <p class="tiny muted" style="margin:6px 0 0">Columna izquierda: ${esc(pairLabel(m.pa))}. Derecha: ${esc(pairLabel(m.pb))}.</p>`;
}
const readSets = prefix => [0, 1, 2].map(i => [$(`#${prefix}${i}a`)?.value.trim(), $(`#${prefix}${i}b`)?.value.trim()]).filter(s => s[0] !== '' || s[1] !== '');

function modalHtml(m) {
  const s = sideOf(m, S.me), r = L.parseSets(m.sets);
  const sideBox = (pid, side) => { const pr = pairById(pid); return `<div class="card flat"><div class="tiny" style="font-weight:700;color:var(--${side === 'A' ? 'a' : 'b'})">Pareja ${side === 'A' ? 'local' : 'visitante'}</div>
    ${[pr.a, pr.b].map(id => { const p = P(id); return `<div class="player" style="margin-top:10px"><div class="av" style="background:var(--${side === 'A' ? 'a' : 'b'})">${esc(initials(p?.nick))}</div><div><div class="nick">${esc(p?.nick || '—')} ${p ? lvBadge(p) : ''}${id === S.me ? ' <span class="tag ok">Tú</span>' : ''}</div><div class="tiny muted">${esc(fullName(p))} · ${esc(muniShort(p?.municipio))}</div></div></div>`; }).join('')}</div>`; };

  // Resultado
  const sc = sched(), w = L.windowOf(sc, m.round), exp = L.isExpired(m, sc);
  const tot = L.gamesTotal(m.sets);
  let res = w ? `<p class="small" style="margin:0 0 10px">${w.state === 'future' ? `Esta jornada se juega del <b>${esc(windowText(w))}</b>.` : exp ? `<b>Plazo vencido</b> el ${esc(fmtDayLong(w.end - 1))}.` : m.status === 'confirmed' ? `Jornada ${m.round} · ${esc(windowText(w))}.` : `Plazo para jugarlo: hasta el <b>${esc(fmtDayLong(w.end - 1))}</b>.`}</p>` : '';
  const score = m.sets?.length ? `<div class="row" style="align-items:baseline;gap:14px"><div class="num" style="font-size:44px;font-weight:800;line-height:1">${tot[0]} – ${tot[1]}</div><div class="muted">juegos · sets ${esc(L.setsText(m.sets))}</div></div>` : '';
  if (m.status === 'confirmed') res += `${score}<p class="small muted" style="margin-top:6px">Resultado confirmado${r.ok ? ` · gana <b>${esc(pairLabel(r.winner === 'A' ? m.pa : m.pb))}</b> por juegos` : ''}.</p>`;
  else if (exp) res += `${score}<p class="note small">No se confirmó a tiempo: cuenta como <b>no jugado, 0 juegos para las dos parejas</b>. Si fue un error, el organizador puede fijar el resultado.</p>`;
  else if (m.status === 'reported') {
    res += `${score}<p class="small" style="margin-top:6px">Subido por <b>${esc(nick(m.reportedBy))}</b>. Falta que lo confirme la pareja rival.</p>`;
    if (s && s !== m.reportedSide) res += `<div class="row"><button class="btn primary" data-act="accept" data-id="${esc(m.id)}">Confirmar resultado</button><button class="btn danger" data-act="reject" data-id="${esc(m.id)}">No es correcto</button></div>`;
    else if (s) res += `<details style="margin-top:8px"><summary class="small">Corregir lo que subí</summary><form id="repForm" style="margin-top:10px">${setsInputs('rs', m, m.sets)}<div class="err" id="repErr"></div><button class="btn primary" type="submit">Volver a enviar</button></form></details>`;
  } else {
    if (m.status === 'disputed') res += `${score}<p class="note small"><b>Resultado en disputa.</b> Habladlo entre vosotros y subid el correcto, o pedid al organizador que lo fije.</p>`;
    if (s && w?.state !== 'future') res += `<form id="repForm">${setsInputs('rs', m, m.status === 'disputed' ? m.sets : [])}<p class="tiny muted" style="margin:6px 0 0">Siempre 3 sets. Gana quien sume más juegos; si empatáis a juegos, jugad un juego extra y sumadlo al tercer set.</p><div class="err" id="repErr"></div><button class="btn primary" type="submit">Subir resultado</button></form>`;
    else if (m.status === 'pending') res += '<p class="muted">Aún sin jugar.</p>';
  }
  if (S.isAdmin) res += `<details style="margin-top:14px"><summary class="small"><b>Organizador:</b> fijar o reiniciar resultado</summary><form id="admResForm" style="margin-top:10px">${setsInputs('as', m, m.sets)}<div class="err" id="admErr"></div>
    <div class="row"><button class="btn primary" type="submit">Guardar como confirmado</button><button type="button" class="btn ghost" data-act="adm-reset-match" data-id="${esc(m.id)}">Dejar por jugar</button></div></form></details>`;

  // Punto de encuentro
  const homes = m.players.map(id => L.coordsOf(P(id)?.municipio));
  const office = officePoint();
  const mode = originByMatch[m.id] || 'casa';
  const fromWork = mode === 'trabajo' && office;
  const mid = L.centroid(homes);
  const origin = fromWork ? office : mid;
  const ranked = origin ? (fromWork ? L.rankVenues(allVenues(), [office], office) : L.rankVenues(allVenues(), homes, mid)) : [];
  const top = ranked.slice(0, 6);
  const near = origin ? L.nearestPlace(origin) : null;
  const canPlan = !!s || S.isAdmin;
  const plan = m.plan || {};
  const props = Object.entries(m.proposals || {}).filter(([pid]) => P(pid)).sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
  const myProp = s ? (m.proposals || {})[S.me] : null;
  const gm = origin ? `https://www.google.com/maps/search/${encodeURIComponent('pistas de pádel')}/@${origin.lat.toFixed(5)},${origin.lng.toFixed(5)},13z` : '#';
  const gp = origin ? `https://www.google.com/maps/search/${encodeURIComponent('polideportivo')}/@${origin.lat.toFixed(5)},${origin.lng.toFixed(5)},13z` : '#';
  const distLine = (lat, lng) => {
    if (fromWork) { const km = L.haversine(office, { lat, lng }); return `A <b>~${L.roadKm(km)} km</b> (≈${L.driveMin(km)} min) de ${esc(office.label)}`; }
    const each = m.players.map((id, i) => ({ id, km: homes[i] ? L.haversine(homes[i], { lat, lng }) : 0 })).sort((a, b) => b.km - a.km);
    return `Trayecto más largo <span class="dist"><b>~${L.roadKm(each[0].km)} km</b> (≈${L.driveMin(each[0].km)} min, ${esc(nick(each[0].id))})</span>`;
  };
  const venueHtml = (rv, k) => {
    const v = rv.v, url = safeUrl(v.url);
    const q = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([v.name, v.addr, String(v.muni).replace('Madrid · ', 'Madrid ')].filter(Boolean).join(', '))}`;
    return `<div class="venue"><div class="k${v.id === plan.venueId ? ' sel' : ''}">${k + 1}</div><div>
      <h4>${esc(v.name)}${v.id === plan.venueId ? ' <span class="tag ok">En el plan</span>' : ''}</h4>
      <div class="small muted">${esc(v.addr || '')}${v.addr ? ' · ' : ''}${esc(muniShort(v.muni))}${v.info ? ' · ' + esc(v.info) : ''}</div>
      <div class="small" style="margin:4px 0 6px">${distLine(v.lat, v.lng)}</div>
      <div class="row small">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Ver disponibilidad y reservar</a>` : `<a href="${esc(q)}" target="_blank" rel="noopener">Buscar web y horarios</a>`}
        <a href="https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}" target="_blank" rel="noopener">Cómo llegar</a>
        ${v.phone ? `<a href="tel:${esc(String(v.phone).replace(/\s/g, ''))}">${esc(v.phone)}</a>` : ''}
        ${canPlan ? `<button class="btn sm ghost" data-act="pick-venue" data-id="${esc(m.id)}" data-v="${esc(v.id)}">Elegir para el plan</button>` : ''}</div></div></div>`;
  };
  const propHtml = ([pid, pr], k) => {
    const url = safeUrl(pr.url), sel = plan.venueId === 'prop:' + pid;
    return `<div class="venue"><div class="k prop${sel ? ' sel' : ''}">P${k + 1}</div><div>
      <h4>${esc(pr.name)}${sel ? ' <span class="tag ok">En el plan</span>' : ''}</h4>
      <div class="small muted">Propuesto por <b>${esc(nick(pid))}</b> · ${esc(muniShort(pr.muni))}${pr.exact ? '' : ' (ubicación aproximada)'}</div>
      ${pr.note ? `<div class="small" style="margin-top:4px">${esc(pr.note)}</div>` : ''}
      <div class="small" style="margin:4px 0 6px">${distLine(pr.lat, pr.lng)}</div>
      <div class="row small">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Abrir enlace</a>` : ''}
        <a href="https://www.google.com/maps/dir/?api=1&destination=${pr.lat},${pr.lng}" target="_blank" rel="noopener">Cómo llegar</a>
        ${canPlan ? `<button class="btn sm ghost" data-act="pick-prop" data-id="${esc(m.id)}" data-pid="${esc(pid)}">Elegir para el plan</button>` : ''}
        ${pid === S.me ? `<button class="btn sm danger" data-act="del-prop" data-id="${esc(m.id)}">Retirar</button>` : ''}</div></div></div>`;
  };
  const propForm = s ? `<details class="card flat" style="margin-top:14px" ${myProp ? '' : ''}><summary style="cursor:pointer;font-weight:700">${myProp ? 'Editar mi propuesta' : 'Proponer otro sitio (opcional)'}</summary>
      <form id="propForm" style="margin-top:12px">
        <p class="small muted">Por ejemplo, unas pistas cerca del trabajo en Getafe. Si pegas un enlace de Google Maps, se ubicará exacto en el mapa.</p>
        <div class="fr"><label class="f"><span>Sitio</span><input id="qName" required maxlength="60" value="${esc(myProp?.name || '')}" placeholder="Polideportivo…"></label>
        <label class="f"><span>Municipio</span><select id="qMuni">${muniOptions(myProp?.muni || office?.muni || 'Getafe')}</select></label></div>
        <label class="f"><span>Enlace de Google Maps o web (opcional)</span><input id="qUrl" maxlength="300" value="${esc(myProp?.url || '')}" placeholder="https://maps.app.goo.gl/… o https://www.google.com/maps/…"></label>
        <label class="f"><span>Nota (opcional)</span><input id="qNote" maxlength="140" value="${esc(myProp?.note || '')}" placeholder="Sale a 8 € por cabeza, se reserva llamando…"></label>
        <div class="err" id="qErr"></div><button class="btn primary sm" type="submit">${myProp ? 'Guardar cambios' : 'Proponer'}</button></form></details>` : '';
  const toggle = office ? `<div class="seg" role="group" aria-label="Calcular desde">
      <button class="${fromWork ? '' : 'on'}" data-act="origin" data-id="${esc(m.id)}" data-o="casa">Desde casa (punto medio)</button>
      <button class="${fromWork ? 'on' : ''}" data-act="origin" data-id="${esc(m.id)}" data-o="trabajo">Salida del trabajo</button></div>` : '';
  const legend = fromWork ? `Cuadrado azul: ${esc(office.label)}. Amarillos: sedes numeradas. Morados: propuestas de los jugadores.`
    : 'Círculos: municipio de cada jugador (azul local, naranja visitante). Diana: punto medio. Amarillos: sedes. Morados: propuestas.';
  const meet = !origin ? '<p class="muted">Faltan municipios para calcular el punto de encuentro.</p>' : `
    ${toggle}
    <div class="grid g2" style="align-items:start;margin-top:12px">
      <div><div class="mapbox mm" id="mapSlot"></div>
        <p class="tiny muted" style="margin-top:6px">${legend}</p></div>
      <div><p>${fromWork ? `Sedes ordenadas por cercanía a <b>${esc(office.label)}</b>, para ir directos al salir.` : `El punto medio entre los cuatro cae cerca de <b>${esc(muniShort(near))}</b>. Las sedes están ordenadas para que <b>quien vive más lejos conduzca lo mínimo</b>.`}</p>
        <div class="row small"><a class="btn sm ghost" href="${esc(gm)}" target="_blank" rel="noopener">Más pistas cerca (Google Maps)</a><a class="btn sm ghost" href="${esc(gp)}" target="_blank" rel="noopener">Polideportivos cerca</a></div>
        ${plan.venueName || plan.when ? `<div class="note" style="margin-top:14px"><b>Plan:</b> ${esc(plan.venueName || 'sitio por decidir')}${plan.when ? ' · ' + esc(fmtDate(new Date(plan.when).getTime())) : ''}${plan.note ? `<br><span class="small">${esc(plan.note)}</span>` : ''}${plan.by ? `<br><span class="tiny muted">Último cambio: ${esc(nick(plan.by))}</span>` : ''}</div>` : ''}
        ${canPlan ? `<form id="planForm" style="margin-top:14px"><div class="fr"><label class="f"><span>Día y hora</span><input type="datetime-local" id="pWhen" value="${esc(plan.when || '')}"></label></div>
          <label class="f"><span>Nota (pista reservada, quién paga…)</span><input id="pNote" maxlength="140" value="${esc(plan.note || '')}"></label>
          <button class="btn primary sm" type="submit">Guardar plan</button></form>` : ''}
      </div></div>
    ${props.length ? `<h4 style="margin:20px 0 0">Propuestas de los jugadores</h4><div>${props.map(propHtml).join('')}</div>` : ''}
    ${propForm}
    <h4 style="margin:20px 0 0">${fromWork ? 'Sedes cerca del trabajo' : 'Sedes recomendadas'}</h4>
    <div>${top.map(venueHtml).join('')}</div>
    <p class="tiny muted" style="margin-top:10px">Distancias estimadas en coche desde el centro de cada municipio o distrito. La disponibilidad en tiempo real se consulta en la página de reserva de cada club.</p>`;
  mapQueue = origin ? {
    key: m.id + '|' + mode,
    homes: m.players.map((id, i) => homes[i] && { ...homes[i], color: i < 2 ? 'a' : 'b', label: `${nick(id)} · ${String(P(id)?.municipio || '').replace('Madrid · ', '')}` }).filter(Boolean),
    hideHomes: fromWork, mid: fromWork ? null : mid, office: fromWork ? office : null,
    venues: top.map((r, k) => ({ lat: r.v.lat, lng: r.v.lng, n: String(k + 1), sel: r.v.id === plan.venueId, name: r.v.name })),
    props: props.map(([pid, pr], k) => ({ lat: pr.lat, lng: pr.lng, n: 'P' + (k + 1), sel: plan.venueId === 'prop:' + pid, name: pr.name }))
  } : null;

  const g = S.draw.groups.length === 1 ? 'Liga única' : 'Grupo ' + m.group;
  return `<button class="btn sm ghost x" data-act="close" aria-label="Cerrar">Cerrar</button>
    <div class="tiny muted" style="font-weight:700">${esc(g)} · Jornada ${m.round}</div>
    <h2 style="margin-top:6px">${esc(pairLabel(m.pa))} <span class="muted">vs</span> ${esc(pairLabel(m.pb))}</h2>
    <div class="grid g2">${sideBox(m.pa, 'A')}${sideBox(m.pb, 'B')}</div>
    <h3 style="margin-top:22px">Resultado</h3>${res}
    <h3 style="margin-top:26px">Punto de encuentro</h3>${meet}`;
}

function openModal(id) { modalId = id; renderModal(true); }
function closeModal() { modalId = null; lFitKey = null; $('#modal').hidden = true; document.body.style.overflow = ''; }
function renderModal(first) {
  const m = S.matches.find(x => x.id === modalId);
  if (!m) return closeModal();
  const sh = $('#sheet'), keep = first ? null : snapInputs(sh);
  mapQueue = null;
  $('#modal').hidden = false;
  sh.innerHTML = modalHtml(m);
  if (keep) restoreInputs(sh, keep);
  const slot = sh.querySelector('#mapSlot');
  if (slot && mapQueue) mountMap(slot, mapQueue);
  $('#modal').hidden = false; document.body.style.overflow = 'hidden';
  if (first) sh.querySelector('[data-act=close]')?.focus();
}

// ───────────────────────── demo ─────────────────────────
const SAMPLE = [
  ['Lucía', 'Martín', 'Gómez', 'La Pared', 'Getafe', 3], ['Javier', 'Ruiz', 'Ortega', 'Bandeja', 'Leganés', 4], ['Marta', 'Sánchez', 'Pérez', 'Smash', 'Madrid · Carabanchel', 5],
  ['Diego', 'Fernández', 'López', 'El Muro', 'Alcorcón', 2], ['Elena', 'Navarro', 'Díaz', 'Víbora', 'Fuenlabrada', 5], ['Pablo', 'Moreno', 'Castillo', 'Chiquita', 'Móstoles', 1],
  ['Sara', 'Jiménez', 'Romero', 'Globo', 'Parla', 2], ['Álvaro', 'Torres', 'Molina', 'Rulo', 'Pinto', 3], ['Carmen', 'Ruiz', 'Vega', 'Remate', 'Madrid · Usera', 4],
  ['Sergio', 'Gil', 'Herrera', 'Por 3', 'Valdemoro', 3], ['Nuria', 'Blanco', 'Serrano', 'Contrapared', 'Rivas-Vaciamadrid', 1], ['Iván', 'Castro', 'Medina', 'Dejada', 'Madrid · Latina', 2]
];
function renderDemo() {
  const el = $('#demo');
  if (store.mode !== 'demo') { el.innerHTML = ''; return; }
  const opts = S.players.map(p => `<option value="${esc(p.id)}"${p.id === S.me ? ' selected' : ''}>${esc(p.nick)}</option>`).join('');
  el.innerHTML = `<details class="demo"${demoOpen ? ' open' : ''} id="demoBox"><summary>Modo demo · ${S.isAdmin ? 'organizador' : 'jugador'}${S.me ? ' · ' + esc(nick(S.me)) : ''}</summary>
    <p class="tiny muted" style="margin:8px 0 0">Datos de prueba guardados solo en este navegador. Simula ser otra persona para probar resultados y confirmaciones.</p>
    <div class="row"><label class="row" style="gap:6px;flex:1">Ver como <select id="demoAs" data-act-change="demo-as"><option value="">(sin ficha)</option>${opts}</select></label></div>
    <div class="row"><label class="row" style="gap:6px"><input type="checkbox" id="demoAdm" data-act-change="demo-adm" style="width:20px;min-height:20px"${S.isAdmin ? ' checked' : ''}> Soy organizador</label></div>
    <div class="row"><button class="btn sm ghost" data-act="demo-seed">+12 jugadores de prueba</button><button class="btn sm danger" data-act="demo-wipe">Borrar todo</button></div></details>`;
  $('#demoBox').addEventListener('toggle', e => (demoOpen = e.target.open));
}

// ───────────────────────── render ─────────────────────────
function snapInputs(root) {
  const vals = {}; root.querySelectorAll('input[id],select[id],textarea[id]').forEach(e => (vals[e.id] = e.type === 'checkbox' || e.type === 'radio' ? { c: e.checked } : e.value));
  const a = document.activeElement; return { vals, focus: a && root.contains(a) ? a.id : null };
}
function restoreInputs(root, k) {
  for (const [id, v] of Object.entries(k.vals)) {
    const e = root.querySelector('#' + CSS.escape(id));
    if (!e || e.readOnly || e.type === 'checkbox' || e.dataset.actChange) continue;
    if (e.type === 'radio') { e.checked = !!v?.c; continue; }
    if (e.tagName === 'SELECT' && ![...e.options].some(o => o.value === v)) continue;
    e.value = v;
  }
  if (k.focus) root.querySelector('#' + CSS.escape(k.focus))?.focus();
}

function renderTabs() {
  const st = status();
  const tabs = [['inicio', 'Inicio'], ['inscritos', `Inscritos<span class="badge">${S.players.length}</span>`]];
  if (S.draw || S.isAdmin || ['closed', 'draw'].includes(st)) tabs.push(['sorteo', 'Sorteo']);
  if (S.draw?.groupsRevealed) tabs.push(['liga', 'Liga'], ['calendario', 'Calendario']);
  if (S.me && S.matches.length) tabs.push(['partidos', 'Mis partidos']);
  if (S.isAdmin) tabs.push(['admin', 'Organizador']);
  $('#tabs').innerHTML = tabs.map(([k, t]) => `<a href="#${k}"${k === view ? ' aria-current="page"' : ''}>${t}</a>`).join('');
}

function render() {
  if (!S) return;
  const v = $('#view'), keep = snapInputs(v);
  const title = S.config?.title || 'Torneo de pádel';
  $('#brandName').textContent = title; document.title = title;
  if (S.authError || S.loading || S.gated) {
    $('#tabs').innerHTML = ''; closeModal();
    v.innerHTML = S.authError ? `<section class="band"><div class="wrap empty"><b>No se puede conectar</b>Firebase no permite entrar sin cuenta (${esc(S.authError)}). Organizador: activa el proveedor «Anónimo» en Authentication → Método de inicio de sesión.</div></section>`
      : S.loading ? '<section class="band"><div class="wrap empty"><b>Conectando…</b></div></section>' : vGate();
    restoreInputs(v, keep); renderDemo();
    $('#footMode').textContent = store.mode === 'demo' ? 'Modo demo (datos locales)' : 'Acceso privado';
    return;
  }
  renderTabs();
  if (view === 'admin' && S.isAdmin && accessCode === null) store.getAccessCode().then(c => { accessCode = c || ''; render(); }).catch(() => { accessCode = ''; render(); });
  v.innerHTML = ({ inicio: vInicio, inscritos: vInscritos, sorteo: vSorteo, liga: vLiga, calendario: vCalendario, partidos: vPartidos, admin: vAdmin }[view] || vInicio)();
  restoreInputs(v, keep);
  // animación de revelado
  const rev = S.draw ? Math.min(S.draw.revealed || 0, S.draw.pairs.length) : null;
  if (view === 'sorteo' && rev != null && lastRevealed != null && rev > lastRevealed) for (let i = lastRevealed; i < rev; i++) spin(i);
  lastRevealed = rev;
  if (modalId) renderModal(false);
  renderDemo();
  $('#footMode').textContent = store.mode === 'demo' ? 'Modo demo (datos locales)' : 'Datos en vivo';
}

function spin(i) {
  const card = document.querySelector(`.pair[data-pair="${i}"]`); if (!card) return;
  const slots = card.querySelectorAll('[data-n]'); const finals = [...slots].map(s => s.innerHTML);
  const pool = S.players.map(p => p.nick); if (!pool.length) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  card.classList.add('spin'); const t0 = performance.now();
  const step = () => {
    if (performance.now() - t0 > 1400) { slots.forEach((s, k) => (s.innerHTML = finals[k])); card.classList.remove('spin'); card.classList.add('land'); return; }
    slots.forEach(s => (s.textContent = pool[Math.floor(Math.random() * pool.length)])); setTimeout(step, 70);
  };
  step();
}

function route() {
  const h = location.hash.slice(1);
  if (h === 'apuntarse') { view = 'inicio'; render(); document.getElementById('apuntarse')?.scrollIntoView(); return; }
  view = VIEWS_OK.includes(h) ? h : 'inicio';
  render(); scrollTo(0, 0);
}

function tick() {
  if (!S) return;
  const cfg = S.config;
  if (cfg?.status === 'registration' && cfg.regDeadline) {
    const d = Math.max(0, cfg.regDeadline - Date.now());
    const v = [Math.floor(d / 864e5), Math.floor(d / 36e5) % 24, Math.floor(d / 6e4) % 60, Math.floor(d / 1e3) % 60];
    document.querySelectorAll('[data-cd]').forEach(e => (e.textContent = pad2(v[+e.dataset.cd])));
    if (d === 0 && !tick.closed) { tick.closed = true; render(); }
    if (d > 0) tick.closed = false;
  }
}

// ───────────────────────── acciones ─────────────────────────
const ACT = {
  open: el => openModal(el.dataset.id),
  close: () => closeModal(),
  forget: () => run(() => store.forgetMe(), 'Dispositivo desvinculado.'),
  'admin-in': () => run(async () => { accessCode = null; await store.adminSignIn(); }),
  'admin-out': () => run(async () => { accessCode = null; await store.adminSignOut(); }, 'Sesión cerrada.'),
  'open-reg': () => run(() => store.setConfig({ status: 'registration', regDeadline: null }), 'Inscripción abierta.'),
  'set-deadline': () => run(async () => {
    const v = $('#aDeadline').value; if (!v) throw new Error('Elige fecha y hora de cierre.');
    const ms = new Date(v).getTime(); if (ms <= Date.now()) throw new Error('La fecha de cierre debe ser futura.');
    await store.setConfig({ status: 'registration', regDeadline: ms });
  }, 'Cuenta atrás en marcha.'),
  'clear-deadline': () => run(() => store.setConfig({ regDeadline: null }), 'Cuenta atrás quitada.'),
  'close-now': el => armed(el) && run(() => store.setConfig({ status: 'closed', regDeadline: Date.now() }), 'Inscripción cerrada.'),
  reopen: () => run(() => store.setConfig({ status: 'registration', regDeadline: null }), 'Inscripción reabierta.'),
  finish: el => armed(el) && run(() => store.setConfig({ status: 'finished' })),
  unfinish: () => run(() => store.setConfig({ status: 'league' })),
  'copy-link': () => run(async () => { await navigator.clipboard.writeText($('#aLink').value); }, 'Enlace copiado.'),
  'show-pin': el => run(async () => { el.textContent = await store.getPin(el.dataset.id); el.disabled = true; }),
  'del-player': el => armed(el) && run(() => store.deletePlayer(el.dataset.id), 'Jugador eliminado.'),
  'del-venue': el => armed(el) && run(() => store.deleteVenue(el.dataset.id)),
  'reset-draw': el => armed(el) && run(async () => { closeModal(); await store.resetDraw(); await store.setConfig({ status: 'closed' }); lastRevealed = null; }, 'Sorteo anulado.'),

  'draw-make': () => run(makeDraw),
  'draw-redo': el => armed(el) && run(makeDraw, 'Sorteo repetido.'),
  'draw-next': () => run(() => store.patchDraw({ revealed: Math.min(S.draw.pairs.length, (S.draw.revealed || 0) + 1) })),
  'draw-all': () => run(() => store.patchDraw({ revealed: S.draw.pairs.length })),
  'draw-groups': el => run(() => store.patchDraw({ groups: L.makeGroups(S.draw.pairs.map(p => p.id), +el.value, pairStrength()) })),
  'my-level': el => run(() => store.setLevel(S.me, +el.value), 'Nivel actualizado.'),
  'adm-level': el => run(() => store.setLevel(el.dataset.id, +el.value), 'Nivel corregido.'),
  'draw-publish': el => armed(el) && run(async () => {
    await store.createMatches(L.buildMatches(S.draw));
    await store.patchDraw({ groupsRevealed: true, publishedAt: Date.now() });
    await store.setConfig({ status: 'league', leagueStart: Date.now() });
  }, '¡Grupos publicados y partidos creados!'),
  fullscreen: () => { const no = () => toast('Pantalla completa no disponible aquí.', true); try { const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); p?.catch?.(no); } catch { no(); } },

  accept: el => run(() => store.answerResult(el.dataset.id, true), 'Resultado confirmado.'),
  reject: el => armed(el) && run(() => store.answerResult(el.dataset.id, false), 'Marcado como en disputa.'),
  'pick-venue': el => run(async () => {
    const m = S.matches.find(x => x.id === el.dataset.id), v = allVenues().find(x => x.id === el.dataset.v);
    await store.setPlan(m.id, { ...(m.plan || {}), venueId: v.id, venueName: v.name, by: S.me || null });
  }, 'Añadido al plan.'),
  'adm-reset-match': el => armed(el) && run(() => store.adminSetMatch(el.dataset.id, { status: 'pending', sets: [], reportedBy: null, reportedSide: null, confirmedBy: null }), 'Partido reiniciado.'),

  'demo-seed': () => run(async () => {
    if (status() === 'setup') await store.setConfig({ status: 'registration', regDeadline: null });
    const used = new Set(S.players.map(p => p.nick.toLowerCase()));
    await store.demoSeed(SAMPLE.filter(s => !used.has(s[3].toLowerCase())).map(([nombre, ap1, ap2, nick, municipio, nivel]) => ({ nombre, ap1, ap2, nick, municipio, nivel })));
  }, 'Jugadores de prueba añadidos (PIN 1234).'),
  'demo-wipe': el => armed(el) && run(async () => { closeModal(); lastRevealed = null; accessCode = null; await store.demoWipe(); }, 'Demo reiniciada.'),
  'demo-as': el => run(() => store.demoActAs(el.value)),
  'demo-adm': el => run(() => el.checked ? store.adminSignIn() : store.adminSignOut()),
  'del-me': el => armed(el) && run(() => store.deleteMe(), 'Inscripción borrada.'),
  'save-code': () => run(async () => {
    const c = $('#aCode').value.trim();
    if (c.length < 6) throw new Error('Usa al menos 6 caracteres para que no se pueda adivinar.');
    await store.setAccessCode(c); accessCode = c; render();
  }, 'Código guardado.'),
  'gen-code': () => { const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', a = new Uint32Array(8); crypto.getRandomValues(a); $('#aCode').value = [...a].map(x => abc[x % abc.length]).join(''); toast('Pulsa «Guardar código» para activarlo.'); },
  'cal-day': el => { calDay = calDay === el.dataset.k ? null : el.dataset.k; render(); },
  'cal-year': el => { calYear = (calYear || 0) + +el.dataset.d; calDay = null; render(); },
  'cal-mine': el => { calMine = el.dataset.v === '1'; render(); },
  origin: el => { originByMatch[el.dataset.id] = el.dataset.o; renderModal(false); },
  'pick-prop': el => run(async () => {
    const m = S.matches.find(x => x.id === el.dataset.id), pr = (m.proposals || {})[el.dataset.pid];
    await store.setPlan(m.id, { ...(m.plan || {}), venueId: 'prop:' + el.dataset.pid, venueName: pr.name, by: S.me || null });
  }, 'Añadido al plan.'),
  'del-prop': el => armed(el) && run(() => store.setProposal(el.dataset.id, null), 'Propuesta retirada.')
};

async function makeDraw() {
  const ids = S.players.map(p => p.id);
  if (ids.length < 4) throw new Error('Hacen falta al menos 4 inscritos.');
  const { pairs, bench } = L.drawPairs(S.players.map(p => ({ id: p.id, nivel: L.lvl(p) })));
  const strength = Object.fromEntries(pairs.map(pr => [pr.id, L.lvl(P(pr.a)) + L.lvl(P(pr.b))]));
  const groups = L.makeGroups(pairs.map(p => p.id), L.suggestGroups(pairs.length), strength);
  lastRevealed = 0;
  if (status() === 'registration') await store.setConfig({ status: 'closed', regDeadline: Date.now() });
  await store.saveDraw({ pairs, bench, groups, revealed: 0, groupsRevealed: false, createdAt: Date.now() });
  await store.setConfig({ status: 'draw' });
}

const FORMS = {
  regForm: () => run(async () => {
    const g = id => $(id).value.trim(), err = $('#rErr');
    const d = { nombre: g('#rNombre'), ap1: g('#rAp1'), ap2: g('#rAp2'), nick: g('#rNick'), municipio: $('#rMuni').value, pin: g('#rPin'), nivel: +(document.querySelector('input[name=rNivel]:checked')?.value || 0) };
    err.textContent = '';
    if (!d.nombre || !d.ap1 || !d.nick) return (err.textContent = 'Rellena nombre, primer apellido y mote.');
    if (!PLACES[d.municipio]) return (err.textContent = 'Elige tu municipio de la lista.');
    if (!d.nivel) return (err.textContent = 'Elige tu nivel de pádel.');
    if (!/^\d{4}$/.test(d.pin)) return (err.textContent = 'El PIN debe tener 4 cifras.');
    if (S.players.some(p => p.nick.toLowerCase() === d.nick.toLowerCase())) return (err.textContent = 'Ese mote ya está cogido. Elige otro.');
    await store.register(d);
    toast(`¡Dentro, ${d.nick}!`);
  }),
  recForm: () => run(async () => {
    const id = $('#kPlayer').value, pin = $('#kPin').value.trim();
    if (!id || !pin) return ($('#kErr').textContent = 'Elige tu nombre y escribe tu PIN.');
    try { await store.recover(id, pin); toast('Dispositivo vinculado.'); } catch (e) { $('#kErr').textContent = e.message; }
  }),
  cfgForm: () => run(async () => {
    const muni = $('#aOffMuni').value || 'Getafe', url = $('#aOffUrl').value.trim();
    const exact = L.parseLatLng(url), c = exact || L.coordsOf(muni);
    if (url && !exact) toast('No he podido leer coordenadas de ese enlace; uso el centro del municipio. Prueba con el enlace largo de Google Maps (el que contiene @40.3…,-3.7…).', true);
    const st0 = $('#aStart').value ? new Date($('#aStart').value).getTime() : (S.config?.leagueStart ?? null);
    await store.setConfig({ title: $('#aTitle').value.trim() || 'Torneo de pádel', roundDays: Math.min(60, Math.max(3, Math.round(+$('#aDays').value) || 20)), leagueStart: st0,
      office: { label: $('#aOffLabel').value.trim() || 'la oficina', muni, url: url || null, lat: c.lat, lng: c.lng, exact: !!exact } });
    toast('Ajustes guardados.');
  }),
  gateForm: () => run(async () => {
    try { await store.joinTeam($('#gCode').value); toast('¡Bienvenido!'); } catch (e) { $('#gErr').textContent = e.message; }
  }),
  propForm: () => run(async () => {
    const name = $('#qName').value.trim(), muni = $('#qMuni').value, url = $('#qUrl').value.trim(), note = $('#qNote').value.trim();
    if (!name) return ($('#qErr').textContent = 'Pon el nombre del sitio.');
    if (url && !/^https:\/\//i.test(url)) return ($('#qErr').textContent = 'El enlace debe empezar por https://');
    const exact = L.parseLatLng(url), c = exact || L.coordsOf(muni);
    if (!c) return ($('#qErr').textContent = 'Elige el municipio.');
    await store.setProposal(modalId, { name, muni, url: url || null, note: note || null, lat: c.lat, lng: c.lng, exact: !!exact });
    toast(exact ? 'Propuesta añadida.' : 'Propuesta añadida (ubicada en el centro del municipio; pega el enlace largo de Google Maps para ubicarla exacta).');
  }),
  venueForm: () => run(async () => {
    const muni = $('#vMuni').value, c = L.coordsOf(muni), url = $('#vUrl').value.trim();
    if (!c) throw new Error('Elige el municipio de la sede.');
    if (url && !safeUrl(url)) throw new Error('La web debe empezar por https://');
    await store.addVenue({ name: $('#vName').value.trim(), muni, addr: $('#vAddr').value.trim(), lat: c.lat, lng: c.lng, url: url || null, phone: $('#vPhone').value.trim() || null, info: 'Añadida por el organizador' });
    $('#venueForm').reset();
  }, 'Sede añadida.'),
  repForm: () => run(async () => {
    try { await store.reportResult(modalId, readSets('rs')); toast('Resultado enviado. Falta que lo confirme la pareja rival.'); }
    catch (e) { $('#repErr').textContent = e.message; }
  }),
  admResForm: () => run(async () => {
    const r = L.parseSets(readSets('as'));
    if (!r.ok) return ($('#admErr').textContent = r.error);
    await store.adminSetMatch(modalId, { sets: r.sets, status: 'confirmed', confirmedBy: 'admin', confirmedAt: Date.now() });
    toast('Resultado fijado.');
  }),
  planForm: () => run(async () => {
    const m = S.matches.find(x => x.id === modalId);
    await store.setPlan(modalId, { ...(m.plan || {}), when: $('#pWhen').value || null, note: $('#pNote').value.trim() || null, by: S.me || m.plan?.by || null });
  }, 'Plan guardado.')
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el && ACT[el.dataset.act]) { e.preventDefault(); ACT[el.dataset.act](el); return; }
  if (e.target.id === 'modal') closeModal();
});
document.addEventListener('change', e => { const el = e.target.closest('[data-act-change]'); if (el && ACT[el.dataset.actChange]) ACT[el.dataset.actChange](el); });
document.addEventListener('submit', e => { const f = e.target; if (FORMS[f.id]) { e.preventDefault(); FORMS[f.id](); } });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && modalId) closeModal();
  if (view === 'sorteo' && S?.isAdmin && S.draw && !modalId && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) && (e.key === ' ' || e.key === 'ArrowRight') && (S.draw.revealed || 0) < S.draw.pairs.length) { e.preventDefault(); ACT['draw-next'](); }
});

// ───────────────────────── arranque ─────────────────────────
(async () => {
  const forceDemo = /[?&]demo\b/.test(location.search);   // ?demo → probar con datos locales sin tocar Firebase
  const useFb = !forceDemo && FIREBASE_CONFIG && FIREBASE_CONFIG.projectId;
  try { store = useFb ? await (await import('./store-firebase.js')).createFirebaseStore(FIREBASE_CONFIG, ADMIN_EMAIL) : createLocalStore(); }
  catch (e) { console.error(e); store = createLocalStore(); setTimeout(() => toast('No se pudo conectar con Firebase: funcionando en modo demo.', true), 500); }
  view = VIEWS_OK.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'inicio';
  store.onChange(s => { S = (s.me && !s.players.some(p => p.id === s.me)) ? { ...s, me: null } : s; render(); });
  addEventListener('hashchange', route);
  setInterval(tick, 1000);
  booted = true;
})();
}
