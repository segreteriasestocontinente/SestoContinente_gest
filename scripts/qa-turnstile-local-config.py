"""Enable official dummy CAPTCHA only inside the disposable local stack."""
from pathlib import Path
import os, re, tomllib
assert os.environ.get("QA_ISOLATED_ENV") == "true"
assert os.environ.get("SESTO_TEST_MODE") == "true"
assert os.environ.get("SESTO_EMAIL_MODE") == "simulate"
p=Path("supabase/config.toml")
s=p.read_text()
assert tomllib.loads(s)["auth"]["site_url"]=="http://127.0.0.1:3314"
s=re.sub(r"(?ms)^\[auth\.captcha\][^\n]*\n.*?(?=^\[|\Z)","",s)
s+='\n[auth.captcha]\nenabled = true\nprovider = "turnstile"\nsecret = "1x0000000000000000000000000000000AA"\n'
assert tomllib.loads(s)["auth"]["captcha"]["enabled"] is True
p.write_text(s)
print("Local Turnstile dummy configuration enabled")
