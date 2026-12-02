# Registro integrato anomalie riscontrate in produzione — 2 dicembre 2026

Fonte: collaudo reale segnalato dal committente. Baseline produzione: Vercel target production READY, alias pubblico associato a `2aff83e70a6494df819edf85f004a2be878124dc` (integration/cda-v14-beta). Baseline SEMPL A `8bace98ed05017a665f3231a696e53719623ab7b`, pipeline 46920447366 in corso alla verifica. AUTH-HARDENING candidato senza CAPTCHA già pubblicato 99131d8; Turnstile congelato 94d06fe. Nessuna nuova pipeline o scrittura in produzione in questa fase. Nessuna anomalia dichiarata chiusa.

## Regole
- Matrice originale A 54 criteri invariata (45 E / 1 R / 8 P al momento della verifica); progetto 353 criteri originali. I 24 criteri di accettazione supplementari identificati qui sono aggiuntivi, non sostituzioni. Evitare doppi conteggi con criteri originali: riusare evidenze quando dimostrano esattamente il requisito.
- Un agente alla volta. Completare acquisizione del collaudo già avviato; dare precedenza P0 a ERR-002, non avviare branch concorrenti o nuovi workflow indipendenti. Nessun benchmark D18 nell'ambiente non qualificato; soglie e protocollo invariati. Nessun upgrade, deploy o scrittura in produzione senza gate esplicito. RPC prestazionali OFF/OFF.
- Baseline A antecedente al deploy CdA v1.4: integrare i delta effettivi dall'artefatto attivo, non sovrascrivere codice, migrazioni, ruoli e impronte. Riutilizzare AUTH-HARDENING e CdA v1.4, proteggere le procedure legittime. Nessuna autorizzazione implicita a cambiare protezione Vercel, Auth SMTP, DNS, policy sanitarie o ad inviare email all'account segnalato.

## Evidenze iniziali mirate (solo lettura)
- Auth: verifica mirata conferma la presenza di un account non confermato per il caso segnalato e registrazione della richiesta di conferma; non prova che l'email sia stata consegnata. Sorgente prod app/actions.ts: signup e resend usano NEXT_PUBLIC_SITE_URL; resend non esamina error restituito dal provider; template reale e valore canonico URL non verificati. app/registrati espone un collegamento di conferma, non un form codice numerico. Auth callback scambia code e usa redirect relativo con protezione origine. Vercel protezione SSO all_except_custom_domains e protezione password configurate; alias pubblico appartiene al deploy CdA. Non è stato riprodotto indipendentemente il redirect esterno; accesso anonimo via strumento non riuscito. NEXT_PUBLIC_SITE_URL non leggibile in chiaro dal connettore. Accesso a log Auth disponibile come sorgente ma dettaglio evento SMTP/OTP non ottenuto (schema query non disponibile). Config SMTP/hook, template e allowlist non esposti dagli strumenti correnti. Il mittente segnalato è compatibile con provider predefinito Supabase, non prova dell'effettiva configurazione. Il provider predefinito limita destinatari al team; per utenti esterni serve configurazione idonea. Riferimenti: https://supabase.com/docs/guides/auth/auth-smtp e https://vercel.com/docs/deployment-protection. Nessun indirizzo utente, token, bounce completo o dati personali nel repository pubblico.
- Sanitario: vista effettiva gest_elenco_documenti seleziona documenti e join persona senza esclusione sanitaria; route archivio generale usa questa vista. Funzione legge_certificato consente staff o proprietario/tutore verificato, non assegnazione istruttore; l'area istruttore mostra idoneità sintetica. Bucket sesto-documenti privato, classificazione/trigger/policy sanitari e upload recuperabile già presenti. Separazione archivio e scoping nuovi da progettare su questi controlli; non prova di accesso indebito. Nessun file sanitario letto, nessuna informazione identificativa acquisita.
- Statuto: prod app/registrati/page.tsx espone solo informativa privacy; app/richiesta/nuova e ApplicationForm usano statutoUrl per presa visione. Versione configurata 2024; URL reale non verificabile in chiaro, consultazione anonima e download da provare. Nessun contenuto sostitutivo pubblicato.
- CdA: prod components/cda-beta/Panel.tsx contiene pratiche, classificazione, sedute e deliberazioni, components/cda-beta/Documents.tsx genera Word+PDF, versiona e pubblica con conferme/impronte. Non ricreare motore o generatore. Verificare fonte modello ufficiale e configurazione documentale, coda delle domande effettive, registrazione fatto già deliberato, integrazione libro soci e percorso legacy. La sola presenza del codice non dimostra l'E2E.

