-- Extensions required by KnowHub. See docs/04-DATA-MODEL.md.
-- Runs once, on first container start, before any Drizzle migration.

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS citext;     -- case-insensitive email, certificate codes
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- degraded-mode search fallback (ADR-002)
CREATE EXTENSION IF NOT EXISTS unaccent;   -- diacritic folding; short-answer normalising

-- unaccent() is STABLE, not IMMUTABLE, so it cannot appear in a generated column or an
-- index expression. Naming the dictionary explicitly makes the call deterministic; this
-- wrapper is the standard workaround.
--
-- CAVEAT: if the unaccent dictionary file ever changes, every index built on this
-- function must be REINDEXed.
CREATE OR REPLACE FUNCTION kh_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  AS $$ SELECT public.unaccent('public.unaccent', $1) $$;
