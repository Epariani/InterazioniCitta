// =====================================================================
//  isola.js — generatore di isole da una passeggiata aleatoria
//  (lo stesso della casella 3, con poche esportazioni in più per economia.js)
//
//  passeggiata  ->  densità dei passaggi  ->  rilievo  ->  coste frattali
//  ->  mare, laghi, fiumi  ->  città  ->  strade di minimo sforzo
//
//  Nessuna dipendenza. Tutte le funzioni lavorano su griglie N x N
//  memorizzate per righe in typed array (indice = riga * N + colonna).
// =====================================================================

export const PREDEFINITI = {
  seme: 1,
  passi: 1e6,          // numero di passi della passeggiata
  direzioni: 8,        // 0 = qualunque direzione (cerchio intero)
  risoluzione: 1536,   // pixel per lato (512, 768, 1024, 1536 o 2048)
  margine: 0.15,       // spazio attorno alla traiettoria (frazione del lato)
  latoKm: 40,          // larghezza della mappa
  quotaMax: 2000,      // metri della cima più alta
  livelloMare: 0.12,   // quota normalizzata del mare
  coste: 0.07,         // ampiezza del rumore frattale sulla costa
  hurst: 0.75,         // esponente di Hurst delle coste (dimensione ~ 2 - H)
  micro: 0.008,        // micro-rilievo: fa scorrere i fiumi in modo naturale
  sogliaFiumiKm2: 2.4, // area drenata oltre la quale nasce un fiume
  quotaSorgenti: 150,  // metri: sotto questa quota non nasce nessun fiume
  maxCitta: 14,
  distanzaCittaKm: 3.6,
  esigenza: 0.25,      // una città nasce solo se l'idoneità supera questa frazione del massimo
  spanner: 1.4,        // fattore t della rete; Infinity = albero minimo
};

// ---------------------------------------------------------------------
// numeri casuali riproducibili
// ---------------------------------------------------------------------
function mescola(a) {               // hash intero a 32 bit
  a = Math.imul(a ^ (a >>> 16), 0x7feb352d);
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b);
  return (a ^ (a >>> 16)) >>> 0;
}

