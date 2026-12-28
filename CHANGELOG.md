# Changelog

Notable changes to Total Stores Management are recorded here. The application version is kept in `package.json` and `package-lock.json` and follows Semantic Versioning. GitHub release tags use the `vMAJOR.MINOR.PATCH` format.

## [Unreleased]

- Fix modal, drawer, and full-sheet viewport alignment after Tailwind CSS v4 migration, unify button heights and pointer cursors across toolbars and forms, refine mobile dashboard KPI layout, and improve permission summary labels.
- Improve sign-in input spacing, add persistent per-column colors and full sheet view, and provide a permission-scoped WhatsApp assistant API with revocable keys.

- Scope dashboard payable links to outstanding or all expense records correctly, generate missing monthly rent records from saved store rent for the selected upcoming period, and remove rent summary cards that duplicate the rent tabs.
- Migrate the styling pipeline to Tailwind CSS 4 while keeping the existing theme and utility configuration.
- Keep salary payment dialogs focused on salary amount and payment choice, and allow any authorized company bank account for salary payments.
- Show cash salary payments as recorded or cash-confirmed instead of unmatched to a bank.
- Show recorded salary payment methods, preserve salary filters across refreshes, and add per-column value filters.
- Classify payments against zero-value payables by their actual confirmation state in the dashboard.
- Show salary breakdown differences and color-code pay columns on Salaries.


## [1.5.16] - 2026-12-28

- Add structured agent tool discovery and invocation with explicit action confirmation and durable replay protection.

## [1.5.15] - 2026-12-18

- Treat rotating multi-store employees as a single salary entity per pay period so **Salaries** shows one draft row per employee per term (with store switching and assignment badges intact) and stops generating extra draft rows for other assigned stores once saved.

## [1.5.14] - 2026-12-18

- Default **Dashboard** to **All periods** so it displays all expenses across periods until a month or date range is selected, updating KPIs, charts, and drill-down links accordingly.
- Default **Salaries** and its custom term picker to the active pay term for today's date (`1–15` or `16–month end`, e.g. `16–31` on December 18) with quick **Current term** selection alongside **This month** and **All periods**.
- Show and edit salary payment methods (`Cash`, `ACH`, `Zelle`, and split breakdown) inline in **Salaries** and inside the salary entry modal, preserving preferred method on unpaid salary payables.
- Add direct **Pay** controls on unpaid **Salaries** rows for payment creators and allow `payment.create` with `salary.view` to open and pay open salary payables without requiring unrelated expense-view permissions.

## [1.5.13] - 2026-12-18

- Support dual payment methods on employee profiles (primary and secondary payment method across admin management, onboarding links, and employee self-service).
- Support splitting salary records between Cash and Bank / Zelle (including Zelle in payment recording) so each payable reflects only its own split portion.
- Refine the **Cash management** and employee portal cash UI with unified card containers, sticky balance headers, clearer collection previews, duplicate-day detection, and a plain-English **How it works** information modal.
- Add running store cash ledgers with confirmed opening balances, itemized expenses and loans, linked repayments and receipts, explicit transaction-reference treatments, partial collections, detailed exports, and employee portal receipt access. Preserve source POS transactions across overlapping imports and protect staff declarations and locked reports.

## [1.5.12] - 2026-12-18

- Replace the **Cash management** month input with the shared `OptionalPeriodPicker` calendar filter, refine the employee portal header and tabs layout, upgrade Next.js to `16.5.1`, ESLint to `9.x`, CodeQL actions to `4.39.6`, and apply pending dependency updates.

## [1.5.11] - 2026-12-18

- Import POS register sheets in **Cash management** (Processed Cash tenders only), notify store employees of pending daily cash, accept PDF/PNG/JPEG purchase receipts on cash records, and verify/pick up submitted cash.

- Replace generic nested loading boxes with structure-matched skeleton screens (`DashboardSkeleton`, `KpiSkeletonStrip`, `TableSkeleton`), add hairline refresh bars (`LoadingBar`) so filter/KPI updates stay visible instead of wiping tables, and add GPU-composited page, modal, popover, and KPI stagger motion across every workspace route.

