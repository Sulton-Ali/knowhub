/**
 * `useLocalSearchParams<{ slug: string }>()`'s generic annotation is a lie the compiler
 * accepts but the runtime doesn't honour: the underlying `UnknownOutputParams` shape is
 * `Record<string, string | string[] | undefined>` — a param CAN come back as an array
 * (e.g. a URL with the same query key repeated). Narrows to the first value, or
 * `undefined` (phase-8/m4 review, MINOR 15).
 */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
