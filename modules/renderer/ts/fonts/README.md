# Built-in font

`LaunchwrightSans-Regular.ttf` (400) and `LaunchwrightSans-Bold.ttf` (700) are the font of the og
templates. Each file is one face with these scripts:

| Script | Source | Code points |
|---|---|---|
| Latin, Cyrillic, Greek | Noto Sans 2.004 | U+0020 to U+024F, U+0300 to U+03FF, U+0400 to U+052F, U+1E00 to U+1EFF, punctuation, currency, letterlike symbols, arrows, U+A789 |
| Arabic (Arabic, Persian, Urdu letters) | Noto Sans Arabic UI 2.005 | U+0600 to U+06FF, U+0750 to U+077F, U+08A0 to U+08FF, the presentation forms |
| Hebrew | Noto Sans Hebrew 3.000 | U+0590 to U+05FF, U+FB1D to U+FB4F |

The faces have no CJK, Thai or Indic glyph. Register a font for those scripts in config
`renderer.fonts`. Noto Sans has no U+2212 MINUS SIGN; write a minus as `-` or `–`.

## Licence

SIL Open Font License 1.1, in `OFL.txt`. The Noto fonts have no Reserved Font Name. The files are
a modified version (subset, merged, renamed), under the same licence.

## Build

`build.sh` subsets the three Noto files with fontTools, merges them (`pyftmerge`) and sets the
family name, the version and a fixed date (`rename.py`). Two builds give the same bytes.

```bash
modules/renderer/ts/fonts/build.sh /usr/share/fonts/truetype/noto   # Debian and Ubuntu package fonts-noto-core
```

A new build changes the drawn glyphs, so bump `OG_VERSION` and update the committed hashes
(`fixtures/og/hashes.json`).
