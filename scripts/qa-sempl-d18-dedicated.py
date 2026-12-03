#!/usr/bin/env python3
"""Dedicated D18 execution, synthetic data only. Review before running.
Run only on a dedicated Linux machine, never on a production server.
No automatic installation, upgrade, GitHub registration, deploy, or cloud credentials.
"""
import argparse, importlib.util, json, os, pathlib, platform, secrets, shutil, socket, subprocess, sys, tempfile, time
from urllib.parse import urlparse
CANDIDATE = "ec92bb9f672a2250be85c81d07c498f179bf8748"
REPO = "https://github.com/segreteriasestocontinente/SestoContinente_gest.git"
COMPARATOR = "6754b9a794c18cfcff6f401f1879fa192d3fbc3c"
RECREATE = "set -euo pipefail\nnode scripts/stage-release-canonical.mjs \"$RUNNER_TEMP/sempl-canonical\" --with-acl\nmv supabase/migrations \"$RUNNER_TEMP/sempl-historical\"\ncp -a \"$RUNNER_TEMP/sempl-canonical\" supabase/migrations\nif [ ! -f supabase/config.toml ] && [ ! -f supabase/config.jsonc ]; then supabase init; fi\nif [ ! -f supabase/config.toml ]; then supabase config convert --to toml; fi\npython3 scripts/qa-local-config.py\nsupabase start\n"
REPLAY = "set -euo pipefail\ncase \"$QA_DB_URL\" in *127.0.0.1:54322/postgres*|*localhost:54322/postgres*) ;; *) exit 1;; esac\nfor candidate in P321_RECUPERO_CERTIFICATI_ACL_HOSTED P322_AUDIT_OPERATIVO P322_TESSERAMENTI_DIFFERENZIALE CONT003B_CONT006_CANDIDATE CONT016_EVENTI_CAS_CANDIDATE COURSE_RESPONSIBLE_CANDIDATE; do\n  psql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -f \"docs/release/$candidate.sql\"\ndone\npsql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -c \"NOTIFY pgrst, 'reload schema';\"\nnode scripts/qa-sempl008.mjs seed\nnode scripts/qa-sempl-d18-correction.mjs prepare\nfor candidate in COURSE_RESERVATION_PHASE1_CANDIDATE COURSE_RESERVATION_PHASE2_CANDIDATE CONT013_PRESENZE_CAS_CANDIDATE; do\n  psql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -f \"docs/release/$candidate.sql\"\ndone\nfor candidate in SEMPL008_ADESIONI_IDENTITA_CANDIDATE SEMPL005_006_ADESIONI_FLUSSI_CANDIDATE SEMPL002_003_DOMANDE_CANDIDATE SEMPL_A_ATTIVAZIONE_GUARD_CANDIDATE; do\n  psql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 --single-transaction -f \"docs/release/$candidate.sql\"\ndone\n# Reuse the already reviewed local-only CRLF restoration from Corsista G4.\n# The original CdA preflight hashes, ACLs and owners must match exactly.\npsql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -f docs/corsista-experience/G4_BASELINE_PRE_CDA_QA.sql\nfor candidate in 01_SCHEMA_BETA 02_GATEWAY_BETA 03_DOCUMENTI_BETA 04_COMPLETAMENTO_BETA; do\n  psql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -f \"docs/cda-v14/release/$candidate.sql\"\ndone\n# Refuse any discrepancy with the deployed CdA baseline before ERR003.\npsql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -f docs/corsista-experience/G4_BASELINE_POST_CDA_QA.sql\nfor candidate in 05_ERR003_QUEUE_CANDIDATE 06_ERR003_DOCUMENTS_CANDIDATE 07_ERR003_DOCUMENT_REFINEMENT_CANDIDATE; do\n  psql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -f \"docs/cda-v14/release/$candidate.sql\"\ndone\npsql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -f docs/release/CORSISTA_UX03_PREFLIGHT_CANDIDATE.sql\npsql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -f docs/release/SEMPL_ERR001A_SANITARIA_CANDIDATE.sql\npsql \"$QA_DB_URL\" -X -v ON_ERROR_STOP=1 -c \"NOTIFY pgrst, 'reload schema';\"\n"
BUILD = "set -euo pipefail\nnpm run build\ngit worktree add --detach \"$RUNNER_TEMP/sempl-live\" 6754b9a794c18cfcff6f401f1879fa192d3fbc3c\n(cd \"$RUNNER_TEMP/sempl-live\"; npm ci --no-audit --no-fund; npm run build)\n"
MEASURE = "set -euo pipefail\ntaskset -c \"$QA_SERVER_CPUS\" npm run start -- --hostname 127.0.0.1 --port 3314 > \"$RUNNER_TEMP/sempl-next.log\" 2>&1 &\napp_pid=$!\n(cd \"$RUNNER_TEMP/sempl-live\"; taskset -c \"$QA_SERVER_CPUS\" npm run start -- --hostname 127.0.0.1 --port 3315) > \"$RUNNER_TEMP/sempl-live.log\" 2>&1 &\nbaseline_pid=$!\ntrap 'kill \"$app_pid\" \"$baseline_pid\" 2>/dev/null || true' EXIT\nfor port in 3314 3315; do\n  for i in $(seq 1 60); do\n    if curl -fsS \"http://127.0.0.1:$port/accedi\" >/dev/null; then break; fi\n    sleep 2\n  done\n  curl -fsS \"http://127.0.0.1:$port/accedi\" >/dev/null\ndone\ntaskset -c \"$QA_BROWSER_CPUS\" node scripts/qa-sempl-d18-correction.mjs measure\n"
def fail(msg):
    raise SystemExit(msg)
