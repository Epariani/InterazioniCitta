// =====================================================================
//  app.js — interfaccia: isola nel worker, simulazione, mappa, grafici
// =====================================================================
import { PREDEFINITI } from './isola.js?v=16b';
import { immagine } from './disegno.js?v=16b';
import { Economia, tempiRete, RISORSE, CATASTROFI, DT, P_ISOLA } from './economia.js?v=16b';

const $ = (s) => document.querySelector(s);
const COLORI_R = ['#eb6834', '#1baf7a', '#2a78d6'];
const NOMI_R = ['grano', 'legna', 'pesce'];
const STRADA = '#7a1f1f', INK = '#1b2a35', VIOLA = '#6250d6';
const fmt = (v, d = 1) => Number(v).toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });

const INIZIALI = { seme: 7, citta: 14, ris: 1024, commercio: true, lam: 0.1, kappa: 10, pagare: true,
  migrazioni: false, mu: 0.5, tasso: 0, vel: 8 };

// ---------------------------------------------------------------------
// impostazioni <-> controlli <-> link
// ---------------------------------------------------------------------
function leggi() {
  return {
    seme: Math.max(0, parseInt($('#seme').value, 10) || 0),
    citta: +$('#c-citta').value,
    ris: +$('#c-ris').value,
    commercio: $('#c-commercio').checked,
    lam: +(10 ** +$('#c-lam').value).toPrecision(3),
    kappa: +$('#c-kappa').value,
    pagare: $('#c-pagare').checked,
    migrazioni: $('#c-migrazioni').checked,
    mu: +$('#c-mu').value,
    tasso: +$('#c-tasso').value,
    vel: +$('#c-vel').value,
  };
}

function scrivi(o) {
  $('#seme').value = o.seme;
  $('#c-citta').value = o.citta;
  $('#c-ris').value = o.ris;
  $('#c-commercio').checked = o.commercio;
  $('#c-lam').value = Math.log10(o.lam);
  $('#c-kappa').value = o.kappa;
  $('#c-pagare').checked = o.pagare;
  $('#c-migrazioni').checked = o.migrazioni;
  $('#c-mu').value = o.mu;
  $('#c-tasso').value = o.tasso;
  $('#c-vel').value = o.vel;
  etichette();
}

function etichette() {
  const o = leggi();
  $('#o-lam').textContent = `${fmt(o.lam, o.lam < 0.1 ? 3 : 2)} per ora · ${Math.round(100 * (1 - Math.exp(-3 * o.lam)))}% perso in 3 ore`;
  $('#o-kappa').textContent = fmt(o.kappa, 1);
  $('#o-mu').textContent = fmt(o.mu, 1);
  $('#o-tasso').textContent = o.tasso ? `${fmt(o.tasso, 3)} (una ogni ${Math.round(1 / o.tasso)} anni)` : 'nessuna';
  $('#o-citta').textContent = o.citta;
  $('#o-vel').textContent = `${o.vel} anni al secondo`;
  $('#c-lam').disabled = $('#c-kappa').disabled = $('#c-pagare').disabled = !o.commercio;
  $('#c-mu').disabled = !o.migrazioni;
}

function inHash(o) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== INIZIALI[k]) q.set(k, typeof v === 'boolean' ? +v : v);
  history.replaceState(null, '', q.toString() ? `#${q}` : location.pathname);
}

function daHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  const o = { ...INIZIALI };
  for (const k of Object.keys(o)) {
    if (!q.has(k)) continue;
    const v = q.get(k);
    o[k] = typeof INIZIALI[k] === 'boolean' ? v === '1' : Number(v);
    if (typeof INIZIALI[k] === 'number' && !isFinite(o[k])) o[k] = INIZIALI[k];
  }
  return o;
}

// ---------------------------------------------------------------------
// stato
// ---------------------------------------------------------------------
let R = null;            // isola (dal worker)
let eco = null;          // simulazione
let rete = null;         // { T, percorsi }
let chiuse = new Set();  // strade franate
let strade = [];         // polilinee con lunghezze cumulate
let sfondi = {};         // vista -> canvas
let storia = null;
let isoEq = 0;           // popolazione totale delle città isolate all'equilibrio
let scelta = -1;
let inPausa = false;
let tAnim = 0;
let flussiStrade = [];   // [k][r] saldo netto nel verso archi[k][0] -> archi[k][1]
const tela = $('#mappa'), ctx = tela.getContext('2d');

