"""Replay the operator's S7 transcripts without invoking a verifier."""
from pathlib import Path
import unittest

from check import EXPECTED, parse

EVIDENCE = Path(__file__).resolve().parents[2] / "docs" / "evidence" / "s7"


class ReportTests(unittest.TestCase):
    def test_recorded_verdicts(self):
        for name in ("verifyta.txt", "check-user.txt"):
            with self.subTest(report=name):
                report = (EVIDENCE / name).read_text(encoding="utf-8")
                self.assertEqual(parse(report), EXPECTED)

    def test_missing_verdict_with_ansi(self):
        # Reproduce the erase-line prefix seen in the piped output, then
        # remove just one verdict, leaving both formula headers in place.
        report = (EVIDENCE / "verifyta.txt").read_text(encoding="utf-8")
        lines = report.replace(" -- Formula", "\x1b[2K -- Formula").splitlines()
        self.assertEqual(parse("\n".join(lines)), EXPECTED)
        for index, line in enumerate(lines):
            if " -- Formula" in line:
                with self.subTest(removed=line), self.assertRaises(ValueError):
                    parse("\n".join(lines[:index] + lines[index + 1:]))


if __name__ == "__main__":
    unittest.main()
