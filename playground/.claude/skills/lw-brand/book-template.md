# Brand book template

`lw brand book <slug> [--brief FILE]` writes `docs/brand/<slug>.md` and its page
`docs/brand/<slug>.html` in this order. With a brief, it fills the prose from the brief. Without one,
each prose part holds a `<!-- fill: ... -->` marker for step 2, 3, 4 or 6.

| Section | Holds | Who writes it |
|---|---|---|
| Voice | The positioning sentence, the traits table (trait, it means, it does not mean), the words the brand must and must never mean. | The brief, then the agent and the user. |
| Palette | The seed and variant, the roles light and dark, and every contrast pair with its ratio and minimum. Then the colour jobs. | The `palette` block from `brand.json`; the jobs line is prose. |
| Type | Why the pairing fits, then each face with its role, file and licence. | Prose from the brief; the `type` block from `brand.json` `fonts`. |
| Logo use | The chosen direction, the four masters with their ink and ground, clear space, minimum size, the maskable circle. | Prose; the `logo` block lists the files. |
| Do and do not | One pair per line: the voice pairs of the brief, then the colour and logo pairs. | The brief, then the agent and the user. |

Rules for the prose:

- Each section shows one real thing: a file, a colour with its ratio, a specimen line, an example.
- A rule is one line, in the imperative, with its number when it has one.
- Do not edit inside `<!-- lw-brand:<block>:start -->` and `<!-- lw-brand:<block>:end -->`.
  `lw brand build` rewrites the `palette`, `type` and `logo` blocks, and `lw brand check` fails
  while one differs from `brand.json`.
- `lw brand build` also writes the page `docs/brand/<slug>.html` from the Markdown again.