export function generatore(seme, canale = 0) {   // mulberry32
  let s = mescola((seme | 0) ^ mescola(canale + 0x9e3779b9)) || 1;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------
// 1. passeggiata aleatoria in d direzioni
// ---------------------------------------------------------------------
export function passeggiata(n, d, rnd) {
  const P = new Float64Array(2 * (n + 1));
  let x = 0, y = 0;
  const cs = [], sn = [];
  for (let j = 0; j < d; j++) { cs.push(Math.cos(2 * Math.PI * j / d)); sn.push(Math.sin(2 * Math.PI * j / d)); }
  for (let k = 1; k <= n; k++) {
    if (d > 0) {
      const j = Math.floor(rnd() * d);
      x += cs[j]; y += sn[j];
    } else {
      const a = 2 * Math.PI * rnd();
      x += Math.cos(a); y += Math.sin(a);
    }
    P[2 * k] = x; P[2 * k + 1] = y;
  }
  return P;
}

// ---------------------------------------------------------------------
// 2. densità: tempo trascorso in ogni pixel
// ---------------------------------------------------------------------
export function densita(P, N, margine) {
  const n = P.length / 2 - 1;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k <= n; k++) {
    const x = P[2 * k], y = P[2 * k + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const lato = Math.max(x1 - x0, y1 - y0, 1) * (1 + 2 * margine);
  const ox = (x0 + x1) / 2 - lato / 2, oy = (y0 + y1) / 2 - lato / 2;
  const pix = lato / N;
  // sotto-passi distanti meno di mezzo pixel: si conta il passaggio, non solo il vertice
  const m = Math.max(1, Math.min(200, Math.ceil(2 / pix)));
  const rho = new Float32Array(N * N);
  const w = 1 / m;
  for (let k = 0; k < n; k++) {
    const ax = P[2 * k], ay = P[2 * k + 1];
    const dx = P[2 * k + 2] - ax, dy = P[2 * k + 3] - ay;
    for (let t = 0; t < m; t++) {
      const f = (t + 0.5) / m;
      let c = Math.floor((ax + f * dx - ox) / pix);
      let r = N - 1 - Math.floor((ay + f * dy - oy) / pix);
      if (c < 0) c = 0; else if (c >= N) c = N - 1;
      if (r < 0) r = 0; else if (r >= N) r = N - 1;
      rho[r * N + c] += w;
    }
  }
  return { rho, origine: [ox, oy], lato };
}

// ---------------------------------------------------------------------
// lisciatura gaussiana approssimata con tre medie mobili (O(N^2) per scala)
// ---------------------------------------------------------------------
function raggiBox(sigma, k = 3) {
  const wIdeal = Math.sqrt((12 * sigma * sigma / k) + 1);
  let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - k * wl * wl - 4 * k * wl - 3 * k) / (-4 * wl - 4);
  const mm = Math.round(mIdeal);
  const out = [];
  for (let i = 0; i < k; i++) out.push(((i < mm ? wl : wu) - 1) / 2);
  return out;
}

function boxOrizz(src, dst, N, r) {      // zeri fuori dalla griglia
  const inv = 1 / (2 * r + 1);
  for (let i = 0; i < N; i++) {
    const o = i * N;
    let acc = 0;
    for (let j = 0; j <= r && j < N; j++) acc += src[o + j];
    for (let j = 0; j < N; j++) {
      dst[o + j] = acc * inv;
      const a = j + r + 1, b = j - r;
      if (a < N) acc += src[o + a];
      if (b >= 0) acc -= src[o + b];
    }
  }
}

function boxVert(src, dst, N, r) {
  const inv = 1 / (2 * r + 1);
  for (let j = 0; j < N; j++) {
    let acc = 0;
    for (let i = 0; i <= r && i < N; i++) acc += src[i * N + j];
    for (let i = 0; i < N; i++) {
      dst[i * N + j] = acc * inv;
      const a = i + r + 1, b = i - r;
      if (a < N) acc += src[a * N + j];
      if (b >= 0) acc -= src[b * N + j];
    }
  }
}

export function gauss(src, N, sigma) {
  let a = Float32Array.from(src), b = new Float32Array(N * N);
  for (const r of raggiBox(sigma)) {
    if (r < 1) continue;
    boxOrizz(a, b, N, r); boxVert(b, a, N, r);
  }
  return a;
}

// ---------------------------------------------------------------------
// 3. rilievo: media pesata di più scale, compressa con una radice
// ---------------------------------------------------------------------
const SIGMI = [2, 4, 8, 16, 32, 64];
const PESI = [0.05, 0.08, 0.12, 0.2, 0.25, 0.3];

export function rilievo(rho, N) {
  const h = new Float32Array(N * N);
  const s = N / 1000;
  let somma = 0;
  for (let q = 0; q < SIGMI.length; q++) {
    const u = gauss(rho, N, SIGMI[q] * s);
    let mx = 0;
    for (let i = 0; i < u.length; i++) if (u[i] > mx) mx = u[i];
    const w = PESI[q]; somma += w;
    if (mx <= 0) continue;
    for (let i = 0; i < u.length; i++) h[i] += w * Math.sqrt(Math.max(u[i], 0) / mx);
  }
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < h.length; i++) { h[i] /= somma; if (h[i] < lo) lo = h[i]; if (h[i] > hi) hi = h[i]; }
  const k = hi > lo ? 1 / (hi - lo) : 0;
  for (let i = 0; i < h.length; i++) h[i] = (h[i] - lo) * k;
  return h;
}

// ---------------------------------------------------------------------
// 4. campi frattali (rumore a ottave con ampiezza lambda^H)
// ---------------------------------------------------------------------
export function frattale(N, H, lmax, seme, canale) {
  const f = new Float32Array(N * N);
  let oct = 0;
  for (let lam = lmax; lam >= 2; lam /= 2, oct++) {
    const amp = Math.pow(lam, H);
    const G = Math.ceil(N / lam) + 2;
    const rnd = generatore(seme, canale * 1000 + oct);
    const V = new Float32Array(G * G);
    for (let i = 0; i < V.length; i++) V[i] = rnd() * 2 - 1;
    const sx = rnd() * lam, sy = rnd() * lam;            // scostamento casuale della griglia
    for (let i = 0; i < N; i++) {
      const gy = (i + sy) / lam, iy = Math.floor(gy), ty = gy - iy;
      const wy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
      for (let j = 0; j < N; j++) {
        const gx = (j + sx) / lam, ix = Math.floor(gx), tx = gx - ix;
        const wx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
        const p = iy * G + ix;
        const a = V[p] + wx * (V[p + 1] - V[p]);
        const b = V[p + G] + wx * (V[p + G + 1] - V[p + G]);
        f[i * N + j] += amp * (a + wy * (b - a));
      }
    }
  }
  let m = 0, s2 = 0;
  for (let i = 0; i < f.length; i++) m += f[i];
  m /= f.length;
  for (let i = 0; i < f.length; i++) s2 += (f[i] - m) * (f[i] - m);
  const sd = Math.sqrt(s2 / f.length) || 1;
  for (let i = 0; i < f.length; i++) f[i] = (f[i] - m) / sd;
  return f;
}

