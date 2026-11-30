# Iscrizioni con riserva — candidata di sviluppo (NO GO)

Base: 8fd9b28. SQL candidati fase 1 e fase 2 da applicare in sequenza esclusivamente in laboratorio isolato; nessuna migrazione hosted autorizzata. Structural RPC OFF/OFF; le operazioni business atomiche non sono RPC prestazionali.

## Implementazione candidata
- Autorizzazione staff, identificativo univoco e timestamp server; richiesta in attesa, verifica dinamica e promozione automatica senza creare una seconda iscrizione.
- Configurazione esplicita per edizione di ente, età, certificato, prerequisiti e fonte. Nessuna soglia federale inventata.
- Verifiche sanitarie e documentali, tutela minori, autorizzazioni specifiche del responsabile, sospensione dinamica, tutela presenze e brevetti per le iscrizioni nate con riserva.
- Stato minimo per corsista/istruttore; dettagli riservati allo staff autorizzato.
- Notifiche in-app deduplicate 30/7/1 giorni, senza nuovo invio automatico email; stop alla generazione quando regolarizzata. Addebiti anticipati per riserve autorizzate.
- Integrati fix tesseramenti 0d3251e e normalizzazione ricerca selettore allievi f8ca694.

## Evidenze e limiti
Test locali del motore puro: 5 gruppi passati, nessun errore; controllo TypeScript strict dei moduli testati passato. Copie verificate mediante Git blob SHA. Non equivalgono a collaudo SQL, API, browser o typecheck globale. La pipeline push di 8fd9b28 non è verificabile mediante il connettore che espone run PR; nessun esito attribuito. La pipeline mirata deve ricostruire lo schema canonico isolato e provare i candidati senza DB hosted.

## Gate residui obbligatori
- Applicabilità SQL, policy/ACL, concorrenza, promozione, scadenze, addebiti, storico e notifiche tramite API autenticata in locale.
- Unificare/verificare anche la via di iscrizione ordinaria rispetto alle nuove regole; i nuovi vincoli non vanno considerati universali finché questo gate non è chiuso.
- Verifica documentale tesseramenti esterni e decorrenze future, gestione richiesta senza adesione; schema e regole effettive da confermare.
- Riconciliazione a tre vie dei rami audit continuita-catalogo e ricerche-trasversali sulle modifiche sovrapposte, senza perdere fix né importare regressioni.
- Collaudo dei flussi di corsista, segreteria e istruttore, anche su mobile; verificare storico, calendario/report, avvisi preventivi e impostazioni promemoria, pagamenti, prestazioni e typecheck globale. Nessun deploy o upgrade prima dei gate e di autorizzazione esplicita.
