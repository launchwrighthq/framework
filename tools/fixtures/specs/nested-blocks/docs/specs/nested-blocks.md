# Nested blocks

Date: 2026-11-16
Status: draft

This fixture nests a fenced code block and a blockquote in list items. Both spec renderers must write the same page for it.

## 1. Code blocks in a bullet item

- Run the check after a blank line:

  ```bash
  ah check
  ```

- Run the check with no blank line:
  ```bash
  ah check --all
  ```
- An item with no block.

## 2. Code blocks in a numbered item

1. Install the package:

   ```bash
   pnpm install
   ```

2. Keep the indent of a deeper line:

   ```text
   first
     second, two columns deeper
   - not an item
   1. not an item either
   ```

   The paragraph after the block stays in the item.

3. The third item keeps its number.

## 3. Blockquotes in an item

- Ask with no blank line:
  > Is it done?
- Ask after a blank line:

  > Is it done? It runs over
  > two lines.

  The answer stays in the item.

## 4. A block in a nested list

- Outer item:
  - Inner item:

    ```bash
    lw test
    ```

    > A quote in the inner item.

  - Second inner item.
- Second outer item.

## 5. Blocks at the left margin

```text
- a top-level code block
```

> A top-level quote.
