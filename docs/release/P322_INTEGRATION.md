# 3.2.2 consolidated isolated candidate
Parent: f85fa8df3c0e238ebb79fa338a90c946de4b4ba5; selected changes from d61db9f2b153ee9b70945a04e0a250e8be6f42a7 and 7c7da082dad87f98794a7d1f32998b853af3a762. Preserve all source refs. No merge to original branches, deploy, upgrade or hosted database operations.

Canonical local order: historical registry + ACL; P321_RECUPERO_CERTIFICATI_ACL; P321_TESSERAMENTI_INTEGRITA; P322_AUDIT_OPERATIVO. No reintroduction of superseded AUD-014/015/018. P322 historic enrollment validator reads the stricter TESS eligibility view; the TESS statement and row locks remain intact. Preserve TESS revision and account-erasure contract. CDA reservations, account deletion, notification updates and historic imports require integrated testing. Do not equate execution success with a global speed target.

The generic CSV export receives AUD-022 changes; the dedicated register retains adhesion-based client CSV including missing cards. Keep both meanings separate. Shared tests retain TESS fixtures, add AUD-022 browser cases and the historic inline tests in one existing local runner. Cross-candidate scenario uses actual historic import, inline approval and registration on the preserved adhesion. Benchmark uses the published 81e0875 baseline, both apps RPC OFF/OFF and the same migrated isolated schema. The old schema fingerprint evidence is not asserted to describe the new schema; refresh comparison in a dedicated preflight if needed. No invented production issuer settings.

Status: pending integrated CI. No release authorization.
