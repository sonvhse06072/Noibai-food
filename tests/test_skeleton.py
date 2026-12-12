"""Placeholder test so the PCP gate has something real to run before the stack exists."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class SkeletonTest(unittest.TestCase):
    def test_pcp_yml_names_this_project(self):
        text = (ROOT / "pcp.yml").read_text(encoding="utf-8")
        self.assertIn("id: noibai-food", text)
        self.assertIn("repo: sonvhse06072/Noibai-food", text)


if __name__ == "__main__":
    unittest.main()
