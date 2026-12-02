# Administration and access

This guide describes the administration features available in the current app and the areas that do not yet have an in-app management screen.

## Available management screens

Users with the required permissions can manage:

- **Stores** — store details, status, address, currency and opening date.
- **Employees** — employee details, store, employment status and salary settings.
- **Statement sources** — added during statement upload; used to group transactions and match payments.
- **Recurring expenses** — templates and period generation.
- **Settings** — a limited set of company defaults, upload limits and reconciliation rules.

The signed-in user can view their profile and change their own password from **Profile**.

## User access and roles

Initial setup installs five built-in roles: Super Administrator, Finance Manager, Accountant, Store Manager and Auditor. It creates only the first administrator and required company settings; it does not add sample users, stores or financial records. The server checks permissions for protected API operations and applies store scoping to data access.

There is no in-app screen or API for creating users, changing roles, editing role permissions or assigning stores to users. Those tasks must be provisioned through the supported administrator workflow. Do not assume a permission key or database model means its management workflow is available in the app.

## Company and reference data

The current app has no company-management screen. A signed-in user's company context is used by the operational pages. The Settings screen only exposes the supported operating defaults and reconciliation controls.

Vendor and expense-category lists are available as choices in forms, but there are no screens for creating or editing those records.

## Password recovery

Users can change their password from **Profile**. The forgot-password page can show a reset link outside production when no email service is connected. Production email delivery and an administrator password-reset screen are not implemented. Configure a supported recovery process before relying on password resets in production.

## Settings, audit records and notifications

Audit entries are written by supported operations, but there is no in-app audit viewer. The header notification inbox shows payment alerts for assigned stores when a recorded payment remains unverified despite an uploaded statement covering its date. Alerts clear after a full bank match. Notifications are in-app only; email and push delivery are not configured.

## Areas not available in the app

There are no company, user, role, permission or audit-log management screens. Period closing and reopening are also not implemented as an in-app workflow. The database schema and permission constants include fields for some of these areas; that does not make them available operational features.