// ---------------------------------------------------------------------
// isola: worker
// ---------------------------------------------------------------------
// Un worker per isola: se ne chiedi una nuova mentre la precedente è ancora in
// costruzione, la vecchia viene interrotta invece di restare in coda.
let worker = null, richiesta = 0, occupato = false, guardia = 0;

function creaWorker() {
  const w = new Worker(new URL('./worker.js?v=16b', import.meta.url), { type: 'module' });
  w.onmessage = (e) => {
    const m = e.data;
    if (m.id !== richiesta) return;
    clearTimeout(guardia);
    if (m.fase) { stato(`${m.fase}…`); sorveglia(); return; }
    occupato = false;
    if (m.errore) { stato(`Errore: ${m.errore}`, true); return; }
    R = m.risultato;
    stato('');
    try { prepara(); }
    catch (err) { stato(`Errore nel preparare l'isola: ${err.message}`, true); console.error(err); }
  };
  w.onerror = (e) => {
    occupato = false;
    clearTimeout(guardia);
    stato(`Il calcolo dell'isola si è interrotto (${e.message || 'errore nel worker'}). Ricarica la pagina.`, true);
    e.preventDefault?.();
  };
  return w;
}

function sorveglia() {                 // se il worker tace troppo a lungo, lo dice
  clearTimeout(guardia);
  guardia = setTimeout(() => {
    if (occupato) stato('Il calcolo sta impiegando più del previsto… (prova una risoluzione più bassa)', true);
  }, 45000);
}

function nuovaIsola() {
  const o = leggi();
  inHash(o);
  if (worker && occupato) { worker.terminate(); worker = null; }
  if (!worker) worker = creaWorker();
  const id = ++richiesta;
  occupato = true;
  stato('Passeggiata…');
  sorveglia();
  worker.postMessage({ id, param: { ...PREDEFINITI, seme: o.seme, maxCitta: o.citta, risoluzione: o.ris } });
}

function stato(t, errore = false) {
  const s = $('#stato');
  s.textContent = t; s.classList.toggle('errore', errore);
}

// ---------------------------------------------------------------------
// preparazione: sfondi, strade, simulazione
// ---------------------------------------------------------------------
function prepara() {
  const { N, geo } = R;
  chiuse = new Set();
  scelta = -1;
  // sfondo "mappa": quello della casella 3
  const mappa = immagine(R, 'mappa', { ombre: true, acqua: true });
  sfondi.mappa = tela2d(N, mappa);
  // sfondo "risorse": mappa sbiadita, risorse colorate dentro i territori
  // sfondo "territori": un colore per città
  const ris = new Uint8ClampedArray(mappa.length);
  const ter = new Uint8ClampedArray(mappa.length);
  const tinte = R.citta.map((_, k) => hsl((k * 137.5) % 360, 0.55, 0.62));
  const cr = COLORI_R.map(rgb);
  const T = new Int16Array(N * N);                       // territorio di ogni pixel
  for (let i = 0; i < N; i++) {
    const I = Math.min(geo.Nr - 1, (i / geo.f) | 0) * geo.Nr;
    for (let j = 0; j < N; j++) T[i * N + j] = geo.ter[I + Math.min(geo.Nr - 1, (j / geo.f) | 0)];
  }
  const s0 = geo.strati[0], s1 = geo.strati[1], s2 = geo.strati[2], mare = R.acqua.mare;
  for (let k = 0; k < N * N; k++) {
    const q = 4 * k, t = T[k];
    let r = 255 - 0.55 * (255 - mappa[q]), g = 255 - 0.55 * (255 - mappa[q + 1]), b = 255 - 0.55 * (255 - mappa[q + 2]);
    let r2 = r, g2 = g, b2 = b;
    if (t >= 0) {
      const al = [0.75 * s0[k], 0.75 * s1[k], 0.75 * s2[k]];
      for (let z = 0; z < 3; z++) {
        const x = al[z];
        if (x > 0) { r = r * (1 - x) + x * cr[z][0]; g = g * (1 - x) + x * cr[z][1]; b = b * (1 - x) + x * cr[z][2]; }
      }
      const w = !mare[k] ? 0.55 : s2[k] > 0 ? 0.4 : 0;
      if (w) { const c = tinte[t]; r2 = r2 * (1 - w) + w * c[0]; g2 = g2 * (1 - w) + w * c[1]; b2 = b2 * (1 - w) + w * c[2]; }
    }
    ris[q] = r; ris[q + 1] = g; ris[q + 2] = b; ris[q + 3] = 255;
    ter[q] = r2; ter[q + 1] = g2; ter[q + 2] = b2; ter[q + 3] = 255;
  }
  // confini dei territori (non in alto mare)
  for (let i = 1; i < N; i++) for (let j = 1; j < N; j++) {
    const k = i * N + j, v = T[k];
    if (v < 0 || (mare[k] && !s2[k])) continue;
    const su = T[k - N], sx = T[k - 1];
    if ((su >= 0 && su !== v) || (sx >= 0 && sx !== v)) {
      const q = 4 * k;
      ris[q] = ris[q + 1] = ris[q + 2] = ter[q] = ter[q + 1] = ter[q + 2] = 40;
    }
  }
  sfondi.risorse = tela2d(N, ris);
  sfondi.territori = tela2d(N, ter);

  // strade: polilinee da archi[k][0] ad archi[k][1]
  strade = R.rete.cammini.map((c) => {
    const pts = c.punti.slice().reverse();
    const cum = [0];
    for (let q = 1; q < pts.length; q++) cum.push(cum[q - 1] + Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]));
    return { pts, cum, L: cum[cum.length - 1] || 1, fase: Math.random() };
  });
  avviaSimulazione();
}