export function frastaglia(h, N, p) {
  const s = N / 1000, L = p.livelloMare;
  // prima ottava a 50 e 20 pixel (su 1000): il rumore a ottave ha già molta energia
  // su scale più grandi della sua griglia. Così la costa ha dimensione ~1.2, come
  // con il campo spettrale con taglio a 150 pixel usato nell'articolo.
  const ec = frattale(N, p.hurst, 50 * s, p.seme, 1);
  const em = frattale(N, 0.6, 20 * s, p.seme, 2);
  const out = new Float32Array(N * N);
  for (let i = 0; i < out.length; i++) {
    let v = h[i];
    const t = (v - L) / 0.06;
    v += p.coste * ec[i] * Math.exp(-t * t);
    const fin = Math.min(1, Math.max(0, (v - (L - 0.06)) / 0.06));
    v += p.micro * em[i] * fin;
    out[i] = v > 0 ? v : 0;
  }
  return out;
}

export function quota(h, p) {                          // metri sopra il mare
  const L = p.livelloMare, z = new Float32Array(h.length);
  for (let i = 0; i < h.length; i++) {
    const t = (h[i] - L) / (1 - L);
    z[i] = t > 0 ? p.quotaMax * t * t : 0;
  }
  return z;
}

// ---------------------------------------------------------------------
// coda di priorità (min-heap) su typed array, con crescita automatica
// ---------------------------------------------------------------------
export class Coda {
  constructor(cap = 1024) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0; }
  push(key, val) {
    if (this.n === this.k.length) {
      const k = new Float64Array(this.n * 2); k.set(this.k); this.k = k;
      const v = new Int32Array(this.n * 2); v.set(this.v); this.v = v;
    }
    let i = this.n++;
    const K = this.k, V = this.v;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] <= key) break;
      K[i] = K[p]; V[i] = V[p]; i = p;
    }
    K[i] = key; V[i] = val;
  }
  pop() {                                  // restituisce il valore; la chiave in this.ultima
    const K = this.k, V = this.v;
    const top = V[0]; this.ultima = K[0];
    const key = K[--this.n], val = V[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && K[c + 1] < K[c]) c++;
      if (K[c] >= key) break;
      K[i] = K[c]; V[i] = V[c]; i = c;
    }
    K[i] = key; V[i] = val;
    return top;
  }
}

const DI8 = [-1, -1, -1, 0, 0, 1, 1, 1], DJ8 = [-1, 0, 1, -1, 1, -1, 0, 1];