- Display `Unassigned` (`No store assigned`) when an employee has no store allotted, keep one unassigned draft row per salary period instead of repeating across every store in a state, and support multi-store assignment across **Salaries** and **Add employee**.
- Filter alerts by user permissions and role so employees and restricted custom roles only receive notifications they can act on, prevent stale-category flicker on **Expenses** (`Rent`, `Electricity`, `Internet`), permit category-scoped lookup reads on `/api/stores`, `/api/bank-accounts`, and `/api/settings/defaults`, and open **Stores** / **Salaries** store pickers on double-click while keeping them open until **Save store** / **Save stores** completes.

- Add custom roles, per-category/per-action permissions (`Rent`, `Electricity`, `Internet`, `Salaries`, `Cash`), optional per-user overrides, and table column-level visibility permissions in **Users & access**.
- Add signed-in `Employee` portal accounts scoped to **Cash management** (assigned stores) and **Profile & details** (contact, payment/bank/Zelle info, encrypted documents, and own salary history), and move **Employee links** management from **Employees** into **Cash management**.
- Remove the standalone `Employee chargebacks` summary card on **Salaries**, add interactive KPI cards across **Dashboard**, **Reports**, **Cash**, **Supplies**, **Expenses**, **Salaries**, **Payments**, **Bank accounts**, **Statements**, **Match payments**, **Stores**, and **Employees**, and refine report accuracy and modal/popover/card motion.
- Disable automatic December rent generation on **Rent** page load and clean up unrequested auto-created December rent drafts.

- Enable multi-store employee assignment from the Salaries Store column, fix store popover click-vs-hover closing and draft checkbox resets, and support multi-store selection when adding employees.
- Fix tab navigation alignment and mobile single-row horizontal scrolling, center table empty states within the visible card viewport on desktop and mobile, hide redundant empty column-picker toolbars on simple tables, unify Cash management page header and filter bar layout, balance multi-card KPI grids on mobile, and align header action hierarchies, modal footers, Settings controls, and Reconciliation filter toolbars.

- Replace the day-by-day calendar picker on Salaries with `1st – 15th` and `16th – month end` pay term selectors, align salary KPIs and Dashboard monthly totals, add multi-store employee assignment and dot/hover store history across Salaries, Employees, and Stores, and fix UI radius, topbar, filter bar, and card grid alignment across desktop and mobile views.

- Bundle the PDF parser worker inside the standalone server build, restore bank account listings for accounts without notes, and resolve stale statement-coverage exceptions when matches are found.

- Support combined multi-account bank statements, shared account alias matching, statement reprocessing, and paginated statement and reconciliation views.

- Remove bank account selection from statement uploads; identify accounts automatically and safely retain unidentified originals.

- Simplify statement uploads to files, dates, and optional notes; support multiple files and start matching only when requested.

- Group daily cash and supply work under Store operations, keep Stores before Employees, and distinguish cash and salary icons.

### Added
- Daily store cash reports with withdrawals, employee loans, expenses, counts, variances, pickup records, and audited corrections.
- Reusable employee portal links with automatic monthly refresh and assigned-store cash reporting.

- Align table toolbars, inline editors, sidebar headers, and filter bars across all pages and unify interface copy, tokens, and status styling.
- Preserve Store and Employee as the first default data columns, combine salary filters, and prevent overlapping sticky headers.
- Reorder table columns, manage employee status and documents, separate unpaid salaries from blank periods, and carry rent forward on monthly views.

### Added

