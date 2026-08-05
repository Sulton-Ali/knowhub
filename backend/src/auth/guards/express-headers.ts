import type { Request } from 'express';

export function expressHeadersToFetchHeaders(headers: Request['headers']): Headers {
  const out = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const part of value) {
        out.append(key, part);
      }
    } else {
      out.set(key, value);
    }
  }
  return out;
}
