"""Exercise the page wiring of pending tools without catalog examples."""
import json
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"


class ToolPage(HTMLParser):
    # Markup in sample input is text, not an additional page heading.
    CDATA_CONTENT_ELEMENTS = (*HTMLParser.CDATA_CONTENT_ELEMENTS, "textarea", "title")

    def __init__(self):
        super().__init__()
        self.ids = []
        self.references = set()
        self.scripts = []
        self.headings = 0

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if fields.get("id"):
            self.ids.append(fields["id"])
        for attr in ("aria-labelledby", "aria-describedby", "aria-controls", "for"):
            self.references.update((fields.get(attr) or "").split())
        if tag == "script":
            self.scripts.append(fields.get("src"))
        if tag == "h1":
            self.headings += 1


class ToolPageContracts(unittest.TestCase):
    def test_pending_pages_without_examples(self):
        entries = json.loads((FRONTEND / "assets/tool-catalog.json").read_text())["tools"]
        ledger = json.loads((ROOT / "data/individual-tool-audit.json").read_text())["tools"]
        pending = {row["slug"] for row in ledger if row["status"] == "pending"}
        public = {entry["slug"] for entry in entries if entry["listed"]}
        checked = 0
        for entry in entries:
            slug = entry["slug"]
            if slug not in pending or entry["testCases"]:
                continue
            with self.subTest(slug=slug):
                self.assertIn(slug, public)
                page = ToolPage()
                page.feed((FRONTEND / "tools" / slug / "index.html").read_text())
                page.close()
                self.assertEqual(page.headings, 1)
                self.assertIn("site-header", page.ids)
                self.assertEqual(len(page.ids), len(set(page.ids)), "duplicate element ID")
                self.assertFalse(page.references.difference(page.ids), "unresolved label or control")
                self.assertIn("/assets/app.js", page.scripts)
                self.assertTrue(any(src not in ("/assets/theme-init.js", "/assets/app.js")
                                    for src in page.scripts), "missing tool script")
                metadata = json.loads((FRONTEND / "assets/tool-meta" / (slug + ".json")).read_text())
                self.assertEqual(metadata["slug"], slug)
                self.assertEqual(metadata["category"], entry["category"])
                for related in metadata["related"]:
                    self.assertIn(related["slug"], public)
                    self.assertNotEqual(related["slug"], slug)
                checked += 1
        print(f"Checked {checked} pending tool pages without catalog examples")
