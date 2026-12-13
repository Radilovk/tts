#!/usr/bin/env python3
"""Search free-photo APIs (Pexels, Pixabay, Unsplash) for the site's photo slots.

Keys come from the environment (PEXELS_API_KEY, PIXABAY_API_KEY, UNSPLASH_ACCESS_KEY); none is printed.
Writes aussie-wave/photo-candidates/<slot>/<provider>-<id>.jpg (≈1000 px) and index.json with the
author, the page and the licence of each picture. Run by .github/workflows/aussie-wave-photos.yml (branch claude/aussie-wave-photos only).
"""
import json, os, sys, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "photo-candidates"
Q = json.loads((ROOT / "photo-queries.json").read_text())
PER = 4
K = {"pexels": os.environ.get("PEXELS_API_KEY", ""), "pixabay": os.environ.get("PIXABAY_API_KEY", ""),
     "unsplash": os.environ.get("UNSPLASH_ACCESS_KEY", "")}
UA = {"User-Agent": "aussie-wave-site/1.0"}


def get(url, headers=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def pexels(q):
    d = json.loads(get("https://api.pexels.com/v1/search?" + urllib.parse.urlencode(
        {"query": q, "per_page": PER, "orientation": "landscape"}), {"Authorization": K["pexels"]}))
    return [{"id": p["id"], "img": p["src"]["large"], "page": p["url"], "author": p["photographer"],
             "license": "Pexels License"} for p in d.get("photos", [])]


def pixabay(q):
    d = json.loads(get("https://pixabay.com/api/?" + urllib.parse.urlencode(
        {"key": K["pixabay"], "q": q, "image_type": "photo", "orientation": "horizontal", "per_page": max(PER, 3),
         "safesearch": "true"})))
    return [{"id": h["id"], "img": h["largeImageURL"], "page": h["pageURL"], "author": h["user"],
             "license": "Pixabay Content License"} for h in d.get("hits", [])[:PER]]


def unsplash(q):
    h = {"Authorization": "Client-ID " + K["unsplash"], "Accept-Version": "v1"}
    d = json.loads(get("https://api.unsplash.com/search/photos?" + urllib.parse.urlencode(
        {"query": q, "per_page": PER, "orientation": "landscape", "content_filter": "high"}), h))
    out = []
    for p in d.get("results", []):
        out.append({"id": p["id"], "img": p["urls"]["regular"], "page": p["links"]["html"],
                    "author": p["user"]["name"], "license": "Unsplash License", "_dl": p["links"]["download_location"]})
    return out


def main():
    print("keys:", ", ".join(f"{k}={'yes' if v else 'no'}" for k, v in K.items()))
    index = {}
    for slot, queries in Q.items():
        (OUT / slot).mkdir(parents=True, exist_ok=True)
        index[slot] = []
        for q in queries:
            for prov, fn in (("pexels", pexels), ("pixabay", pixabay), ("unsplash", unsplash)):
                if not K[prov]:
                    continue
                try:
                    hits = fn(q)
                except Exception as e:  # noqa: BLE001
                    print(f"{slot} {prov} '{q}': {type(e).__name__} {getattr(e, 'code', '')}")
                    continue
                for h in hits:
                    name = f"{prov}-{h['id']}.jpg"
                    f = OUT / slot / name
                    if f.exists():
                        continue
                    try:
                        f.write_bytes(get(h["img"]))
                    except Exception as e:  # noqa: BLE001
                        print("download failed", name, e)
                        continue
                    if h.get("_dl"):
                        try:
                            get(h["_dl"], {"Authorization": "Client-ID " + K["unsplash"]})
                        except Exception:  # noqa: BLE001
                            pass
                    index[slot].append({"file": name, "query": q, **{k: v for k, v in h.items() if not k.startswith("_")}})
        print(slot, len(index[slot]), "pictures")
    (OUT / "index.json").write_text(json.dumps(index, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    sys.exit(main())
