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

## Consolidamento successivo
- Pipeline 46448088540 sul commit 0637b25: test mirati ordinaria/riserva, storico/catalogo e typecheck globale verdi; migrazioni applicate; API fallita per 42501 sul lock interno P321. Fix b3eee4f: uso della medesima chiave advisory transazionale (321,3701) nei due RPC invoker, senza nuovi GRANT.
- 7a839dc: idoneità dinamica estesa alle iscrizioni ordinarie già attive. Il personale registra una verifica corrente, senza trasformare la vecchia iscrizione in riserva né riscrivere data/stato. Presenze storiche già registrate preservate; nessuna nuova attestazione di presenza precedente alla verifica. I corsi attivi preesistenti necessitano di configurazione e verifica prima della nuova frequenza: gate di rollout obbligatorio per evitare blocchi operativi imprevisti.
- 0836430: promemoria riserva configurabili [30,7,1], scadenza durante il corso, sospensione e ripristino deduplicati per episodio, senza nuove e-mail. Preferenza autonoma in impostazioni_promemoria; nessuna modifica alle altre preferenze. Test API esteso a ricorrenza, disattivazione e storico legacy.
- Ancora aperti: rinnovi a decorrenza futura (vincolo univoco adesione/ente mantenuto), attestazione esterna esplicita, prenotazioni senza adesione, riconciliazione restante dei conflitti CAS e ricerche, browser/dispositivi, benchmark, rollback. Nessun GO prima di prove verdi sul codice finale.

## Ultimo gate mirato
- 46449857894 / 8bf891f: conclusione success, SQL/API e applicazione candidate verdi. Non ripetere i test puri immutati.
- 49286d6: prenotazioni con riserva su anagrafiche esistenti senza adesione, non su adesioni incompatibili; nessuna creazione automatica. 36dfb1e, d6f4de0, 5e87125: rinnovi futuri, attestazioni esterne e prove API. 9d0bcfb, 7ccfbab: riconciliazione selettiva ultimo certificato, tessere, storico e CAS presenze. Fusione dei soli interventi pertinenti, non merge integrale dei rami.
- Un unico workflow verifica i delta applicativi, typecheck dopo le modifiche, SQL/API integrate e schermate interessate con account sintetici su desktop, tablet e mobile. Nessun ambiente hosted o deploy. Le evidenze di performance e rollback compatibile con le nuove tabelle, la preparazione dei corsi attivi e il completamento della riconciliazione dei rami non sono ancora certificati. NO GO fino a chiusura effettiva.

## Evidenza 46452452647
Commit 158cf6f: test applicativi mirati, typecheck, ricostruzione e applicazione SQL, sei gruppi di API autenticate (inclusi rinnovi, esterne, CAS e prenotazioni) tutti verdi. Browser fallito per selettore testuale `Tesseramenti` che intercettava una voce nascosta del menu: snapshot del log mostra il registro e l'attestazione esterna. Correzione esclusivamente al test: heading `Elenco soci` effettivamente visibile. Nessun cambiamento del codice applicativo o delle migrazioni. Il nuovo workflow non ripete test statici/typecheck già verdi; lo script ricrea necessariamente le fixture API nel DB locale effimero per raggiungere il gate browser. Performance, rollback e riconciliazione restante non certificati. NO GO fino a completamento reale.

## Consolidamento dei rami e gate residui
- Pipeline 46453216700 / 60890a4: SUCCESS, sei gruppi API e browser desktop/tablet/mobile verdi; TypeScript e statici invariati già verdi su 158cf6f. Non ripetere tali suite.
- Ramo integrato 4b9ac47: pipeline 46448594058 SUCCESS. Fusione a tre vie con 60890a4 (due parent, nessun overwrite dei rami originali). Candidata separata integration/3.2.2-riserva-rc. I contratti sovrapposti (annullamento corso, storico, validità tessera/certificato, ricerche, presenze CAS) richiedono un gate differenziale.
- Preflight hosted in sola lettura: 1 corso attivo, 1 iscrizione confermata; 1 corso programmato, 0 iscrizioni confermate. Dati non modificati. Prima del rilascio, configurare regole reali e verificare l'iscrizione attiva; non inventare idoneità, non retrodatare. Il gate locale crea il corso prima della migrazione e verifica che storico e quote restino identici e che la verifica corrente riabiliti la frequenza.
- Benchmark: baseline 4b9ac47, schema finale comune, 40 ms latenza simulata OFF/OFF, 9 campioni alternati su quattro schermate interessate. Tolleranza di lavoro proposta (non approvata dall'utente): massimo tra +15% e +150 ms sulla mediana. Campione sintetico contenuto, non benchmark di carico globale.
- Rollback: non ripristinare direttamente l'app di produzione precedente, perché le vecchie API non gestiscono la nuova idoneità. Candidata di ripristino applicativo 60890a4, mantiene schema e protezioni nuove; test in sola lettura dei flussi interessati sullo schema consolidato. Questo non certifica un rollback integrale operativo in scrittura, né un rollback distruttivo dello schema. Prima del GO complessivo serve una strategia di ripristino in scrittura che mantenga anche le correzioni dell'integrazione, senza cancellazioni o perdita di storico.
- NO GO fino a esiti effettivi e chiusura del rollout e rollback. Nessun deploy o upgrade.

## Esito 46455255802 e rollback residuo
SUCCESS sul commit 999e38f: build, contratti, migrazione con fixture preesistente, benchmark OFF/OFF e fallback in lettura. Mediane 446→488, 340→341, 422→513, 469→524 ms; tutti entro max(150 ms,15%), tolleranza provvisoria. L'incremento relativo istruttore è 21%; non dichiarare miglioramento. Unica pipeline residua su ramo QA separato: vere scritture browser candidato→60890a4→candidato, riserve e verifiche, assenza, ACL, storico invariato e nessuna inversione SQL. Il fallback 60890a4 preserva le protezioni delle riserve e SQL consolidato, ma non include tutti i miglioramenti UI della riconciliazione (annullamento guidato e ricerche trasversali). Uso temporaneo di emergenza per i flussi certificati; non è rollback integrale di ogni funzione. Nessun deploy, nessun upgrade, nessun dato hosted modificato.
