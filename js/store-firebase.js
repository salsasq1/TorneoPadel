// MODO REAL: datos compartidos en Firebase (Firestore + Auth).
// - Para ver cualquier dato hay que entrar con el CÓDIGO DE EQUIPO (lo exigen las reglas).
// - Los jugadores entran sin cuenta (sesión anónima) y quedan vinculados a su ficha con un PIN.
// - Solo la cuenta de Google que figura en firestore.rules gestiona. La web lo averigua preguntando
//   a Firebase si puede leer secrets/access, así tu email no tiene que aparecer en el código público.
import { parseSets } from './logic.js';

const V = '10.12.2';
const base = `https://www.gstatic.com/firebasejs/${V}/`;

export async function createFirebaseStore(config, adminEmail) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js')
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const { doc, collection, onSnapshot, setDoc, updateDoc, deleteDoc, getDoc, getDocs, writeBatch, deleteField } = F;

  const st = { authError: null, config: null, players: [], priv: {}, draw: null, matches: [], venues: [], me: null, isAdmin: false, user: null, member: false, loading: true };
  const subs = new Set();
  const norm = s => ({ ...s, gated: !s.loading && !s.isAdmin && !s.member,
    matches: s.matches.map(m => ({ ...m, sets: (m.sets || []).map(x => Array.isArray(x) ? x : [x.a, x.b]) })) });
  const emit = () => { const s = norm(st); subs.forEach(f => f(s)); };
  const fail = msg => { throw new Error(msg); };
  const arr = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const nice = e => { if (String(e?.code).includes('permission')) throw new Error('No tienes permiso para hacer esto (¿se ha cerrado la inscripción?).'); throw e; };

  // Suscripciones a datos: solo cuando el usuario es miembro o admin (si no, las reglas lo impiden).
  let dataUnsubs = [];
  const stopData = () => { dataUnsubs.forEach(u => u()); dataUnsubs = []; };
  const startData = () => {
    stopData();
    const on = (ref, f) => dataUnsubs.push(onSnapshot(ref, s => { f(s); emit(); }, e => console.warn('lectura denegada', e.code)));
    on(doc(db, 'meta', 'config'), s => (st.config = s.exists() ? s.data() : null));
    on(doc(db, 'meta', 'draw'), s => (st.draw = s.exists() ? s.data() : null));
    on(collection(db, 'players'), s => (st.players = arr(s).sort((a, b) => a.createdAt - b.createdAt)));
    on(collection(db, 'matches'), s => (st.matches = arr(s)));
    on(collection(db, 'venues'), s => (st.venues = arr(s)));
    if (st.isAdmin) on(collection(db, 'private'), s => (st.priv = Object.fromEntries(s.docs.map(d => [d.id, d.data()]))));
  };

  let unLink = null, unMember = null;
  const ready = new Promise(res => {
    A.onAuthStateChanged(auth, async user => {
      if (!user) {
        A.signInAnonymously(auth).catch(e => { console.error(e); st.authError = String(e?.code || e); st.loading = false; st.member = false; emit(); });
        return;
      }
      st.authError = null;
      st.user = { uid: user.uid, email: user.email || null, anonymous: user.isAnonymous };
      st.isAdmin = user.isAnonymous ? false : await checkAdmin();
      st.priv = {};
      unLink?.(); unMember?.();
      unLink = onSnapshot(doc(db, 'links', user.uid), s => { st.me = s.exists() ? s.data().playerId : null; emit(); }, () => { st.me = null; emit(); });
      unMember = onSnapshot(doc(db, 'members', user.uid), s => {
        st.member = s.exists(); st.loading = false;
        if (st.member || st.isAdmin) startData(); else { stopData(); st.players = []; st.matches = []; st.draw = null; st.config = null; }
        emit(); res();
      }, () => { st.member = false; st.loading = false; if (st.isAdmin) startData(); emit(); res(); });
    });
  });

  async function checkAdmin() { try { await getDoc(doc(db, 'secrets', 'access')); return true; } catch { return false; } }
  const myUid = () => auth.currentUser?.uid || fail('Conectando… vuelve a intentarlo en un segundo.');
  const mRef = id => doc(db, 'matches', id);
  const getMatch = id => st.matches.find(m => m.id === id) || fail('Partido no encontrado.');
  const sideOf = (m, p) => (m.players[0] === p || m.players[1] === p) ? 'A' : (m.players.includes(p) ? 'B' : null);

  const api = {
    mode: 'firebase', ready,
    get state() { return norm(st); },
    onChange(f) { subs.add(f); f(norm(st)); return () => subs.delete(f); },

    // Acceso
    async joinTeam(code) {
      const c = String(code).trim();
      // Se prueba tal cual, en mayúsculas y en minúsculas (que nadie se quede fuera por una mayúscula).
      for (const v of [...new Set([c, c.toUpperCase(), c.toLowerCase()])]) {
        try { await setDoc(doc(db, 'members', myUid()), { code: v, at: Date.now() }); return; }
        catch (e) { if (!String(e?.code).includes('permission')) throw e; }
      }
      throw new Error('Código incorrecto. Revisa que no sobre ningún espacio.');
    },
    async getAccessCode() { const s = await getDoc(doc(db, 'secrets', 'access')); return s.exists() ? s.data().code : ''; },
    async setAccessCode(code) { await setDoc(doc(db, 'secrets', 'access'), { code }).catch(nice); },

    // Jugadores
    async register(d) {
      const uid = myUid();
      const ref = doc(collection(db, 'players'));
      const b = writeBatch(db);
      b.set(ref, { nombre: d.nombre, inicial: (d.ap1 || '').slice(0, 1).toUpperCase(), nick: d.nick, municipio: d.municipio, nivel: +d.nivel || 3, createdAt: Date.now() });
      b.set(doc(db, 'private', ref.id), { ap1: d.ap1, ap2: d.ap2 || '' });
      b.set(doc(db, 'pins', ref.id), { pin: d.pin });
      b.set(doc(db, 'links', uid), { playerId: ref.id, pin: d.pin });
      await b.commit().catch(e => {
        if (!String(e?.code).includes('permission')) throw e;
        const c = st.config || {};
        if (c.status !== 'registration' || (c.regDeadline && Date.now() >= c.regDeadline)) throw new Error('La inscripción está cerrada.');
        throw new Error('Firebase ha rechazado la inscripción aunque está abierta. Avisa al organizador: probablemente tiene que publicar las reglas nuevas (firestore.rules).');
      });
      return ref.id;
    },
    async recover(playerId, pin) {
      await setDoc(doc(db, 'links', myUid()), { playerId, pin }).catch(e => {
        if (String(e?.code).includes('permission')) throw new Error('PIN incorrecto.'); throw e;
      });
    },
    async setLevel(pid, nivel) {
      await updateDoc(doc(db, 'players', pid), { nivel }).catch(e => { if (String(e?.code).includes('permission')) throw new Error('Solo puedes cambiar tu nivel mientras la inscripción esté abierta.'); throw e; });
    },
    async forgetMe() { await deleteDoc(doc(db, 'links', myUid())); },
    async deleteMe() {
      const id = st.me || fail('No estás inscrito.');
      const b = writeBatch(db);
      ['players', 'private', 'pins'].forEach(c => b.delete(doc(db, c, id)));
      b.delete(doc(db, 'links', myUid()));
      await b.commit().catch(e => { if (String(e?.code).includes('permission')) throw new Error('Solo puedes borrarte mientras la inscripción esté abierta. Pídeselo al organizador.'); throw e; });
    },

    // Admin
    async adminSignIn() {
      const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
      await A.signInWithPopup(auth, p);
      if (!(await checkAdmin())) { await A.signOut(auth); fail('Esa cuenta no es la de organizador.'); }
    },
    async adminSignOut() { stopData(); await A.signOut(auth); },
    async setConfig(patch) { await setDoc(doc(db, 'meta', 'config'), patch, { merge: true }).catch(nice); },
    async deletePlayer(id) { const b = writeBatch(db); ['players', 'private', 'pins'].forEach(c => b.delete(doc(db, c, id))); await b.commit().catch(nice); },
    async getPin(id) { const s = await getDoc(doc(db, 'pins', id)); return s.exists() ? s.data().pin : '—'; },
    async saveDraw(draw) { await setDoc(doc(db, 'meta', 'draw'), draw).catch(nice); },
    async patchDraw(patch) { await updateDoc(doc(db, 'meta', 'draw'), patch).catch(nice); },
    async createMatches(list) {
      for (let i = 0; i < list.length; i += 400) {
        const b = writeBatch(db);
        list.slice(i, i + 400).forEach(m => { const { id, ...rest } = m; b.set(mRef(id), rest); });
        await b.commit().catch(nice);
      }
    },
    async adminSetMatch(id, patch) {
      const p = patch.sets ? { ...patch, sets: patch.sets.map(([a, b]) => ({ a, b })) } : patch;
      await updateDoc(mRef(id), { ...p, updatedAt: Date.now() }).catch(nice);
    },
    async resetDraw() {
      const s = await getDocs(collection(db, 'matches'));
      for (let i = 0; i < s.docs.length; i += 400) { const b = writeBatch(db); s.docs.slice(i, i + 400).forEach(d => b.delete(d.ref)); await b.commit(); }
      await deleteDoc(doc(db, 'meta', 'draw')).catch(nice);
    },
    async addVenue(v) { await setDoc(doc(collection(db, 'venues')), v).catch(nice); },
    async deleteVenue(id) { await deleteDoc(doc(db, 'venues', id)).catch(nice); },

    // Partidos
    async reportResult(id, sets) {
      const m = getMatch(id), s = sideOf(m, st.me);
      if (!s) fail('No juegas este partido.');
      const r = parseSets(sets); if (!r.ok) fail(r.error);
      await updateDoc(mRef(id), { sets: r.sets.map(([a, b]) => ({ a, b })), status: 'reported', reportedBy: st.me, reportedSide: s, confirmedBy: null, updatedAt: Date.now() }).catch(nice);
    },
    async answerResult(id, accept) {
      const m = getMatch(id), s = sideOf(m, st.me);
      if (!s || s === m.reportedSide) fail('Debe confirmarlo la pareja rival.');
      await updateDoc(mRef(id), { status: accept ? 'confirmed' : 'disputed', confirmedBy: st.me, confirmedAt: accept ? Date.now() : null, updatedAt: Date.now() }).catch(nice);
    },
    async setPlan(id, plan) { await updateDoc(mRef(id), { plan, updatedAt: Date.now() }).catch(nice); },
    async setProposal(id, prop) {
      if (!st.me) fail('Vincula tu ficha para proponer un sitio.');
      await updateDoc(mRef(id), { ['proposals.' + st.me]: prop ? { ...prop, at: Date.now() } : deleteField(), updatedAt: Date.now() }).catch(nice);
    }
  };
  return api;
}
