/** Matches Postgres `connectionTimeoutMillis` and Redis `connectTimeout`. */
export const HEALTH_PROBE_DEADLINE_MS = 3_000;

export async function withHealthProbeDeadline<T>(
  work: Promise<T>,
  deadlineMs: number = HEALTH_PROBE_DEADLINE_MS,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error('probe_deadline_exceeded'));
    }, deadlineMs);
  });

  try {
    return await Promise.race([work, deadline]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}
