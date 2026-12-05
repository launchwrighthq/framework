# Brand brief

Step 1 of `lw-brand`. Ask each question alone, in this order. Write the answers to
`docs/brand/<slug>.brief.json`. `lw brand new --brief` and `lw brand book --brief` read that file
and refuse a key that is missing or has the wrong form.

## Questions

| Key | Question | Form |
|---|---|---|
| `product` | What does the product do, in one or two sentences? | text |
| `audience` | Who uses it, and at what moment of their day? | text |
| `competitors` | Which products does a user compare it with? | list of names |
| `mustMean` | Which words must a user think of when they see the brand? | list, one or more |
| `mustNotMean` | Which words must the brand never call up? | list |
| `name` | What is the name? | text, 64 characters or fewer |
| `nameOpen` | Is the name still open to change? | true or false |
| `title` | What is the default page title, when it differs from the name? | text, optional |

Steps 2 to 4 add these keys:

| Key | Step | Form |
|---|---|---|
| `positioning` | 2 | One sentence: for whom, what, and the one difference. |
| `voice.traits` | 2 | Three to five `{ trait, means, notThat }`. |
| `voice.weSay`, `voice.weAvoid` | 2 | Example lines; each `weSay` line has the `weAvoid` line beside it. |
| `palette` | 3 | `{ seed, variant, background? }`: seed `#rrggbb`; variant one of `tonal-spot`, `content`, `fidelity`, `vibrant`, `expressive`, `neutral`, `monochrome`, `rainbow`, `fruit-salad`. |
| `type` | 3 | `{ display, text, why? }`: family names. |
| `logo` | 4 | `{ direction, why? }`: the chosen direction in words. |
| `copy` | 5 | `{ tagline?, splashTitle? }`: 120 and 60 characters at most. |
| `seo` | 5 | `{ description, keywords }`: description 300 characters at most. |
| `social` | 5 | `{ "<network>": "https://..." }`: full links, never an `@handle`. |

## Shape

```json
{
  "product": "",
  "audience": "",
  "competitors": [],
  "mustMean": [],
  "mustNotMean": [],
  "name": "",
  "nameOpen": false,
  "positioning": "",
  "voice": {
    "traits": [{ "trait": "", "means": "", "notThat": "" }],
    "weSay": [],
    "weAvoid": []
  },
  "palette": { "seed": "#rrggbb", "variant": "tonal-spot" },
  "type": { "display": "", "text": "" },
  "logo": { "direction": "" },
  "copy": { "tagline": "" },
  "seo": { "description": "", "keywords": [] },
  "social": {}
}
```

`dry-run/brief.json` is a complete example.