## Criteri supplementari
### ERR-002 — P0 bloccante
**Responsabilità:** AUTH-HARDENING → integrazione trasversale A–H. **Stato:** Riproduzione parziale in produzione; cause provider/callback non ancora certificate.

| ID | Accettazione | Esito |
|---|---|---|
| ERR-002.C01 | Registrazione da sessione anonima su dominio pubblico: creazione di un solo account; conferma realmente recapitata a casella esterna non appartenente al team Supabase. | APERTO |
| ERR-002.C02 | Verificare configurazione Auth: Site URL, redirect allowlist esatta, callback canonico, SMTP o Send Email hook, template conferma, scadenze e rate limit; non pubblicare token, password o chiavi. | APERTO |
| ERR-002.C03 | Il collegamento di conferma raggiunge il dominio pubblico e non Vercel Authentication. Preview, URL generati e admin restano protetti; non usare token bypass nei link. | APERTO |
| ERR-002.C04 | Identificare il flusso reale: link di conferma PKCE o codice OTP; template e verifica coerenti, anche su altro dispositivo/browser. Nessun downgrade di sicurezza o conferma manuale fittizia. | APERTO |
| ERR-002.C05 | Reinvio con esito provider gestito, errori temporanei/rate limit e link scaduto recuperabili; risposte antienumerazione preservate, nessuna duplicazione dell’account o delle domande. | APERTO |
| ERR-002.C06 | E2E con casella esterna controllata dal collaudatore, login, conferma, domanda, logout/relogin; Chromium desktop e WebKit iPhone/iPad; verifica reale consegna SMTP e bounce, non Mailpit come prova del recapito esterno. | APERTO |
| ERR-002.C07 | Preservare utenti e sessioni legittime, AUTH-HARDENING, cookie/no-store, redirect safe, RLS e Turnstile OFF; registrare esiti e log sanificati. Configurazioni production solo mediante gate esplicito, niente upgrade. | APERTO |

### ERR-001A — P1 riservatezza; P0 se accesso non autorizzato riprodotto
**Responsabilità:** SEMPL-009–016 (B) + D07 + dipendenze documentali A/area istruttore. **Stato:** Separazione archivio e ambito istruttore mancanti a livello di sorgente/catalogo; non provata divulgazione non autorizzata.

| ID | Accettazione | Esito |
|---|---|---|
| ERR-001A.C01 | Archivio documentale generale, ricerche, esportazioni, scheda documenti e relativi endpoint escludono tutti i documenti sanitari, anche storici/legati a certificati o identificati da classificazione autorevole; nessuna semplice occultazione CSS. | APERTO |
| ERR-001A.C02 | Unica sezione Certificati medici/sanitaria: riusare certificati_medici, classificazione sanitaria, stato_certificati e upload esistenti, senza archivi paralleli o duplicazioni. | APERTO |
| ERR-001A.C03 | Staff e titolare/tutore mantengono accessi legittimi; istruttore abilitato vede esclusivamente corsisti di competenza, in scope di assegnazione effettiva; revoche e fine assegnazione escludono l’accesso. Minimizzare metadati a idoneità/scadenza; accesso al file sanitario solo se specificamente autorizzato e necessario secondo D07, da validare prima di ampliare il diritto. | APERTO |
| ERR-001A.C04 | API e SQL negano richieste dirette IDOR, enumerazione, ricerca e modifica non autorizzate; preservare ACL/RLS, funzioni sanitarie e trigger di integrità, nessun bucket pubblico o URL firmato aggirabile, stream no-store e hash. | APERTO |
| ERR-001A.C05 | Migrazione non distruttiva e reversibile: preservare ID, collegamenti, file/byte SHA-256, scadenze, idoneità, storico, notifiche, upload/recovery e accessi legittimi; nessuna riclassificazione inventata. Separazione logica completa se sufficiente, fisica soltanto con verifica byte-per-byte, continuità e rollback. | APERTO |
| ERR-001A.C06 | Collaudo staff, titolare/tutore, istruttore assegnato/non assegnato, anonimo/disabilitato su API/Storage e desktop/iPad/iPhone; test errori lettura e conservazione, D18. | APERTO |

