#!/bin/zsh
# Runs every test on throwaway folders with invented notes, in the real window.
#   ./test.sh              everything (about two minutes)
#   ./test.sh writing      only this one after the rule tests: writing, shortcuts, code, copying,
#                          pictures, scratch, finding, finishing, organizing, changes, handing or editor
#   ./test.sh --accept     stores the answers of the steps in tests/ as the expected ones
# The tests have their own clipboard and settings, and nothing is opened in Claude. Don't use the Mac
# meanwhile, because the clicks and keys need the window in front.
set -eu
setopt extended_glob
cd "${0:A:h}"
blood=${BLOOD:-$(command -v blood || echo ~/.blood/bin/blood)}
[[ -n ${BLOOD_LIBLLVM:-} ]] || for lib in /opt/homebrew/opt/llvm@20/lib/libLLVM.dylib(N); do export BLOOD_LIBLLVM=$lib; done
tmp=$(cd "$(mktemp -d)" && pwd -P)
settings=md-editor-test-$$
# One test takes away the right to write in its own folder.
trap 'chmod -R u+w "$tmp"; rm -rf "$tmp"; defaults delete $settings 2>/dev/null; rm -f ~/Library/Preferences/$settings.plist' EXIT

$blood test core
[[ -d editor/node_modules ]] || (cd editor && npm ci --no-audit --no-fund)
(cd editor && npm run -s build) & page=$!
$blood build app.main --dev -o "$tmp/app"
wait $page
export MD_EDITOR=$PWD/editor/dist

accept= only=
for a in "$@"; do if [[ $a == --accept ]]; then accept=1; else only=$a; fi; done
wanted() { [[ -z $only || $only == $1 ]] }

# Runs the app in the folder $1 with a home of its own. A test that hangs ends after a minute.
run() {
    local out=$tmp/$1; shift
    env MD_HOME=$out/home MD_ROOT=$out/home/Documents/Markdown MD_SUPPORT=$out/support MD_TRASH=$out/trash OUT=$out "$@" "$tmp/app" & local app=$!
    (sleep 60; kill $app) >/dev/null 2>&1 & local guard=$!
    local code=0
    wait $app || code=$?
    kill $guard 2>/dev/null || true
    return $code
}
# Follows the steps in a file and compares the answers. Folders and times differ every time.
follow() {
    local name=$1 folder=${2:-$1}; shift; [[ $# == 0 ]] || shift
    [[ -e $tmp/$folder ]] || tests/notes.sh "$tmp/$folder"
    run $folder MD_STEPS="$(sed "s#\$OUT#$tmp/$folder#g" tests/$name.steps)" "$@" > "$tmp/$name.raw" 2> "$tmp/$name.err" || { cat "$tmp/$name.raw" "$tmp/$name.err"; return 1; }
    sed -E "s#$tmp#TMP#g; s#${tmp//\//%2F}#TMP#g; s/[0-9]{4}.[0-9]{2}.[0-9]{2} at [0-9]+\\.[0-9]{2}\\.[0-9]{2}/TIME/g; s/Use (Light|Dark) Appearance/Use the Other Appearance/" "$tmp/$name.raw" > "$tmp/$name.txt"
    [[ -z $accept ]] || cp "$tmp/$name.txt" tests/$name.expected
    diff tests/$name.expected "$tmp/$name.txt" || { cat "$tmp/$name.err"; echo "The $name test failed"; return 1; }
    echo "The $name test passed"
}

# These need neither the mouse nor the keyboard, so they run side by side.
jobs=()
for t in organizing changes handing; do if wanted $t; then follow $t & jobs+=$!; fi; done
if wanted editor; then
    mkdir -p "$tmp/editor/home/Documents/Markdown" "$tmp/editor/support"
    # Real files by many authors. The test opens each one, changes a word in every block and saves.
    n=0
    for f in *.md(N) editor/node_modules/**/(#i)readme.md(N); do n=$((n + 1)); cp "$f" "$tmp/editor/home/Documents/Markdown/$n.md"; done
    (run editor MD_SELFTEST=1 > "$tmp/editor.txt" 2> "$tmp/editor.err" && python3 -I tests/report.py "$tmp/editor.txt" || { cat "$tmp/editor.err"; exit 1; }) & jobs+=$!
fi
failed=0
for j in $jobs; do wait $j || failed=1; done

for t in writing shortcuts code copying pictures scratch; do if wanted $t; then follow $t || failed=1; fi; done
if wanted finding; then follow finding finding MD_SETTINGS=$settings || failed=1; defaults delete $settings 2>/dev/null || true; fi
if wanted finishing; then
    follow finishing finishing MD_SETTINGS=$settings || failed=1
    # The window, the file and the place in it are the same after the app opens again.
    follow reopening finishing MD_SETTINGS=$settings || failed=1
fi
[[ $failed == 0 ]] && echo "All tests passed"
exit $failed