function avviaSimulazione() {
  const { geo } = R;
  rete = tempiRete(R.citta.length, geo.archi, geo.D, chiuse);
  eco = new Economia(geo.cap, rete.T);
  applicaOpzioni();
  storia = { t: [], tot: [], P: [], RK: [] };
  registra();
  isoEq = geo.isoEq;                                  // calcolato nel worker
  $('#diario').innerHTML = '';
  if (R.citta.length < 2) diario(`Su quest'isola c'è posto per ${R.citta.length ? 'una sola città' : 'nessuna città'}: niente commercio. Prova un altro seme.`);
  else diario(`Nascono <b>${R.citta.length} città</b> e ${geo.archi.length} strade. Da sole, all'equilibrio, sfamerebbero ${fmt(isoEq)} mila abitanti.`);
  scheda();
}

function applicaOpzioni() {
  if (!eco) return;
  const o = leggi();
  eco.lam = o.commercio ? o.lam : Infinity;
  eco.kappa = o.kappa;
  eco.pagare = o.pagare;
  eco.mu = o.migrazioni ? o.mu : 0;
}

function tela2d(N, img) {
  const c = document.createElement('canvas');
  c.width = c.height = N;
  c.getContext('2d').putImageData(new ImageData(img, N, N), 0, 0);
  return c;
}
function rgb(h) { return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); }
function hsl(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return [f(0), f(8), f(4)];
}

// ---------------------------------------------------------------------
// simulazione
// ---------------------------------------------------------------------
function registra() {
  const P = Array.from(eco.P);
  storia.t.push(eco.t);
  storia.tot.push(P.reduce((a, b) => a + b, 0));
  storia.P.push(P);
  storia.RK.push(eco.R.map((r, i) => r.map((v, q) => v / eco.K[i][q])));
  const max = 4000;
  if (storia.t.length > max) for (const k of Object.keys(storia)) storia[k].splice(0, storia[k].length - max);
}

function avanza(anni) {
  const tasso = +$('#c-tasso').value;
  const passi = Math.round(anni / DT);
  for (let s = 0; s < passi; s++) {
    if (tasso > 0) {
      for (let i = 0; i < eco.n; i++) {
        if (Math.random() < tasso * DT) {
          const tipi = Object.keys(CATASTROFI);
          colpisci(i, tipi[(Math.random() * tipi.length) | 0], true);
        }
      }
    }
    eco.passo();
    if (eco.t >= storia.t[storia.t.length - 1] + 0.25 - 1e-9) registra();
  }
}

function colpisci(i, tipo, caso = false) {
  eco.catastrofe(i, tipo);
  const c = CATASTROFI[tipo];
  diario(`Anno ${Math.floor(eco.t)}: <b>${c.nome.toLowerCase()}</b> nella città ${i + 1}${caso ? '' : ' (a mano)'}: ${c.effetto}.`);
}

function diario(html) {
  const li = document.createElement('li');
  li.innerHTML = html;
  const d = $('#diario');
  d.prepend(li);
  while (d.children.length > 80) d.lastChild.remove();
}

