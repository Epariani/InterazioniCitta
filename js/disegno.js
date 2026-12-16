// =====================================================================
//  disegno.js — dalla griglia ai pixel: colori ipsometrici, ombre,
//  acqua, strade, città, scala grafica e cartiglio
// =====================================================================
import { gauss } from './isola.js?v=16b';

const TERRA = [[0.00, '#9fc489'], [0.12, '#bcd395'], [0.30, '#ddd6a0'], [0.50, '#cfae82'],
  [0.70, '#a98a71'], [0.86, '#b7b2ab'], [1.00, '#f7f7f5']];
const MARE = [[0, '#3d6fa6'], [0.5, '#5b8cc0'], [1, '#8db7dd']];
const BLU = [[0, '#ffffff'], [0.35, '#86b6ef'], [0.7, '#2a78d6'], [1, '#0d366b']];
export const COLORI = { dolce: '#2f6db5', strada: '#7a1f1f', citta: '#1b2a35', fondo: '#3d6fa6' };

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

function tabella(stops, n = 256) {            // colormap precalcolata
  const s = stops.map(([t, c]) => [t, hex(c)]);
  const out = new Uint8ClampedArray(n * 3);
  for (let k = 0; k < n; k++) {
    const t = k / (n - 1);
    let q = 0;
    while (q < s.length - 2 && t > s[q + 1][0]) q++;
    const [t0, c0] = s[q], [t1, c1] = s[q + 1];
    const u = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    for (let ch = 0; ch < 3; ch++) out[3 * k + ch] = c0[ch] + u * (c1[ch] - c0[ch]);
  }
  return out;
}
const T_TERRA = tabella(TERRA), T_MARE = tabella(MARE), T_BLU = tabella(BLU);

function scrivi(img, k, T, t) {
  const q = 3 * Math.max(0, Math.min(255, Math.round(t * 255)));
  img[4 * k] = T[q]; img[4 * k + 1] = T[q + 1]; img[4 * k + 2] = T[q + 2]; img[4 * k + 3] = 255;
}

// ---------------------------------------------------------------------
// immagine di base (una delle viste)
// ---------------------------------------------------------------------
export function immagine(r, vista, livelli) {
  const { N, h, z, acqua, p } = r;
  const img = new Uint8ClampedArray(N * N * 4);
  if (vista === 'densita' || vista === 'idoneita') {
    const src = vista === 'densita' ? r.rho : r.S;
    let mx = 0;
    for (let i = 0; i < src.length; i++) if (src[i] > mx) mx = src[i];
    const lmx = Math.log1p(mx);
    for (let i = 0; i < src.length; i++) {
      const t = vista === 'densita' ? Math.log1p(src[i]) / lmx : Math.sqrt(src[i] / (mx || 1));
      scrivi(img, i, T_BLU, t);
    }
    return img;
  }
  if (vista === 'passeggiata') {
    for (let i = 0; i < N * N; i++) { img[4 * i] = 238; img[4 * i + 1] = 242; img[4 * i + 2] = 243; img[4 * i + 3] = 255; }
    return img;
  }
  // mappa
  const L = p.livelloMare, pixM = p.latoKm * 1000 / N;
  const prof = gauss(h, N, 2 * N / 1000);
  const lx = -Math.cos(0.698) * Math.SQRT1_2, ly = Math.cos(0.698) * Math.SQRT1_2, lz = Math.sin(0.698);
  const dolce = hex(COLORI.dolce);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const k = i * N + j;
    if (acqua.mare[k]) { const t = Math.min(1, prof[k] / L); scrivi(img, k, T_MARE, t * t); continue; }
    if (livelli.acqua && (acqua.lago[k] || acqua.fiume[k])) {
      img[4 * k] = dolce[0]; img[4 * k + 1] = dolce[1]; img[4 * k + 2] = dolce[2]; img[4 * k + 3] = 255;
      continue;
    }
    scrivi(img, k, T_TERRA, z[k] / p.quotaMax);
    if (!livelli.ombre) continue;
    const zl = z[j > 0 ? k - 1 : k], zr = z[j < N - 1 ? k + 1 : k];
    const zu = z[i > 0 ? k - N : k], zd = z[i < N - 1 ? k + N : k];
    const dzdx = (zr - zl) / (2 * pixM), dzdy = (zu - zd) / (2 * pixM);   // y verso nord
    const nn = Math.hypot(dzdx, dzdy, 1);
    const sh = Math.max(0, (-dzdx * lx - dzdy * ly + lz) / nn);
    const f = 1 - 0.55 + 0.55 * (0.35 + 0.9 * sh);
    img[4 * k] *= f; img[4 * k + 1] *= f; img[4 * k + 2] *= f;
  }
  return img;
}

