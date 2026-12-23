# Changelog of `lora`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Fixes
- train SD 1.5 and SDXL with the ddpm scheduler (0b93df4)

## 0.36.0 (2026-12-17)

### Fixes
- stop the trainer when its caller ends (b5b295e)

## 0.24.0 (2026-12-11)

### Breaking changes
- withhold secrets from ComfyUI and refuse private presigned URLs (bdaca8d)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
