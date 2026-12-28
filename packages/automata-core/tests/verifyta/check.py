"""S7 verifier smoke test. Run from any directory, with verifyta on PATH."""
from pathlib import Path
import re
import subprocess
import sys

HERE = Path(__file__).resolve().parent
EXPECTED = {1: True, 2: False}


def parse(report):
    # Remove ANSI erase-line sequences emitted by verifyta.
    report = report.replace("\x1b[2K", "")
    results = {}
    pending = None
    for line in report.splitlines():
        header = re.search(r'Verifying (?:formula|property) (\d+)\b', line, re.I)
        verdict = re.fullmatch(r'\s*(?:--\s*)?(?:Formula|Property) is (NOT )?satisfied\.?\s*', line, re.I)
        if header:
            index = int(header[1])
            if pending is not None or index not in EXPECTED or index in results:
                raise ValueError("missing, unexpected or repeated formula")
            pending = index
        elif verdict:
            if pending is None:
                raise ValueError("unmatched verdict")
            results[pending] = verdict[1] is None
            pending = None
    if results.keys() != EXPECTED.keys() or pending is not None:
        raise ValueError("incomplete report")
    return results


def self_test():
    first = "Verifying formula 1\n -- Formula is satisfied.\n"
    second = "Verifying formula 2\n -- Formula is NOT satisfied.\n"
    if parse(first + second) != EXPECTED:
        raise ValueError("bad verdict parsing")
    # UPPAAL 5 emits erase-line codes even when stdout is a pipe.
    ansi_first = "\x1b[2K\nVerifying formula 1 at tiny.q:1\n\x1b[2K -- Formula is satisfied.\n"
    ansi_second = "\x1b[2K\nVerifying formula 2 at tiny.q:2\n\x1b[2K -- Formula is NOT satisfied.\n"
    if parse(ansi_first + ansi_second) != EXPECTED:
        raise ValueError("ANSI verdict parsing failed")

    broken_reports = ("", first, second, first + second.splitlines()[0],
                      first + first, first + second + second)
    for broken in broken_reports:
        try:
            parse(broken)
        except ValueError:
            continue
        raise ValueError("accepted incomplete or duplicate evidence")
    print(f"Synthetic reports: valid 2/2, rejected {len(broken_reports)}/{len(broken_reports)}")


if __name__ == "__main__":
    self_test()
    if sys.argv[1:] != ["--self-test"]:
        tool = sys.argv[1] if len(sys.argv) == 2 else "verifyta"
        run = subprocess.run([tool, "tiny.xml", "tiny.q"], cwd=HERE, timeout=60,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        print(run.stdout)
        if run.returncode:
            sys.exit(f"verifyta exited with status {run.returncode}, no evidence accepted")
        if parse(run.stdout) != EXPECTED:
            sys.exit("unexpected verifier verdicts")
        print("S7 verified formula 1 true and formula 2 false")