function calcolaFlussi() {
  flussiStrade = strade.map(() => [0, 0, 0]);
  if (!eco) return;
  for (const { i, j, seq } of rete.percorsi) {
    const f = eco.F[i][j];
    if (!(f[0] || f[1] || f[2])) continue;
    for (const [k, verso] of seq) for (let r = 0; r < 3; r++) flussiStrade[k][r] += verso * f[r];
  }
}

// ---------------------------------------------------------------------
// disegno della mappa
// ---------------------------------------------------------------------
function puntoA(s, d) {           // punto a distanza d lungo la strada, e direzione
  const { pts, cum } = s;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
  const a = pts[lo], b = pts[hi], seg = cum[hi] - cum[lo] || 1, t = (d - cum[lo]) / seg;
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), (b[0] - a[0]) / seg, (b[1] - a[1]) / seg];
}

function sposta(pts, d) {           // polilinea spostata di d di lato
  return pts.map((p, q) => {
    const a = pts[Math.max(0, q - 1)], b = pts[Math.min(pts.length - 1, q + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    return [p[0] - d * dy / L, p[1] + d * dx / L];
  });
}

function linea(pts) {
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let q = 1; q < pts.length; q++) ctx.lineTo(pts[q][0], pts[q][1]);
  ctx.stroke();
}

function disegna() {
  const W = tela.width;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#3d6fa6'; ctx.fillRect(0, 0, W, W);
  if (!R) return;
  const N = R.N, k = W / N, u = N / 1000;            // u: unità di spessore in pixel della griglia
  const vista = document.querySelector('input[name=vista]:checked').value;
  const merce = document.querySelector('input[name=merce]:checked').value;
  const carovane = document.querySelector('input[name=carovane]').checked;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(sfondi[vista], 0, 0, W, W);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const risorse = merce === 'tutte' ? [0, 1, 2] : [+merce];

  // flussi: larghezza proporzionale alle spedizioni
  let fmax = 0.5;
  for (const f of flussiStrade) for (const r of risorse) fmax = Math.max(fmax, Math.abs(f[r]));
  strade.forEach((s, q) => {
    const chiusa = chiuse.has(q);
    if (!chiusa) {
      risorse.forEach((r, z) => {
        const f = Math.abs(flussiStrade[q][r]);
        if (f < 0.01) return;
        const w = (1.5 + 9 * f / fmax) * u;
        const off = risorse.length > 1 ? (z - 1) * 6 * u : 0;
        ctx.strokeStyle = COLORI_R[r]; ctx.globalAlpha = 0.7; ctx.lineWidth = w;
        linea(off ? sposta(s.pts, off) : s.pts);
      });
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = chiusa ? '#55524c' : STRADA;
    ctx.lineWidth = (chiusa ? 1.6 : 2) * u;
    ctx.setLineDash(chiusa ? [7 * u, 6 * u] : []);
    linea(s.pts);
    ctx.setLineDash([]);
    if (chiusa) {                                     // una × a metà strada
      const [x, y] = puntoA(s, s.L / 2);
      ctx.strokeStyle = '#7a1f1f'; ctx.lineWidth = 3 * u;
      const d = 8 * u;
      ctx.beginPath(); ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d); ctx.stroke();
    }
  });

  // carovane
  if (carovane) {
    const vel = 70 * u;                                // pixel della griglia al secondo
    strade.forEach((s, q) => {
      if (chiuse.has(q)) return;
      risorse.forEach((r, z) => {
        const f = flussiStrade[q][r];
        if (Math.abs(f) < 0.02) return;
        const n = Math.min(16, Math.max(1, Math.round(1.8 * Math.abs(f) * s.L / (300 * u))));
        const off = risorse.length > 1 ? (z - 1) * 6 * u : 0;
        for (let c = 0; c < n; c++) {
          let fr = (s.fase + r * 0.31 + tAnim * vel / s.L + c / n) % 1;
          if (f < 0) fr = 1 - fr;
          const [x, y, dx, dy] = puntoA(s, fr * s.L);
          const X = x - off * dy, Y = y + off * dx;
          ctx.beginPath(); ctx.arc(X, Y, 4.6 * u, 0, 2 * Math.PI);
          ctx.fillStyle = COLORI_R[r]; ctx.fill();
          ctx.lineWidth = 1 * u; ctx.strokeStyle = '#ffffff'; ctx.stroke();
        }
      });
    });
  }

  // città: area proporzionale agli abitanti, colore dalla soddisfazione
  const numeri = document.querySelector('input[name=numeri]').checked;
  R.citta.forEach((c, i) => {
    const P = eco ? eco.P[i] : 3, sg = eco ? eco.sigma[i] : 0.8;
    const rr = raggio(P) * u;
    ctx.beginPath(); ctx.arc(c.j + 0.5, c.i + 0.5, rr, 0, 2 * Math.PI);
    ctx.fillStyle = coloreSigma(sg, P); ctx.fill();
    ctx.lineWidth = 2 * u; ctx.strokeStyle = INK; ctx.stroke();
    if (i === scelta) {
      ctx.beginPath(); ctx.arc(c.j + 0.5, c.i + 0.5, rr + 6 * u, 0, 2 * Math.PI);
      ctx.lineWidth = 3 * u; ctx.strokeStyle = VIOLA; ctx.stroke();
    }
    if (numeri) {
      ctx.font = `700 ${16 * u}px "Alegreya Sans", system-ui, sans-serif`;
      ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
      ctx.lineWidth = 3.5 * u; ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.strokeText(String(i + 1), c.j + rr + 2 * u, c.i - rr * 0.35);
      ctx.fillStyle = INK; ctx.fillText(String(i + 1), c.j + rr + 2 * u, c.i - rr * 0.35);
    }
  });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

const raggio = (P) => 5 + 4.2 * Math.sqrt(Math.max(P, 0));
function coloreSigma(s, P) {
  if (P < 0.05) return '#8d8a84';                       // città abbandonata
  const t = Math.max(0, Math.min(1, (0.8 - s) / 0.4));   // 0 = bene, 1 = fame
  const a = [255, 255, 255], b = [192, 57, 43];
  return `rgb(${a.map((v, q) => Math.round(v + t * (b[q] - v))).join(',')})`;
}

// ---------------------------------------------------------------------
// grafici
// ---------------------------------------------------------------------
function misura(c) {                 // canvas alla risoluzione dello schermo
  const d = window.devicePixelRatio || 1, w = Math.round(c.clientWidth * d);
  if (w > 0 && c.width !== w) { c.width = w; c.height = Math.round(w * 0.5); }
  return d;
}

function assi(g, x0, x1, y0, y1, dx, opz = {}) {
  const d = misura(g.canvas);
  const W = g.canvas.width, H = g.canvas.height;
  const m = { l: 40 * d, r: (opz.destra ? 34 : 10) * d, t: 8 * d, b: 24 * d };
  const X = (x) => m.l + (x - x0) / (x1 - x0 || 1) * (W - m.l - m.r);
  const Y = (y) => H - m.b - (y - y0) / (y1 - y0 || 1) * (H - m.t - m.b);
  g.clearRect(0, 0, W, H);
  g.font = `${12.5 * d}px "Alegreya Sans", system-ui, sans-serif`;
  g.strokeStyle = '#d9e0e3'; g.lineWidth = d; g.fillStyle = '#5b6b76';
  const passo = scalaTacche(y1 - y0);
  g.textAlign = 'right'; g.textBaseline = 'middle';
  for (let y = Math.ceil(y0 / passo) * passo; y <= y1 + 1e-9; y += passo) {
    g.beginPath(); g.moveTo(m.l, Y(y)); g.lineTo(W - m.r, Y(y)); g.stroke();
    g.fillText(fmt(y, passo < 1 ? 1 : 0), m.l - 5 * d, Y(y));
  }
  g.textAlign = 'center'; g.textBaseline = 'top';
  for (let x = Math.ceil(x0 / dx) * dx; x <= x1 + 1e-9; x += dx) g.fillText(String(Math.round(x)), X(x), H - m.b + 5 * d);
  return { X, Y, m, W, H, d };
}
function scalaTacche(span) {
  const grezzo = span / 4, p = 10 ** Math.floor(Math.log10(grezzo || 1));
  return [1, 2, 2.5, 5, 10].map((v) => v * p).find((v) => v >= grezzo);
}
function curva(g, X, Y, xs, ys, colore, lw = 2, dash = []) {
  const d = window.devicePixelRatio || 1;
  g.strokeStyle = colore; g.lineWidth = lw * d * 0.75; g.setLineDash(dash.map((v) => v * d));
  g.beginPath();
  xs.forEach((x, q) => (q ? g.lineTo(X(x), Y(ys[q])) : g.moveTo(X(x), Y(ys[q]))));
  g.stroke(); g.setLineDash([]);
}

function finestra() {
  const t = storia.t, fine = t[t.length - 1], inizio = Math.max(0, fine - 300);
  let q0 = 0;
  while (q0 < t.length - 1 && t[q0] < inizio) q0++;
  return { q0, x0: t[q0], x1: Math.max(t[q0] + 50, fine) };
}

function graficoTotale() {
  const g = $('#g-tot').getContext('2d');
  if (!storia) return;
  const { q0, x0, x1 } = finestra();
  const tot = storia.tot.slice(q0);
  const y1 = Math.max(P_ISOLA * 1.05, ...tot) * 1.02;
  const span = x1 - x0;
  const { X, Y } = assi(g, x0, x1, 0, y1, span > 200 ? 50 : span > 80 ? 20 : 10);
  curva(g, X, Y, [x0, x1], [P_ISOLA, P_ISOLA], '#5b6b76', 1.5, [2, 4]);
  curva(g, X, Y, [x0, x1], [isoEq, isoEq], '#5b6b76', 1.5, [8, 6]);
  curva(g, X, Y, storia.t.slice(q0), tot, INK, 2.5);
}

function graficoCitta() {
  if (scelta < 0 || !storia) return;
  const g = $('#g-citta').getContext('2d');
  const { q0, x0, x1 } = finestra();
  const P = storia.P.slice(q0).map((v) => v[scelta]);
  const pmax = Math.max(1, ...P) * 1.1;
  const span = x1 - x0;
  const { X, Y, W, m, d } = assi(g, x0, x1, 0, pmax, span > 200 ? 50 : span > 80 ? 20 : 10, { destra: true });
  const ts = storia.t.slice(q0);
  for (let r = 0; r < 3; r++) curva(g, X, (v) => Y(v * pmax), ts, storia.RK.slice(q0).map((v) => v[scelta][r]), COLORI_R[r], 1.8);
  curva(g, X, Y, ts, P, INK, 2.5);
  g.fillStyle = '#5b6b76'; g.textAlign = 'left'; g.textBaseline = 'middle';
  for (const v of [0, 0.5, 1]) g.fillText(fmt(v, 1), W - m.r + 5 * d, Y(v * pmax));
}

// ---------------------------------------------------------------------
// numeri e scheda della città
// ---------------------------------------------------------------------
function numeri() {
  if (!eco) return;
  const tot = eco.P.reduce((a, b) => a + b, 0);
  const s = eco.sigma.reduce((a, b, i) => a + b * eco.P[i], 0) / (tot || 1);
  const dati = [
    ['abitanti (migliaia)', fmt(tot)],
    ['da sole all\'equilibrio', fmt(isoEq)],
    ['merci spedite all\'anno', fmt(eco.spedito)],
    ['perse per strada', eco.spedito > 0.01 ? `${Math.round(100 * eco.persi / eco.spedito)}%` : '—'],
    ['soddisfazione media', fmt(s, 2)],
  ];
  $('#numeri').innerHTML = dati.map(([t, v]) => `<div><dt>${t}</dt><dd>${v}</dd></div>`).join('');
  $('#anno').textContent = `anno ${Math.floor(eco.t)}`;
}

function scheda() {
  const corpo = $('#s-corpo');
  if (scelta < 0 || !eco) {
    $('#s-nome').textContent = 'Nessuna città scelta';
    $('#s-sotto').textContent = 'Clicca una città sulla mappa.';
    corpo.hidden = true;
    return;
  }
  corpo.hidden = false;
  $('#s-nome').textContent = `Città ${scelta + 1}`;
  const d = $('#s-disastri');
  if (d.dataset.citta !== String(scelta)) {
    d.dataset.citta = scelta;
    d.innerHTML = Object.entries(CATASTROFI).map(([k, c]) => `<button type="button" data-tipo="${k}" title="${c.effetto}">${c.nome}</button>`).join('');
  }
  aggiornaScheda();
}

function aggiornaScheda() {
  if (scelta < 0 || !eco) return;
  const i = scelta, n = eco.n;
  const msy = eco.msy()[i];
  $('#s-sotto').innerHTML = `${fmt(eco.P[i], 2)} mila abitanti · soddisfazione ${fmt(eco.sigma[i], 2)}` +
    (eco.pagare && isFinite(eco.lam) ? ` · denaro ${fmt(eco.W[i], 1)}` : '') +
    `<br>Da sola sfamerebbe al massimo ${fmt(Math.min(...msy), 1)} mila abitanti (limite: ${NOMI_R[msy.indexOf(Math.min(...msy))]}).`;
  const righe = [0, 1, 2].map((r) => {
    let saldo = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const e = isFinite(eco.lam) && isFinite(eco.T[j][i]) ? Math.exp(-eco.lam * eco.T[j][i]) : 0;
      saldo += eco.F[j][i][r] * e - eco.F[i][j][r];
    }
    const mesi = 12 * eco.S[i][r] / Math.max(eco.P[i], 1e-6);
    const sal = Math.abs(saldo) < 0.005 ? '—' : `${saldo > 0 ? '+' : '−'}${fmt(Math.abs(saldo), 2)}`;
    return `<tr><td><span class="pallino" style="background:${COLORI_R[r]}"></span>${NOMI_R[r]}</td>` +
      `<td>${fmt(eco.R[i][r] / eco.K[i][r], 2)}</td><td>${eco.P[i] > 1e-3 ? `${fmt(Math.min(mesi, 99), 1)} mesi` : '—'}</td>` +
      `<td>${fmt(eco.prezzo(i, r), 1)}</td><td>${sal}</td></tr>`;
  });
  $('#s-righe').innerHTML = righe.join('');
}

// ---------------------------------------------------------------------
// interazione con la mappa
// ---------------------------------------------------------------------
function inGriglia(ev) {
  const b = tela.getBoundingClientRect();
  return [(ev.clientX - b.left) / b.width * R.N, (ev.clientY - b.top) / b.height * R.N, R.N / b.width];
}

function trova(ev) {
  if (!R || !eco) return null;
  const [x, y, pxSchermo] = inGriglia(ev);
  const u = R.N / 1000;
  let best = null, bd = Infinity;
  R.citta.forEach((c, i) => {
    const d = Math.hypot(c.j - x, c.i - y);
    if (d < raggio(eco.P[i]) * u + 6 * pxSchermo && d < bd) { bd = d; best = { tipo: 'citta', i }; }
  });
  if (best) return best;
  const soglia = 8 * pxSchermo;
  strade.forEach((s, q) => {
    for (let p = 1; p < s.pts.length; p++) {
      const d = distSegmento(x, y, s.pts[p - 1], s.pts[p]);
      if (d < soglia && d < bd) { bd = d; best = { tipo: 'strada', q }; }
    }
  });
  return best;
}
function distSegmento(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}

function descrivi(h) {
  if (!h) return 'Passa sulla mappa: città e strade dicono che cosa fanno.';
  if (h.tipo === 'citta') {
    const i = h.i, saldi = [0, 1, 2].map((r) => {
      let s = 0;
      for (let j = 0; j < eco.n; j++) if (j !== i) s += eco.F[j][i][r] - eco.F[i][j][r];
      return s;
    });
    const esp = NOMI_R.filter((_, r) => saldi[r] < -0.05), imp = NOMI_R.filter((_, r) => saldi[r] > 0.05);
    return `Città ${i + 1}: ${fmt(eco.P[i], 2)} mila abitanti, soddisfazione ${fmt(eco.sigma[i], 2)}` +
      (esp.length ? ` · vende ${esp.join(' e ')}` : '') + (imp.length ? ` · compra ${imp.join(' e ')}` : '') + '. Clicca per sceglierla.';
  }
  const q = h.q, [a, b] = R.geo.archi[q];
  const f = flussiStrade[q] || [0, 0, 0];
  const cosa = [0, 1, 2].filter((r) => Math.abs(f[r]) > 0.01)
    .map((r) => `${NOMI_R[r]} ${fmt(Math.abs(f[r]), 2)} verso ${f[r] > 0 ? b + 1 : a + 1}`);
  return `Strada ${a + 1}–${b + 1}: ${fmt(R.geo.D[a][b], 1)} ore di cammino` +
    (chiuse.has(q) ? ' · chiusa da una frana. Clicca per riaprirla.' :
      `${cosa.length ? ` · ${cosa.join(', ')} all'anno` : ' · nessun traffico'}. Clicca per farla franare.`);
}

tela.addEventListener('pointermove', (ev) => {
  const h = trova(ev);
  tela.classList.toggle('punta', !!h);
  $('#lettura').textContent = descrivi(h);
});
tela.addEventListener('pointerleave', () => { $('#lettura').textContent = descrivi(null); });
tela.addEventListener('click', (ev) => {
  const h = trova(ev);
  if (!h) return;
  if (h.tipo === 'citta') { scelta = scelta === h.i ? -1 : h.i; scheda(); graficoCitta(); return; }
  const q = h.q, [a, b] = R.geo.archi[q];
  if (chiuse.has(q)) { chiuse.delete(q); diario(`Anno ${Math.floor(eco.t)}: riaperta la strada ${a + 1}–${b + 1}.`); }
  else { chiuse.add(q); diario(`Anno ${Math.floor(eco.t)}: una <b>frana</b> chiude la strada ${a + 1}–${b + 1}.`); }
  rete = tempiRete(R.citta.length, R.geo.archi, R.geo.D, chiuse);
  eco.T = rete.T;
  $('#lettura').textContent = descrivi(h);
});

$('#s-disastri').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-tipo]');
  if (b && scelta >= 0) colpisci(scelta, b.dataset.tipo);
});

