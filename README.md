# MD Editor

A small Mac app for writing Markdown files, made for plans, notes and replies that go to Claude. You see formatted text while you type, and the file stays plain Markdown.

<img src="docs/window.webp" alt="A plan with a screenshot, a checklist and a code block. The sidebar on the left shows favourites, recent files and months.">

## Install

If you want to install it, please copy this phrase to your Claude agent:

```text
Install MD Editor on this Mac from https://github.com/kasmanaft/md_wysiwyg_editor: follow "Install it by hand" in the README, and ask me before you install anything that is missing.
```

### Install it by hand

You need macOS 15 or later on a Mac with Apple silicon.

1. Install what the build needs, if you don't have it yet: the Xcode command line tools, Node, LLVM 20 and [Blood](https://github.com/anomalyco/blood) 0.0.26.

   ```sh
   xcode-select --install
   brew install node llvm@20
   curl -fsSL https://blood-lang.org/install.sh | sh
   ```

2. Build the app and move it to Applications:

   ```sh
   git clone https://github.com/kasmanaft/md_wysiwyg_editor.git
   cd md_wysiwyg_editor
   ./build.sh --install
   ```

3. Open **MD Editor** from Applications. macOS asks whether it may use your Documents folder, because your files go to `Documents/Markdown`. It asks the same for the Desktop and Downloads when a file links to a picture there.

To update, quit the app and run `git pull` and `./build.sh --install`. macOS then asks for the folders again, because the app is built on your Mac and not signed by a registered developer.

## How to use it

### 1. Write

Press ⌘N and type. The first line becomes the file name, and everything is saved by itself.

Type Markdown such as `## `, `- `, `[ ] ` or `> `, or select text and use the bar above it. For a code block, type three backticks and a language, then a space. ↓ on the last line leaves the block. The code is coloured for about 60 languages, such as `js`, `python`, `sh`, `sql` and `diff`. The language is in the corner of the block. If you don't name one, the app predicts it and shows it in italics. Click it and type another one if it's wrong, or press Return to keep it. The file only gets a name that you typed or confirmed, or that was clear from what you pasted.

Code that you copied elsewhere, such as commands from GitHub, becomes a code block when you paste it. If it wasn't recognized, or for lines you typed yourself, select the lines and press **Code**. To paste code exactly as it is, make an empty block first (⌥⌘C) and paste into it.

![The bar above selected words, with buttons for bold, italic, strikethrough, code and links](docs/format.webp)

**Pictures:** drag one in from Finder, or paste its path or web address. The picture stays where it is, for example on your Desktop, and the file links to it. Only a picture that isn't a file yet, such as a copied screenshot, is saved in `Pictures` in your notes folder.

**Links to other files:** type `[[` and part of a name.

### 2. Hand it to Claude

| You want to | Do this |
|---|---|
| Start a session in Claude Code with this file | **Do it in Claude**, or ⇧⌘↩ |
| Start a chat with this file | **Ask in a Claude chat**, or ⌥⇧⌘↩ |
| Copy the whole file | The copy button, or ⇧⌘C |
| Copy a part of it | ⌘C |

The first two are the same button. The arrow beside it switches between them, and the app remembers your choice.

Copied text is Markdown, so headings, lists and code keep their formatting when you paste them into Claude. For apps such as Mail, use **Edit > Copy with Formatting**.

This button needs the Claude app. It fills in the prompt, and you send it yourself. A file inside a Git project starts the session in that project. If a file is too long for a link, the prompt asks Claude Code to read the file instead.

### 3. Put a reply together in Scratch

**Scratch** (⇧⌘N) is a small window that stays in front of other apps. Open it beside a long answer from Claude, write your replies while you read, then press **Copy**. The text stays there until you clear it, also after a restart. **Save as File** turns it into a normal file.

<img src="docs/scratch.webp" width="440" alt="The Scratch window with a numbered reply and a code block, and the buttons Clear, Save as File and Copy">

### 4. Find your files

The sidebar shows your **favourites**, then what you changed or opened in the last seven days, then everything else by month. Click a month to open it.

- The star in the toolbar or ⌘D makes a file a favourite.
- ⌃⌘A archives a file. It leaves the sidebar, but stays where it is on disk.
- Right-click a file to rename it, move it or put it in the Trash. Links to it from your other notes are updated.

**All Files** lists everything, with the favourites, the archived files, and a **Folders** view for Markdown files anywhere on your Mac.

![All files grouped by month, with their folder, date and size](docs/files.webp)

| Keys | Action |
|---|---|
| ⌘N | New file |
| ⌘O / ⇧⌘O | Open a file from anywhere / by its name |
| ⌘F / ⇧⌘F | Find in this file / in all files |
| ⌘K | Add a link |
| ⌘E / ⌥⌘C | Code / code block |
| ⌘+ / ⌘− / ⌘0 | Larger, smaller or normal text |
| ⌘[ / ⌘] | Back / forward |
| ⌃⌘S / ⌥⌘I | Sidebar / inspector with the outline |
| ⌥⌘U | Markdown source |

### Your files

- They are ordinary `.md` files in `Documents/Markdown`. **File > Choose Notes Folder…** uses another folder.
- Opening a file never changes it, and an edit rewrites only the paragraph, list or table you edited.
- Before the first change to a file each day, a backup goes to `~/Library/Application Support/MD Editor/Backups`. Backups are kept for 30 days.
- If another app, such as Claude, changes a file while you have unsaved text in it, you choose which version to keep.
- Favourites and archived files are remembered by the app. Nothing is added to the files themselves.
- The app only uses the network to show pictures that a file links to by web address.

## For developers

This is a personal project, built with Claude Code. It started as a copy of [Starmap Viewer](https://github.com/kasmanaft/starmap_viewer). The window, the sidebar and the file rules are written in [Blood](https://github.com/anomalyco/blood), and the editor is [Milkdown](https://milkdown.dev) in a web view.

| Folder | What it holds |
|---|---|
| `core/` | The rules for listing, saving, moving, searching and backing up files, in Blood, with no interface code |
| `app/main.blood` | The window: sidebar, toolbar and the program itself |
| `app/*.m` | The web view, menus, dialogs, Scratch window, favourites and the links to Claude, in Objective-C |
| `app/testing.m` | Drives the real window with clicks and keys, for the tests |
| `editor/` | Everything inside the web view, bundled with esbuild |
| `tests/` | The steps and expected answers of the tests |

`editor/src/keep.js` keeps edits small: a block that wasn't edited keeps its original text, byte for byte. `editor/src/document.js` decides when to save, and what to do when another app changes the same file.

**A separate app for trying things out:** `./build.sh` without `--install` makes `build/MD Editor.app`. It has its own settings and keeps its files in `build/Try`.

**Tests:** `./test.sh` runs everything on invented notes, in about two minutes. Leave the mouse and keyboard alone meanwhile. `./test.sh writing` runs only that test.

## License

[MIT](LICENSE)
