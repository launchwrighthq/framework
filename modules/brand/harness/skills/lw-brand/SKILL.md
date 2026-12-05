---
name: lw-brand
description: Use when the user asks to create, name or rebrand a product or a tenant brand, to pick a palette, a type pairing or a logo, or to write a brand book. Runs the brand process in six steps and ends with brand.json, the masters and docs/brand/<slug>.md that pass lw brand check. Not for a change to one derived icon, which is lw brand build.
---

# Make a brand

The `brand` module holds each brand in `brand/<slug>/`. A file there is a master that a person
edits. Every other brand file is derived, and `lw brand build` is its only writer. This skill makes
the masters, `brand.json` and the brand book. Do the steps in order. Show the user the result of
each step and get a yes before the next one.

Files in this folder:

| File | Use |
|---|---|
| `brief-template.md` | The questions of step 1 and the brief file `docs/brand/<slug>.brief.json`. |
| `prompts.md` | The prompts for each step: research, voice, name check, palette, type, logo directions, review. |
| `book-template.md` | The sections of the brand book and what each one must hold. |
| `dry-run.sh`, `dry-run/brief.json` | The scripted dry run (below). |

## 1. Brief

Ask the questions of `brief-template.md`: the product, the audience and their moment of use, the
competitors, the words the brand must mean and the words it must never mean. Ask one question at a
time. Write the answers to `docs/brand/<slug>.brief.json` in the shape of that template. The slug is
lower case letters, digits and dashes, and it is the tenant slug.

When the user names a reference brand or screen, collect it as prior art. Use the research prompt of
`prompts.md`: one line per reference with what we take from it and its source.

## 2. Positioning and voice, then the name check

Write one positioning sentence: for whom, what, and the one difference from the competitors. Then
three to five voice traits. Each trait has what it means and what it does not mean, so a writer can
test a sentence against it. Add the `weSay` and `weAvoid` pairs. Use the voice prompt of `prompts.md`.

When the brief marks the name as open (`nameOpen: true`), give five to eight candidates and run the
name check of `prompts.md` on the two the user likes: trademark classes, domains, app stores and
social handles. A name with a conflict in the same class is out. Write the result to the brief.

## 3. Palette and type

Pick one seed colour and a variant. The `ui` token pipeline makes every colour role, light and dark,
from them. Every role pair must pass WCAG 2.2: 4.5:1 for text, 3:1 for a non-text part. Run
`lw brand new <slug> --brief docs/brand/<slug>.brief.json` to see the roles: a seed that fails the
check stops the command and names each pair. Give the user two or three seeds with the contrast
table of each.

Pick a type pairing: a display face and a text face, each with a licence that allows the use (SIL
OFL or a bought licence). The face files go to `brand/<slug>/fonts/` with the licence text. A WOFF
or WOFF2 file is not a master: the build outlines text from TTF or OTF only.

## 4. Logo directions, then the masters

Give three logo directions with the logo prompt of `prompts.md`. Each direction is one sentence of
idea, the construction of the mark, and a sketch or a generated image. The user picks one. Then
make the masters, or take them from the designer, in this contract:

| File | Content |
|---|---|
| `logo-light.svg` | The lockup (mark and name) in light ink, for dark grounds. |
| `logo-dark.svg` | The same lockup in dark ink, for light grounds. |
| `mark.svg` | The mark alone. |
| `logo-square.svg` | A square: one `<rect>` with `rx` (the tile) and the mark on it. |
| `splash/` | Optional splash art, copied to the app as it is. |

The suffix of a logo file names its ink, not its ground. Every master is SVG with the text as
outlines: the build loads no font, so a `<text>` element fails it. An image inside a master is a
`data:` URI, never a link. `lw brand new` writes template masters from the name and the template
face, so the build runs before the real masters exist.

## 5. brand.json and the masters, then the build

Put the masters in `brand/<slug>/` and complete `brand.json`: `name`, `title`, `colors`, `copy`,
`social` (full `https:` or `tg:` links), `manifest`, `seo`, `og` and `fonts`. Then run:

```bash
lw brand build
lw brand check
```

`lw brand build` writes the favicons, the app and maskable icons, the web manifest, the splash CSS,
the og base card, the Telegram uploads and the email header into the folders of config
`brand.outputs`, and `brand/preview.html`. Open the preview and show the user each master at its
sizes. `lw brand check` derives every file again in memory and compares bytes. It runs in the gate
(`{{lw:gateCommand}}`) when config `ci.gate` has the step `{ name: 'brand', cmd: 'lw brand check' }`.

## 6. The brand book

Run `lw brand book <slug> --brief docs/brand/<slug>.brief.json`. It writes `docs/brand/<slug>.md`
and its page `docs/brand/<slug>.html`, with the sections of `book-template.md`: voice, palette with
the contrast pairs, type, logo use, and do and do not. Then edit the prose with the user. Do not
edit the blocks between `lw-brand` markers: `lw brand build` rewrites them from `brand.json`, and
`lw brand check` fails while one is stale. Run `lw brand build` and `lw brand check` again at the end.

Report the files written, the check result and each open decision (for example a pair under its
contrast minimum that the designer keeps).

## Dry run

The dry run proves the commands on a fixture brief, with no user and no image model:

```bash
bash .claude/skills/lw-brand/dry-run.sh                       # the fixture brief, a new temp folder
bash .claude/skills/lw-brand/dry-run.sh <brief.json> <folder>  # your brief, your folder
```

It runs steps 3, 5 and 6 as commands (`lw brand new`, `lw brand book`, `lw brand build`,
`lw brand check`) on a project in the temp folder, so the real `brand/` and `docs/` do not change.
It exits 0 only when the check passes. Run it after a change to the brand module or to a brief, and
before a real run on a new machine.

## Rules

- A master is edited by a person. Never edit a derived file: the next build writes over it.
- One accent: `primary` marks the one main action of a view and the selected state. A heading is
  never in `primary`.
- A contrast pair under its minimum is an open decision for the designer. Report it; never hide it.
- Translated copy goes to i18n, not to `brand.json`.