// ---------------------------------------------------------------------
// comandi
// ---------------------------------------------------------------------
$('#gioca').addEventListener('click', () => { inPausa = !inPausa; $('#gioca').textContent = inPausa ? 'Avvia' : 'Pausa'; });
$('#salta').addEventListener('click', () => { if (eco) { avanza(100); calcolaFlussi(); aggiorna(); } });
$('#ricomincia').addEventListener('click', () => { if (R) { chiuse = new Set(); avviaSimulazione(); } });
$('#nuova').addEventListener('click', () => { $('#seme').value = Math.floor(Math.random() * 1e6); nuovaIsola(); });
$('#seme').addEventListener('change', nuovaIsola);
$('#c-citta').addEventListener('change', nuovaIsola);
$('#c-ris').addEventListener('change', nuovaIsola);
$('#ripristina').addEventListener('click', () => {
  const ris = +$('#c-ris').value, seme = +$('#seme').value, citta = +$('#c-citta').value;
  scrivi(INIZIALI);
  if (ris !== INIZIALI.ris || seme !== INIZIALI.seme || citta !== INIZIALI.citta) nuovaIsola();
  else { applicaOpzioni(); inHash(leggi()); }
});
$('#condividi').addEventListener('click', async () => {
  inHash(leggi());
  try { await navigator.clipboard.writeText(location.href); stato('Link copiato'); }
  catch { stato('Copia il link dalla barra degli indirizzi'); }
  setTimeout(() => stato(''), 1800);
});
$('#impostazioni').addEventListener('input', (ev) => {
  etichette();
  if (['seme', 'c-citta', 'c-ris'].includes(ev.target.id)) return;
  applicaOpzioni();
  inHash(leggi());
});
$('#impostazioni').addEventListener('change', (ev) => {
  const id = ev.target.id;
  if (id === 'c-commercio') diario(`Anno ${Math.floor(eco ? eco.t : 0)}: ${ev.target.checked ? 'riprendono' : 'si fermano'} i commerci.`);
  if (id === 'c-migrazioni') diario(`Anno ${Math.floor(eco ? eco.t : 0)}: ${ev.target.checked ? 'le persone possono spostarsi' : 'stop alle migrazioni'}.`);
});

// ---------------------------------------------------------------------
// ciclo principale
// ---------------------------------------------------------------------
let ultimo = performance.now(), ultimoTesto = 0;
function aggiorna() {
  numeri(); graficoTotale(); graficoCitta(); aggiornaScheda();
}
function ciclo(ora) {
  const dt = Math.min(0.1, (ora - ultimo) / 1000);
  ultimo = ora;
  if (eco && !inPausa) {
    avanza(dt * +$('#c-vel').value);
    tAnim += dt;
    calcolaFlussi();
  }
  disegna();
  if (eco && ora - ultimoTesto > 200) { ultimoTesto = ora; aggiorna(); }
  requestAnimationFrame(ciclo);
}

function dimensiona() {
  const b = tela.getBoundingClientRect();
  const W = Math.min(2048, Math.round(b.width * (window.devicePixelRatio || 1)));
  if (W > 0 && tela.width !== W) { tela.width = tela.height = W; }
}
new ResizeObserver(dimensiona).observe(tela);

scrivi(daHash());
nuovaIsola();
requestAnimationFrame(ciclo);
