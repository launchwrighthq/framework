# Prompts of the brand process

Each prompt is for one agent (you, or a subagent with a narrow brief). Fill the `<...>` parts from
the brief. The method: measure the references, write each rule in one line with its number and its
source, split the work into lanes, try two readings before a full set, and show every claim as a
real thing.

## Lanes

A full brand round splits into lanes that run in parallel and meet at the user:

| Lane | Does | Hands over |
|---|---|---|
| Research | Collects and measures the references. | One table: reference, what we take, the number, the source. |
| Rules | Turns the measurements into rules. | One line per rule, with its number and source. |
| Production | Makes the palette, the type specimen and the logo directions. | Files and a contact sheet. |
| Review | Checks each result against the rules, by measurement. | A pass or fail per rule, with the number. |

A small brand needs one agent that does the lanes in this order.

## Research (step 1)

```
Collect <8 to 15> references for a brand that must mean <mustMean> and never <mustNotMean>,
for <audience>. Take them from the competitors (<competitors>) and from two products outside the
category that solve the same feeling. For each reference give: the name, the URL or file, a crop of
the part that matters, and one line "what we take". Measure what can be measured: the accent share
of the view, the number of colours, the corner radius, the type sizes, the contrast of the main
text. Write "not measured" where you could not open the source. Do not guess a number.
```

## Rules digest (step 1)

```
Here is the reference table. Write the rules it supports, one line each: the rule, the number, and
the reference it comes from. Drop a rule that only one weak reference supports. Mark each rule as
"keep" (the brand follows it) or "avoid" (the brand does the opposite on purpose). At most 12 rules.
```

## Voice (step 2)

```
Product: <product>. Audience: <audience>. Competitors: <competitors>. Must mean: <mustMean>.
Must never mean: <mustNotMean>.
1. Write one positioning sentence: for whom, what, and the one difference from the competitors.
2. Write three to five voice traits. For each: the trait in two words or fewer, what it means in one
   sentence, and what it does not mean in one sentence. A writer must be able to test a sentence
   against each trait.
3. For each trait, say where it applies: all text, marketing text only, or error and empty states.
4. Write five pairs of example lines: one line we say, and the line we avoid beside it, for the same
   moment (a welcome, an error, an empty list, a price, a goodbye).
Use plain words. No line may need a second reading.
```

## Name check (step 2, when the name is open)

```
Candidates: <names>. Product category: <category>. Markets: <countries>.
For each candidate report, with the source of each fact:
- trademark: a live mark with the same or a close name in the same class (search the trademark
  office of each market);
- domains: the .com and the country domains, taken or free (RDAP or the registry);
- app stores: an app with the same name;
- social handles: the handle on each network of the brief;
- language: a meaning or a sound in the languages of the markets that works against the brand.
A conflict in the same trademark class removes the candidate. Report the rest as a table.
```

## Palette (step 3)

```
Brand: <name>. Must mean: <mustMean>. Rules: <the colour rules>.
Give three seed colours, each with a Material 3 variant. For each seed, run
lw brand new <slug> --brief <brief> --force in a scratch folder (--root) and read the roles, or
read buildTokens from @launchwrighthq/ui. Report the primary, surface and on-surface of light and
dark, and every contrast pair under its minimum. A pair under the minimum removes the seed unless
the designer keeps it as an open decision.
Then give the colour jobs: which role marks the one main action, which marks the selected state,
which is for errors only. The accent covers about 5 % of a view.
```

## Type (step 3)

```
Brand: <name>. Voice: <traits>. Give two type pairings, a display face and a text face. For each:
the family names, the licence (SIL OFL or bought, with the link), the scripts it draws (the
languages of the markets), the TTF or OTF file source, and one sentence on why it fits the voice.
Set a specimen of each: the name at 48 px, a heading at 24 px, a paragraph at 16 px, digits.
```

## Logo directions (step 4)

```
Brand: <name>. Positioning: <positioning>. Must mean: <mustMean>. Never: <mustNotMean>.
Give three logo directions. For each:
- the idea in one sentence;
- the mark: its construction in simple shapes, so it survives at 16 px and in one colour;
- the lockup: the mark beside the name, in the display face;
- the risk: what a user could read in it that the brand must never mean.
Each mark must fit the maskable circle (80 % of the square) and stay clear at 16 px.
```

For an image model, one prompt per direction:

```
A flat vector logo mark for "<name>", <the construction in simple shapes>, <primary hex> on
<ground hex>, centred on a square canvas with wide margins, no text, no gradient, no shadow, no
mock-up, no frame.
```

Give the model up to two reference images per job: one for the shape language, one for the
material. Run a pilot of two readings on two directions before the full set, and keep the reading
the user picks. A generated image is a sketch: the master is a clean SVG drawn from it, with the
text as outlines.

## Review (steps 4 to 6)

```
Check the brand against its rules by measurement, not by eye. For each rule: pass or fail, the
measured number, and the file. Then check:
- each master is SVG with outlines, no <text>, no linked file;
- logo-light.svg has light ink and logo-dark.svg has dark ink;
- the mark reads at 16 px (open brand/preview.html);
- lw brand check passes;
- each section of the brand book shows one real thing: a file, a colour with its ratio, a type
  specimen, an example line. Cut a sentence that only praises.
```
