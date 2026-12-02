"""Assemble the Obsidian entry point in its original evaluation order."""
import argparse
import json
import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
INCLUDE = re.compile(r"/\* @include ([\w.-]+\.(?:js|json)) \*/")


def modules():
    template = (ROOT / "src/main.template.js").read_text(encoding="utf-8")
    names = INCLUDE.findall(template)
    if len(names) != len(set(names)) or template.count("/* @include") != len(names) or not names:
        raise ValueError("Missing, malformed or duplicate include in src/main.template.js")
    return template, names


def render():
    template, names = modules()
    parts = {}
    for name in names:
        source = (ROOT / name).read_text(encoding="utf-8").removesuffix("\n")
        if name.endswith(".json"):
            json.loads(source)
        parts[name] = source
    return INCLUDE.sub(lambda match: parts[match[1]], template).encode("utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare without writing")
    args = parser.parse_args()
    target = ROOT / "main.js"
    bundle = render()
    if target.exists() and target.read_bytes() == bundle:
        print("main.js matches source")
        return
    if args.check:
        raise SystemExit("main.js needs rebuilding: make build")
    with NamedTemporaryFile(dir=ROOT, delete=False) as tmp:
        pending = Path(tmp.name)
        try:
            tmp.write(bundle)
            tmp.flush()
            os.fchmod(tmp.fileno(), 0o644)
            os.replace(pending, target)
        finally:
            pending.unlink(missing_ok=True)
    print("Built main.js")


if __name__ == "__main__":
    main()
