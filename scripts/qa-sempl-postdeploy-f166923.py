import hashlib, urllib.request, urllib.error, urllib.parse
ORIGIN="https://sesto-continente-gest-lime.vercel.app"
PIN="8a70618930c4adf30d0de6a5e847fdf77bd9dbafaab548f5b7f15888ca10f9ac"
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw):
        return None
opener=urllib.request.build_opener(NoRedirect())
def get(path):
    assert path.startswith("/") and not path.startswith("//")
    req=urllib.request.Request(ORIGIN+path,headers={"User-Agent":"SestoContinente-release-public-smoke","Accept":"*/*","Cache-Control":"no-cache"})
    try:
        r=opener.open(req,timeout=25)
    except urllib.error.HTTPError as e:
        r=e
    with r:
        content=r.read(21*1024*1024)
        return r.status,r.headers,content
def need(test,label):
    if not test: raise AssertionError(label)
def public_html(path,markers):
    status,h,b=get(path)
    need(status==200 and h.get_content_type()=="text/html",path+" must return app HTML 200")
    need(all(m in b for m in markers),path+" application markers missing")
    print("PASS public application HTML",path,status)
public_html("/accedi",[b"Accedi",b"sc-auth-panel"])
public_html("/informativa-privacy",[b"Sesto Continente",b"Versione"])
status,h,b=get("/statuto/download?versione=2024")
need(status==200 and h.get_content_type()=="application/pdf","statute download unavailable")
need(hashlib.sha256(b).hexdigest()==PIN and b.startswith(b"%PDF-"),"statute hash or PDF mismatch")
need("no-store" in h.get("Cache-Control",""),"statute cache control")
print("PASS anonymous official statute exact SHA256",len(b),"bytes")
status,h,b=get("/statuto/download?versione=NON-VALIDA")
need(status==503,"incorrect statute version not rejected")
print("PASS wrong statute version fails closed")
for path in ["/richiesta/nuova","/area-personale/certificato/documento/00000000-0000-4000-8000-000000000001","/organi-sociali/cda-v14"]:
    status,h,b=get(path)
    loc=urllib.parse.urljoin(ORIGIN,h.get("Location",""))
    u=urllib.parse.urlparse(loc)
    redirect=status in (301,302,303,307,308) and u.netloc==urllib.parse.urlparse(ORIGIN).netloc and u.path=="/accedi"
    denied=status in (401,403,404) and h.get("Content-Type","").split(";")[0]!="application/pdf"
    # Next may produce a streamed framework redirect; require both explicit
    # redirect marker and the application sign-in target, not a Vercel login page.
    streamed=status==200 and b"NEXT_REDIRECT" in b and b"/accedi?msg=account" in b
    need(redirect or denied or streamed,path+" anonymous boundary not established")
    print("PASS anonymous protected route",path,status)
print("PASS public smoke; no authenticated action, no SMTP, no D18, no data writes")
