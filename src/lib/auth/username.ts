/** Canonical username form: trimmed and lowercased. Store and look up accounts with this. */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}
