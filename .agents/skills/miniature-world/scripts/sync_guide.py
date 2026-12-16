"""Check the startup copy of the skill, or refresh only its marked region."""
import argparse
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1]
REPO = SKILL.parents[2]
START = "<!-- miniature-world:begin -->"
END = "<!-- miniature-world:end -->"


def sync(path, body, write):
    original = path.read_bytes()
    text = original.decode("utf-8")
    if text.count(START) != 1 or text.count(END) != 1 or text.index(END) < text.index(START):
        raise SystemExit(f"Missing or ambiguous skill markers in {path}")
    before, _, rest = text.partition(START)
    _, _, after = rest.partition(END)
    newline = "\r\n" if "\r\n" in text else "\n"
    updated = before + newline.join([START, body.replace("\n", newline), END]) + after
    if updated == text:
        return
    if not write:
        raise SystemExit(f"Stale skill in {path}. Run sync_guide.py --write.")
    path.write_bytes(updated.encode("utf-8"))
    print("Updated", path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="refresh the embedded copy")
    parser.add_argument("--outer", action="store_true", help="also check the marked parent workspace")
    args = parser.parse_args()
    source = (SKILL / "SKILL.md").read_text(encoding="utf-8-sig")
    _, separator, body = source.partition("\n---\n")
    if not source.startswith("---\n") or not separator or not body.strip():
        parser.error("Invalid SKILL.md front matter or empty body")
    sync(REPO / "AGENTS.md", body.strip(), args.write)
    if args.outer:
        sync(REPO.parent / "AGENTS.md", body.strip(), args.write)


if __name__ == "__main__":
    main()
