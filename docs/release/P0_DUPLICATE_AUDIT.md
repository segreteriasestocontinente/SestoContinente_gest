# P0 — Duplicate prevention audit
Production inspection: read-only catalog and 18 aggregate checks, no collision groups detected. No real data/identifiers in repository. One pending application corresponds to existing identity; historical documents must be preserved.
 
| Area | Protection / remaining risk |
| --- | --- |
| Identity | existing uppercase CF index; trim candidate; missing/incorrect CF, manual/import/guardian paths still need identity resolution |
| Account | composite link key only; candidate partial one-owner indexes; test guardian semantics |
| Application | unique account but multiple pending accounts for one CF possible; explicit review required without public identity disclosure |
| Membership | unique person/season; reuse not overwrite |
| Courses | normalized catalog/edition partial indexes; historical marker controlled by trigger; regression tests required |
| Enrollment | unique course/person and lesson attendance; no duplicate history by deleting records |
| Payments | unique idempotency key and guided RPC; legitimate repeated amounts must remain possible; legacy paths and retry with new token remain to audit |
| Certificates | candidate unique document reference; identical upload key scoped to uploader, person and dates |
| Documents | unique storage path; new exact repeat upload key scoped to uploader, destination, metadata and bytes; historical files and cross-account duplicates not resolved; concurrent failed upload reconciliation still requires QA |
| Equipment | normalized code candidate; serial number ambiguity by brand requires policy; open loan unique; revision request idempotency to retest |
 
Candidate SQL deliberately not in migrations; isolated workflow first. No unique name/date or payment amount/date rule, no automatic merge, deletion, or loss of historic files. Dedicated CI proves selected races only, not full E2E. No deploy, upgrade, production changes. NO-GO until all outstanding paths and gates pass.