def capture(args, env, cwd=None):
    return subprocess.check_output(args, env=env, cwd=cwd, text=True, stderr=subprocess.DEVNULL).strip()
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dedicated-synthetic-only", action="store_true", required=True)
    parser.add_argument("--output", required=True, help="New empty output directory; do not share raw logs")
    args = parser.parse_args()
    os.umask(0o077)
    if platform.system() != "Linux" or platform.machine() not in ("x86_64", "aarch64"):
        fail("Linux native amd64/arm64 required; no macOS/Windows/VM")
    if os.geteuid() == 0:
        fail("Use a dedicated non-root user; no sudo inside this script")
    if len(os.sched_getaffinity(0)) < 4:
        fail("Need at least four allowed logical CPUs")
    virt = subprocess.run(["systemd-detect-virt"], text=True, capture_output=True)
    if virt.returncode != 1 or virt.stdout.strip() != "none":
        fail("Virtual machine/container not accepted")
    for cmd in ("git","node","npm","supabase","docker","psql","taskset","curl","ss","bash"):
        if not shutil.which(cmd):
            fail("Missing prerequisite: "+cmd)
    out = pathlib.Path(args.output).expanduser().resolve()
    if out.exists():
        fail("Output directory must not already exist")
    out.mkdir(mode=0o700,parents=True)
    # Isolated HOME and configuration; inherited secrets and remote Docker contexts excluded.
    work = pathlib.Path(tempfile.mkdtemp(prefix="d18-dedicated-"))
    home = work/"home"; home.mkdir()
    temp = work/"runner"; temp.mkdir()
    fixture = work/"fixtures"; fixture.mkdir()
    clone = work/"repo"
    envfile = work/"local.env"; envfile.touch(mode=0o600)
    env = {"PATH":os.environ["PATH"],"HOME":str(home),"USER":os.environ.get("USER","qa"),
           "LANG":"C.UTF-8","CI":"true","GIT_CONFIG_NOSYSTEM":"1","GIT_TERMINAL_PROMPT":"0",
           "DOCKER_HOST":"unix:///var/run/docker.sock","GITHUB_ENV":str(envfile),"RUNNER_TEMP":str(temp),
           "QA_WORK_DIR":str(fixture),"GITHUB_SHA":CANDIDATE,
           "NEXT_PUBLIC_SUPABASE_URL":"https://example.invalid","NEXT_PUBLIC_SUPABASE_ANON_KEY":"qa-placeholder-not-a-credential",
           "NEXT_PUBLIC_SITE_URL":"http://127.0.0.1:3314","NEXT_TELEMETRY_DISABLED":"1",
           "SC_STRUCTURAL_RPC":"false","SC_STRUCTURAL_RPC_RELEASE":"false",
           "QA_ISOLATED_ENV":"true","MEMBER_QA_LOCAL_ONLY":"1","SESTO_TEST_MODE":"true",
           "SESTO_EMAIL_MODE":"simulate","EMAIL_AUTOMATIC_NOTIFICATIONS":"false"}
    started=False
    def step(name, command, cwd=clone):
        print(name, flush=True)
        with (out/(name+".log")).open("wb") as log:
            if isinstance(command,str):
                command=["bash","-euo","pipefail","-c",command]
            rc=subprocess.run(command,cwd=cwd,env=env,stdout=log,stderr=subprocess.STDOUT).returncode
        if rc:
            fail(name+" failed; private log retained; no automatic retry")
    def load_generated_env():
        # No shell sourcing; accept only the two expected CPU list assignments.
        for line in envfile.read_text().splitlines():
            key,sep,value=line.partition("=")
            if not sep or key not in ("QA_BROWSER_CPUS","QA_SERVER_CPUS") or not value or any(c not in "0123456789," for c in value):
                fail("Unexpected generated environment")
            env[key]=value
    try:
        if not capture(["node","--version"],env).startswith("v22."):
            fail("Node 22 required (unchanged CI major version)")
        if capture(["supabase","--version"],env).splitlines()[0].strip() != "3.4.0":
            fail("Use exact Supabase CLI 3.4.0; no upgrade")
        if capture(["docker","ps","-aq"],env):
            fail("Docker daemon must be empty, including stopped containers; use an isolated machine")
        listeners=capture(["ss","-H","-lnt"],env)
        for port in (3314,3315,*range(54320,54330)):
            if any(row.split()[3].rsplit(":",1)[-1]==str(port) for row in listeners.splitlines() if len(row.split())>=4):
                fail("Required port already occupied: "+str(port))
        # Capture machine characteristics, never hostname/serials or account credentials.
        with (out/"environment.json").open("w") as f:
            json.dump({"architecture":platform.machine(),"kernel":platform.release(),"cpus":sorted(os.sched_getaffinity(0)),
              "node":capture(["node","--version"],env),"supabase_cli":"3.4.0","candidate":CANDIDATE,"comparator":COMPARATOR},f,indent=2)
        step("01_clone",["git","clone","--no-checkout",REPO,str(clone)],cwd=work)
        step("02_checkout",["git","checkout","--detach",CANDIDATE])
        if capture(["git","rev-parse","HEAD"],env,clone)!=CANDIDATE:
            fail("Wrong source SHA")
        if json.loads((clone/"vercel.json").read_text())["git"]["deploymentEnabled"] is not False:
            fail("Automatic deployment is not disabled")
        # Only the QA script architecture guard is adapted. All application code,
        # SQL, lockfiles, comparator and benchmark loops remain byte-identical.
        test=clone/"scripts/qa-sempl-d18-correction.mjs"
        old=" assert.equal(process.arch,'arm64','Alternative runner must be native ARM64');"
        src=test.read_text()
        if src.count(old)!=1:
            fail("Unexpected test guard")
        arch="x64" if platform.machine()=="x86_64" else "arm64"
        test.write_text(src.replace(old," assert.equal(process.arch,'"+arch+"','Dedicated runner must be native');"))
        step("03_install",["npm","ci","--no-audit","--no-fund"])
        step("04_browser",["npx","playwright","install","chromium"])
        step("05_stage",RECREATE.rsplit("supabase start",1)[0])
        # Fresh clone only, local config, no link/db push. Cleanup even after partial start.
        started=True
        step("06_local_stack",["supabase","start"])
        status=capture(["supabase","status","--output","env"],env,clone)
        spec=importlib.util.spec_from_file_location("local_status",clone/"scripts/qa-local-status.py")
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        env.update(module.parse_status(status))
        del status
        if urlparse(env["QA_DB_URL"]).path!="/postgres":
            fail("Unexpected database")
        step("07_replay",REPLAY)
        env.update({"CDA_V14_RENDER_KEY":secrets.token_hex(32),"CDA_V14_BETA":"1","SESTO_TEST_MODE":"false",
          "SESTO_LEGAL_MANAGED":"false","STATUTO_VERSION":"2024",
          "NEXT_PUBLIC_STATUTO_URL":"https://www.sestocontinente.it/wp-content/uploads/2024/05/statuto_2024.pdf",
          "STATUTO_SHA256":"8a70618930c4adf30d0de6a5e847fdf77bd9dbafaab548f5b7f15888ca10f9ac",
          "PRIVACY_VERSION":"synthetic-qa","NEXT_PUBLIC_PRIVACY_URL":"https://example.invalid/privacy.pdf"})
        step("08_build",BUILD)
        # Native architecture required for every running Supabase image.
        ids=capture(["docker","ps","--filter","name=supabase_","--format","{{.ID}}"],env).splitlines()
        for cid in ids:
            image=capture(["docker","inspect","-f","{{.Image}}",cid],env)
            actual=capture(["docker","image","inspect",image,"-f","{{.Architecture}}"],env)
            if actual != ("amd64" if arch=="x64" else "arm64"):
                fail("Non-native container image")
        step("09_partition",["python3","scripts/qa-sempl003-d18-environment.py"])
        load_generated_env()
        step("10_measure",MEASURE)
    finally:
        metric=temp/"d18-arm64-metrics.json"
        if metric.is_file():
            shutil.copyfile(metric,out/"d18-metrics.json")
        if started and clone.is_dir():
            with (out/"cleanup-private.log").open("wb") as log:
                subprocess.run(["supabase","stop","--no-backup"],env=env,cwd=clone,stdout=log,stderr=subprocess.STDOUT)
        # Temporary build/database status and local credentials not published.
        shutil.rmtree(work)
        print("Send only d18-metrics.json and environment.json if present; never private logs.",flush=True)
if __name__ == "__main__":
    main()