// ---------------------------------------------------------------------
// 5. acqua: priority-flood (Barnes et al. 2014), D8, area drenata
// ---------------------------------------------------------------------
export function idrografia(h, N, p) {
  const L = p.livelloMare, NN = N * N;
  const mare = new Uint8Array(NN);
  for (let i = 0; i < NN; i++) mare[i] = h[i] < L ? 1 : 0;

  // riempimento delle depressioni
  const F = Float32Array.from(h);
  const chiuso = new Uint8Array(NN);
  const coda = new Coda(1 << 16);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const c = i * N + j;
    if (mare[c] || i === 0 || j === 0 || i === N - 1 || j === N - 1) chiuso[c] = 1;
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const c = i * N + j;
    if (!chiuso[c]) continue;
    for (let q = 0; q < 8; q++) {
      const a = i + DI8[q], b = j + DJ8[q];
      if (a >= 0 && b >= 0 && a < N && b < N && !chiuso[a * N + b]) { coda.push(F[c], c); break; }
    }
  }
  const ordine = new Int32Array(NN);
  let no = 0;
  const eps = 1e-6;
  while (coda.n) {
    const c = coda.pop(), q0 = coda.ultima;
    ordine[no++] = c;
    const i = (c / N) | 0, j = c - i * N;
    for (let q = 0; q < 8; q++) {
      const a = i + DI8[q], b = j + DJ8[q];
      if (a < 0 || b < 0 || a >= N || b >= N) continue;
      const v = a * N + b;
      if (chiuso[v]) continue;
      chiuso[v] = 1;
      if (F[v] <= q0) F[v] = q0 + eps;
      coda.push(F[v], v);
    }
  }

  // direzione di discesa più ripida (D8)
  const dest = new Int32Array(NN).fill(-1);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const c = i * N + j;
    if (mare[c]) continue;
    let best = 0;
    for (let q = 0; q < 8; q++) {
      const a = i + DI8[q], b = j + DJ8[q];
      if (a < 0 || b < 0 || a >= N || b >= N) continue;
      const v = a * N + b;
      const s = (F[c] - F[v]) / (q === 1 || q === 3 || q === 4 || q === 6 ? 1 : Math.SQRT2);
      if (s > best) { best = s; dest[c] = v; }
    }
  }

  // area drenata: l'ordine del flood (dal basso) letto al contrario va da monte a valle
  const A = new Float32Array(NN);
  for (let i = 0; i < NN; i++) A[i] = mare[i] ? 0 : 1;
  for (let k = no - 1; k >= 0; k--) {
    const c = ordine[k], t = dest[c];
    if (t >= 0) A[t] += A[c];
  }

  // conche: depressioni riempite più profonde di una soglia, almeno 30 px (a 1000 px)
  const conca = new Uint8Array(NN);
  for (let i = 0; i < NN; i++) conca[i] = !mare[i] && F[i] - h[i] > 0.004 ? 1 : 0;
  rimuoviPiccoli(conca, N, Math.round(30 * (N / 1000) ** 2));
  const etichetta = etichette(conca, N);

  // fiumi: nascono solo da una sorgente sopra p.quotaSorgenti (in collina o in
  // montagna) che drena già più della soglia, e da lì scendono fino al mare
  const pixKm2 = (p.latoKm / N) ** 2;
  const soglia = p.sogliaFiumiKm2 / pixKm2;
  const rete = new Uint8Array(NN);
  for (let k = no - 1; k >= 0; k--) {             // da monte a valle
    const c = ordine[k];
    if (!rete[c] && A[c] > soglia && !conca[c]) {
      const t = (h[c] - L) / (1 - L);
      if (t > 0 && p.quotaMax * t * t >= p.quotaSorgenti) rete[c] = 1;
    }
    if (rete[c] && dest[c] >= 0) rete[dest[c]] = 1;
  }
  for (let i = 0; i < NN; i++) if (mare[i]) rete[i] = 0;

  // laghi: solo le conche in cui entra un fiume; l'acqua esce dal punto di
  // sfioro, quindi ogni lago ha anche un emissario. Le altre conche restano asciutte.
  const alimentata = new Uint8Array(etichetta.n + 1);
  for (let i = 0; i < NN; i++) {
    if (!rete[i] || conca[i]) continue;
    const t = dest[i];
    if (t >= 0 && conca[t]) alimentata[etichetta.lab[t]] = 1;
  }
  const lago = new Uint8Array(NN), fiume = new Uint8Array(NN);
  for (let i = 0; i < NN; i++) {
    lago[i] = conca[i] && alimentata[etichetta.lab[i]] ? 1 : 0;
    fiume[i] = rete[i] && !lago[i] ? 1 : 0;
  }
  return { mare, lago, fiume, dest };
}

function rimuoviPiccoli(M, N, minimo) {          // componenti 4-connesse
  const vis = new Uint8Array(M.length), pila = new Int32Array(M.length);
  for (let s = 0; s < M.length; s++) {
    if (!M[s] || vis[s]) continue;
    let top = 0, k = 0; pila[top++] = s; vis[s] = 1;
    const comp = [];
    while (top) {
      const c = pila[--top]; comp.push(c); k++;
      const i = (c / N) | 0, j = c - i * N;
      if (i > 0 && M[c - N] && !vis[c - N]) { vis[c - N] = 1; pila[top++] = c - N; }
      if (i < N - 1 && M[c + N] && !vis[c + N]) { vis[c + N] = 1; pila[top++] = c + N; }
      if (j > 0 && M[c - 1] && !vis[c - 1]) { vis[c - 1] = 1; pila[top++] = c - 1; }
      if (j < N - 1 && M[c + 1] && !vis[c + 1]) { vis[c + 1] = 1; pila[top++] = c + 1; }
    }
    if (k < minimo) for (const c of comp) M[c] = 0;
  }
}

