# Changelog

Notable changes to Total Stores Management are recorded here. The application version is kept in `package.json` and `package-lock.json` and follows Semantic Versioning. GitHub release tags use the `vMAJOR.MINOR.PATCH` format.

## [Unreleased]

## [1.4.0] - 2026-12-04

### Added

- Download a six-column store payment details sheet and edit the same details from the payment form.
- Record a payment against a bill or a new expense, with optional PDF or image proof.
- Assign store staff a supplies-only login so they can submit orders and see their store history. Finance can manage the catalog and fulfill orders.
- See daily and monthly estimated supply usage and 30- and 60-day forecasts based on order history.
- Ask for help with common tasks from the dashboard.

### Fixed

- Show state and store selectors on the dashboard, reports, and supplies pages.
- Keep all header controls within the screen on phones.
- Keep reconciliation within the correct store bank account and include eligible transactions posted after month end.

## [1.3.0] - 2026-12-03

### Changed

- Import the store master from one upload, save private operating details and masked bank accounts, and flag missing Store IDs for follow-up.
- Save incomplete rows for review across store, employee, bill, payment, salary, and statement imports.
- Keep navigation stable on hover, group list filters, and show immediate progress on longer actions.
- Show the app version in Settings and keep permissions with account access.

## [1.2.0] - 2026-12-03

### Added

- Secure employee, landlord, bank, and utility details with encrypted storage.
- Import employee and store-detail tabs with safer column mapping.
- Map payroll workbooks, track commissions and chargebacks, and queue ten files.
- Suggest unclear spreadsheet columns with OpenAI using headers only.

### Changed

- Make date ranges easier to select and split key table details into clear columns.
- Keep the latest verified user-data backup across production updates.

### Fixed

- Keep health responses tied to the exact deployed app version and commit.

## [1.1.0] - 2026-12-02

### Added

- Check OpenAI keys and test selectable models with a sample statement.
- Download spreadsheet templates that match each importer’s fields.
- Filter dashboards and reports by state and store.

### Fixed

- Normalize store states and improve upload and theme controls.

## [1.0.0] - 2026-12-02

### Added

- Store expenses, employee pay tracking, bank statement imports, reconciliation, and financial reports.
- Store-scoped permissions, audit logging, database migrations, and deployment checks.
- Admin-only OpenAI key settings with encrypted storage and server-side use.
- Changelog and validated GitHub release workflow.
