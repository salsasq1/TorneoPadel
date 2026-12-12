// MODO DEMO: misma interfaz que el modo Firebase, pero guarda todo en este navegador.
// Varias pestañas abiertas se sincronizan entre sí (útil para simular jugadores).
import { uid, parseSets } from './logic.js';

const KEY = 'padel-torneo-demo-v2';
const ME_KEY = 'padel-torneo-demo-me-v2';
const empty = () => ({ config: null, players: [], priv: {}, pins: {}, draw: null, matches: [], venues: [], accessCode: '' });
const mem = {};
function load() { try { return JSON.parse(localStorage.getItem(KEY)) || empty(); } catch { return mem.db || empty(); } }
function loadMe() { try { return JSON.parse(sessionStorage.getItem(ME_KEY)) || { playerId: null, isAdmin: true, member: false }; } catch { return mem.me || { playerId: null, isAdmin: true, member: false }; } }

export function createLocalStore() {
  let db = load();
  let me = loadMe();
  const subs = new Set();
  const emit = () => { const s = api.state; subs.forEach(f => f(s)); };
  const save = () => { mem.db = db; try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { } emit(); };
  const saveMe = () => { mem.me = me; try { sessionStorage.setItem(ME_KEY, JSON.stringify(me)); } catch { } emit(); };
  try { addEventListener('storage', e => { if (e.key === KEY) { db = load(); emit(); } }); } catch { }

  const fail = msg => { throw new Error(msg); };
  const match = id => db.matches.find(m => m.id === id) || fail('Partido no encontrado.');
  const sideOf = (m, p) => (m.players[0] === p || m.players[1] === p) ? 'A' : (m.players.includes(p) ? 'B' : null);
  const regOpen = () => db.config?.status === 'registration' && (!db.config.regDeadline || Date.now() < db.config.regDeadline);

  const api = {
    mode: 'demo',
    ready: Promise.resolve(),
    get state() {
      const gated = !me.isAdmin && !!db.accessCode && !me.member;
      const hide = gated ? { config: null, players: [], draw: null, matches: [], venues: [] } : {};
      return { config: db.config, players: db.players, draw: db.draw, matches: db.matches, venues: db.venues, ...hide,
        priv: me.isAdmin ? db.priv : {},
        me: me.playerId && db.players.some(p => p.id === me.playerId) ? me.playerId : null,
        isAdmin: !!me.isAdmin, member: !!me.member, gated, loading: false, user: { email: me.isAdmin ? 'organizador (demo)' : null } };
    },
    onChange(f) { subs.add(f); f(api.state); return () => subs.delete(f); },

    async joinTeam(code) { if (!db.accessCode || String(code).trim() !== db.accessCode) fail('Código incorrecto.'); me.member = true; saveMe(); },
    async getAccessCode() { return db.accessCode || ''; },
    async setAccessCode(code) { db.accessCode = code; save(); },

    async register(d) {
      const id = uid('pl');
      db.players.push({ id, nombre: d.nombre, inicial: (d.ap1 || '').slice(0, 1).toUpperCase(), nick: d.nick, municipio: d.municipio, nivel: +d.nivel || 3, createdAt: Date.now() });
      db.priv[id] = { ap1: d.ap1, ap2: d.ap2 || '' };
      db.pins[id] = d.pin;
      me.playerId = id; save(); saveMe(); return id;
    },
    async recover(playerId, pin) { if (db.pins[playerId] !== pin) fail('PIN incorrecto.'); me.playerId = playerId; saveMe(); },
    async setLevel(pid, nivel) {
      if (!me.isAdmin && !(pid === me.playerId && regOpen())) fail('Solo puedes cambiar tu nivel mientras la inscripción esté abierta.');
      const p = db.players.find(x => x.id === pid); if (p) { p.nivel = nivel; save(); }
    },
    async forgetMe() { me.playerId = null; saveMe(); },
    async deleteMe() {
      if (!regOpen() && !me.isAdmin) fail('Solo puedes borrarte mientras la inscripción esté abierta. Pídeselo al organizador.');
      await api.deletePlayer(me.playerId); me.playerId = null; saveMe();
    },

    async adminSignIn() { me.isAdmin = true; saveMe(); },
    async adminSignOut() { me.isAdmin = false; saveMe(); },
    async setConfig(patch) { db.config = { ...(db.config || {}), ...patch }; save(); },
    async deletePlayer(id) { db.players = db.players.filter(p => p.id !== id); delete db.pins[id]; delete db.priv[id]; save(); },
    async getPin(id) { return db.pins[id] || '—'; },
    async saveDraw(draw) { db.draw = draw; save(); },
    async patchDraw(patch) { db.draw = { ...db.draw, ...patch }; save(); },
    async createMatches(list) { db.matches = list; save(); },
    async adminSetMatch(id, patch) { Object.assign(match(id), patch, { updatedAt: Date.now() }); save(); },
    async resetDraw() { db.draw = null; db.matches = []; save(); },
    async addVenue(v) { db.venues.push({ ...v, id: uid('cv') }); save(); },
    async deleteVenue(id) { db.venues = db.venues.filter(v => v.id !== id); save(); },

    async reportResult(id, sets) {
      const m = match(id), s = sideOf(m, me.playerId);
      if (!s) fail('No juegas este partido.');
      if (m.status === 'confirmed') fail('Este resultado ya está confirmado.');
      const r = parseSets(sets); if (!r.ok) fail(r.error);
      Object.assign(m, { sets: r.sets, status: 'reported', reportedBy: me.playerId, reportedSide: s, confirmedBy: null, updatedAt: Date.now() });
      save();
    },
    async answerResult(id, accept) {
      const m = match(id), s = sideOf(m, me.playerId);
      if (m.status !== 'reported') fail('No hay resultado pendiente.');
      if (!s || s === m.reportedSide) fail('Debe confirmarlo la pareja rival.');
      Object.assign(m, { status: accept ? 'confirmed' : 'disputed', confirmedBy: me.playerId, confirmedAt: accept ? Date.now() : null, updatedAt: Date.now() });
      save();
    },
    async setPlan(id, plan) {
      const m = match(id);
      if (!sideOf(m, me.playerId) && !me.isAdmin) fail('No juegas este partido.');
      m.plan = plan; m.updatedAt = Date.now(); save();
    },
    async setProposal(id, prop) {
      const m = match(id);
      if (!sideOf(m, me.playerId)) fail('Solo los jugadores del partido pueden proponer sitio.');
      m.proposals = { ...(m.proposals || {}) };
      if (prop) m.proposals[me.playerId] = { ...prop, at: Date.now() }; else delete m.proposals[me.playerId];
      m.updatedAt = Date.now(); save();
    },

    // Solo demo
    async demoActAs(playerId) { me.playerId = playerId || null; saveMe(); },
    async demoWipe() { db = empty(); me = { playerId: null, isAdmin: true, member: false }; save(); saveMe(); },
    async demoSeed(people) {
      for (const p of people) {
        const id = uid('pl');
        db.players.push({ id, nombre: p.nombre, inicial: p.ap1[0], nick: p.nick, municipio: p.municipio, nivel: p.nivel || 3, createdAt: Date.now() });
        db.priv[id] = { ap1: p.ap1, ap2: p.ap2 }; db.pins[id] = '1234';
      }
      save();
    }
  };
  return api;
}