function etichette(M, N) {                         // componenti 4-connesse: lab[i] in 1..n
  const lab = new Int32Array(M.length), pila = new Int32Array(M.length);
  let n = 0;
  for (let s = 0; s < M.length; s++) {
    if (!M[s] || lab[s]) continue;
    n++;
    let top = 0; pila[top++] = s; lab[s] = n;
    while (top) {
      const c = pila[--top], i = (c / N) | 0, j = c - i * N;
      if (i > 0 && M[c - N] && !lab[c - N]) { lab[c - N] = n; pila[top++] = c - N; }
      if (i < N - 1 && M[c + N] && !lab[c + N]) { lab[c + N] = n; pila[top++] = c + N; }
      if (j > 0 && M[c - 1] && !lab[c - 1]) { lab[c - 1] = n; pila[top++] = c - 1; }
      if (j < N - 1 && M[c + 1] && !lab[c + 1]) { lab[c + 1] = n; pila[top++] = c + 1; }
    }
  }
  return { lab, n };
}

export function contaComponenti(M, N, minimo = 1) {
  const C = Uint8Array.from(M);
  if (minimo > 1) rimuoviPiccoli(C, N, minimo);
  const vis = new Uint8Array(C.length), pila = new Int32Array(C.length);
  let n = 0;
  for (let s = 0; s < C.length; s++) {
    if (!C[s] || vis[s]) continue;
    n++;
    let top = 0; pila[top++] = s; vis[s] = 1;
    while (top) {
      const c = pila[--top], i = (c / N) | 0, j = c - i * N;
      if (i > 0 && C[c - N] && !vis[c - N]) { vis[c - N] = 1; pila[top++] = c - N; }
      if (i < N - 1 && C[c + N] && !vis[c + N]) { vis[c + N] = 1; pila[top++] = c + N; }
      if (j > 0 && C[c - 1] && !vis[c - 1]) { vis[c - 1] = 1; pila[top++] = c - 1; }
      if (j < N - 1 && C[c + 1] && !vis[c + 1]) { vis[c + 1] = 1; pila[top++] = c + 1; }
    }
  }
  return n;
}

// ---------------------------------------------------------------------
// utilità: pendenza, somme su finestre, trasformata della distanza
// ---------------------------------------------------------------------
export function pendenza(z, N, pixM) {
  const s = new Float32Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const c = i * N + j;
    const gx = j === 0 ? z[c + 1] - z[c] : j === N - 1 ? z[c] - z[c - 1] : (z[c + 1] - z[c - 1]) / 2;
    const gy = i === 0 ? z[c + N] - z[c] : i === N - 1 ? z[c] - z[c - N] : (z[c + N] - z[c - N]) / 2;
    s[c] = Math.hypot(gx, gy) / pixM;
  }
  return s;
}

function mediaFinestra(M, N, R) {         // media su (2R+1)^2, zeri fuori
  const S = new Float64Array((N + 1) * (N + 1));
  for (let i = 0; i < N; i++) {
    let riga = 0;
    for (let j = 0; j < N; j++) {
      riga += M[i * N + j];
      S[(i + 1) * (N + 1) + j + 1] = S[i * (N + 1) + j + 1] + riga;
    }
  }
  const out = new Float32Array(N * N), area = (2 * R + 1) ** 2;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const a = Math.max(0, i - R), b = Math.min(N, i + R + 1);
    const c = Math.max(0, j - R), d = Math.min(N, j + R + 1);
    out[i * N + j] = (S[b * (N + 1) + d] - S[a * (N + 1) + d] - S[b * (N + 1) + c] + S[a * (N + 1) + c]) / area;
  }
  return out;
}

function edt1d(f, n, d, v, z) {           // Felzenszwalb & Huttenlocher
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s;
    for (;;) {
      const r = v[k];
      s = ((f[q] + q * q) - (f[r] + r * r)) / (2 * q - 2 * r);
      if (s <= z[k]) { k--; if (k < 0) { k = 0; break; } } else break;
    }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    d[q] = (q - r) * (q - r) + f[r];
  }
}

