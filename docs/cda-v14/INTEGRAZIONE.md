# CDA v1.4 — integrazione beta

Base di produzione: 99131d875cc78d2b91a2a4b31784ce563d048115. Strategia approvata: collaudo funzionale online dopo il rilascio, senza ripetere i gate LAB conclusi. Nessun aggiornamento di piano, RPC strutturali OFF/OFF.

## Sorgenti recuperate

Le 16 migrazioni in lab-migrations sono copie esatte del registro del LAB, conservate fuori da supabase/migrations. NON sono migrazioni di rilascio: contengono guardie e modifiche ai flussi legacy che richiedono adattamento al database popolato. SHA256SUMS riporta le impronte del registro.

## Correzione P322

La finalizzazione legacy riusa medicalUploadReady per non accettare un PDF preesistente con byte diversi, senza sovrascrittura né cancellazione. Il candidato era stato collaudato con Storage simulato; nessun esito end-to-end dichiarato.

## Stato

Questa base NON è il rilascio completo: rimangono integrazione delle UI e delle operazioni di seduta/delibera, generatore documentale nel runtime, accesso dedicato e configurazione, riconciliazione delle posizioni legacy, implementazione di conferma e consultazione autorizzata. Non attivare conferma/pubblicazione con funzioni LAB bloccate o permessi non verificati. Non eseguire le migrazioni archiviate direttamente in produzione. Nessuna modifica alle altre attività.
