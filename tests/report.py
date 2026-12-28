"""Reads the report of the editor test (editor/src/selftest.js) and says what failed."""
import json
import sys

text = open(sys.argv[1]).read()
report, _ = json.JSONDecoder().raw_decode(text[text.index("{"):])
files, bad = report["collection"], list(report["failed"])
if files["seen"] != files["files"]: bad.append(f"only {files['seen']} of {files['files']} files were tested")
speed = report["speed"]
print(f"A key press in a file with 6,000 lines of code: {speed['code']} ms in the code, {speed['text']} ms in the text")
if max(speed["code"], speed["text"]) > 50: bad.append("typing is too slow")
print(f"{report['checks']} checks, and {files['edits']} edits in {files['files']} files by others: {files['small']} changed exactly one line")
print("\n".join(map(str, bad)) if bad else "The editor test passed")
sys.exit(bool(bad))
