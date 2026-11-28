#!/usr/bin/env python3
"""Assemble the complete PRD from its normative component chapters."""
import hashlib
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHAPTERS = (
    "OVERVIEW.md", "PRODUCT.md", "HUMAN-AGENTS.md", "DRAFTS.md",
    "ARCHITECTURE.md", "PROTOCOL.md", "CONTENT.md", "PRINT.md",
    "DATA.md", "API.md", "QA-FACTORY.md", "PRINT-EXPORT-EXTENSION.md",
    "RSS-EXTENSION.md", "REVIEW.md", "SOURCES.md",
)

def main():
    heading = (
        "# manifest.page complete product specification\n\n"
        "Version 1.1.1 · 21 November 2026 · Implementation baseline\n\n"
        "The component chapters below are normative. Machine contracts, task seeds, "
        "QA cases and executable reference checks accompany this document in the "
        "specification package. Implementation, physical proof, credential-provider "
        "qualification and deployment evidence remain distinct from specification validation.\n\n"
        "Revision 1.1.1 integrates the single Astro/Cloudflare Worker deployment into "
        "the component chapters, machine-readable tasks, QA cases, and release gates. "
        "Both production hostnames and permitted Astro HTTP endpoints share one Worker "
        "per environment. Protocol bytes, API version 1, schemas, fixtures, and "
        "requirement counts remain unchanged. The bundled IOS-QUICKSTART.md supplies "
        "the future native-client implementation prompt against these same contracts.\n\n"
    )
    contents = "\n\n".join((ROOT / name).read_text(encoding="utf-8").strip() for name in CHAPTERS)
    target = ROOT / "PRD.md"
    target.write_text(heading + contents + "\n", encoding="utf-8")
    prompt = ROOT / "IOS-QUICKSTART.md"
    if prompt.exists():
        digest = hashlib.sha256(target.read_bytes()).hexdigest()
        updated, replacements = re.subn(
            r"(Its SHA-256 is `)[a-f0-9]{64}(`)",
            lambda match: match[1] + digest + match[2],
            prompt.read_text(encoding="utf-8"),
        )
        if replacements != 1:
            raise RuntimeError("The iOS prompt must contain exactly one PRD checksum binding")
        prompt.write_text(updated, encoding="utf-8")
    print(f"Assembled {len(CHAPTERS)} chapters into {target.name}: {target.stat().st_size} bytes")

if __name__ == "__main__":
    main()
