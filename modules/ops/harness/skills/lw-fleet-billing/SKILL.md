---
name: lw-fleet-billing
description: Use when the question is what the rented fleet COSTS right now rather than what it does. What are we paying per hour, is a machine still billing that nobody asked for, how much money is left on a GPU account and for how many hours, how much would draining a pool save. Reads each supplier's balance and billing through `lw ops status` and `lw ops cost`, and attributes each rental to an environment. Not the monthly cost of all suppliers, which is `lw-infra-cost`, and not whether a node is healthy, which is deploy status.
---

# What the fleet costs now

```bash
lw ops status            # balance, runway and state of each supplier account
lw ops status --json
lw ops cost              # this month so far, one line per rental with its basis
```

Every call is a read-only GET, except the token POST of Contabo. Nothing is created, resized or
destroyed.

## Procedure

1. Run `lw ops status`. For each prepaid supplier, read the balance. RunPod also gives the
   runway: the hours of spend left at the current burn rate. A row in state `attention` or
   `error` comes first in the answer.
2. Run `lw ops cost` for the spend of the month so far, line by line.
3. Attribute each rental to an environment with the supplier's adapter (see "Product facts").
   One supplier account often serves several environments or projects, so the credential does
   not scope the answer. A fleet record or a name rule does.
4. Mark each rental by how it was attributed: `row` (a fleet record claims it) or `name` (only
   its name matches the rule). A rental that neither claims is a possible orphan. Name it in the
   answer with its supplier id and its cost so far.
5. Give the cost per hour, per day and per month per environment. A price the supplier does not
   report is `-`, never 0, and it is left out of the sum. Say how many rentals the sum leaves out.

## Reading the numbers

- A serverless endpoint with no worker up costs nothing per hour. That 0 is real.
- A rental that the supplier no longer lists can still have billing rows. Its id stays, its name
  is gone. Attribute it from the fleet record of the id, or call it `gone`.
- A plan price is what a machine costs while it stands. Releasing a machine billed a month in
  advance saves nothing until the month ends.
- A status probe that fails with `ops.status.auth` or `ops.status.billing` needs a person now.
  `ops.status.unavailable` can wait for the next run.

## Product facts

The skill holds the procedure only. Facts about one project sit in one adapter per supplier,
`fleet-billing/suppliers/<supplier>.md`, in the project's harness adapter folder. An adapter
states:

- the config key names of the account, never a value;
- the rule that attributes a rental to an environment: the fleet record, then the name rule;
- the price source of a rental (a field the supplier returns, or a plan price with its date);
- what the supplier does not report, such as storage volumes that bill with no worker.

No adapter for a supplier means the attribution rule is not known. Report the rental as
unattributed. Do not guess an environment from a name the adapter does not define.
