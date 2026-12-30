# Fase 5 — Correzioni funzionali e gate di verifica
Ramo: feature/gestionale-2.0-redesign. PR #4 in bozza. Nessun merge, rilascio o SQL di produzione.

## Copertura della Fase 5 (MASTER_SPEC.md §40)
| Requisito | Implementazione | Prova / limite |
|---|---|---|
| Duplicazioni | Identità di cataloghi/edizioni 0019; chiavi idempotenti incassi e revisioni, controllo similarità e prestiti; niente cancellazione storica | CI PostgreSQL con richieste concorrenti e retry; audit storico da eseguire su staging |
| Salvataggi | Risposte verificabili, protezione doppio invio, stati precedenti per iscrizioni, notifiche confermate sotto RLS, caricamenti con esito incerto e protezione scelta obsoleta | Test applicativi e database; Storage/Auth reali ancora da provare |
| Coerenza | Protezione delle date di revisione, prenotazioni parziali, annullamento/presenze, incarichi didattici allineati esplicitamente | CI PostgreSQL; allineamento e ultime modifiche da confermare al nuovo head |
| Permessi | Guard esistenti, RLS e RPC, ruoli espliciti, route e download anonimi negati, isolamento anteprime | Test SQL per socio/staff/istruttore/consigliere e browser anonimi; matrice autenticata end-to-end su Supabase separato resta F7 |
| Contabilità | Saldi autorevoli, pagamento idempotente, capienza del debito e rettifica; nessuna modifica storica implicita | PostgreSQL: concorrenza, eccedenza, saldo e movimento unico |
| Scadenze | Report su fonti complete, conteggi errore distinti da zero, finestre temporali e promemoria condizionali | Test di report e nuova prova idempotenza promemoria/residui; consegna email reale esclusa |
| Registrazione e dichiarazioni | Versioni esatte dei moduli, casella immagini facoltativa, provenienza nuove scelte, confronto atomico, separazione modalità | CI dichiarazioni; nuova domanda positiva da confermare; testi ufficiali e rappresentanza minori da verificare |
| Direttori e allievi | Divieto bidirezionale 0019, nuovo vincolo direttore/responsabile, allineamento esplicito, firma brevetto storica immutata | Test SQL di concorrenza/permessi e azione server; CI nuovo head |
| Calendario | EXCLUDE, rollback atomico, tutela parziali, lock presenze/annullamento | CI PostgreSQL con blocchi realmente rilevati e test adiacenza |
| Inventario e revisioni | RPC idempotente, similarità e conferma distinta, cronologia e stato coerente | CI PostgreSQL, test UI statici; anomalie reali non corrette automaticamente |
| Prestiti | Unicità prestito aperto, restituzione condizionale e stato disponibilità | CI PostgreSQL concorrente |
| Notifiche | Segna letta solo se confermata, idempotenza, isolamento account, cron/email live bloccati nelle anteprime | CI SQL, test mock; nessuna email inviata |

## Migrazioni nuove, in ordine (oltre alle 19 canoniche già presenti)
1. `20261126160000_registra_revisione.sql`
2. `20261126162500_proteggi_prenotazioni_parziali.sql`
3. `20261126163000_coerenza_lezioni_presenze.sql`
4. `20261126163410_dichiarazioni_verificate.sql`
5. `20261126163420_coerenza_direzione.sql`
6. `20261126171000_anteprima_importazione_atomica.sql` (F7)
7. `20261126172500_serializza_prenotazioni_guidate.sql` (F7: lock ordinati sulle corsie)
8. `20261126213000_deroga_istruttori_corsi.sql` (intervento successivo 3.0; dopo il pacchetto unico 2.0, solo su staging autorizzato prima del rilascio del codice). La migrazione introduce audit delle deroghe, RLS staff, RPC e trigger reciproci; non modifica iscrizioni o qualifiche storiche. La CI applica esplicitamente questa migrazione dopo il pacchetto 2.0 e prima del test di integrazione. Non fa parte dello SQL unico 2.0.

Applicare solo dopo verifica staging e backup, nell'ordine canonico e prima di distribuire il codice che usa le nuove RPC. Le vecchie RPC dichiarative sono mantenute per la compatibilità della versione 0019 e il rollback applicativo; le nuove pagine richiedono le nuove RPC e il campo origine. Non rieseguire copie SQL root. Nessuna migrazione di questa lista applicata sul database reale.

