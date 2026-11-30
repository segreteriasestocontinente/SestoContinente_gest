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

## Consolidamento del 30 novembre 2026
- Pipeline 46445388289: test applicativi mirati e typecheck globale verdi, applicazione SQL riuscita, test API rosso per ambiguità 42702 (alias d); corretta in 0e51ebe. Il workflow 46446327544 è stato respinto per YAML invalido, corretto in 47ede90, senza job eseguiti. Pipeline 46446514647, sul commit 47ede90: SQL/API verdi; test applicativi già verdi non ripetuti.
- Ramo continuità e29657e: pipeline 46438828158 verde. Ramo ricerche 4a11d7c: pipeline 46443702020 rossa. Non integrare in blocco quest'ultimo. Conflitti reali P3801/P3802/P3803 risolti con codici dedicati P3851/P3852/P3853 nella feature; integrazione dell'area personale, conservazione presenze storiche, motivi contestuali e helper verificati. Altri conflitti nel registro corsi, presenze CAS, modulo avanzato e tesseramenti devono ancora essere riconciliati con gli audit.
- Nuove conferme ordinarie e riserve passano per il medesimo motore. Conferma ordinaria atomica: se una prova manca, rollback senza lasciare una nuova iscrizione o alterare una richiesta preesistente. Vecchie API non possono confermare nuovi allievi bypassando il gate. Modalità ordinaria distinta; timestamp e storico originari preservati. La verifica del gate sul nuovo codice è obbligatoria. Le iscrizioni ordinarie già confermate prima della migrazione restano intatte; la loro adozione nel gate dinamico richiede una procedura verificata senza retrodatazioni.
- Residui non chiusi: attestazione tesseramenti esterni e decorrenza futura distinta dall'emissione, prenotazione senza adesione perfezionabile (evitare creazione anagrafica abusiva/duplicati), avvisi specifici di scadenza/sospensione, riconciliazione restante, test browser e prestazioni, rollback compatibile. Nessuna dichiarazione GO sul commit attuale. Nessun deploy o modifica hosted.
