"""Rigenera con python3 scripts/aggiorna-comuni.py ANPR_archivio_comuni.csv
Fonte Ministero dell'Interno, ANPR, archivio comuni (denominazione, intervalli e sigle).
https://www.anagrafenazionale.interno.it/wp-content/uploads/ANPR_archivio_comuni.csv
"""
import csv, json, re, sys
from pathlib import Path
with open(sys.argv[1], encoding='utf-8-sig') as source:
    rows = list(csv.DictReader(source))
places = []
for r in rows:
    a,b,p,c = (r[k] for k in ['DATAISTITUZIONE','DATACESSAZIONE','SIGLAPROVINCIA','CODCATASTALE'])
    assert a <= b and re.fullmatch('[A-Z]{2}',p) and re.fullmatch('[A-Z][0-9]{3}|ND',c)
    assert c!='ND' or r['STATO']=='C'
    names = list(dict.fromkeys(r[k] for k in ['DENOMINAZIONE_IT','DENOMTRASLITTERATA','ALTRADENOMINAZIONE','ALTRADENOMTRASLITTERATA'] if r[k]))
    places.append([a,b,p,c,*names])
assert len(places)>19000 and sum(r[1]=='9999-12-31' for r in places)>7800
Path('lib/comuni-anpr.json').write_text(json.dumps(places,ensure_ascii=False,separators=(',',':')).replace('],[','],\n[')+'\n')
print(len(rows),max(r['DATAULTIMOAGG'] for r in rows))
