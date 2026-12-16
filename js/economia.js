// =====================================================================
//  economia.js — territori, risorse e il modello delle città
//
//  Lo stesso modello dell'articolo (codice/modello.py):
//    risorsa      dR/dt = g R (1 - R/K) - a P R              (Lotka–Volterra)
//    magazzino    dS/dt = a P R - c P x - delta S + arrivi - partenze
//    soddisfatto  x = S / (S + c P tau),   sigma = (x_grano x_legna x_pesce)^(1/3)
//    popolazione  dP/dt = P (b sigma - m) + migrazioni
//    prezzo       p = c P / S  (l'inverso degli anni di scorta)
//    commercio    da i a j partono kappa S_i (ln p_j - ln p_i - lambda T_ij)^+ all'anno,
//                 arriva la frazione exp(-lambda T_ij); chi compra paga al prezzo di partenza
// =====================================================================
import { Coda, MOSSE, costoStrade, distanza, tobler, quota } from './isola.js?v=16b';

export const RISORSE = ['grano', 'legna', 'pesce'];
export const G = [0.8, 0.08, 0.4];        // rigenerazione (1/anno)
export const DELTA = [0.2, 0.05, 1.0];    // deperimento in magazzino (1/anno)
export const TAU = 0.05, B = 0.25, M = 0.2, P_ISOLA = 100, W0 = 5, DT = 0.01;
const X_STAR = M / B, COP_STAR = TAU * X_STAR / (1 - X_STAR);
export const BISOGNO = DELTA.map((d) => X_STAR + d * COP_STAR);   // raccolto pro capite all'equilibrio
export const TEMPO_MAX = 1.5;             // ore: oltre, un pixel non è di nessuno

// ---------------------------------------------------------------------
// geografia: territori (Voronoi rispetto al tempo di viaggio) e risorse
// ---------------------------------------------------------------------
export function geografia(r) {
  const { N, p, h, acqua, citta, rete, pend } = r;
  const f = Math.max(1, Math.round(N / 512)), Nr = N / f;
  const pixM = p.latoKm * 1000 / Nr;
  const c = costoStrade(pend, acqua, N, f);
  const piano = 1 / tobler(0) / 1000;
  // in barca sull'acqua alla velocità a piedi in piano
  for (let I = 0; I < Nr; I++) for (let J = 0; J < Nr; J++) {
    let w = 0;
    for (let a = 0; a < f; a++) for (let b = 0; b < f; b++) {
      const k = (I * f + a) * N + J * f + b;
      if (acqua.mare[k] || acqua.lago[k]) w++;
    }
    if (2 * w > f * f) c[I * Nr + J] = piano;
  }
  const K = citta.length;
  const idx = citta.map((q) => Math.min(Nr - 1, (q.i / f) | 0) * Nr + Math.min(Nr - 1, (q.j / f) | 0));
  // Dijkstra da tutte le città insieme
  const NN = Nr * Nr;
  const dist = new Float64Array(NN).fill(Infinity), ter = new Int8Array(NN).fill(-1);
  const fatto = new Uint8Array(NN), coda = new Coda(1 << 16);
  idx.forEach((v, q) => { dist[v] = 0; ter[v] = q; coda.push(0, v); });
  while (coda.n) {
    const u = coda.pop(), du = coda.ultima;
    if (fatto[u] || du > TEMPO_MAX) continue;
    fatto[u] = 1;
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
      if (nd < dist[v] && nd <= TEMPO_MAX) { dist[v] = nd; ter[v] = ter[u]; coda.push(nd, v); }
    }
  }
  // strati delle risorse sulla mappa intera, poi sommati per territorio
  const z = quota(h, p), pixFull = p.latoKm * 1000 / N;
  const dCosta = distanza(Uint8Array.from(acqua.mare, (v) => 1 - v), N);   // dal mare alla terra più vicina
  const strati = [new Float32Array(N * N), new Float32Array(N * N), new Float32Array(N * N)];
  const cap = Array.from({ length: K }, () => [0, 0, 0]);
  const areaKm2 = (pixFull / 1000) ** 2;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const k = i * N + j;
    const bagnato = acqua.mare[k] || acqua.lago[k] || acqua.fiume[k];
    const g = !bagnato && pend[k] < 0.06 && z[k] < 400 ? 1 : 0;
    const l = bagnato ? 0 : Math.min(1, Math.max(0, (z[k] - 100) / 150)) * Math.min(1, Math.max(0, (1400 - z[k]) / 400));
    const pe = (acqua.mare[k] && dCosta[k] * pixFull < 1500) || acqua.lago[k] ? 1 : 0;
    strati[0][k] = g; strati[1][k] = l; strati[2][k] = pe;
    const t = ter[Math.min(Nr - 1, (i / f) | 0) * Nr + Math.min(Nr - 1, (j / f) | 0)];
    if (t >= 0) { cap[t][0] += g * areaKm2; cap[t][1] += l * areaKm2; cap[t][2] += pe * areaKm2; }
  }
  return { ter, Nr, f, strati, cap, D: rete.D || [], archi: rete.archi || [] };
}

