---
name: lw-infra-cost
description: Use when the question is what the project COSTS per month across its suppliers. What did last month cost, what does this month cost so far, which supplier is the biggest, why is a supplier missing from the total, add a supplier to the cost report. Runs `lw ops cost`, which prints one line per supplier item with its basis and names every supplier it could not price. Not what the fleet rents right now per hour, which is `lw-fleet-billing`.
---

# What the project costs

```bash
lw ops cost                      # this month so far, UTC
lw ops cost --month 2026-10      # one calendar month
lw ops cost --month 2026-10 --json
```

Every supplier call is a read-only GET, except the token POST of Contabo. The command reads the
`ops.cost` config section of the project. It never reads an env file itself.

## Procedure

1. Run `lw ops cost --month <YYYY-MM>` for the month the question names. For "so far", omit
   `--month`: the running month ends today.
2. Read the footer first. A source under "not priced, so in no total" is missing from every
   total. Say so in the answer, with its reason. Never give a total without that footer.
3. Read the basis of each line before you compare two numbers (see below). A `plan` line and a
   `billed` line of the same size do not mean the same thing.
4. Totals add each currency on its own. The report never converts. To give one figure, name the
   rate you used and its date.
5. For a supplier the question names, open its adapter (see "Product facts") before you explain
   a number. The adapter says what the account covers and what the report leaves out.

## The basis of a number

| Basis | Meaning |
|---|---|
| `billed` | the supplier's own charge for the month |
| `metered` | measured usage at the supplier's published rate |
| `spread` | a charge for a longer period, divided evenly over its days |
| `plan` | a fixed monthly price over the days the item stood in the month |

A line without a basis is a defect: the report fails with `ops.cost.basis` and names the source
and the item. Fix the source. Never guess a basis.

## Why a supplier is not priced

| Code | Meaning | What to do |
|---|---|---|
| `ops.cost.auth` | the supplier rejected the key | report it; the key needs billing read access |
| `ops.cost.billing` | the supplier answered 402 | report it; the account has a payment problem |
| `ops.cost.unavailable` | no answer, 429 or 5xx | run again later |
| `ops.cost.read` | the answer has a shape the source cannot read | report it; the source needs an update |
| `ops.cost.price` | an item has no known price | add the price to the source config |

## Product facts

The skill holds the procedure only. Facts about one project sit in one adapter per supplier,
`infra-cost/suppliers/<supplier>.md`, in the project's harness adapter folder. An adapter
states:

- which account and which key the source uses, by config key name, never by value;
- which items belong to this project when one account serves several (a name or label prefix);
- what the report leaves out for this supplier, and why;
- measured facts with their date, such as a transfer cost that dominates the bill.

No adapter for a supplier means no product facts are known. Say that, and do not invent them.

## Add a supplier

1. A supplier with a billing API: add its cost source under `ops.cost.drivers.<name>` in the
   project config. The built-in sources are `aws`, `digitalocean`, `hetzner`, `contabo`,
   `runpod`, `vast`, `static` and `fake`.
2. A supplier with no billing API: add each fixed price as an item of the `static` source, with
   `supplier`, `item`, `monthly`, `currency` and the `from` and `to` days. Its basis is `plan`.
3. A supplier the module has no source for: write a `CostSource` driver and register it with
   `extend()` on the `OPS_COST` manager. Run the `costContract` suite from
   `@launchwrighthq/ops/testing` against recorded fixtures. A source that cannot price the month
   throws; it never returns an empty list for a month it did not read.
4. Write the supplier's adapter.
