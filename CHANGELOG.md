# Changelog

Notable changes to Total Stores Management are recorded here. The application version is kept in `package.json` and `package-lock.json` and follows Semantic Versioning. GitHub release tags use the `vMAJOR.MINOR.PATCH` format.

The manifests currently declare version `1.1.0`. Release tags use the `vMAJOR.MINOR.PATCH` format.

## [Unreleased]

### Changed

- Make date ranges easier to select and split key table details into clear columns.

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