export function distanza(M, N) {           // distanza (pixel) dal più vicino pixel con M = 1
  const INF = 1e12, D = new Float64Array(N * N);
  for (let i = 0; i < D.length; i++) D[i] = M[i] ? 0 : INF;
  const f = new Float64Array(N), d = new Float64Array(N), v = new Int32Array(N), z = new Float64Array(N + 1);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) f[i] = D[i * N + j];
    edt1d(f, N, d, v, z);
    for (let i = 0; i < N; i++) D[i * N + j] = d[i];
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) f[j] = D[i * N + j];
    edt1d(f, N, d, v, z);
    for (let j = 0; j < N; j++) D[i * N + j] = Math.sqrt(d[j]);
  }
  return D;
}

// ---------------------------------------------------------------------
// 6. città: idoneità e scelta golosa di punti distanti
// ---------------------------------------------------------------------
export function idoneita(h, acqua, N, p) {
  const pixM = p.latoKm * 1000 / N;
  const z = quota(h, p), s = pendenza(z, N, pixM);
  const { mare, lago, fiume } = acqua;
  const NN = N * N;
  const piano = new Uint8Array(NN), dolce = new Uint8Array(NN);
  for (let i = 0; i < NN; i++) {
    const bagnato = mare[i] || lago[i] || fiume[i];
    piano[i] = !bagnato && s[i] < 0.06 ? 1 : 0;
    dolce[i] = lago[i] || fiume[i] ? 1 : 0;
  }
  const R = Math.max(1, Math.round(500 / pixM));         // quadrato di 1 km
  const spazio = mediaFinestra(piano, N, R);
  const dD = distanza(dolce, N), dM = distanza(mare, N);
  const d0 = 400 / pixM;
  const S = new Float32Array(NN);
  for (let i = 0; i < NN; i++) {
    if (mare[i] || lago[i] || fiume[i]) continue;
    const alt = Math.min(1, z[i] / 30) * Math.exp(-z[i] / 700);
    const vic = Math.max(Math.exp(-dD[i] / d0), 0.35 * Math.exp(-dM[i] / d0));
    S[i] = spazio[i] * spazio[i] * alt * vic;
  }
  return { S, z, pendenza: s };
}

export function scegliCitta(S, N, p) {
  const pixKm = p.latoKm / N;
  const dmin = p.distanzaCittaKm / pixKm, dmin2 = dmin * dmin;
  const T = Float32Array.from(S);
  let smax = 0;
  for (let i = 0; i < T.length; i++) if (T[i] > smax) smax = T[i];
  const citta = [];
  while (citta.length < p.maxCitta && smax > 0) {
    let k = 0, best = -1;
    for (let i = 0; i < T.length; i++) if (T[i] > best) { best = T[i]; k = i; }
    if (best < p.esigenza * smax || best <= 0) break;
    const ci = (k / N) | 0, cj = k - ci * N;
    citta.push({ i: ci, j: cj, s: best });
    const r = Math.ceil(dmin);
    for (let a = Math.max(0, ci - r); a <= Math.min(N - 1, ci + r); a++)
      for (let b = Math.max(0, cj - r); b <= Math.min(N - 1, cj + r); b++)
        if ((a - ci) ** 2 + (b - cj) ** 2 < dmin2) T[a * N + b] = 0;
  }
  return citta;
}

// ---------------------------------------------------------------------
// 7. strade: costo di Tobler, Dijkstra a 16 vicini, spanner goloso
// ---------------------------------------------------------------------
export const tobler = (s) => 6 * Math.exp(-3.5 * Math.abs(s + 0.05));   // km/h