// tempi di viaggio lungo le strade aperte (Floyd–Warshall sul grafo delle città)
export function tempiRete(K, archi, D, chiuse = new Set()) {
  const T = Array.from({ length: K }, (_, i) => Array.from({ length: K }, (_, j) => (i === j ? 0 : Infinity)));
  const nx = Array.from({ length: K }, (_, i) => Array.from({ length: K }, () => -1));
  archi.forEach(([i, j], k) => {
    if (chiuse.has(k)) return;
    T[i][j] = T[j][i] = D[i][j]; nx[i][j] = j; nx[j][i] = i;
  });
  for (let k = 0; k < K; k++) for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) {
    if (T[i][k] + T[k][j] < T[i][j]) { T[i][j] = T[i][k] + T[k][j]; nx[i][j] = nx[i][k]; }
  }
  // percorsi: per ogni coppia la lista di strade (indice, verso)
  const quale = new Map();
  archi.forEach(([i, j], k) => { if (!chiuse.has(k)) { quale.set(i * K + j, [k, 1]); quale.set(j * K + i, [k, -1]); } });
  const percorsi = [];
  for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) {
    if (i === j || !isFinite(T[i][j])) continue;
    const seq = [];
    let u = i;
    while (u !== j) { const v = nx[u][j]; seq.push(quale.get(u * K + v)); u = v; }
    percorsi.push({ i, j, seq });
  }
  return { T, percorsi };
}

// ---------------------------------------------------------------------
// il modello
// ---------------------------------------------------------------------
export class Economia {
  constructor(cap, T, opz = {}) {
    this.n = cap.length;
    const somma = [0, 1, 2].map((r) => cap.reduce((s, c) => s + c[r], 0) || 1);
    this.K = cap.map((c) => c.map((v, r) => Math.max(1e-6, v * 4 * P_ISOLA * BISOGNO[r] / (G[r] * somma[r]))));
    const mediaK = [0, 1, 2].map((r) => this.K.reduce((s, k) => s + k[r], 0) / this.n);
    this.a = [0, 1, 2].map((r) => 2 * BISOGNO[r] / (mediaK[r] || 1));
    this.T = T;
    this.lam = 0.1; this.kappa = 10; this.mu = 0; this.nu = 0.02; this.pagare = true;
    Object.assign(this, opz);
    this.azzera();
  }

  azzera() {
    const n = this.n;
    this.t = 0;
    this.P = new Float64Array(n).fill(3);
    this.R = this.K.map((k) => k.map((v) => 0.9 * v));
    this.S = Array.from({ length: n }, () => [0, 1, 2].map(() => COP_STAR * 3));
    this.W = new Float64Array(n).fill(W0);
    this.sigma = new Float64Array(n).fill(X_STAR);
    this.x = Array.from({ length: n }, () => [X_STAR, X_STAR, X_STAR]);
    this.F = Array.from({ length: n }, () => Array.from({ length: n }, () => [0, 0, 0]));
    this.persi = 0;          // merce persa per strada (ultimo passo, all'anno)
    this.spedito = 0;
  }

  prezzo(i, r) { return Math.max(this.P[i], 1e-6) / Math.max(this.S[i][r], 1e-9); }

