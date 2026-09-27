---
name: knowhub-drizzle-raw-execute-timestamps
description: "Drizzle's raw .execute() returns Postgres TEXT for timestamptz/timestamp/date/interval, so a Date-typed field on a raw row is a lie that fails silently"
metadata:
  node_type: memory
  type: project
  originSessionId: 04e3bb6f-e8a1-4740-a786-351b9a2de274
  modified: 2026-08-21T16:33:32.423Z
---

**Verified 2026-08-21 against the installed `drizzle-orm@0.45.2`, from its source and at
runtime, by three sessions independently.** In `drizzle-orm/node-postgres/session.js`,
BOTH `rawQueryConfig` and `queryConfig` override `types.getTypeParser` to the identity
function `(val) => val` for `TIMESTAMPTZ`, `TIMESTAMP`, `DATE`, `INTERVAL` and their array
OIDs (1231/1115/1185/1187/1182). Nothing else is overridden — `int4`, `bool`, `text` and
`uuid` are parsed normally, and `numeric` (1700) comes back as a string from `pg`'s own
default parser, not from this override.

`executor.execute(sql\`…\`)`takes the`rawQueryConfig` path (`session.js:100-104`, chosen
when there are no `fields`and no`customResultMapper`), so **a timestamp read through raw
SQL arrives as Postgres text**, e.g. `2030-07-04 23:59:59.437+00`.

**The query builder is NOT different in the way you would guess** — this is the part that
gets written down wrong. It overrides the parser identically; it yields a real `Date`
because drizzle then applies the column's `mapFromDriverValue`, which for
`withTimezone: true` is literally `new Date(value)`
(`drizzle-orm/pg-core/columns/timestamp.js`). So a hand-written `new Date(row.col)` on the
raw path is byte-identical to what the query builder does — that equivalence is the
argument FOR the manual conversion, not a caveat against it.

**Why it matters more than a cosmetic type error: it fails silently, not loudly.** T6-E1
declared `deadline_at: Date | null` on a raw row and returned it as `GradingAttemptLockRow
.deadlineAt: Date | null`. `new Date() > "2030-07-04 23:59:59.437+00"` coerces to `NaN`, so
BOTH `>` and `<` are `false` — a late-submit grace check reading that value would answer
"not late" forever, on every timed test, with no error anywhere. TypeScript cannot catch
it: the annotation on `execute<T>()` is an unchecked assertion.

Fixed on the T6-E1 branch by typing the raw field `string | null` and converting with
`new Date(...)`. The conversion is safe across DateStyle output: every Postgres ISO-DateStyle
`timestamptz` carries an explicit offset, so the parse never falls back to host local time —
proven across UTC, `+05`, `+05:30`, `+05:45`, `-09:30`, `+14`, both sides of US DST, and
microsecond precision (which truncates to ms, harmless against a 10 s grace window).

Two live caveats:

1. `new Date(pgText)` relies on **V8's legacy lenient parser**, not on ECMA-262 — the
   space-separated form with a short `+00` offset is a V8 extension. Safe on the pinned Node
   24.19, and drizzle itself depends on the same thing, but re-verify on any Node major bump.
   The strict ISO parser rejects `2030-07-04T23:59:59.437+00` (it demands `+00:00`);
   unreachable only because ISO DateStyle emits a space, never a `T`.
2. Nothing in `infra/` or `backend/src` sets `DateStyle` or `TimeZone`, and `createDbClient`
   passes only a connection string — so the whole app already depends on the server default
   `ISO, MDY`. Changing it would break drizzle's own mapping, not just this code.

**How to apply:** any `executor.execute<...>()` that selects a timestamp column must type the
raw field `string` and convert explicitly. Grep a raw-SQL repository for `: Date` before
trusting it. See [[phase-5-state]] and [[knowhub-spec-defects]] — a pin written for such a
value must use a non-midnight instant with non-zero milliseconds, or a date-truncating
regression walks straight through it.
