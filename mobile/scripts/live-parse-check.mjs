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
import {
  contentDetailResponseSchema,
  contentListResponseSchema,
  libraryDetailResponseSchema,
  libraryListResponseSchema,
  searchResponseSchema,
} from '@knowhub/contracts';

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

  // Phase 8 M7 — Library and Search.
  const libraryListResponse = await fetch(`${API_URL}/v1/library?limit=3`, {
    headers: { 'Accept-Language': 'uz' },
  });
  if (!libraryListResponse.ok) {
    throw new Error(`GET /v1/library returned ${libraryListResponse.status}`);
  }
  const libraryListBody = await libraryListResponse.json();
  const libraryList = libraryListResponseSchema.parse(libraryListBody);
  console.log(
    `[live-parse-check] GET /v1/library?limit=3 parsed OK — ${libraryList.data.length} item(s)`,
  );

  const [firstLibraryItem] = libraryList.data;
  if (firstLibraryItem) {
    const libraryDetailResponse = await fetch(
      `${API_URL}/v1/library/${encodeURIComponent(firstLibraryItem.id)}`,
      { headers: { 'Accept-Language': 'uz' } },
    );
    if (!libraryDetailResponse.ok) {
      throw new Error(
        `GET /v1/library/${firstLibraryItem.id} returned ${libraryDetailResponse.status}`,
      );
    }
    const libraryDetailBody = await libraryDetailResponse.json();
    const libraryDetail = libraryDetailResponseSchema.parse(libraryDetailBody);
    console.log(
      `[live-parse-check] GET /v1/library/${firstLibraryItem.id} parsed OK — itemType=${libraryDetail.itemType}`,
    );
  } else {
    console.log('[live-parse-check] no library rows to fetch a detail page for — skipping');
  }

  // "video" is a demo-seed word that hits both content and library rows (docs/07-DEVOPS.md
  // § Local development's seed data).
  const searchResponse = await fetch(
    `${API_URL}/v1/search?${new URLSearchParams({ q: 'video', limit: '5' })}`,
    { headers: { 'Accept-Language': 'uz' } },
  );
  if (!searchResponse.ok) {
    throw new Error(`GET /v1/search returned ${searchResponse.status}`);
  }
  const searchBody = await searchResponse.json();
  const search = searchResponseSchema.parse(searchBody);
  console.log(
    `[live-parse-check] GET /v1/search?q=video parsed OK — ${search.data.length} hit(s), degraded=${search.meta.degraded}`,
  );
}

main().catch((err) => {
  console.error('[live-parse-check] FAILED:', err);
  process.exitCode = 1;
});