- Add catalog descriptions and item-only store supply requests without unit counts or quantity estimates.
- Add audited deletion for unused supply catalog items while preserving ordered items through archiving.
- Add employee self-onboarding with encrypted document uploads, Zelle details, private transcripts, and microdeposit bank verification.
- Split new salary periods into the 1st–15th and 16th–month-end pay windows, due on the 16th and following 1st; show read-only employee pay rates and add Paid, Unpaid, and Reversed filters.
- Add zero-balance salary workbench rows for active employees and assigned stores in each selected month; the first inline entry creates the month-specific salary record.
- Add zero-balance monthly rows for active stores on Rent, Electricity, and Internet so empty periods are ready for entry.
- Add a complete multi-rent payment review to the bulk selection flow so every selected expense keeps its own editable payment amount.
- Add readable Excel-style salary, rent, and employee workbench controls with double-click editing, store-aware salary assignment, rent paid/unpaid tabs, and bulk payment selection.
- Add an audited rent update endpoint that synchronizes active fixed rent templates and open current/future rent obligations.
- Add separate Payments tabs for expenses to pay and recorded payments, with independent filters, compact tables, and per-payment action menus.
- Add the `payment.edit` permission for editing unconfirmed payment details without granting approval, reversal, or bank-matching access.
- Preserve Payments, Reports, Settings, and Reconciliation tabs plus Payments filters across refreshes, and add a touch-friendly global Back to top control.
- Add Admin-only expense action menus with audited deletion for unlinked expenses; linked financial records remain protected and use cancel/reverse controls.
- Restore **Store supplies** (`/supplies`) to the **Stores & team** sidebar navigation and `⌘K` Quick Jump menu so stores and admins can access the supply catalog, place and fulfill supply orders, and view demand forecasts.
- Add repeatable period scripts that create month-specific obligations from spreadsheets with duplicate protection and dry runs: `scripts/create-december-rent.ts` (17 stores, $42,532.66), `scripts/import-december-salaries.ts` (39 records, $58,419.77 net), and `scripts/create-december-internet.ts` (8 stores, $2,250.19).
- Add category-specific expense forms (**Add Rent**, **Add Electricity Bill**, **Add Internet Bill**) that show the store's saved landlord or utility account details, prefill the standard rent, and use clear per-category titles.
- Add state-based employee records (employee `state`, state column and filter) and an employee chargeback workflow with Pending/Approved/Reversed statuses; approved chargebacks are deducted from each salary period automatically.
- Add repeatable store and employee master import scripts (`scripts/import-store-master.ts`, `scripts/import-employee-master.ts`) that merge spreadsheet tabs into existing records without deleting, keep private details encrypted, normalize landlord contact text, and support dry runs.
- Add manual single and bulk entry buttons (`Add salary`, `Add in bulk`, `Edit`, and `Record payment` on **Salaries**; `Add in bulk` on **Bills**, **Stores**, and **Employees**; `Record in bulk` on **Payments**; `Add statement` on **Statements**) so records can be created and managed without spreadsheets.
- Move Get help to a floating assistant launcher across the app with expandable actions, quick prompts, `@` mentions, response depth selection, and live page refresh after confirmed changes.
- Add category pending cards (`Rent`, `Electricity`, `Internet`, `Salaries`, and active categories) and type breakdowns on **Dashboard**.
- Add permission-gated custom expense categories that appear as their own **Expenses** tabs and can be used in new expense records.
- Restore a dedicated **Bank accounts** page (`/bank-accounts`) to create and edit company bank accounts independently of **Statements** and **Match payments**.
- Merge **Regular bills** schedules and monthly bill generation into **Bills** under the **Schedules** tab alongside category tabs, surface **Rent**, **Electricity**, **Internet**, and **Salaries** directly under **Bills** with dedicated columns (`Landlord`, `Landlord contact`, `Landlord bank`, `Landlord bank account`, `Routing`, `Other info`, utility `Provider`/`Account #`), and move **Payments** into **Bank activity**.
- Display authorized store, landlord, utility, and employee bank details in plain readable text across **Rent**, **Electricity**, **Internet**, **Stores**, **Employees**, and **Record payment** (which filters by `Payment for` category and auto-loads store/landlord details), and expand master sheet import mapping for regional store tabs and employee master sheets.
- Consolidate documentation into `DESIGN.md` and `AGENTS.md`, remove **Store supplies** and **Regular bills** clutter from navigation, and remove UI subtitles.
- Verify store addresses (street number, street line, unit, city, state, and ZIP) with OpenAI and deterministic parsing during store sheet previews/imports, bill creation/imports, and on demand from **Stores**, plus optional bill category auto-classification.
- Add direct **Edit** actions and edit dialogs across **Bills**, **Payments**, **Supply catalog**, and **Bank accounts** (alongside existing editors on **Stores**, **Employees**, **Regular bills**, and **Users & access**).
- Add audited deletion for unconfirmed payments, with permission control and automatic expense recalculation; confirmed, reversed, and reconciled payments remain protected in history.
- Add one-time employee details links so admins can share a seven-day onboarding URL for name confirmation, payroll details, and encrypted bank updates.
- Add current example tabs, dropdown validations, and clearer instructions to entity and salary sample workbooks.
- Add due/overdue payable notifications and a mark-all-read action to the notification center.
- Keep only Rent, Electricity, Internet, and Salaries visible as active expense tabs while preserving Schedules and inactive historical categories.
- Surface open unpaid **Bills to pay** directly on the **Payments** tab with one-click **Record payment** buttons that pre-select the bill and prompt right away for payment details, and move bill selection above optional memo/proof fields.

