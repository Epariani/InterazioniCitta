# Interazioni tra le città

Le città di un'isola generata da una passeggiata a caso raccolgono grano, legna e
pesce dal loro territorio, ne consumano un po' di ciascuno e se li scambiano lungo le
strade. Si possono cambiare i costi del viaggio, accendere le migrazioni, scatenare
incendi, siccità, tempeste, alluvioni ed epidemie, e far franare le strade. Tutto gira
nel browser, senza dipendenze.

![Anteprima del sito](anteprima.png)

*Cities on a random-walk island harvest, consume and trade grain, wood and fish.
Logistic resources harvested Lotka–Volterra style, scarcity prices, iceberg transport
costs, money, migration and catastrophes. The interface is in Italian.*

È il sito della casella 16 del calendario dell'Avvento 2026 (*Interazioni tra le
città*); l'isola viene dal generatore della casella 3 (*Isole casuali*).

## Il modello

Per ogni città *i* e risorsa *r* (grano, legna, pesce):

| | |
|---|---|
| risorsa naturale | dR/dt = g R (1 − R/K) − a P R |
| magazzino | dS/dt = a P R − P x − δ S + arrivi − partenze |
| bisogno soddisfatto | x = S / (S + P τ), σ = (x<sub>grano</sub> x<sub>legna</sub> x<sub>pesce</sub>)<sup>1/3</sup> |
| popolazione | dP/dt = P (b σ − m) + migrazioni |
| prezzo | p = P / S (l'inverso degli anni di scorta) |
| commercio | da *i* a *j* partono κ S<sub>i</sub> (ln p<sub>j</sub> − ln p<sub>i</sub> − λ T<sub>ij</sub>)<sup>+</sup> all'anno; arriva la frazione e<sup>−λT<sub>ij</sub></sup> |
| denaro | chi compra paga al prezzo di partenza e non spende più di quanto ha |
| migrazioni | da *j* a *i* partono μ P<sub>j</sub> (σ<sub>i</sub> − σ<sub>j</sub> − ν T<sub>ji</sub>)<sup>+</sup> persone all'anno |

Tempo in anni, popolazione in migliaia, risorse in "fabbisogni annui di mille
persone", T in ore di cammino lungo le strade. Valori: g = 0,8 / 0,08 / 0,4 (il bosco
ricresce piano), δ = 0,2 / 0,05 / 1 (il pesce va a male in fretta), τ = 0,05 anni,
b = 0,25, m = 0,2 (all'equilibrio σ = 0,8), ν = 0,02 per ora. Le capacità K vengono
dai territori: ogni pixel appartiene alla città raggiungibile con meno fatica (a piedi
con la funzione di Tobler, in barca sull'acqua) entro un'ora e mezza; il grano sta
in pianura (pendenza sotto il 6%, quota sotto 400 m), la legna nella fascia dei boschi
(100–1400 m), il pesce nel mare entro 1,5 km dalla costa e nei laghi. Le K sono scalate
perché l'isola intera sfami 100 mila persone con ogni risorsa.

## Come si usa

- **Pausa / +100 anni / Ricomincia**: la simulazione parte da 3 mila abitanti per
  città con le risorse intatte, e si vede il sovraccarico iniziale (Lotka–Volterra).
- **Clic su una città**: la scheda a destra mostra risorse, scorte, prezzi, saldo
  commerciale e l'andamento; i pulsanti scatenano una catastrofe in quella città.
- **Clic su una strada**: una frana la chiude (o la riapre). I tempi di viaggio si
  ricalcolano sulle strade rimaste.
- **Risorse / Territori**: due sfondi alternativi alla mappa. I filtri delle merci
  mostrano una risorsa alla volta; le carovane si muovono nel verso del flusso netto.

Le impostazioni finiscono nell'indirizzo della pagina (pulsante *Copia link*).

## File

```
index.html, style.css
js/isola.js      il generatore della casella 3 (passeggiata, rilievo, acqua, città, strade)
js/disegno.js    colori della mappa (casella 3)
js/economia.js   territori, risorse, tempi di viaggio e il modello
js/worker.js     genera l'isola e la sua geografia fuori dal thread principale
js/app.js        interfaccia, simulazione, mappa e grafici
```

Per provarlo in locale serve un server qualunque (i moduli JavaScript non si caricano
da `file://`), per esempio `python3 -m http.server` nella cartella e poi
<http://localhost:8000>. Su GitHub Pages funziona così com'è.