// ---------------------------------------------------------------------
// sovrapposizioni vettoriali sul canvas (coordinate = pixel della griglia)
// ---------------------------------------------------------------------
// zoom = { x0, y0, lato } in pixel della griglia; S = lato del canvas in pixel.
// Strade, città e traccia seguono lo zoom ma restano spesse uguali sullo schermo;
// scala grafica e cartiglio sono fissi sullo schermo.
export function sovrapposizioni(ctx, r, vista, livelli, zoom, S) {
  const { N, p, rete, citta } = r;
  const z = zoom || { x0: 0, y0: 0, lato: N };
  const k = S / z.lato;
  ctx.setTransform(k, 0, 0, k, -z.x0 * k, -z.y0 * k);
  const u = z.lato / 1000;                             // unità di spessore (costante sullo schermo)
  if (vista === 'passeggiata') {
    const T = r.traccia;
    ctx.strokeStyle = '#2a78d6'; ctx.lineWidth = Math.max(0.6, 0.8 * u); ctx.globalAlpha = 0.75;
    ctx.beginPath(); ctx.moveTo(T[0], T[1]);
    for (let q = 2; q < T.length; q += 2) ctx.lineTo(T[q], T[q + 1]);
    ctx.stroke(); ctx.globalAlpha = 1;
    ctx.fillStyle = COLORI.citta;
    ctx.beginPath(); ctx.arc(T[0], T[1], 5 * u, 0, 2 * Math.PI); ctx.fill();
  }
  if (vista === 'mappa' && livelli.strade) {
    ctx.strokeStyle = COLORI.strada; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const c of rete.cammini) {
      const P = c.punti;
      let q0 = 0;
      while (q0 < P.length - 1) {                      // tratti omogenei terra / acqua
        const w = c.acqua[q0];
        let e = q0;
        while (e < P.length - 1 && c.acqua[e] === w) e++;
        ctx.setLineDash(w ? [6 * u, 5 * u] : []);
        ctx.lineWidth = (w ? 1.6 : 2.4) * u;
        ctx.beginPath(); ctx.moveTo(P[q0][0], P[q0][1]);
        for (let q = q0 + 1; q <= e; q++) ctx.lineTo(P[q][0], P[q][1]);
        ctx.stroke();
        q0 = e;
      }
    }
    ctx.setLineDash([]);
  }
  if ((vista === 'mappa' || vista === 'idoneita') && livelli.citta && citta.length) {
    const smax = citta[0].s;
    citta.forEach((c, n) => {
      const rr = (5 + 5 * c.s / smax) * u;
      ctx.beginPath(); ctx.arc(c.j + 0.5, c.i + 0.5, rr, 0, 2 * Math.PI);
      ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.lineWidth = 2 * u; ctx.strokeStyle = COLORI.citta; ctx.stroke();
      if (livelli.numeri) {
        ctx.font = `${15 * u}px "Alegreya Sans", system-ui, sans-serif`;
        ctx.fillStyle = COLORI.citta; ctx.textBaseline = 'bottom';
        ctx.lineWidth = 3 * u; ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.strokeText(String(n + 1), c.j + rr + 2 * u, c.i - rr * 0.4);
        ctx.fillText(String(n + 1), c.j + rr + 2 * u, c.i - rr * 0.4);
      }
    });
  }
  // elementi fissi sullo schermo: coordinate come se la mappa fosse intera
  ctx.setTransform(S / N, 0, 0, S / N, 0, 0);
  if (livelli.scala) scala(ctx, N, p.latoKm * z.lato / N, vista === 'mappa' ? '#ffffff' : COLORI.citta);
  if (livelli.cartiglio) cartiglio(ctx, r);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function scala(ctx, N, latoKm, colore) {
  const u = N / 1000;
  const voluto = latoKm / 7;
  const passi = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
  const km = passi.reduce((a, b) => (Math.abs(b - voluto) < Math.abs(a - voluto) ? b : a));
  const L = km / latoKm * N, x0 = 40 * u, y0 = N - 40 * u;
  ctx.fillStyle = colore; ctx.strokeStyle = colore;
  ctx.lineWidth = 3 * u; ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + L, y0); ctx.stroke();
  ctx.lineWidth = 1.5 * u;
  for (const x of [x0, x0 + L / 2, x0 + L]) { ctx.beginPath(); ctx.moveTo(x, y0 - 6 * u); ctx.lineTo(x, y0 + 6 * u); ctx.stroke(); }
  ctx.font = `${16 * u}px "Alegreya Sans", system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText(km < 1 ? `${Math.round(km * 1000)} m` : `${km} km`, x0 + L / 2, y0 - 9 * u);
  ctx.textAlign = 'left';
}

function cartiglio(ctx, r) {
  const { N, p } = r, u = N / 1000;
  const titolo = `Isola n. ${p.seme}`;
  const dir = p.direzioni > 0 ? `${p.direzioni} direzioni` : 'ogni direzione';
  const sotto = `${formatta(p.passi)} passi in ${dir}`;
  ctx.font = `italic ${34 * u}px Alegreya, Georgia, serif`;
  const w1 = ctx.measureText(titolo).width;
  ctx.font = `${16 * u}px "Alegreya Sans", system-ui, sans-serif`;
  const w2 = ctx.measureText(sotto).width;
  const W = Math.max(w1, w2) + 44 * u, H = 92 * u, x = 32 * u, y = 32 * u;
  ctx.fillStyle = 'rgba(238,242,243,0.93)';
  ctx.fillRect(x, y, W, H);
  ctx.strokeStyle = '#1b2a35'; ctx.lineWidth = 1.5 * u; ctx.strokeRect(x, y, W, H);
  ctx.lineWidth = 0.75 * u; ctx.strokeRect(x + 5 * u, y + 5 * u, W - 10 * u, H - 10 * u);
  ctx.fillStyle = '#1b2a35'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.font = `italic ${34 * u}px Alegreya, Georgia, serif`;
  ctx.fillText(titolo, x + W / 2, y + 48 * u);
  ctx.font = `${16 * u}px "Alegreya Sans", system-ui, sans-serif`;
  ctx.fillText(sotto, x + W / 2, y + 74 * u);
  ctx.textAlign = 'left';
}

export function formatta(n) {
  n = Math.round(n);
  if (n >= 1e6 && n % 1e6 === 0) return `${n / 1e6} ${n === 1e6 ? 'milione di' : 'milioni di'}`;
  return n.toLocaleString('it-IT');
}