### Changed

- Add a visible-columns menu to every shared and payment-review table, remove the duplicate salary record status, and label bank reconciliation separately.
- Let the main workspace fill wide displays, keep inline editors within their cells, and normalize landlord and operating bank-name casing on read and save.
- Apply salary URL filters after hydration, stack page actions under titles on phones, and fit salary columns with unwrapped due dates on wide screens.
- Allow paid-but-not-bank-confirmed salary edits through audited payable adjustments, while bank-confirmed amounts remain protected; component edits now recalculate net pay on the server.
- Add vertical column separators to shared data tables for clearer row and column scanning.
- Simplify salary records into component columns with calculated net payable, editable due dates, visible payment/bank states, and a sample upload sheet that uses one real Salary Month date instead of Salary Year or a manually entered net column.
- Increase shared table spacing and keep the first identity column visible while wide tables scroll horizontally; expose active employee store assignments to salary entry and inline employee store editing.
- Remove the unused bulk-entry modals, consolidate all outstanding-balance calculations onto the single `outstandingCents` helper (reports, payments, reconciliation), and drop dead invoice/notes state from the bill form.
- Remove the generic **All bills** tab and the **Add in bulk** buttons across Bills, Salaries, Stores, and Employees; the Bills page now defaults to **Rent** with dedicated **Add Rent**, **Add Electricity Bill**, and **Add Internet Bill** actions, and the bill form no longer asks for Vendor, Employee, Category, Invoice number, or a duplicate Notes field.
- Split Store supplies into a catalog, order-queue, and usage-estimate workspace for administrators and a streamlined order-placement screen for store supply users.
- Redesign Settings tabs and profile access views into compact sections, standardize active roles (`Accountant`, `Admin`, `Developer`, `Store supply user`), and remove the wide role permissions matrix table.
- Standardize page toolbars into unified pill filter bars with **All states**, **All stores**, date/period pickers, search, secondary **Filters**, and empty-state **Clear filters** actions across Dashboard, Reports, Store supplies, Bills, Payments, Salaries, Stores, Employees, Regular bills, Bank statements, and Match payments.
- Standardize table row controls into accessible three-dot action menus with compact fixed action columns across financial, store, staff, supply, statement, reconciliation, and access tables.
- Refresh **Reports** with a searchable, persistent filter surface and responsive sticky-header tables; compact the **Payments** reference column.
- Simplify the Reports expense table by folding payee and invoice context into the expense cell, removing redundant columns, and enabling horizontal scrolling on narrow screens.
- Add direction-aware page scrolling: the floating control moves to the top while scrolling down and to the bottom while scrolling up.
- Remove the redundant Expense description column from the Record payment selection table for a cleaner mobile layout.
- Separate the Back to top control from the Get help launcher and hide it while the help panel is open.

### Removed

- Remove unused bulk-entry API routes (`/api/payables/bulk`, `/api/stores/bulk`, `/api/employees/bulk`), unused `BulkSalaryModal` UI component, `salaryOverview`, `canManageStoreBusinessDetails`, and `approvedChargebackCents` helpers.

### Changed