### ERR-001B — P1 iscrizione
**Responsabilità:** Registrazione + SEMPL-002 (A), percorso pubblico legale. **Stato:** Link esistente solo nella domanda autenticata; registrazione mostra informativa privacy, non Statuto. URL e scaricabilità ufficiale da verificare.

| ID | Accettazione | Esito |
|---|---|---|
| ERR-001B.C01 | Statuto ufficiale vigente consultabile e scaricabile dalla registrazione prima della creazione dell’account e durante domanda di adesione, anche utente non socio/non autenticato; nessun accesso all’archivio privato. | APERTO |
| ERR-001B.C02 | Fonte/versione ufficiale univoca, file approvato e impronta SHA-256 verificata; riusare configurazione/versionamento legale, distinguere produzione/test, niente statuto ricostruito o documento di prova pubblico. | APERTO |
| ERR-001B.C03 | Consultazione inline e download esplicito, compatibilità desktop/iPad/iPhone, URL stabile senza login o link scaduto. Versione non disponibile: errore chiaro e fail closed; nessuna presa visione precompilata. | APERTO |
| ERR-001B.C04 | Preservare flag/versioni e controlli obbligatori della domanda, storico delle versioni accettate, informativa e privacy; test anonimo e utente registrato, revoche e URL dirette. | APERTO |

### ERR-003 — P1; dipendenza del rilascio A
**Responsabilità:** CdA v1.4 esistente + SEMPL-002/003/005 (A). **Stato:** Motore e generatore già presenti nel candidato pubblicato; percorso richiesto non ancora verificato integralmente.

| ID | Accettazione | Esito |
|---|---|---|
| ERR-003.C01 | Coda unica di domande approvate dalla segreteria e non deliberate: collegamento certo richiesta/persona/adesione/stagione, esclusione delle già deliberate, pendenti in altra seduta/verbale, respinte o non eleggibili; no ricostruzioni o duplicati. | APERTO |
| ERR-003.C02 | Selezione singola/multipla, snapshot autorevole anagrafico e associativo e conferma esplicita, concorrenza/idempotenza; riusare motore deliberativo e lock CdA v1.4, non aggirare classificazione e requisiti statutari. | APERTO |
| ERR-003.C03 | Generazione automatica Word + PDF dal modello ufficiale già fornito, senza upload Word obbligatorio; anteprima, nomi, date, dati, eventuali esiti distinti e omissis; confrontare output al modello con evidenza, nessun modello inventato. | APERTO |
| ERR-003.C04 | Due modalità legittime: predisposizione di futura delibera senza attivazione; registrazione di delibera effettivamente avvenuta con data, presenze/quorum, esito e riferimento documentale. Nessuna seconda votazione digitale obbligatoria per un fatto già avvenuto; nessun voto o firma inventati. | APERTO |
| ERR-003.C05 | Riusare conferma/sottoscrizioni approvate v1.4 (distinguere conferma elettronica da firma qualificata) e ruoli presidente/segretario pertinenti; impronte SHA-256, versioni immutabili, archiviazione e consultazione riservata; PDF e Word reali. | APERTO |
| ERR-003.C06 | Aggiornamento libro soci/qualifica/adesione una sola volta e atomico secondo esito effettivo, nessuna attivazione anticipata, no rinnovo automatico quote/tessere/certificati; preservare deliberazioni precedenti e guard SEMPL005. | APERTO |
| ERR-003.C07 | E2E su desktop/iPad/iPhone, autorizzazioni, errori/rollback, doppio invio, delibera già registrata, più operatori, storico e documenti; compatibilità con CdA storico/v1.4, migrazioni additive e D18. | APERTO |

