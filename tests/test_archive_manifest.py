import base64
import hashlib
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio_node"))

import convert


PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


class ArchiveManifestTests(unittest.TestCase):
    def archive(self, outputs):
        matches = [item for item in outputs if item["kind"] == "archive"]
        self.assertEqual(len(matches), 1)
        self.assertEqual(matches[0]["mime"], "application/json")
        return matches[0], json.loads(matches[0]["bytes"].decode("utf-8"))

    def assert_digests(self, outputs, manifest):
        by_name = {item["name"]: item for item in outputs}
        for item in manifest["outputs"]:
            self.assertIn(item["name"], by_name)
            raw = by_name[item["name"]]["bytes"]
            self.assertEqual(item["sha256"], hashlib.sha256(raw).hexdigest())
            self.assertEqual(item["sizeBytes"], len(raw))

    def test_text_manifest_preserves_metadata_and_defaults_license(self):
        outputs, _, _ = convert.convert(
            "story.md", "text/markdown", b"# Harbor\n\nA local lore entry.",
            {"title": "Harbor", "tags": ["lore", "harbor"], "provenance": "unit-test", "stamp": "fixed"},
        )
        archive, manifest = self.archive(outputs)
        self.assertEqual(archive["name"], "harbor-archive-fixed.json")
        self.assertEqual(manifest["schemaVersion"], 1)
        self.assertEqual(manifest["source"], "story.md")
        self.assertEqual(manifest["kind"], "text")
        self.assertEqual(manifest["tags"], ["lore", "harbor"])
        self.assertEqual(manifest["provenance"], "unit-test")
        self.assertEqual(manifest["license"], "unknown")
        self.assertTrue(manifest["lore"])
        self.assertTrue(manifest["cards"])
        self.assert_digests(outputs, manifest)
        self.assertNotIn("negative", json.dumps(manifest).lower())
        self.assertNotIn("http", json.dumps(manifest).lower())

    def test_image_manifest_is_local_and_honors_license(self):
        outputs, _, _ = convert.convert(
            "portrait.png", "image/png", PNG,
            {"tags": ["art"], "license": "CC0-1.0", "negative_prompt": "PRIVATE-NEGATIVE", "stamp": "img"},
        )
        _, manifest = self.archive(outputs)
        self.assertEqual(manifest["kind"], "image")
        self.assertEqual(manifest["license"], "CC0-1.0")
        self.assertEqual(manifest["tags"], ["art"])
        self.assert_digests(outputs, manifest)
        self.assertNotIn("PRIVATE-NEGATIVE", json.dumps(manifest))

    def test_json_card_and_lore_fields_are_data_relationships(self):
        payload = {
            "world": {"title": "Card world"},
            "lore": [{"title": "Origin", "body": "A safe lore body", "tags": ["origin"]}],
            "cards": [{"name": "Archivist", "description": "A fictional card", "personality": "curious"}],
        }
        outputs, _, _ = convert.convert("card.json", "application/json", json.dumps(payload).encode(), {"stamp": "json"})
        _, manifest = self.archive(outputs)
        self.assertEqual(manifest["lore"][0]["title"], "Origin")
        self.assertEqual(manifest["cards"][0]["name"], "Archivist")
        self.assertEqual(manifest["cards"][0]["description"], "A fictional card")
        self.assert_digests(outputs, manifest)

    def test_malformed_json_still_fails_closed(self):
        with self.assertRaises(convert.ConvertError):
            convert.convert("bad.json", "application/json", b"{not-json")


if __name__ == "__main__":
    unittest.main()