## Rollback e conservazione
- Preferire rollback applicativo al commit precedente, lasciando intatte nuove righe, origini dichiarative e audit; verificare la compatibilità con i vincoli nuovi. Le vecchie RPC dichiarative restano disponibili. Non eliminare la colonna origine dopo l'acquisizione di nuove scelte.
- Se occorre ripristinare il comportamento SQL delle nuove dichiarazioni, mantenere la colonna origine e le righe storiche, ripristinare il solo corpo trigger registrazione 0019 solo previa verifica; rimuovere le nuove RPC esclusivamente quando nessun client le usa.
- Per la direzione, ripristino tecnico: rimuovere i trigger coerenza_direttore, coerenza_responsabile, blocca_incarico_responsabile e la RPC allinea_direttore_responsabile solo dopo rollback del client. Non annullare automaticamente gli incarichi confermati.
- Per revisione, prenotazioni e presenze: riferimenti ai corpi originali e istruzioni nel tracker; il rollback riapre le anomalie individuate, va autorizzato e provato su copia. Non rieseguire migrazioni intere per ripristinare funzioni.
- `F5_HISTORICAL_AUDIT.sql` esegue una transazione read-only con conteggi aggregati; non è una migrazione e non elimina nulla. Gli indicatori di revisione simile, prenotazione parziale, più persone collegate e origine sconosciuta richiedono interpretazione, non sono automaticamente errori.

## Limiti non risolvibili dal repository
- Il database PostgreSQL CI emula Auth/Storage, non prova le risposte del servizio Supabase reale o i JWT e la consegna email. Necessari staging isolato, credenziali/ruoli sintetici e collaudo F7.
- I testi approvati e le regole sulla rappresentanza dei minori non sono forniti: le scelte rimangono a livello account, non rappresentano automaticamente un consenso per ciascuna persona. Le origini storiche ignote rimangono NULL. Non attivare raccolta reale senza documenti e decisioni approvate.
- Dati storici reali non accessibili; eseguire audit su copia autorizzata prima di una riconciliazione manuale. Nessuna bonifica distruttiva.
- Upload con esito incerto può lasciare file transitori; nessun processo di cancellazione non autorizzato. Procedura amministrativa da definire dopo verifica Storage.
- Anteprime Vercel non equivalgono a staging isolato; non usare un ambiente collegato a dati reali per test mutanti. Nessuna pubblicazione automatica.

## Evidenze
- CI 45859746348 (checkpoint 53c2f55): entrambi i job success, inclusi test documentali e database consolidato.
- CI 45860457868 (checkpoint bfdb4af): entrambi i job success, inclusi confronto scelta, origine, revoca, retry e separazione modalità. Il precedente errore di fixture registrazione senza marcatori di versione era corretto in 5be5eeb.
- Ultime modifiche direzione, audit storico, scadenze e prova positiva domanda: verificare CI dell'ultimo commit funzionale prima di chiudere il gate automatico. Aggiornare esito effettivo nel tracker. Nessuno screenshot autenticato disponibile.

## Integrazione F7 — anteprima importazioni
La nuova RPC `crea_anteprima_importazione` conserva RLS e inserisce lotto e righe in una sola transazione; nessuna modifica alle importazioni esistenti. I lotti legacy possono essere incompleti: verificare il file originale prima di confermarli, non bonificare automaticamente. La nuova anteprima segnala in quarantena i brevetti storici: 0019 richiede l'edizione e la firma del direttore; non si può dedurre l'effettivo firmatario storico dal direttore odierno. Occorre la verifica documentale e una procedura autorizzata. Rollback: ripristinare il client precedente lasciando la RPC disponibile; rimuoverla solo se inutilizzata. Il precedente flusso non offre atomicità tra batch e righe. Test CI aggiunti; non applicata al DB reale.


