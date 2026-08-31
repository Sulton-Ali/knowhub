/**
 * Sidebar user-chip initials avatar (Main.dc.html / AdminDashboard.dc.html) — up to two
 * letters, uppercased. `"Aziza Karimova"` -> `"AK"`, a single-word name -> its first
 * letter, an empty/whitespace-only name -> `""` (the caller decides the fallback glyph).
 */
export function userInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return '';
  }
  const first = words[0]?.[0] ?? '';
  const second = words.length > 1 ? (words[1]?.[0] ?? '') : '';
  return (first + second).toUpperCase();
}
