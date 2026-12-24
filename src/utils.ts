/**
 * Compare two commit SHAs allowing abbreviated (7+ char) prefixes.
 */
export function commitShasMatch(expectedSha: string, actualSha: string): boolean {
  const a = expectedSha.toLowerCase();
  const b = actualSha.toLowerCase();
  return a === b || a.startsWith(b) || b.startsWith(a);
}

/**
 * Parse a comma- or newline-separated list of GitHub logins into normalized lowercase strings.
 */
export function parseAuthorList(raw: string): string[] {
  return raw
    .split(/[,\r\n]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
}