## Integrazione F7 — concorrenza calendario
La migrazione `20261126172500_serializza_prenotazioni_guidate.sql` aggiorna esclusivamente quattro corpi funzione esistenti: crea/modifica/annulla lezione e valida_prenotazione_corsia. Nessun aggiornamento righe, schema applicativo, concessione o modifica EXCLUDE. I lock transazionali sulle corsie sono acquisiti in ordine deterministico nei percorsi guidati; il vincolo resta la barriera definitiva. Scritture dirette o combinazioni arbitrarie di transazioni possono ancora ricevere un conflitto temporaneo e devono ricaricare lo stato; nessun retry cieco. Per un rollback SQL autorizzato su copia, ricostruire solo i corpi precedenti con CREATE OR REPLACE: crea da 20261111210400_corsi_guidati.sql, modifica da 20261126162500_proteggi_prenotazioni_parziali.sql, annulla da 20261111210500_calendario_economico.sql, valida da 20261126163000_coerenza_lezioni_presenze.sql. Non rieseguire file interi, non rimuovere EXCLUDE o trigger. Verificare che il rollback non riapra la regressione 40P01; preferire rollback applicativo compatibile.

## Migrazione strutturale 3.1 — solo collaudo
`20261127122235_structural_read_snapshots.sql`: sette nuove RPC di sola lettura, SECURITY INVOKER, search_path vuoto, grant autenticati e revoke anon/PUBLIC. Nessuna modifica alle tabelle, ai dati, ai trigger o alle policy. Applicazione esclusivamente nei database effimeri CI e Supabase locale, con flag SC_STRUCTURAL_RPC=true e tutti i gate di isolamento. Fuori da QA il percorso legacy resta attivo. Nessuna autorizzazione al rilascio o all'applicazione su produzione.

## Seconda migrazione strutturale 3.1 — solo collaudo
`20261127125108_course_calendar_read_snapshots.sql`: due RPC additive di sola lettura per corsi e calendario, SECURITY INVOKER, is_staff, search_path vuoto, grant autenticati e revoke anon/PUBLIC. Nessuna modifica alle tabelle, ai dati, ai trigger o alle policy. SHA256 552dfa8bef6b616c518a195795452e0c41bc12a04c6776b1e88c4092a36acf09 verificato nella CI 46002419418; parità SQL, RLS e restore verificati. Attivazione confinata al QA loopback; fallback legacy e recupero pagine obsolete conservati. Rapporto dettagliato: docs/performance/COURSE_CALENDAR_MIGRATION_3.1.md. Nessuna autorizzazione al rilascio o all'applicazione su produzione.

## Migrazione sicurezza 3.2 — AUD-006 (solo laboratorio)
`20261127225433_audit006_private_medical_classification.sql`: classificatori interni in schema sesto_internal non esposto da PostgREST, OID delle policy preservati, RPC pubblica compatibile con controllo autorizzazioni, protezione trigger invariata. SQL identico al candidato verificato nella CI 46079202987 e replay della migrazione canonica 46079873318, installazione locale e mutazioni 46079873336; job database 46079873280 inclusi applicazione e restore superato. Nessuna modifica alle righe o ai file. Non applicata al database reale. Prima del rilascio verificare Data API hosted, escludere sesto_internal dagli schemi esposti, eseguire backup autorizzato e verificare accessi sanitari/ordinari dopo migrazione. Non ripristinare il vecchio classificatore pubblico come rollback ordinario: riaprirebbe AUD-006; rollback applicativo mantiene compatibilità. Registro e procedura di verifica in docs/audit-3.2/REGISTER.md.

## PR #16 — area personale, corsi e brevetti esterni

- `20261128190043_area_personale_iscrizioni_brevetti.sql`: migrazione generata con CLI e consolidata sul ramo di collaudo; preserva dati storici e colonna capienza legacy, rimuove i soli trigger di capienza, separa richieste e conferme, introduce rettifiche con RLS e controllo di revisione, amplia i brevetti senza alterare la firma interna. Da applicare soltanto in ambiente locale effimero durante il gate; nessuna modifica al database di produzione autorizzata. Verifica su baseline 3.2 con registro certificati, RPC OFF/OFF. Rilascio bloccato fino a esito di tutti i test e approvazione esplicita.


### Attivazione adesioni da parte dello staff

- `20261129171500_attivazione_adesioni_staff.sql`: sostituisce la funzione del trigger di attivazione; consente ad amministratore e segreteria abilitati il passaggio ad attiva senza verbale, mantenendo la validazione di eventuali delibere collegate, RLS, audit e requisiti di tesseramento per i corsi.
- Nessun aggiornamento o cancellazione di record esistenti. Rilascio soltanto dopo QA SQL e browser isolati. RPC prestazionali OFF/OFF.
- Rollback applicativo e ripristino della definizione originale del trigger da `20261116100800_v12_sicurezza_organi_didattica_import.sql` se necessario, senza alterare gli stati associativi registrati nel frattempo.