- Replace remaining `"Bills"` / `"bills"` copy across **Dashboard**, navigation, **Expenses** (`/payables`), **Payments**, **Salaries**, **Reports**, **Match payments**, **Stores**, and **Settings** with expense-category terminology (`Expenses`, `Rent`, `Electricity`, `Internet`, `Salaries`).

### Fixed

- Save inline text and amount edits on blur, select the existing value when editing, keep failed edits open for correction, and accept zero-value salary components and net pay.
- Keep monthly rent, utility, and salary draft rows within each store's opening and closing dates while retaining saved records for closed stores; add audited store closure and reversible supply archiving without deleting linked history.
- Remove the Rent table's redundant Other info column and the duplicate core expense tabs, leaving Schedules available and custom categories selectable through the filter.
- Show active stores across selected expense months and create the payable on the first inline amount entry, including date-range filters.
- Return fully reversed salary payables to **Expenses to pay** with their outstanding balance, while keeping the payment reversal visible in history.
- Fix **Dashboard** and **Payments** KPI cards to include payments recorded and cash/bank confirmed within the selected period across all pages rather than truncating at page 1 or showing `$0` when payments settle prior-period items, and add filtered **Paid** / **Remaining** cards on **Salaries**.
- Fix store monthly rent updates (`Stores` / `updateStore` / `updateStoreBusinessDetails`) to automatically sync active fixed rent templates and open unpaid current/future rent records, fix **Add Rent** amount prefilling when switching stores, fix category table switching for non-core categories, and save `notes` cleanly in **Expense details**.
- Fix **Statements** import date bounds (`resolveDateBounds`) so end-of-period transactions are accepted, filter statement lists and summary KPIs by the selected period (excluding internal transfers from unmatched counts), support `OptionalPeriodPicker` (`All periods`), fix reversed-match references in statement details, and use valid statement status filter labels.
- Fix **Match payments** (`confirmMatch` / `manualMatch` / `runReconciliation`) to automatically resolve bank-side exceptions and retire stale competing suggestions, scope `Needs review` filters/actions by bank account, and exclude reversed/failed/cash payments from manual bank match lists.
- Remove the irrelevant **Vendor** and **Employee** fields from the **New bill** form and even out its two-column layout by dropping the Category hint that pushed rows out of alignment.
- Keep the **Add salary** form's Net salary payable in sync with the pay breakdown, including when a field is cleared.
- Fill the Rent table's **Landlord** column from the contact's property manager when a store has no landlord/company name, and wrap long bill text (landlord, contact, provider, account, and other info) instead of clipping it with an ellipsis.
- Keep blank addresses blank in bulk store entry, keep cash payments unlinked to bank accounts, and recheck salary payment state under lock.
- Save edited bill billing periods, block duplicate active rent bills per store and month, and prevent multiple active recurring rent templates for one store.
- Keep date-only bill edits on the selected calendar day across the business time zone.
- Pin a patched archive reader for spreadsheet uploads.
- Fix chronological due-date sorting and out-of-range page clamping on Bills and Payments, fix `Unmatched only` filtering for cash payments, handle nullable table column sorting on Stores and Employees, and wire client filters on Match payments and Bank statements.
- Prevent concurrent confirmation replays in Get help and honor the active `Store supply user` naming in help guidance.
- Parse comma-after-state store addresses, automatically clean unsplit store addresses and duplicate state/name labels across deployments, and display ZIP and address verification status on **Stores**.
- Copy Next.js static assets and resolve uploaded file paths cleanly in the Docker standalone image.
- Enhance uploaded salary and entity spreadsheets with OpenAI resolution, address matching, automatic period alignment, hourly rate detection in regular pay, and automatic creation of missing stores and employees during confirmed imports.
- Handle blank merged cells, formula cells, trailing blank columns, and invalid workbook errors cleanly in Excel spreadsheet previews.

## [1.5.10] - 2026-12-17

### Changed

- Upgrade loading states across every page (`Dashboard`, `Reports`, `Cash`, `Supplies`, `Expenses`, `Salaries`, `Payments`, `Bank accounts`, `Statements`, `Match payments`, `Stores`, `Employees`, `Settings`, and route transitions) with structure-matched GPU-shimmer skeletons (`DashboardSkeleton`, `KpiSkeletonStrip`, `TableSkeleton`), non-destructive filter refresh bars (`LoadingBar`), and smooth `prefers-reduced-motion`-safe page and KPI entrance transitions.

