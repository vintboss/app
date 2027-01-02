// Al abrir la app mira si hay una versión nueva publicada y, si la hay, se actualiza sola.
// Si ya se está usando, no recarga: enseña un aviso con un botón.
(function () {
  const meta = (doc) => doc.querySelector('meta[name=version]')?.content || '';
  const mine = meta(document);
  if (!mine || mine === 'dev') return;
  let used = false, checking = false, last = 0;
  ['pointerdown', 'keydown'].forEach(t => addEventListener(t, () => { used = true; }, { capture: true, once: true }));
  const inUse = () => used || !!state.email || working() || Fotos.pending || document.visibilityState !== 'visible';

  // Cambia la copia guardada de cada archivo. false si aún no está todo publicado: se probará la próxima vez.
  async function refresh(v) {
    const page = location.pathname, get = (u) => fetch(u, { cache: 'reload' });
    const r = await get(page);
    if (!r.ok) return false;
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    if (meta(doc) !== v) return false;
    const files = [...doc.querySelectorAll('script[src], link[rel=stylesheet], link[rel=manifest]')].map(e => e.getAttribute('src') || e.getAttribute('href')).filter(u => !/^(https?:)?\/\//.test(u));
    const done = await Promise.all(files.map(f => get(f)));
    return done.every(x => x.ok);
  }

  async function check(opening) {
    if (checking || Date.now() - last < 60000) return;
    checking = true; last = Date.now();
    try {
      const r = await fetch('version.json?' + Date.now(), { cache: 'no-store' });
      const v = r.ok ? (await r.json()).v : '';
      if (!v || v === mine) return;
      let tried = ''; try { tried = sessionStorage.getItem('version-probada'); } catch {}
      if (!await refresh(v)) return;
      // Una sola recarga automática por versión: nunca se queda dando vueltas.
      if (opening && !inUse() && tried !== v) {
        try { sessionStorage.setItem('version-probada', v); } catch { return show('update-note'); }
        return location.reload();
      }
      show('update-note');
    } catch { /* sin conexión: se sigue con la que hay */ }
    finally { checking = false; }
  }
  $('btn-update').onclick = () => { if (working()) { $('btn-update').textContent = 'Espera a que termine de leer'; return; } if (Fotos.pending && !confirm('Tienes fotos en la lista. Si actualizas ahora, tendrás que añadirlas otra vez. ¿Actualizar?')) return; location.reload(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(false); });
  check(true);
})();
