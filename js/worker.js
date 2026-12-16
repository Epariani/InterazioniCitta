// Genera l'isola (casella 3) e la sua geografia economica fuori dal thread
// principale, così la pagina resta reattiva.
import { genera } from './isola.js?v=16b';
import { geografia, Economia, tempiRete } from './economia.js?v=16b';

self.onmessage = (e) => {
  const { id, param } = e.data;
  try {
    const r = genera(param, (fase) => self.postMessage({ id, fase }));
    self.postMessage({ id, fase: 'Territori e risorse' });
    const geo = geografia(r);
    // equilibrio delle città isolate (400 anni), per confronto
    self.postMessage({ id, fase: 'Città isolate' });
    const rete = tempiRete(r.citta.length, geo.archi, geo.D);
    const iso = new Economia(geo.cap, rete.T, { lam: Infinity, kappa: 0 });
    for (let k = 0; k < 40000; k++) iso.passo();
    geo.isoEq = iso.P.reduce((a, b) => a + b, 0);
    const { h, z, rho, S, acqua, traccia, pend } = r;
    r.geo = geo;
    self.postMessage({ id, risultato: r }, [h.buffer, z.buffer, rho.buffer, S.buffer, pend.buffer,
      acqua.mare.buffer, acqua.lago.buffer, acqua.fiume.buffer, traccia.buffer,
      geo.ter.buffer, ...geo.strati.map((s) => s.buffer)]);
  } catch (err) {
    self.postMessage({ id, errore: String(err && err.message || err) });
  }
};
