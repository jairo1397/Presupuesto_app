// Sincroniza los datos del dispositivo con Firestore.
//
// La app siempre lee y escribe primero en el dispositivo (app.js). Cada cambio deja
// una marca en db.pending con la forma "documento/id"; aquí se envían esas marcas y
// luego se trae lo que haya en el servidor.
//
//   usuarios/{uid}/meses/2026-12     { items: { idMovimiento: {...} } }
//   usuarios/{uid}/config/categorias { items: { idCategoria: {...} } }
//
// Un documento por mes hace que abrir la app cueste unas pocas lecturas.
import { initializeApp } from './vendor/firebase-app.js';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from './vendor/firebase-auth.js';
import { getFirestore, collection, doc, getDoc, getDocs, writeBatch, deleteField } from './vendor/firebase-firestore-lite.js';
import { firebaseConfig } from './firebase-config.js';

const CATS = 'categorias';
const ERRORS = {
  'auth/popup-blocked': 'El navegador bloqueó la ventana de Google. Permite las ventanas emergentes e inténtalo de nuevo.',
  'auth/unauthorized-domain': 'Falta autorizar esta dirección en Firebase: Authentication, Configuración, Dominios autorizados.',
  'auth/operation-not-allowed': 'Falta activar el acceso con Google en Firebase Authentication.',
  'auth/network-request-failed': 'No hay conexión a internet.',
  'permission-denied': 'Firebase no permite el acceso con esta cuenta. Revisa el correo en las reglas de Firestore.',
  'not-found': 'Falta crear la base de datos de Firestore en tu proyecto de Firebase.',
  'resource-exhausted': 'Se alcanzó el límite gratuito de Firebase por hoy. Tus datos siguen en este dispositivo.',
};
const explain = e => ERRORS[e?.code] || 'No se pudo sincronizar. Se intentará de nuevo.';

export function start(app) {
  if (!firebaseConfig) return null;
  const fb = initializeApp(firebaseConfig);
  const auth = getAuth(fb);
  const store = getFirestore(fb);
  auth.languageCode = 'es';
  let running = null, again = false;

  const refFor = (uid, docId) => docId === CATS ? doc(store, 'usuarios', uid, 'config', CATS) : doc(store, 'usuarios', uid, 'meses', docId);

  async function push(uid) {
    const sent = { ...app.db().pending };
    const keys = Object.keys(sent);
    // Un lote admite 500 documentos; se agrupa por documento para no acercarse a ese límite.
    const byDoc = new Map();
    for (const key of keys) {
      const [docId, id] = key.split('/');
      const value = app.valueFor(key);
      if (!byDoc.has(docId)) byDoc.set(docId, {});
      byDoc.get(docId)[id] = value ?? deleteField();
    }
    if (!byDoc.size) return;
    const batch = writeBatch(store);
    byDoc.forEach((items, docId) => batch.set(refFor(uid, docId), { items }, { merge: true }));
    await batch.commit();
    app.acknowledge(sent);
  }

  async function pull(uid) {
    const [months, cats] = await Promise.all([
      getDocs(collection(store, 'usuarios', uid, 'meses')),
      getDoc(refFor(uid, CATS)),
    ]);
    return {
      moves: months.docs.flatMap(d => Object.entries(d.data().items || {}).map(([id, m]) => ({ ...m, id }))),
      cats: Object.entries(cats.data()?.items || {}).map(([id, c]) => ({ ...c, id })),
    };
  }

  async function run() {
    const user = auth.currentUser;
    if (!user) return;
    app.status({ state: 'syncing' });
    try {
      if (app.db().uid !== user.uid) app.link(user.uid, await pull(user.uid));
      await push(user.uid);
      const remote = await pull(user.uid);
      if (auth.currentUser?.uid !== user.uid) return;
      app.receive(remote);
      await push(user.uid);
      app.status({ state: 'ok', at: Date.now() });
    } catch (e) {
      console.warn('Sincronización:', e?.code || e);
      const offline = !navigator.onLine;
      app.status({ state: offline ? 'offline' : 'error', message: offline ? '' : explain(e) });
      throw e;
    }
  }

  // Nunca hay dos sincronizaciones a la vez; si algo cambia durante una, se repite al terminar.
  function sync() {
    if (running) { again = true; return running; }
    running = run().finally(() => {
      running = null;
      if (again) { again = false; sync().catch(() => {}); }
    });
    return running;
  }
  const quietSync = () => { if (auth.currentUser) sync().catch(() => {}); };

  onAuthStateChanged(auth, async user => {
    const owner = app.db().uid;
    if (user && owner && owner !== user.uid) {
      await signOut(auth);
      app.toast('Este dispositivo tiene datos de otra cuenta. Entra con esa cuenta y cierra sesión antes de cambiar.');
      return;
    }
    app.status({ user: user ? { email: user.email, photo: user.photoURL } : null, ready: true });
    quietSync();
  });
  addEventListener('online', quietSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) quietSync(); });

  return {
    sync: quietSync,
    // Con esto el widget de Android guarda en la misma cuenta, sin otro inicio de sesión.
    widgetKey: () => auth.currentUser && { apiKey: firebaseConfig.apiKey, projectId: firebaseConfig.projectId, token: auth.currentUser.refreshToken },
    async signIn() {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try { await signInWithPopup(auth, provider); }
      catch (e) {
        if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) return;
        console.warn('Acceso:', e.code || e);
        app.toast(ERRORS[e.code] || 'No se pudo iniciar sesión. Inténtalo de nuevo.');
      }
    },
    // Al salir se borran los datos del dispositivo, pero solo si ya están todos en la nube.
    async signOut() {
      try {
        if (running) await running.catch(() => {});
        await sync();
        if (Object.keys(app.db().pending).length) throw new Error('pendientes');
      } catch {
        return app.toast('Todavía hay datos sin sincronizar. Conéctate a internet antes de cerrar sesión.');
      }
      await signOut(auth);
      app.reset();
      app.toast('Cerraste sesión. Tus datos siguen guardados en tu cuenta.');
    },
  };
}
