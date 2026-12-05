# Test font

`NotoSans-Subset.ttf` is a subset of Noto Sans Regular 2.004 (Google LLC). The licence is the SIL
Open Font License 1.1, in `OFL.txt`. Noto Sans has no Reserved Font Name.

The subset has ASCII, U+00A0, the basic Cyrillic letters (U+0410 to U+044F) with Ё and ё, and the
notdef box. It has no Greek, CJK or Arabic glyph, so the ink check tests can find tofu.

```bash
uvx --from fonttools pyftsubset NotoSans-Regular.ttf \
  --unicodes="U+0020-007E,U+00A0,U+0401,U+0410-044F,U+0451" \
  --layout-features='kern,liga' --notdef-outline --name-IDs='*' \
  --output-file=NotoSans-Subset.ttf
```

## CJK fixture of the og gate

`NotoSansCJKjp-Subset-Regular.otf` and `NotoSansCJKjp-Subset-Bold.otf` are subsets of Noto Sans CJK
JP 2.004 (Adobe, SIL Open Font License 1.1, in `OFL-CJK.txt`). They hold the characters of the `ja`
sample props of the og templates (`sampleProps`) and the CJK ink sample `字体漢`. The og gate test
registers them for `ja`. A new `ja` sample text needs a new subset; the gate reports the tofu.

```bash
uvx --from fonttools pyftsubset NotoSansCJK-Regular.ttc --font-number=0 --text-file=ja.txt \
  --layout-features='*' --no-hinting --notdef-outline --name-IDs='*' \
  --output-file=NotoSansCJKjp-Subset-Regular.otf
```
