#!/bin/zsh
# Makes a folder of invented notes for the tests and the screenshots: tests/notes.sh FOLDER
# FOLDER/home stands for the home folder, with notes, a Desktop, and a project with a plan in it.
set -eu
here=${0:A:h}
mkdir -p "$1"
cd "$1"
notes=home/Documents/Markdown
mkdir -p $notes/{Ideas,Work} home/Desktop home/Projects/weather-widget/.git support trash
shot=$'home/Desktop/Screenshot 2026-12-27 at 5.08.46\xe2\x80\xafPM.png'
cp "$here/sample.png" "$shot"

# The date of a file goes back by some days.
note() { cat > "$1"; touch -t $(date -v-$2d +%Y%m%d1015) "$1" }

note "$notes/Weather widget plan.md" 0 <<MD
# Weather widget plan

The widget shows **today only**. A week of icons is what every other widget does, and nobody reads it.

![Screenshot](<~/Desktop/${shot:t}>)

## What to change

- [x] Remove the row with the five days
- [ ] Show the *feels like* temperature when it differs by more than 3°
- [ ] Keep the last forecast when there is no network

## How the data looks

\`\`\`json
{ "now": -4, "feelsLike": -11, "sky": "snow" }
\`\`\`

| State      | What it shows              |
| ---------- | -------------------------- |
| Loading    | The last forecast, greyed  |
| No network | The same, with its age     |

> Don't add settings. If something needs a setting, ask me first.
MD
note "$notes/Reply about the migration.md" 1 <<'MD'
# Reply about the migration

1. Yes to the new table, but keep the old one until March.
2. No to the queue. A nightly job is enough.
3. I don't understand the part about locks. Explain it with an example.
MD
note "$notes/How I like my reviews.md" 20 <<'MD'
# How I like my reviews

- Start with what can break.
- One finding per point, with the file and the line.
- Leave out style, unless it hides a bug.
MD
note "$notes/Work/Questions for the data model.md" 3 <<'MD'
# Questions for the data model

Can one order have two addresses? See [the plan](../Weather%20widget%20plan.md).
MD
note "$notes/Ideas/Recipe box.md" 5 <<'MD'
# Recipe box

A page where I drop a photo of a recipe and get a shopping list.
MD
note "$notes/Release checklist.md" 12 <<'MD'
# Release checklist

- [ ] Changelog
- [ ] Screenshots
MD
note "$notes/Ideas/Garden sensor.md" 34 <<'MD'
# Garden sensor

Soil moisture, once an hour, on one battery for a year.
MD
note "$notes/Photo backup script.md" 41 <<'MD'
# Photo backup script

Copy new photos to the disk and check them with a checksum.
MD
note "$notes/Work/Invoice template.md" 70 <<'MD'
# Invoice template
MD
note "$notes/Old blog design.md" 200 <<'MD'
# Old blog design

Two columns, serif, no pictures.
MD
note "home/Projects/weather-widget/PLAN.md" 2 <<'MD'
# Plan

Read [the README](README.md) first.
MD
