export const LIBRARY_LINK_PROBE = Symbol('LIBRARY_LINK_PROBE');

export interface LibraryLinkProbePort {
  probe(url: string): Promise<boolean>;
}