export const MOSSE = (() => {
  const m = [];
  for (const [a, b] of [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1],
    [-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
    let a1 = 0, b1 = 0;
    if (Math.abs(a) + Math.abs(b) === 3) {           // mossa del cavallo: pixel attraversati
      if (Math.abs(a) === 2) a1 = Math.sign(a); else b1 = Math.sign(b);
    }
    m.push({ a, b, L: Math.hypot(a, b), cav: Math.abs(a) + Math.abs(b) === 3, a1, b1 });
  }
  return m;
})();

export function costoStrade(pend, acqua, N, f) {
  // costo (ore al metro) su una griglia ridotta di un fattore f, per velocità
  const Nr = N / f, c = new Float32Array(Nr * Nr);
  const piano = 1 / tobler(0) / 1000;
  for (let I = 0; I < Nr; I++) for (let J = 0; J < Nr; J++) {
    let acquaN = 0, mx = 0;
    for (let a = 0; a < f; a++) for (let b = 0; b < f; b++) {
      const k = (I * f + a) * N + J * f + b;
      if (acqua.mare[k] || acqua.lago[k]) { acquaN++; continue; }
      const s = pend[k];
      let v = 0.5 * (1 / tobler(s) + 1 / tobler(-s)) / 1000;
      if (acqua.fiume[k]) v *= 10;                      // ponte
      if (v > mx) mx = v;
    }
    c[I * Nr + J] = acquaN * 2 > f * f ? 25 * piano : mx; // traghetto
  }
  return c;
}

function dijkstra(c, Nr, pixM, sorgente, bersagli) {
  const NN = Nr * Nr;
  const dist = new Float64Array(NN).fill(Infinity), pred = new Int32Array(NN).fill(-1);
  const fatto = new Uint8Array(NN);
  const coda = new Coda(1 << 16);
  dist[sorgente] = 0; coda.push(0, sorgente);
  const mancanti = new Set(bersagli); mancanti.delete(sorgente);
  while (coda.n) {
    const u = coda.pop(), du = coda.ultima;
    if (fatto[u]) continue;
    fatto[u] = 1;
    if (mancanti.delete(u) && mancanti.size === 0) break;
    const i = (u / Nr) | 0, j = u - i * Nr;
    for (const m of MOSSE) {
      const a = i + m.a, b = j + m.b;
      if (a < 0 || b < 0 || a >= Nr || b >= Nr) continue;
      const v = a * Nr + b;
      if (fatto[v]) continue;
      let w;
      if (m.cav) {
        const x1 = (i + m.a1) * Nr + (j + m.b1), x2 = (a - m.a1) * Nr + (b - m.b1);
        w = m.L * pixM * 0.25 * (c[u] + c[v] + c[x1] + c[x2]);
      } else w = m.L * pixM * 0.5 * (c[u] + c[v]);
      const nd = du + w;
      if (nd < dist[v]) { dist[v] = nd; pred[v] = u; coda.push(nd, v); }
    }
  }
  return { dist, pred };
}

export function spannerGoloso(D, t) {
  const K = D.length, coppie = [];
  for (let i = 0; i < K; i++) for (let j = i + 1; j < K; j++) if (isFinite(D[i][j])) coppie.push([D[i][j], i, j]);
  coppie.sort((x, y) => x[0] - y[0]);
  const R = D.map((r, i) => r.map((_, j) => (i === j ? 0 : Infinity)));
  const archi = [];
  for (const [w, i, j] of coppie) {
    // con t infinito si aggiungono solo le strade che collegano parti separate
    if (isFinite(t) ? R[i][j] > t * w : !isFinite(R[i][j])) {
      archi.push([i, j]);
      for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) {
        const v = Math.min(R[a][i] + w + R[j][b], R[a][j] + w + R[i][b]);
        if (v < R[a][b]) R[a][b] = v;
      }
    }
  }
  return { archi, R };
}

function liscia(pts, passate) {                       // media mobile [1 2 1]/4, estremi fermi
  for (let q = 0; q < passate; q++) {
    let px = pts[0][0], py = pts[0][1];
    for (let k = 1; k < pts.length - 1; k++) {
      const x = pts[k][0], y = pts[k][1];
      pts[k] = [(px + 2 * x + pts[k + 1][0]) / 4, (py + 2 * y + pts[k + 1][1]) / 4];
      px = x; py = y;
    }
  }
}

