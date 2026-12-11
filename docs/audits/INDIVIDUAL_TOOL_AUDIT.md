# Individual Tool Audit Ledger

## Honest scope

[The audit ledger](../../data/individual-tool-audit.json) accounts for every physical
`frontend/tools/<slug>/index.html` page currently in the workspace. Accounting
for a page is not the same as auditing it: a `pending` record means no completed
individual review is claimed.

## Current coverage

Run `python3 scripts/manage_individual_tool_audit.py` from the repository root
to reconcile the ledger with current tool pages and print totals by status.
The ledger is the source of current counts. A pending entry has no recorded
individual review. An automated page check does not change this status.

| Status | Meaning |
|---|---|
| Pending | No completed individual audit is recorded. |
| Auditing | Individual review is underway. |
| Clean | Review found no changes necessary. |
| Findings | Confirmed issues remain open. |
| Fixed | Repairs were recorded. Independent recheck is a separate step. |
| Rechecked | A follow-up check confirmed the corrected behavior. |

Historical evidence includes the [second-wave report](SECOND_WAVE_INDIVIDUAL_AUDIT.md)
and [confirmed repairs](TOOL_REVIEW_FIXES.md).

## Stabilization findings — status

The seven pages previously listed here as unresolved `findings` were repaired
in the 2026-10-09 third-wave fix pass (details in
[confirmed repairs](TOOL_REVIEW_FIXES.md)); their ledger records now read
`fixed`:

- `bmi-calculator`, `wire-gauge-calculator`, `beam-deflection-calculator`,
  `solar-time-calculator`, `timezone-converter`, `speech-to-text`,
  `text-to-speech`.

The health/safety/electrical pages (`bmi-calculator`, `wire-gauge-calculator`,
`beam-deflection-calculator`, `solar-time-calculator`) remain quarantined and
unlisted: per the risk policy, relisting requires a qualified domain review,
which this fix pass does not provide. `speech-to-text` and `text-to-speech`
remain quarantined pending the same relisting process.

`moon-phase` is recorded as `rechecked` after correction. It is deliberately a
low-risk mean-cycle estimate, not an ephemeris; sampled 2026 phase times can
differ from U.S. Naval Observatory data by about 17.6 hours. The legacy
`moon-phase-calculator` source remains `pending` because redirect status does
not constitute an individual page audit.

## Ledger maintenance

From the repository root, run the manager without a record to refresh
physical-page coverage while preserving existing entries:

```sh
python3 scripts/manage_individual_tool_audit.py
```

The following command validates the 100 explicit entries in the second-wave
report, verifies that each referenced page exists, and changes only currently
`pending` entries to `rechecked`:

```sh
python3 scripts/manage_individual_tool_audit.py --sync-second-wave
```

The synchronization is idempotent and deliberately does not overwrite an
existing `findings`, `fixed`, `clean`, `auditing`, or `rechecked` result.

## Completion standard

A future project-wide audit should assign and evidence one page per review,
exercise functionality and boundary cases, assess security and bounded input
handling, check accessibility/responsive/theme behavior, record source and
method limitations, fix confirmed issues, and recheck the result. Repository
validation is a release gate, not a substitute for individual domain review.
