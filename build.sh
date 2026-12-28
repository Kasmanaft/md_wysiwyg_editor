#!/bin/zsh
# ./build.sh            builds "build/MD Editor.app" for trying things out. It has its own settings and
#                       keeps its files in build/Try, so it never touches yours.
# ./build.sh --install  builds the real app and moves it to Applications.
set -eu
cd "${0:A:h}"
install=
case ${1:-} in
    --install) install=1 ;;
    "") ;;
    *) echo "usage: ./build.sh [--install]"; exit 2 ;;
esac

need() { echo "MD Editor needs $1 to be built. $2"; exit 1; }
[[ $(uname -m) == arm64 ]] || need "a Mac with Apple silicon" "This one has an Intel processor."
xcode-select -p >/dev/null 2>&1 || need "the Xcode command line tools" "Install them with: xcode-select --install"
command -v node >/dev/null || need "Node" "Install it with: brew install node"
blood=${BLOOD:-$(command -v blood || echo ~/.blood/bin/blood)}
[[ -x $blood ]] || need "Blood 0.0.25" "See https://github.com/anomalyco/blood"
# Blood looks in /usr/local first, where an old Intel LLVM can be in the way.
[[ -n ${BLOOD_LIBLLVM:-} ]] || for lib in /opt/homebrew/opt/llvm@20/lib/libLLVM.dylib(N); do export BLOOD_LIBLLVM=$lib; done
[[ -n ${BLOOD_LIBLLVM:-} ]] || need "LLVM 20" "Install it with: brew install llvm@20"

# A trial app that is open stays as it is during an installation.
app="build/${install:+Install/}MD Editor.app"
id=io.github.kasmanaft.md-editor name="MD Editor" try=
if [[ -z $install ]]; then
    id+=.try name="MD Editor (Try)"
    mkdir -p build/Try/Notes build/Try/Support
    try="<key>LSEnvironment</key><dict><key>MD_ROOT</key><string>$PWD/build/Try/Notes</string><key>MD_SUPPORT</key><string>$PWD/build/Try/Support</string></dict>"
fi
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/editor"

# The page, the program and the icon don't depend on each other.
( [[ -d editor/node_modules ]] || (cd editor && npm ci --no-audit --no-fund); cd editor && npm run -s build ) & page=$!
# Drawing the icon takes a while, so it is only done after a change.
( [[ build/icon.icns -nt app/icon.swift ]] || swift app/icon.swift build/icon.icns ) & icon=$!
$blood build app.main -o "$app/Contents/MacOS/MDEditor"
wait $page
wait $icon

cp editor/dist/{index.html,scratch.html,page.css,page.js,scratch.js} "$app/Contents/Resources/editor/"
cp build/icon.icns "$app/Contents/Resources/"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>MDEditor</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundleIdentifier</key><string>$id</string>
<key>CFBundleName</key><string>$name</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleDevelopmentRegion</key><string>en_CA</string>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSDocumentsFolderUsageDescription</key><string>Your Markdown files are in Documents.</string>
<key>NSDesktopFolderUsageDescription</key><string>To show files and pictures from the Desktop that you open or link to.</string>
<key>NSDownloadsFolderUsageDescription</key><string>To show files and pictures from Downloads that you open or link to.</string>
<key>CFBundleDocumentTypes</key><array><dict>
<key>CFBundleTypeName</key><string>Markdown</string>
<key>CFBundleTypeRole</key><string>Editor</string>
<key>LSHandlerRank</key><string>Alternate</string>
<key>LSItemContentTypes</key><array><string>net.daringfireball.markdown</string></array>
<key>CFBundleTypeExtensions</key><array><string>md</string><string>markdown</string></array>
</dict></array>
<key>UTImportedTypeDeclarations</key><array><dict>
<key>UTTypeIdentifier</key><string>net.daringfireball.markdown</string>
<key>UTTypeDescription</key><string>Markdown</string>
<key>UTTypeConformsTo</key><array><string>public.plain-text</string></array>
<key>UTTypeTagSpecification</key><dict><key>public.filename-extension</key><array><string>md</string><string>markdown</string></array></dict>
</dict></array>
$try
</dict></plist>
PLIST
codesign --force --sign - "$app"
echo "Built $app"
if [[ -n $install ]]; then
    if pgrep -fq "^/Applications/MD Editor.app/"; then echo "MD Editor is open. Quit it, then run this again."; exit 1; fi
    rm -rf "/Applications/MD Editor.app"
    mv "$app" /Applications/
    echo "Moved it to Applications"
fi
