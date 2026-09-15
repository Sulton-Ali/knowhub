#!/usr/bin/env node
/**
 * Live proof (Phase 8 M4 deliverable #4) — fetches the real backend and parses the
 * response with the same `@knowhub/contracts` schemas `src/api/public.ts` uses. A plain
 * Node script, not a Jest test: `@react-native/jest-preset`'s test environment
 * (`jest-environment-node`, wrapped by `ReactNativeEnv`) does not expose a global
 * `fetch` (confirmed empirically — `src/api/public.test.ts` has to mock it), so a real
 * network call can't run inside a Jest test file here. Plain `node` has native `fetch`.
 *
 * Usage: `node scripts/live-parse-check.mjs` (from `mobile/`), or
 * `API_URL=http://localhost:3000 node scripts/live-parse-check.mjs`. Exits 0 either way
 * — a down backend is reported, not a failure, since this isn't part of the gate.
 */
import { contentDetailResponseSchema, contentListResponseSchema } from '@knowhub/contracts';

const API_URL = process.env.API_URL ?? 'http://localhost:3000';

async function main() {
  let listResponse;
  try {
    listResponse = await fetch(`${API_URL}/v1/content?limit=3`, {
      headers: { 'Accept-Language': 'uz' },
    });
  } catch (err) {
    console.log(
      `[live-parse-check] backend not reachable at ${API_URL} — skipping (${err.message})`,
    );
    return;
  }

  if (!listResponse.ok) {
    console.log(`[live-parse-check] GET /v1/content returned ${listResponse.status} — skipping`);
    return;
  }

  const listBody = await listResponse.json();
  const list = contentListResponseSchema.parse(listBody);
  console.log(`[live-parse-check] GET /v1/content?limit=3 parsed OK — ${list.data.length} item(s)`);

  const [first] = list.data;
  if (!first) {
    console.log('[live-parse-check] no content rows to fetch a detail page for — done');
    return;
  }

  const detailResponse = await fetch(`${API_URL}/v1/content/${encodeURIComponent(first.slug)}`, {
    headers: { 'Accept-Language': 'uz' },
  });
  if (!detailResponse.ok) {
    throw new Error(`GET /v1/content/${first.slug} returned ${detailResponse.status}`);
  }
  const detailBody = await detailResponse.json();
  const detail = contentDetailResponseSchema.parse(detailBody);
  console.log(
    `[live-parse-check] GET /v1/content/${first.slug} parsed OK — type=${detail.type}, locale=${detail.locale}`,
  );
}

main().catch((err) => {
  console.error('[live-parse-check] FAILED:', err);
  process.exitCode = 1;
});
