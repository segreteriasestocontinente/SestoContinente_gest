# TESS 3.2.1 — fase 1, candidato non pubblicabile
Base: ef486a115a15636e0b538e620c68eb6295f19c2d (PR #20).
Nessun deploy, nessun upgrade, nessun database remoto; RPC prestazionali OFF/OFF.
Il candidato va applicato esclusivamente dopo il set canonico e P321 recupero certificati in QA locale.
- TESS-001: unicità normalizzata adesione/ente; indice ricerca numero, ambito numerazione e anagrafica enti ancora da definire, nessuna assunzione arbitraria.
- TESS-002: stato effettivo in vista, senza mutare i criteri di iscrizione.
- TESS-003: identità immutabile, niente PATCH client, RPC operativa con verifica staff e revisione.
- TESS-004: snapshot precedenti protetti da RLS, incluso DELETE; verificare esplicitamente eliminazione account/adesione e rinnovi nella stessa stagione prima del rilascio.
- TESS-005: coda unificata rinviata alla fase UX dopo gate sicurezza.
- TESS-006: promemoria con soglia configurata, periodo, fuso Roma, recupero, destinatari abilitati.
- TESS-007: lock e revisione attesa; resta da collaudare idempotenza delle richieste di creazione, registrazioni multiple e concorrenza iscrizione/sospensione.
Gate: CI dedicata + regressione, ACL, test diretti. Non dichiarare chiusura prima di risultati verdi e copertura residua.
Fase 2: interfaccia unica, ricerca, contatori, form inline, default solo se configurati, modalità sequenziale e multipla, storico e area personale. Nessuna attivazione di adesione automatica.