export function reteStradale(pend, acqua, citta, N, p) {
  const f = Math.max(1, Math.round(N / 512)), Nr = N / f;   // strade su una griglia di ~512 nodi per lato
  const pixM = p.latoKm * 1000 / Nr;
  const c = costoStrade(pend, acqua, N, f);
  const idx = citta.map((q) => Math.min(Nr - 1, (q.i / f) | 0) * Nr + Math.min(Nr - 1, (q.j / f) | 0));
  const K = citta.length;
  const D = [], PRED = [];
  for (let a = 0; a < K; a++) {
    const { dist, pred } = dijkstra(c, Nr, pixM, idx[a], idx);
    D.push(idx.map((v) => dist[v]));
    PRED.push(pred);
  }
  for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) {   // simmetrizza
    const m = Math.min(D[a][b], D[b][a]); D[a][b] = D[b][a] = m;
  }
  const { archi, R } = spannerGoloso(D, p.spanner);
  const cammini = [];
  let metri = 0;
  for (const [a, b] of archi) {
    const pr = PRED[a], pts = [];
    let v = idx[b];
    while (v !== -1) {
      const I = (v / Nr) | 0, J = v - I * Nr;
      pts.push([(J + 0.5) * f, (I + 0.5) * f]);
      if (v === idx[a]) break;
      v = pr[v];
    }
    liscia(pts, 3);                                     // toglie gli scalini della griglia ridotta
    for (let k = 1; k < pts.length; k++) metri += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]) * pixM / f;
    // segna i tratti sull'acqua (traghetti)
    const acquaPt = pts.map(([x, y]) => {
      const k = Math.min(N - 1, y | 0) * N + Math.min(N - 1, x | 0);
      return acqua.mare[k] || acqua.lago[k] ? 1 : 0;
    });
    cammini.push({ punti: pts, acqua: acquaPt });
  }
  let rap = 0, nr = 0;
  for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) if (isFinite(D[a][b]) && isFinite(R[a][b]) && D[a][b] > 0) { rap += R[a][b] / D[a][b]; nr++; }
  return { archi, cammini, km: metri / 1000, deviazione: nr ? rap / nr - 1 : 0, D };
}

// ---------------------------------------------------------------------
// tutto insieme
// ---------------------------------------------------------------------
export function genera(param, avanzamento = () => {}) {
  const p = { ...PREDEFINITI, ...param };
  const N = p.risoluzione;
  const t0 = Date.now();
  avanzamento('Passeggiata');
  const P = passeggiata(Math.round(p.passi), p.direzioni, generatore(p.seme, 0));
  avanzamento('Densità dei passaggi');
  const { rho, origine, lato } = densita(P, N, p.margine);
  avanzamento('Rilievo');
  const h0 = rilievo(rho, N);
  avanzamento('Coste');
  const h = frastaglia(h0, N, p);
  avanzamento('Mare, laghi e fiumi');
  const { dest, ...acqua } = idrografia(h, N, p);   // dest serve solo per i controlli
  avanzamento('Città');
  const { S, z, pendenza: pend } = idoneita(h, acqua, N, p);
  const citta = p.maxCitta > 0 ? scegliCitta(S, N, p) : [];
  let rete = { archi: [], cammini: [], km: 0, deviazione: 0 };
  if (citta.length > 1) { avanzamento('Strade'); rete = reteStradale(pend, acqua, citta, N, p); }

  // traccia ridotta per la vista "passeggiata" (al più 40 000 punti)
  const n = P.length / 2 - 1, passo = Math.max(1, Math.ceil(n / 40000));
  const traccia = new Float32Array(2 * (Math.floor(n / passo) + 1));
  for (let k = 0, q = 0; k <= n; k += passo, q++) {
    traccia[2 * q] = (P[2 * k] - origine[0]) / lato * N;
    traccia[2 * q + 1] = N - (P[2 * k + 1] - origine[1]) / lato * N;
  }

  let terra = 0, fiumi = 0, zmax = 0;
  for (let i = 0; i < N * N; i++) {
    if (!acqua.mare[i]) terra++;
    if (acqua.fiume[i]) fiumi++;
    if (z[i] > zmax) zmax = z[i];
  }
  const stat = {
    terra: terra / (N * N),
    laghi: contaComponenti(acqua.lago, N),
    isole: contaComponenti(Uint8Array.from(acqua.mare, (v) => 1 - v), N, Math.round(50 * (N / 1000) ** 2)),
    fiumiKm: fiumi * p.latoKm / N,
    citta: citta.length,
    stradeKm: rete.km,
    collegamenti: rete.archi.length,
    deviazione: rete.deviazione,
    quotaMax: zmax,
    secondi: (Date.now() - t0) / 1000,
  };
  return { p, N, h, z, rho, S, acqua, citta, rete, traccia, stat, pend };
}