## PR #18 — unicità e integrità (solo laboratorio)
- `20261129191500_prevenzione_duplicati_integrita.sql`: copia byte-per-byte del candidato atomico P0_UNICITA_CONSOLIDATA_QA.sql; applicazione automatica esclusivamente con Supabase locale in CI; nessuna autorizzazione al deploy o db push hosted. Verificare registro migrazioni locale, RLS, dati storici, compatibilità e restore. La procedura documentale necessita chiave service role solo server; non attivare senza preflight. I dati storici non sono riscritti o cancellati. Le impronte dei file storici richiedono riconciliazione separata. RPC prestazionali OFF/OFF.

## Registrazione unificata 08/12/2026

- `20261208110000_registrazione_unificata_gate.sql`: crea un marcatore solo per i nuovi account, limita l'accesso operativo fino all'invio della domanda e conserva senza modifiche gli account preesistenti. La RPC esistente completa la domanda nella stessa transazione; nessuna cancellazione di dati. Applicata e verificata nel LAB esistente con transazioni sintetiche annullate; produzione invariata. Il rollback richiede preservare il blocco degli account nati dopo la migrazione fino a un percorso di completamento compatibile.

### Residenza e domanda associativa del 29 dicembre 2026

Le migrazioni intermedie da conservare nell'ordine originale sono le seguenti.

- `20261210120000_enti_appartenenza.sql` conserva la struttura degli enti storici.
- `20261210130000_preiscrizione_corso_domanda.sql` collega alla domanda la scelta del corso.
- `20261211120000_modelli_corsi_fipsas.sql` introduce i modelli di corso FIPSAS.
- `20261215140000_flusso_iscrizioni.sql` aggiorna il flusso di adesione e iscrizione.
- `20261215161000_stati_fipsas_elenco_allievi.sql` espone gli stati FIPSAS nell'elenco degli allievi.

Applicare `20261229001500_anagrafiche_residenza.sql` prima del client aggiornato. Richiede il flusso iscrizioni del 15 dicembre e le funzioni CdA delle ammissioni. La transazione si interrompe se le definizioni attese sono cambiate. Aggiunge civico e dati di residenza mancanti, amplia lo Stato e introduce `salva_domanda_v21`. Conserva gli enti pregressi e la v20 per il ritorno al client precedente. Nessuna riscrittura delle anagrafiche. In caso di ritorno alla versione precedente conservare le colonne aggiunte.

Quando si collega una scheda storica, l'approvazione conserva la residenza in archivio se anche un solo elemento già valorizzato è in conflitto con la domanda. Completa i dati mancanti soltanto se quelli presenti coincidono. Verificare su database locale sintetico con `scripts/qa-residenza-approvazione.sql` in una transazione annullata.

### Rilascio anagrafiche del 29 dicembre 2026

1. Partire da `8368d2636e633ffa880a12b58c92c81d7077f858` e verificare che dominio, progetto Supabase e ramo non siano cambiati. Conservare il riferimento al deployment precedente `dpl_24YyRsz5fCadcvyirz44op3UmVPa`. Non attivare i due interruttori delle RPC strutturali.
2. Verificare che le quattro colonne aggiunte siano assenti, che nessuno Stato superi 100 caratteri e che le nove sostituzioni delle funzioni trovino una sola corrispondenza ciascuna. Confrontare prima e dopo conteggi e impronte delle righe escludendo le sole colonne nuove. Confrontare RLS, policy e permessi di esecuzione. In caso di differenza inattesa fermare la pubblicazione e controllare eventuali scritture concorrenti.
3. Applicare una sola volta `supabase/migrations/20261229001500_anagrafiche_residenza.sql` con transazione atomica. Il limite per l’attesa dei lock è quattro secondi. I due script SQL nella cartella scripts appartengono esclusivamente al laboratorio locale. Dopo la migrazione verificare le quattro colonne, la disponibilità della v20 e la v21 riservata al ruolo authenticated. Se la transazione fallisce controllare lo stato prima di un nuovo tentativo.
4. Pubblicare il solo commit verificato. Controllare che il dominio risolva al suo SHA e che la pagina pubblica di iscrizione, l’informativa, lo statuto e l’accesso rispondano. Sul solo profilo sintetico verificare provincia, salvataggio, persistenza, accesso della segreteria e blocco dei campi riservati. Verificare i log per errori applicativi senza riportare dati personali o credenziali.
5. Se l’applicazione nuova non supera i controlli, riassegnare al dominio il deployment precedente con rollback Vercel. Verificare nuovamente accesso, lettura della scheda e disponibilità della v20. Conservare le nuove colonne e le pratiche salvate. Evitare le modifiche della residenza con il vecchio client se non espone tutti i campi. In caso di incompatibilità SQL fermare il flusso interessato e predisporre una migrazione correttiva verificata su copia isolata. Nessuna cancellazione di colonne o ripristino massivo dei dati.

