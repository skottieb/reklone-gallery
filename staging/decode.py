#!/usr/bin/env python3
import base64, hashlib, json, sys
from pathlib import Path
root = Path(__file__).resolve().parent.parent
st = root / "staging"
man = json.loads((st / "manifest.json").read_text())
ok = 0
for name in man["packs"]:
    text = (st / name).read_text()
    parts = text.split("--- ")
    for part in parts:
        part = part.strip()
        if not part:
            continue
        header, _, body = part.partition("\n")
        header = header.strip().strip("-").strip()
        path, sha, nbytes, b64len = header.split()
        body = "".join(body.split())
        if len(body) != int(b64len):
            sys.exit(f"b64 length mismatch {path}: {len(body)} != {b64len}")
        data = base64.b64decode(body)
        if hashlib.sha256(data).hexdigest() != sha or len(data) != int(nbytes):
            sys.exit(f"hash/size mismatch {path}")
        dest = root / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        print("wrote", path, len(data))
        ok += 1
if ok != man["count"]:
    sys.exit(f"count mismatch {ok} != {man['count']}")
print("decoded", ok, "files")
