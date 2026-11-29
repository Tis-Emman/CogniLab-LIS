"""
Builds the Philippine address lists used by the address dropdowns
(public/psgc/*.json) from the PSA Philippine Standard Geographic Code (PSGC),
via the PSGC Cloud API (https://psgc.cloud).

Usage (needs curl on PATH):
    python scripts/build-psgc.py

Output:
    public/psgc/provinces.json   [{ "code", "name" }]  sorted by name
    public/psgc/<code>.json      { "name", "cities": [{ "name", "barangays": [...] }] }
    public/psgc/meta.json        source + date

Notes
- Highly urbanized and independent cities (Angeles, Olongapo, Baguio, ...) are listed
  under the province they are located in, as people write their address.
- The 17 NCR cities and Pateros are listed under "Metro Manila"; Manila's
  sub-municipalities (Tondo, Sampaloc, ...) are merged into "Manila".
- "City of X" is written "X City" (e.g. "Baliwag City"), matching existing records.
"""
import datetime
import json
import os
import re
import subprocess
import sys
import tempfile
import time

API = "https://psgc.cloud/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "psgc")

# Independent / highly urbanized cities (no province in PSGC) -> the province they are in
CITY_PROVINCE = {
    "0330100000": "Pampanga",            # Angeles
    "0331400000": "Zambales",            # Olongapo
    "0431200000": "Quezon",              # Lucena
    "1731500000": "Palawan",             # Puerto Princesa
    "0631000000": "Iloilo",              # Iloilo City
    "0630200000": "Negros Occidental",   # Bacolod
    "0730600000": "Cebu",                # Cebu City
    "0731100000": "Cebu",                # Lapu-Lapu
    "0731300000": "Cebu",                # Mandaue
    "0831600000": "Leyte",               # Tacloban
    "0931700000": "Zamboanga del Sur",   # Zamboanga City
    "0990101000": "Basilan",             # Isabela City
    "1030900000": "Lanao del Norte",     # Iligan
    "1030500000": "Misamis Oriental",    # Cagayan de Oro
    "1130700000": "Davao del Sur",       # Davao City
    "1230800000": "South Cotabato",      # General Santos
    "1430300000": "Benguet",             # Baguio
    "1630400000": "Agusan del Norte",    # Butuan
}
NCR_REGION = "13"
SGA_PREFIX = "19999"  # BARMM Special Geographic Area clusters


def get(path):
    for attempt in range(4):
        r = subprocess.run(["curl", "-s", "-m", "90", f"{API}/{path}"], capture_output=True)
        if r.returncode == 0:
            try:
                return json.loads(r.stdout.decode("utf-8"))
            except ValueError:
                pass
        time.sleep(2 + attempt * 2)
    sys.exit(f"Failed to download {path}")


def fix_encoding(s):
    """The API returns some names double-encoded ("NiÃ±o" for "Niño"); undo that."""
    try:
        fixed = s.encode("latin-1").decode("utf-8")
        return fixed
    except (UnicodeEncodeError, UnicodeDecodeError):
        return s


def clean(s):
    return re.sub(r"\s+", " ", fix_encoding(s or "")).strip()


def city_name(name):
    name = clean(name)
    m = re.match(r"^City of (.+)$", name)
    if m:
        name = f"{m.group(1)} City"
        name = re.sub(r" (De|Del|Delos|De Los) ", lambda x: " " + x.group(1).lower() + " ", name)
    return name


def main():
    provinces = get("provinces")
    cities = get("cities-municipalities")
    by_prov5 = {p["code"][:5]: clean(p["name"]) for p in provinces}
    by_city7 = {c["code"][:7]: c for c in cities}

    def province_of(c):
        code = c["code"]
        if code[:2] == NCR_REGION:
            return "Metro Manila"
        if code[:5] == SGA_PREFIX:
            return "Special Geographic Area (BARMM)"
        if code[:5] in by_prov5:
            return by_prov5[code[:5]]
        if code in CITY_PROVINCE:
            return CITY_PROVINCE[code]
        sys.exit(f"No province for {c['name']} ({code}); add it to CITY_PROVINCE")

    def city_of(c):
        # Manila's sub-municipalities are one city
        if c.get("type") == "SubMun" and c["code"].startswith("13806"):
            return "Manila"
        if c["code"] == "1380600000":
            return "Manila"
        return city_name(c["name"])

    # Barangays: per province, plus every city that has no province code
    jobs = [f"provinces/{p['code']}/barangays" for p in provinces]
    jobs += [f"cities-municipalities/{c['code']}/barangays" for c in cities
             if c["code"][:5] not in by_prov5 and c.get("type") != "SubMun"]
    seen = set()
    tree = {}  # province -> city -> set(barangays)
    for c in cities:
        if c.get("type") == "SubMun":
            continue
        tree.setdefault(province_of(c), {}).setdefault(city_of(c), set())
    for i, path in enumerate(jobs, 1):
        for b in get(path):
            if b["code"] in seen:
                continue
            seen.add(b["code"])
            c = by_city7.get(b["code"][:7])
            if not c:
                sys.exit(f"Barangay {b['name']} ({b['code']}) has no city")
            tree.setdefault(province_of(c), {}).setdefault(city_of(c), set()).add(clean(b["name"]))
        print(f"{i}/{len(jobs)} {path}", file=sys.stderr)
        time.sleep(0.2)

    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):
        if f.endswith(".json"):
            os.remove(os.path.join(OUT, f))

    prov_list = []
    for idx, prov in enumerate(sorted(tree, key=str.lower)):
        code = re.sub(r"[^a-z0-9]+", "-", prov.lower()).strip("-")
        prov_list.append({"code": code, "name": prov})
        data = {
            "name": prov,
            "cities": [
                {"name": city, "barangays": sorted(brgys, key=str.lower)}
                for city, brgys in sorted(tree[prov].items(), key=lambda kv: kv[0].lower())
            ],
        }
        with open(os.path.join(OUT, f"{code}.json"), "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(OUT, "provinces.json"), "w", encoding="utf-8") as fh:
        json.dump(prov_list, fh, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "source": "PSA Philippine Standard Geographic Code (PSGC), via PSGC Cloud (https://psgc.cloud)",
            "built": datetime.date.today().isoformat(),
            "provinces": len(prov_list),
            "cities_municipalities": sum(len(v) for v in tree.values()),
            "barangays": len(seen),
        }, fh, indent=2)
    print(f"{len(prov_list)} provinces, {sum(len(v) for v in tree.values())} cities/municipalities, "
          f"{len(seen)} barangays -> {OUT}")


if __name__ == "__main__":
    main()