  passo(dt = DT) {
    const n = this.n, { P, R, S, K, a, T, lam } = this;
    const x = this.x, sigma = this.sigma;
    for (let i = 0; i < n; i++) {
      let prod = 1;
      for (let r = 0; r < 3; r++) {
        x[i][r] = S[i][r] / (S[i][r] + P[i] * TAU + 1e-12);
        prod *= x[i][r];
      }
      sigma[i] = Math.cbrt(prod);
    }
    // commercio
    const F = this.F;
    const commercia = isFinite(lam) && this.kappa > 0;
    const lp = Array.from({ length: n }, (_, i) => [0, 1, 2].map((r) => Math.log(this.prezzo(i, r))));
    const uscite = Array.from({ length: n }, () => [0, 0, 0]);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let r = 0; r < 3; r++) {
      let v = 0;
      if (commercia && i !== j && isFinite(T[i][j])) {
        const gap = lp[j][r] - lp[i][r] - lam * T[i][j];
        if (gap > 0) v = this.kappa * S[i][r] * gap;
      }
      F[i][j][r] = v; uscite[i][r] += v;
    }
    if (commercia) {
      for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) {
        const lim = uscite[i][r] * dt > 0 ? Math.min(1, 0.5 * S[i][r] / (uscite[i][r] * dt)) : 1;
        if (lim < 1) for (let j = 0; j < n; j++) F[i][j][r] *= lim;
      }
      if (this.pagare) {
        const spesa = new Float64Array(n), ricavo = new Float64Array(n);
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let r = 0; r < 3; r++)
          spesa[j] += F[i][j][r] * this.prezzo(i, r);
        for (let j = 0; j < n; j++) {
          const g = spesa[j] * dt > 0 ? Math.min(1, this.W[j] / (spesa[j] * dt)) : 1;
          if (g < 1) for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) F[i][j][r] *= g;
        }
        spesa.fill(0);
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let r = 0; r < 3; r++) {
          const v = F[i][j][r] * this.prezzo(i, r);
          spesa[j] += v; ricavo[i] += v;
        }
        for (let i = 0; i < n; i++) this.W[i] = Math.max(0, this.W[i] + dt * (ricavo[i] - spesa[i]));
      }
    }
    const arrivi = Array.from({ length: n }, () => [0, 0, 0]);
    const partenze = Array.from({ length: n }, () => [0, 0, 0]);
    let sped = 0, arr = 0;
    if (commercia) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i === j || !isFinite(T[i][j])) continue;
      const e = Math.exp(-lam * T[i][j]);
      for (let r = 0; r < 3; r++) {
        const v = F[i][j][r];
        if (!v) continue;
        partenze[i][r] += v; arrivi[j][r] += v * e; sped += v; arr += v * e;
      }
    }
    this.spedito = sped; this.persi = sped - arr;
    // migrazioni
    const dPm = new Float64Array(n);
    if (this.mu > 0) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (i === j || !isFinite(T[j][i])) continue;
      const gap = sigma[i] - sigma[j] - this.nu * T[j][i];
      if (gap > 0) { const v = this.mu * P[j] * gap; dPm[j] -= v; dPm[i] += v; }
    }
    for (let i = 0; i < n; i++) {
      for (let r = 0; r < 3; r++) {
        const H = a[r] * P[i] * R[i][r];
        const C = P[i] * x[i][r];
        R[i][r] = Math.max(0, R[i][r] + dt * (G[r] * R[i][r] * (1 - R[i][r] / K[i][r]) - H));
        S[i][r] = Math.max(0, S[i][r] + dt * (H - C - DELTA[r] * S[i][r] + arrivi[i][r] - partenze[i][r]));
      }
      P[i] = Math.max(0, P[i] + dt * (P[i] * (B * sigma[i] - M) + dPm[i]));
    }
    this.t += dt;
  }

  catastrofe(i, tipo) {
    if (tipo === 'incendio') this.R[i][1] *= 0.1;
    else if (tipo === 'siccita') this.R[i][0] *= 0.2;
    else if (tipo === 'tempesta') this.R[i][2] *= 0.2;
    else if (tipo === 'alluvione') for (let r = 0; r < 3; r++) this.S[i][r] *= 0.2;
    else if (tipo === 'epidemia') this.P[i] *= 0.7;
  }

  // resa massima sostenibile / fabbisogno: migliaia di persone sfamate da ogni risorsa
  msy() { return this.K.map((k) => k.map((v, r) => G[r] * v / 4 / BISOGNO[r])); }
}

export const CATASTROFI = {
  incendio: { nome: 'Incendio', effetto: 'brucia il 90% del bosco' },
  siccita: { nome: 'Siccità', effetto: "il grano dei campi cala dell'80%" },
  tempesta: { nome: 'Tempesta', effetto: "il pesce delle acque costiere cala dell'80%" },
  alluvione: { nome: 'Alluvione', effetto: "i magazzini perdono l'80% delle scorte" },
  epidemia: { nome: 'Epidemia', effetto: 'muore il 30% degli abitanti' },
};
