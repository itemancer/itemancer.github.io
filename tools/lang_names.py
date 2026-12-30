"""Valve's own Spanish and Russian names of items, abilities and talents -> docs/lang/names-<lang>.js

Run by hand after a patch with new names: python tools/lang_names.py
A name that is missing here simply stays English on the page. Russian Dota keeps items and abilities in English,
so its file holds little more than talents.
Numbers are left out ("+# Damage"), so a patch that only changes numbers needs no new files (docs/lang.js fills them in).
"""
import csv, io, json, re, sys, urllib.request
from pathlib import Path

VALVE = "https://raw.githubusercontent.com/dotabuff/d2vpkr/master/dota/resource/localization/abilities_%s.txt"
SITE = "https://itemancer.github.io/data/"
DATA = "https://raw.githubusercontent.com/itemancer/itemancer.github.io/data/out/"
LANGS = {"es": "latam", "ru": "russian"}
OUT = Path(__file__).resolve().parent.parent / "docs" / "lang"
NUMBER = r"\d+(?:[.,:\u00a0\u202f]\d+)*"          # the same as in docs/lang.js


def get(url):
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read()


def texts(raw):
    """Valve's file -> {key in small letters: text}"""
    t = raw.decode("utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig")
    out = {}
    for k, v in re.findall(r'^\s*"([^"]+)"\s+"((?:[^"\\]|\\.)*)"', t, re.M):
        v = re.sub(r"#\|\w+\|#", "", v)                                    # "#|m|#": the gender of the word
        out[k.lower()] = re.sub(r"<[^>]+>", "", v.replace("%%", "%").replace('\\"', '"').replace("\\n", " "))
    return {k: " ".join(v.split()) for k, v in out.items()}


def pair(en, other):
    """Both texts with # for each number; #2 in the translation = the second number of the English text. None: they do not match"""
    hole = r"\{s:\w+\}|" + NUMBER
    slots, left = re.findall(hole, en), re.findall(hole, other)
    if len(slots) == len(left) == 1:
        left = slots                                   # one number on each side: the same one, whatever Valve calls it
    if any(x not in slots for x in left):
        return re.sub(hole, "#", en), None
    left = iter(left)
    return re.sub(hole, "#", en), re.sub(hole, lambda m: f"#{slots.index(next(left)) + 1}", other)


def main():
    en = texts(get(VALVE % "english"))
    items = [i["dname"] for i in json.loads(get(SITE + "const/items.json")).values() if i.get("dname")]
    abilities = [a["dname"] for a in json.loads(get(SITE + "const/abilities.json")).values() if a.get("dname")]
    talents = {r["talent"] for r in csv.DictReader(io.StringIO(get(DATA + "talent.csv").decode()))}
    skills = {r["ability"] for r in csv.DictReader(io.StringIO(get(DATA + "skill.csv").decode()))}
    heroes = {h["localized_name"] for h in json.loads(get(SITE + "const/heroes.json")).values()}
    want = {re.sub(NUMBER, "#", " ".join(n.split())) for n in [*items, *abilities, *talents, *skills]}
    for lang, valve in LANGS.items():
        other, names = texts(get(VALVE % valve)), {}
        for k, v in en.items():
            if k.startswith("dota_tooltip_ability_") and other.get(k):
                a, b = pair(v, other[k])
                if a in want and b and (a != re.sub(r"#\d", "#", b) or " and " in a):      # "Sange and Yasha" is one name, not two
                    names.setdefault(a, b)
        real = {re.sub(NUMBER, "#", " ".join(n.split())) for n in [*skills, *talents]}
        missing = sorted(t for t in real if t not in names)
        print(f"{lang}: {len(names)} names; {len(missing)} of {len(real)} abilities and talents stay English, for example {missing[:12]}")
        OUT.mkdir(exist_ok=True)
        body = ",\n".join(f"{json.dumps(k, ensure_ascii=False)}:{json.dumps(v, ensure_ascii=False)}" for k, v in sorted(names.items()))
        (OUT / f"names-{lang}.js").write_text(f"// Made by tools/lang_names.py from Valve's game files\nLANG.names={{\n{body}\n}};\n"
            f"// Abilities with the name of a hero: on its own, such a word is the hero, and heroes keep their names\nLANG.heroes={json.dumps(sorted(heroes & names.keys()))};\n", encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