## [1.5.9] - 2026-12-17

### Changed

- Display `Unassigned` (`No store assigned`) when an employee has no store allotted, keep one unassigned draft row per salary period instead of repeating across every store in a state, and support multi-store assignment across **Salaries** and **Add employee**.

## [1.5.8] - 2026-12-17

### Fixed

- Scope notification syncing and bell visibility by category/reconciliation permissions and role so employees and restricted custom roles do not receive unrelated payable or bank-mismatch alerts.
- Fix `/payables?category=INTERNET` initial render and category-switch flicker, URL sync race conditions, and 403 lookups on `/api/settings/defaults`, `/api/stores`, and `/api/bank-accounts` for category-restricted accounts.
- Update the Store column picker on **Employees** and **Salaries** to open its editor on double-click and remain open until clicking **Save store** / **Save stores** completes (with **Cancel** / `Escape` to discard), and allow store-only updates on employees whose `firstName` was blank from legacy imports.

## [1.5.7] - 2026-12-17

### Added

- Support custom permission roles, per-category expense permissions (`Rent`, `Electricity`, `Internet`, `Salaries`, `Cash`), optional per-user overrides, and column-level visibility controls across tables and APIs.
- Support signed-in `Employee` accounts scoped to **Cash management** for assigned stores and **Profile & details** self-service (contact, payment/bank/Zelle settings, encrypted documents, and salary history), moving **Employee links** to **Cash management**.
- Add interactive clickable KPI cards across **Stores**, **Employees**, **Expenses**, **Salaries**, **Payments**, **Cash management**, **Store supplies**, **Bank accounts**, **Statements**, **Match payments**, and **Reports**.

### Changed

- Remove the redundant `Employee chargebacks` summary card div on **Salaries** while keeping chargeback modals and table columns intact.
- Add smooth GPU-composited modal, popover, tab, and interactive card transitions with `prefers-reduced-motion` and fine-pointer hover gating.

### Fixed

- Stop automatic page-load rent record creation on **Expenses** so unrequested December rent drafts do not reappear after period shifts.
- Fix report expense-matrix urgency status for future unpaid bills and include multi-store assignments and non-cancelled/non-reversed records in store financial profiles.

## [1.5.6] - 2026-12-17

### Changed

- Replace the day-by-day calendar picker on Salaries with `1st – 15th` and `16th – month end` pay term selectors and align Salaries and Dashboard monthly totals and active employee counts.
- Support multi-store employee assignments, store-assignment history hover cards with representative store dots across Salaries, Employees, and Stores, and fix inline salary store selection.
- Fix UI radius tokens, top bar button alignment, filter bar controls, floating action alignment, and stat card grids across desktop and mobile viewports.

## [1.5.5] - 2026-12-17

### Fixed

- Include the PDF worker script in Next.js standalone tracing so PDF statement uploads and reprocessing succeed in production.
- Restore bank accounts with empty notes in the Bank accounts listing and resolve stale coverage and source-account exceptions once matching transactions are imported.

## [1.5.4] - 2026-12-17

### Changed

- Parse combined multi-account bank statements across pages and wrapped rows, match shared store account aliases, reprocess pending inbox uploads, remove reconciliation query truncation, and paginate large statement and match tables.

## [1.5.3] - 2026-12-17

### Changed

- Upload statements without choosing a bank account, detect existing accounts from statement headings, and retain unidentified files for review.

## [1.5.2] - 2026-12-17

### Changed

- Upload multiple statements directly without preview or column-mapping steps, preserve selected periods and notes, and run matching separately.

## [1.5.1] - 2026-12-17

### Changed

- Order the sidebar by daily operations, expenses, bank activity, and store/team management, with distinct cash and salary icons.

## [1.5.0] - 2026-12-16

### Added

- Daily cash reporting with audited withdrawals, counts, pickup, and corrections.
- Reusable monthly employee portals restricted to assigned stores.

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
