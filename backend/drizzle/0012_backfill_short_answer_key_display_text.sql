-- Custom data-only migration (docs/04-DATA-MODEL.md § 6). answer_text has no correct
-- per-row value a static column DEFAULT can express (Postgres DEFAULT cannot reference
-- another column), so Phase 4 rows are backfilled here by copying answer_norm verbatim —
-- the only surviving text for them, not the author's original casing, which is not
-- recoverable. Rows inserted after 0011 already carry a real answer_text and are
-- untouched by this WHERE clause.
UPDATE "short_answer_keys" SET "answer_text" = "answer_norm" WHERE "answer_text" IS NULL;