## Ammissioni e sedute CdA

Applicare una volta `20261229145155_cda_ammissioni_guidate.sql` dopo la migrazione della residenza e i sette script V14. Prima del rilascio verificare sul target che alias, progetto, statuto, definizioni SQL e interruttori strutturali OFF/OFF coincidano con il collaudo. Il controllo delle definizioni interrompe la transazione in caso di divergenza. Nessun aggiornamento dello storico. Il limite di 100 riguarda l’intera agenda e la generazione del documento. Le pagine da 25 sono una scelta di visualizzazione.

Su un database sintetico vuoto con Auth e PostgREST locali, configurare le variabili controllate dagli script e avviare il server di produzione locale. Eseguire prima `node scripts/qa-cda-guidata.mjs seed` e poi i casi di `scripts/qa-cda-browser.mjs`, uno alla volta. Usare solo una cartella temporanea privata esterna al progetto per le sessioni. Nessun invio esterno.

Per il ripristino conservare prima le definizioni delle cinque funzioni elencate nella migrazione. Sospendere la preparazione e le scritture sulle sedute in caso di incoerenza. Ripristinare il deployment Vercel precedente verificato, mantenendo i dati. Il vecchio client non gestisce l’agenda estesa e non deve operare su sedute con oltre 25 elementi. Per un problema SQL ripristinare in transazione le definizioni salvate dopo verifica delle impronte, ricaricare lo schema PostgREST e controllare RLS, dati, qualifiche e versioni documentali. Conservare prenotazioni ed esiti e riconciliare le bozze prima di riaprire le scritture. Mai ripetere una deliberazione per rigenerare un PDF.

Il modello 4 usa il marchio ufficiale e riduce i dati anagrafici stampati al nominativo e alla data di domanda. Conservare il precedente modello per le versioni già prenotate. La variabile sensibile CDA_V14_GUIDED_RENDER_KEY ha precedenza su CDA_V14_RENDER_KEY. In caso di ripristino conservare entrambe le configurazioni e le versioni in archivio. Verificare la corrispondenza del generatore prima di creare ulteriori documenti.

Sequenza del collaudo dopo il seed, con una sola sessione alla volta e un database sintetico dedicato. Usare PostgreSQL sulla porta 54322 del loopback, database sesto_test_cda, API locale 54321, Next 3314, invii simulati e QA_ISOLATED_ENV=true. Il test annuale cambia stagione esclusivamente nel database sintetico e va eseguito per ultimo.

```sh
set -e
for step in first reserve board applicant agenda vote close cancel roles results; do
  node scripts/qa-cda-browser.mjs "$step"
done
node scripts/qa-cda-guidata.mjs integrity
for step in interruption regression annual; do
  node scripts/qa-cda-browser.mjs "$step"
done
```

### Simulazioni riservate del 30 dicembre 2026

`20261230102000_cda_simulazioni.sql` istituisce il solo archivio delle prove. Dipende da `is_admin()` e non ha collegamenti ai registri operativi. Lettura RLS riservata all'amministratore autore, scrittura tramite azione server dopo verifica amministratore, proprietario e revisione. Nel modulo CdA usare **Simula ammissioni** per una prova con anagrafiche sintetiche, compresa la verifica del recupero PDF. **Termina la prova** e **Archivia la prova** conservano l'evidenza e liberano la simulazione corrente. Nessun trasferimento verso i registri ordinari. Per il ripristino riassegnare LIME a `dpl_HmHzqor93wGDu7CVYi1FURgs3M5k` e conservare la tabella e la sua RLS. Nessuna modifica alle procedure di voto ordinarie.
