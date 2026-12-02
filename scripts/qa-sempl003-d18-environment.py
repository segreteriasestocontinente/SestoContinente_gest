"""Pin disposable benchmark workloads symmetrically; no hosted resources."""
import json, os, re, subprocess, sys
from pathlib import Path
assert os.environ.get("QA_ISOLATED_ENV") == "true"
assert os.environ.get("MEMBER_QA_LOCAL_ONLY") == "1"
assert os.environ.get("SC_STRUCTURAL_RPC") == os.environ.get("SC_STRUCTURAL_RPC_RELEASE") == "false"
assert re.fullmatch(r"https?://(?:127\.0\.0\.1|localhost):54321/?", os.environ["NEXT_PUBLIC_SUPABASE_URL"])
assert re.search(r"@(?:127\.0\.0\.1|localhost):54322/postgres(?:\?|$)", os.environ["QA_DB_URL"])
cpus = sorted(os.sched_getaffinity(0))
assert len(cpus) >= 4, "Four allowed logical CPUs required; do not benchmark on an undersized runner"
# Do not choose cores based on performance measurements.
browser = cpus[:2]
server = cpus[2:]
def csv(values): return ",".join(map(str, values))
def run(*args): return subprocess.check_output(args, text=True).strip()
# Only the disposable project containers (never unrelated Docker workloads).
ids = run("docker", "ps", "--format", "{{.ID}} {{.Names}}").splitlines()
local = [line.split() for line in ids if re.fullmatch(r"[a-f0-9]+ supabase_[A-Za-z0-9_-]+", line)]
assert any(name.startswith("supabase_db_") for _, name in local), "No disposable Supabase database found"
assert len(local) >= 3, "Incomplete disposable local stack"
# The runner is disposable. Stop if unexpected Supabase stacks are found.
dbnames = [name for _, name in local if name.startswith("supabase_db_")]
assert len(dbnames) == 1, "Multiple Supabase stacks found; do not reconfigure"
suffix = dbnames[0].removeprefix("supabase_db_")
assert all(name.endswith("_" + suffix) for _, name in local), "Unrelated Supabase containers found"
for cid, name in local:
    subprocess.run(["docker", "update", "--cpuset-cpus", csv(server), cid], check=True, stdout=subprocess.DEVNULL)
    actual = run("docker", "inspect", "-f", "{{.HostConfig.CpusetCpus}}", cid)
    assert actual == csv(server), f"CPU partition not enforced: {name}"
    print(f"LOCAL_CPUSET {name} {actual}")
print(json.dumps({"type":"D18_CPU_PARTITION","allowed":cpus,"browser":browser,"server_and_local_db":server,"vm_cpu_isolation_only":True}))
with open(os.environ["GITHUB_ENV"], "a") as f:
    f.write("QA_BROWSER_CPUS="+csv(browser)+"\nQA_SERVER_CPUS="+csv(server)+"\n")
