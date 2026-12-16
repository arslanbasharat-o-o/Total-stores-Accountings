---
status: resolved
trigger: Combined statement uploaded but no payment matches
---
# Combined statement processing

Production evidence: saved combined PDF (`Combined_All_Banks_Master.pdf`) has 19 pages, declares 13 accounts and 830 rows. It was retained in the unidentified inbox with zero transactions because single-account header detection bypassed transaction parsing. Existing store-specific bank-account aliases also share account identities.

Resolution:
- Added `src/server/services/combined-statements.ts` and `src/lib/statement-account-scope.ts` to parse combined PDF and CSV/XLSX statements (including multi-line wrapped descriptions and signed debit/credit amounts), validate declared row/account counts, resolve verified shared store aliases vs conflicting account identities (`NEEDS_REVIEW`), and reprocess pending inbox uploads (`/api/statements/[id]/reprocess`).
- Updated `src/server/services/statements.ts`, `src/server/services/statementsQuery.ts`, `src/server/services/reconciliation.ts`, and `src/server/services/reports.ts` to match and cover verified alias accounts, score store profile/city/employee-token clues, and return full reconciliation lists without 100/200-row caps.
- Updated `/bank-statements`, `/reconciliation`, and `StatCard` UI for combined upload summaries, review notices, reprocessing actions, table pagination, accurate match types, and clean desktop/mobile layouts.