## Sequenza e gate
1. Acquisire risultato terminale SEMPL-007.C01 e consolidare senza riaprire positivi. Poi ERR-002 P0 sul percorso AUTH-HARDENING esistente con verifica del dominio e configurazione effettiva. Se la correzione richiede SMTP/DNS/allowlist/protezione, proporre modifiche circoscritte, configurazione reversibile, costi e autorizzazione esplicita. Non forzare conferma dell'account reale o usare mailbox non controllate. Il test locale non certifica recapito esterno.
2. Allineare candidato A alla produzione CdA v1.4 e ad Auth corretto; ERR-001B e ERR-003 sono dipendenze A. Confermare i documenti ufficiali e i requisiti statutari effettivi. D01 resta vincolante. Il ramo del generatore esistente è la fonte, non un duplicato.
3. ERR-001A: lavoro sanitario del pacchetto B, con esclusione immediatamente bloccante per A se viene riprodotta una fuga di dati o il suo delta riapre accessi non autorizzati. Verificare anche la separazione richiesta e la compatibilità A prima di GO. Il requisito di visibilità istruttori non autorizza indiscriminatamente diagnosi o PDF; D07 da decidere in base a necessità e ruoli.
4. Rilasci progressivi già approvati: nessun GO A con P0 aperto, dipendenze A aperte, D18, backup/rollback o compatibilità non certificate; nessun deploy automatico. Ciascun criterio supplementare mantiene evidenza/commit/pipeline e risultato finale. Ripetere solo i delta e prove effettivamente mancanti.

## Aggiornamento — esito 46920447366 e candidato ERR-002
- Pipeline terminale FAILURE: SEMPL007.C01 conserva conferma precedente nella nuova attivazione (true !== false); storico salvato e pannello chiuso, linked-data PASS. Nessuna promozione, D18 invariato.
- ERR-002.C05 candidato: gestione errori restituiti/eccezioni del reinvio con categorie sanificate, risposta uniforme anti-enumerazione, callback configurato condiviso con signup. Nessuna modifica alle sessioni, RLS o protezioni Vercel. Collaudo mirato in CI ancora da acquisire. C01–C07 restano aperti; SMTP/template/allowlist/valore canonico non certificati. Non inviare email reali, nessuna configurazione modificata.

## Rettifica del committente — 2026-12-02
- Il committente ritira la segnalazione specifica di registrazione del conoscente, attribuendola a confusione operativa. Gli screenshot mostrano un messaggio di mancato recapito verso un mittente noreply e una richiesta di login Vercel, non provano il mancato recapito di un messaggio Auth. Confermato da screenshot: custom SMTP disattivato, template predefiniti e URL inizialmente disallineati; il committente riferisce di aver corretto gli URL. Non certificati i nuovi valori, il recapito esterno e l'E2E. Nessun criterio supplementare eliminato o promosso; mantenere ERR-002 come requisito/gate di configurazione pubblica distinto dall'incidente ritirato; riprendere SEMPL007.C01 senza ulteriori indagini sull'account reale. Nessuna scrittura in produzione da parte dell'agente. Candidato reinvio b0a0baa conservato; CI non acquisita, non dichiarare collaudo certificato. D18 e tutti i vincoli invariati.

## ERR-001B — candidato e fonte 2026-12-02
- 46926946582 PASS, SEMPL007.C01 consolidato; 46926946580 SKIPPED previsto. Config Vercel produzione: STATUTO_VERSION=2024, NEXT_PUBLIC_STATUTO_URL=https://www.sestocontinente.it/wp-content/uploads/2024/05/statuto_2024.pdf. Documento ufficiale non acquisito byte-per-byte, SHA-256 ancora da verificare. Candidato aggiunge consultazione anonima e download esplicito solo con pin approvato STATUTO_SHA256; usa fonte già configurata e non espone archivio privato. Test mode separato, checkbox e versioni domanda invariati; nessuna modifica CSS o componenti grafici condivisi. C01–C04 aperti fino alle evidenze pertinenti. Richiede acquisizione PDF approvato e gate esplicito di configurazione prima del rilascio, nessun valore fittizio in produzione. ERR-003 rimane successivo; nessuna ulteriore indagine sull'incidente Auth ritirato.
