# Sesto Continente — strategia di rilascio progressivo

Decisione utente del 2 dicembre 2026: approvato il passaggio dal rilascio unico delle 51 semplificazioni a rilasci progressivi per pacchetto. Non costituisce autorizzazione a un deploy specifico né deroga ai gate.

| Pacchetto | Interventi | Criteri v1.1 | Stato al momento della decisione |
|---|---|---:|---|
| A | SEMPL-001–008 | 54 | Candidato implementato; 44 E, 2 R, 8 P; pipeline 46919208745 in corso |
| B | SEMPL-009–016 | 54 | Da implementare |
| C | SEMPL-017–020 | 28 | Da implementare |
| D | SEMPL-021–028 | 56 | Da implementare |
| E | SEMPL-029–036 | 56 | Da implementare |
| F | SEMPL-037–041 | 35 | Da implementare |
| G | SEMPL-042–046 | 35 | Da implementare |
| H | SEMPL-047–051 | 35 | Da implementare |

Totale 51 interventi, 353 criteri invariati. Sequenza A–H salvo dipendenze documentate e decisioni esplicite; nessun avvio parallelo di agenti.

## Gate autonomo per ogni pacchetto
1. Baseline di produzione effettiva, dipendenze, modifiche concorrenti e decisioni aperte pertinenti; non sovrascrivere le altre attività.
2. Implementazione isolata, criteri originali e compatibilità con pacchetti già rilasciati. Conservare le evidenze valide; verificare solo i delta e le interazioni pertinenti.
3. Collaudo funzionale, sicurezza, integrità, compatibilità CdA ove pertinente e D18 OFF/OFF (+3% mediana, +5% p95, blocchi e aggregato secondo protocollo approvato). Non ripetere benchmark sull'ambiente A/A non qualificato. Il precedente FAIL resta documentato; nessuna deroga.
4. Migrazioni additive compatibili, verifica backup e ripristino/rollback senza perdita delle scritture successive, autorizzazioni e documentazione operativa. Se il vecchio artefatto non può rispettare nuovi guard, non dichiararlo fallback completo.
5. GO tecnico documentato e autorizzazione esplicita distinta al singolo rilascio in produzione. Nessuna autorizzazione implicita derivante dalla presente decisione. Collaudo post-deploy mirato prima del pacchetto successivo, secondo dipendenze e stato effettivo.

## Priorità immediata A
- Acquisire esito definitivo della pipeline 46919208745 (4c0b5b3) già avviata; correggere solo difetti riprodotti. Due criteri residui SEMPL005.C04 e SEMPL007.C01; tre bypass già respinti.
- Chiudere compatibilità con CdA v1.4, D18 in ambiente qualificato e gate di migrazione/rollback/backup. Presentare autorizzazione specifica al rilascio A solo se positivo. Nessun nuovo benchmark o job in questo commit.
- Restano vincolanti D01, D18, le altre decisioni pertinenti non ancora approvate, RPC prestazionali OFF/OFF, zero upgrade, preservazione dati, nessun deploy o scrittura in produzione senza autorizzazione specifica.

La certificazione cumulativa finale del progetto non viene soppressa: riusa le evidenze dei rilasci e verifica le interazioni pertinenti non coperte, senza audit ridondanti.

## Amendment — production anomalies 2026-12-02
[Integrated anomaly register](SEMPL_ERR_PRODUZIONE.md) is mandatory alongside original matrices. P0 ERR-002 blocks first release; ERR-001B/003 dependencies A; ERR-001A B with A privacy compatibility gate. A must align to current production CdA v1.4 2aff83e, preserving concurrent work, before release. Supplemental criteria tracked separately, all original 353 unchanged. D18 remains mandatory. No exception to per-release authorization.
