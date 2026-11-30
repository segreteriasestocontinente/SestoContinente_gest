# Iscrizioni con riserva – fase 1 (NON RILASCIABILE)
Base: 7bc95ba (ultimo deploy di produzione osservato). Ramo indipendente; nessun deploy, nessuna migrazione hosted.
La candidata SQL è differenziale, additiva e transazionale; il preflight confronta la funzione realmente installata. La riserva usa lo stato in_attesa con data di autorizzazione immutabile. Il vincolo univoco esistente edizione/persona è preservato; lo storico e l'audit restano intatti. Non viene creata una nuova anagrafica.
In questa fase nessuna riserva può essere promossa o conclusa, nemmeno tramite API; può solo essere ritirata o respinta. Il percorso ordinario non viene cambiato. Gli istruttori qualificati restano soggetti alla deroga separata.
Gate ancora necessari prima di qualsiasi rilascio:
- Riconciliare la correzione parallela dei tesseramenti (0d3251e) e gli audit in corso senza perdere modifiche.
- Modellare e verificare la validità FIPSAS effettiva (ente, date, emissione, rinnovo, revoca, tesseramento esterno verificato, prima configurazione), distinguendola dalle altre tessere; verificare copertura temporale alla partenza e durante le lezioni.
- Definire i requisiti didattici effettivi per tipo di corso, certificato medico, prerequisiti, minori/tutori e regole associative. Non inferire idoneità da dati mancanti.
- Autorizzare anche richieste già presenti senza duplicarle; combinare correttamente la deroga istruttori e la riserva; conversione automatica solo con requisiti verificati prima dell'inizio; ingresso tardivo con controllo del responsabile e recuperi; sospensione e rinnovo senza riscrivere presenze, brevetti o pagamenti.
- Proteggere le nuove presenze e il rilascio brevetti con controlli DB di idoneità temporale, preservando lo storico; verificare percorsi API, RLS e autorizzazioni.
- Completare indicatori nei report, calendario, incassi e viste istruttori, avvisi 30/7/1 giorni senza duplicati, preferenze pertinenti e minimizzazione sanitaria.
- Test SQL integrati e concorrenza in database isolato con parità dello schema reale, test browser autenticati mirati desktop/iPad/iPhone, benchmark OFF/OFF, rollback compatibile. Nessun upgrade.
Il workflow iniziale verifica soltanto unità/mocks applicativi e typecheck; non costituisce collaudo SQL o GO tecnico.
