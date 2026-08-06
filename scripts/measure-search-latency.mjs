#!/usr/bin/env node
/**
 * Measures wall-clock latency for GET /v1/search (Phase 3 devops baseline).
 * Usage: node scripts/measure-search-latency.mjs [--url URL] [--q QUERY] [--warmup N] [--samples N]
 */
const DEFAULT_URL = 'http://127.0.0.1:3000/v1/search';
const DEFAULT_Q = 'matematik';
const DEFAULT_WARMUP = 5;
const DEFAULT_SAMPLES = 80;

function parseArgs(argv) {
  const opts = {
    url: DEFAULT_URL,
    q: DEFAULT_Q,
    warmup: DEFAULT_WARMUP,
    samples: DEFAULT_SAMPLES,
    expectDegraded: false,
    delayMs: 2100,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url') {
      opts.url = argv[++i] ?? opts.url;
    } else if (arg === '--q') {
      opts.q = argv[++i] ?? opts.q;
    } else if (arg === '--warmup') {
      opts.warmup = Number(argv[++i] ?? opts.warmup);
    } else if (arg === '--samples') {
      opts.samples = Number(argv[++i] ?? opts.samples);
    } else if (arg === '--expect-degraded') {
      opts.expectDegraded = true;
    } else if (arg === '--delay-ms') {
      opts.delayMs = Number(argv[++i] ?? opts.delayMs);
    }
  }
  return opts;
}

function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) {
    return NaN;
  }
  const pos = (sortedAsc.length - 1) * (p / 100);
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sortedAsc[base + 1];
  if (next !== undefined) {
    return sortedAsc[base] + rest * (next - sortedAsc[base]);
  }
  return sortedAsc[base];
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function timedSearch(url, q) {
  const target = new URL(url);
  target.searchParams.set('q', q);
  const start = performance.now();
  const res = await fetch(target, { headers: { 'Accept-Language': 'uz' } });
  const elapsed = performance.now() - start;
  const body = await res.json().catch(() => ({}));
  return { status: res.status, elapsedMs: elapsed, body };
}

async function main() {
  const opts = parseArgs(process.argv);
  const probe = await timedSearch(opts.url, opts.q);
  if (probe.status !== 200) {
    console.error(`Probe failed: HTTP ${probe.status}`);
    process.exit(1);
  }
  const degraded = probe.body?.meta?.degraded === true;
  if (opts.expectDegraded !== degraded) {
    console.error(
      `meta.degraded=${degraded} but --expect-degraded=${opts.expectDegraded} (fix Meili or API before timing)`,
    );
    process.exit(1);
  }

  for (let i = 0; i < opts.warmup; i += 1) {
    await timedSearch(opts.url, opts.q);
    if (opts.delayMs > 0) {
      await sleep(opts.delayMs);
    }
  }

  const samples = [];
  for (let i = 0; i < opts.samples; i += 1) {
    const { status, elapsedMs, body } = await timedSearch(opts.url, opts.q);
    if (status !== 200) {
      console.error(`Sample ${i}: HTTP ${status} ${JSON.stringify(body).slice(0, 200)}`);
      process.exit(1);
    }
    if (body?.meta?.degraded !== degraded) {
      console.error(`Sample ${i}: meta.degraded flipped to ${body?.meta?.degraded}`);
      process.exit(1);
    }
    samples.push(elapsedMs);
    if (i + 1 < opts.samples && opts.delayMs > 0) {
      await sleep(opts.delayMs);
    }
  }

  samples.sort((a, b) => a - b);
  const result = {
    mode: degraded ? 'degraded' : 'normal',
    q: opts.q,
    warmup: opts.warmup,
    samples: opts.samples,
    delayMs: opts.delayMs,
    p50Ms: Math.round(percentile(samples, 50) * 100) / 100,
    p95Ms: Math.round(percentile(samples, 95) * 100) / 100,
    minMs: Math.round(samples[0] * 100) / 100,
    maxMs: Math.round(samples[samples.length - 1] * 100) / 100,
    metaDegraded: degraded,
  };
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
