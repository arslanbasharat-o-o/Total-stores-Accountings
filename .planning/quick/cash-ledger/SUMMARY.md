# Running cash ledger implementation

Status: completed locally, December 18, 2026. No production deployment, production migration, or live financial import performed.

## Delivered

- Confirmed dated opening balances, prior-period carry-forward, separate dated physical counts and discrepancies, and outstanding loan summaries.
- Itemized expenses, named loans, linked repayments, other withdrawals, and transaction-reference entries with explicit physical-cash treatment. Source adjustments match imported transaction IDs/date/amount, with duplicate reference protection.
- Partial collections with collector details and amount validation, including an action available to approval-only managers. Prior staff counts are audited and an explicit new closing count is required when replacing a count during collection.
- POS source row retention and overlap-safe imports. Declarations are preserved, source amount corrections are rejected for review, and historical/locked report protections remain enforced.
- Reusable employee-link receipt upload/download/removal with assigned-store scope, inactive-link checks and encrypted new receipt files. Existing receipt files remain readable; linked receipts cannot be deleted without unlinking.
- Cash CSV export with individual line detail, linked receipts, signed cash movements, carried-forward period opening balances, counts, discrepancies, and formula injection protection.
- Legacy reports retain stored values and daily count meaning until explicitly converted. Conversion labels aggregate historical uses without inventing itemization. No automatic payroll deduction or bank deposit verification.
- Company reset includes the added cash tables. DESIGN.md and Unreleased changelog updated.

## Verification

- npm run typecheck: passed.
- npm run lint: passed, one pre-existing warning at src/lib/client.ts:32 about window.location.href.
- npm test: 36 files, 226 tests passed.
- npm run build: passed (Next.js production build).
- Additive migration applied successfully to isolated test and browser-check databases.
- Actual supplied register workbook imported into isolated browser-check database: 1,126 source rows, 280 store-days, net 8,948,426 cents. No live records imported.
- Browser: signed-in cash page and both employee entry forms checked in light/dark, desktop 1280px and mobile 390px widths. Sample expense saved; receipt controls available after save.
- Browser: explicit opening followed by a $40 collection reduced a sample $90 expected balance to $50; physical count $50 and discrepancy $0 verified. Export downloaded and parsed to confirm the individual expense and collection lines.
- New integration cases cover carry-forward, repayment limits, opening requirements, reference matching, overlapping imports, source corrections, receipt encryption and portal scope, legacy pickup handling, and approval-only collection permission with immutable collections for ordinary staff.

## Activation

Apply the additive Prisma migration with the existing release process before running the updated application against a database. Confirm real store opening balances explicitly and upload source registers through Cash management. Existing receipt encryption uses the application's SETTINGS_ENCRYPTION_KEY. Do not use the isolated UI-test examples as real opening balances.
