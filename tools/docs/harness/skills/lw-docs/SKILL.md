---
name: lw-docs
description: Use when a module, the CLI or a contract changed and the docs site must follow, when pnpm lw-docs stale lists pages, or when the user asks to update the docs. Rewrites only the stale sections of guide pages and marks them synced. Never edits docs/site/reference/.
---

# Update the docs site

Read `.claude/rules/lw/anti-slop.md` first. Every page follows it. The page anatomy is the
checklist below, and `tools/tests/guards/docs/guide-anatomy.test.mts` checks it.

The skill takes an optional list of pages or modules. With no list, it handles every stale page.
It never edits a file under `docs/site/reference/`. `pnpm lw-docs gen` writes that folder.

## Procedure

1. Run `pnpm lw-docs gen`, then `pnpm lw-docs stale --json`. The report lists each `stale`,
   `uncovered` and `unmarked` page.
2. For each stale page, run `git diff <synced.commit> -- <sources>`. Take both values from the
   frontmatter of the page. When the commit is unknown, read the sources in full.
3. Rewrite only the sections that the diff touches. Keep the anchors, the running example and the
   order of sections. When no section needs a change, leave the body as it is.
4. For each uncovered module, add a section to the page that fits it. Or add a new page with an
   entry in `docs/site/sidebar.json`. Name the module files in `sources`.
5. Run `python3 .claude/agent-harness/bin/ah lint <page>` on each changed page. Then run
   `pnpm lw-docs build`. Fix each finding and each dead link.
6. Run `pnpm lw-docs mark <page>` for each page you changed. Run it also for each stale page that
   you reviewed and found correct with no edit. Without the mark, the page stays stale.
7. Report each changed page and section. Report each page you marked with no edit, and say that
   its diff needed no change. Report each page you left stale, with the reason.

## Page anatomy

A guide page has these parts, in this order. Check each one before you mark a page.

- [ ] Frontmatter with `title`, `sources` and `synced` (`synced.commit`, `synced.hash`).
- [ ] An H1 equal to `title`.
- [ ] A table of contents: a nested list of links to each H2 and H3.
- [ ] An Introduction H2 of three to six sentences.
- [ ] One H2 for each task. Short prose and code blocks alternate.
- [ ] A Testing H2 when the module has fakes or a contract suite.
- [ ] A Reference H2 with links to the generated module page and the driver pages.
- [ ] A `{#kebab-id}` anchor on every H2 and H3. An anchor never changes when the heading changes.
- [ ] One running example, kept from the first section to the last, with an invented neutral
  product name such as `podcasts`.
- [ ] Code fences of `ts`, `python`, `bash` or `toml`. A TS and a Python version of one example
  use a VitePress code group.
- [ ] Callouts of `> [!NOTE]` and `> [!WARNING]` only.
- [ ] Links to other pages are relative Markdown links.
- [ ] Second person, active voice, present tense, one idea per sentence. No em dash.
