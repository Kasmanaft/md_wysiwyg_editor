"""Reads the report of the editor test (editor/src/selftest.js) and says what failed."""
import json
import sys

text = open(sys.argv[1]).read()
report, _ = json.JSONDecoder().raw_decode(text[text.index("{"):])
files, bad = report["collection"], list(report["failed"])
if files["seen"] != files["files"]: bad.append(f"only {files['seen']} of {files['files']} files were tested")
print(f"{report['checks']} checks, and {files['edits']} edits in {files['files']} files by others: {files['small']} changed exactly one line")
print("\n".join(map(str, bad)) if bad else "The editor test passed")
sys.exit(bool(bad))
