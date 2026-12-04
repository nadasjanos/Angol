"""Tartalom-ellenőrző. Futtatás az app mappájában:  python check_content.py"""
import json
from pathlib import Path

DATA = Path(__file__).parent / "data"
KOTELEZO_PELDA = ["minosegugy", "gepeszet", "hetkoznapi"]  # ide vedd fel a további témákat


def betolt(nev):
    return json.loads((DATA / f"{nev}.json").read_text(encoding="utf-8"))


hibak = []
szavak, tortenetek, nyelvtan = betolt("words"), betolt("stories"), betolt("grammar")
betolt("speaking")
felmero = betolt("placement")

hianyzo = 0
for kulcs, tema in szavak.items():
    for szo in tema["words"]:
        if len(szo) < 3:
            hianyzo += 1
            if kulcs in KOTELEZO_PELDA:
                hibak.append(f"Nincs példamondat: {szo[0]}")

for t in tortenetek:
    if not 2 <= len(t["questions"]) <= 3:
        hibak.append(f"2-3 kérdés kell: {t['id']}")
    for k in t["questions"]:
        if not any(kulcs.lower() in k["a"].lower() for kulcs in k["keys"]):
            hibak.append(f"A mintaválaszban nincs kulcsszó: {k['q']}")

for tema in nyelvtan:
    for f in tema["items"]:
        if f["key"].lower() not in f["answer"].lower():
            hibak.append(f"A kulcsrész nincs a válaszban: {f['answer']}")

for f in felmero:
    if f["key"].lower() not in f["answer"].lower():
        hibak.append(f"A kulcsrész nincs a válaszban: {f['answer']}")
    if f["tid"] not in [t["id"] for t in nyelvtan]:
        hibak.append(f"Ismeretlen téma: {f['tid']}")

print(f"Történet: {len(tortenetek)}, nyelvtani téma: {len(nyelvtan)}")
print(f"Példamondat nélküli régi szó: {hianyzo}")
print("\n".join(hibak) if hibak else "Minden kötelező ellenőrzés rendben.")
