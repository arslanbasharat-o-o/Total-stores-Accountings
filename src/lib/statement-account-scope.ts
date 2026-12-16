export function statementAccountIds(accountId: string, meta: unknown): string[] {
  const record = meta && typeof meta === "object" && !Array.isArray(meta) ? meta as Record<string, unknown> : {};
  const aliases = Array.isArray(record.sourceAccountIds) ? record.sourceAccountIds.filter((id): id is string => typeof id === "string") : [];
  return [...new Set([accountId, ...aliases])];
}
export function statementIdentityNeedsReview(meta: unknown): boolean {
  return Boolean(meta && typeof meta === "object" && !Array.isArray(meta) && (meta as Record<string, unknown>).accountIdentityNeedsReview === true);
}
