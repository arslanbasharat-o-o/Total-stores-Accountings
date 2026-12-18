# Total Stores Management — Design & Product Specification

## 1. Product Architecture & Navigation

Every route has one clear job and uses plain, store-staff vocabulary. Exclude redundant workflows (`Regular bills` is merged into **Expenses** `/payables?tab=schedules`).

| Section | Nav label | Route | Purpose |
| --- | --- | --- | --- |
| Overview | **Dashboard** | `/dashboard` | Period totals, recorded payments, pending-by-category cards (`Rent`, `Electricity`, `Internet`, `Salaries`, active categories), payment progress, attention queue, and charts. |
| Overview | **Reports** | `/reports` | Expenses report, aging, expense matrix, store profile, comparison, and clean PDF/XLSX exports. |
| Store operations | **Cash management** | `/cash` | Daily store cash reports, withdrawals, employee loans, counts, variances, and pickup records. |
| Store operations | **Store supplies** | `/supplies` | Manage a catalog of described items, place and fulfill item-only store requests, review request counts, and see demand estimates for the next 30 and 60 days. Delete unused catalog items; archive items with order history. The shared store requester can place requests for any store in its workspace and cannot manage the catalog. |
| Expenses | **Rent** | `/payables?category=RENT` | Rent records with dedicated Store, Landlord, Landlord Contact, Landlord Bank, Bank Account, Routing, Period, Due, Total, Paid, and Remaining columns; additional landlord information remains available in each record's details. Updates to store monthly rent automatically sync to active fixed templates and open unpaid current/future rent records. |
| Expenses | **Electricity** | `/payables?category=ELECTRICITY` | Electricity records with Store, Provider, Account #, Login/Info, Period, Due, Total, Paid, and Remaining columns. |
| Expenses | **Internet** | `/payables?category=INTERNET` | Internet records with Store, Provider, Account #, Login/Info, Period, Due, Total, Paid, and Remaining columns. |
| Expenses | **Salaries** | `/salaries` | Manage 1st–15th and 16th–month-end pay windows, upload payroll spreadsheets (`.xlsx`/`.csv`), edit unpaid records, manage chargebacks, and record salary payments. The first window is due on the 16th; the second is due on the following 1st. |
| Bank activity | **Payments** | `/payments` | Record single or bulk payments (selecting Rent, Electricity, Internet, Salaries, or Other to auto-load store/landlord details in plain text), view server-aggregated KPI totals (including cash verification), upload proofs, edit, approve, and reverse payments. |
| Bank activity | **Bank accounts** | `/bank-accounts` | Manage company bank and card accounts (`nickname`, `institution`, `last4`, `type`, `store`, `active`). Dedicated screen; never redirect to Statements. |
| Bank activity | **Statements** | `/bank-statements` | Upload or manually enter bank statements (`.csv`, `.xlsx`, `.pdf`, or manual transaction rows) with full period filtering across statements, coverage, and summary KPIs. |
| Bank activity | **Match payments** | `/reconciliation` | Match bank statement entries to recorded payments, inspect and filter exceptions by bank account, resolve exceptions automatically on match confirmation, and record missing debits. |
| Stores & team | **Stores** | `/stores` | Manage stores, verified U.S. addresses, monthly rent, landlord details, bank details, and utility accounts in readable plain text for authorized roles. |
| Stores & team | **Employees** | `/employees` | Create employees with a first name, last name, and store; issue a reusable employee details and cash reporting link; manage store assignments, pay rates, encrypted bank and identity details, documents, and bank verification. |
| System | **Settings** | `/settings` | Workspace rules, security controls, AI provider integration, user access, and data reset. |

Sidebar sections follow this order: **Overview → Store operations → Expenses → Bank activity → Stores & team → System**. Put daily cash and supply work before expenses; keep bank transactions together, and list Stores before Employees. The desktop sidebar, mobile menu, and Quick Jump use the same navigation source.

`/payables` also supports category-filtered expense views and **Schedules**; `/recurring` permanently redirects to `/payables?tab=schedules`.

---

## 2. Key Screen Specifications

### Dashboard (`/dashboard`)
- **Top summary row**: `Expenses this period`, `Payments recorded`, `Payments confirmed`, `Still to pay`. `Payments recorded` and `Payments confirmed` count non-reversed payments dated within the selected period as well as settled period obligations so payment activity updates KPI cards accurately across periods.
- **Category pending cards**: Show `Rent`, `Electricity`, `Internet`, `Salaries`, plus any active category with records in the selected period. Display pending (unpaid remaining) amount, pending vs total record count, and link directly to `/payables?categoryId=...`.
- The `Salaries` pending card opens `/salaries?status=UNPAID` with the dashboard's period and store filters preserved.
- **Payment progress & type breakdown**: Show `All expenses`, `Rent`, `Electricity`, `Internet`, and `Salaries`.

### Expenses (`/payables` — Rent, Electricity, Internet, All expenses, Schedules)
- Dedicated expense pages retain a **Schedules** shortcut. Rent offers **Upcoming rents**, **All rents**, **Unpaid**, and **Paid** views. Upcoming shows positive remaining payments due today or later within the selected period.
- **Rent table defaults**: `Store`, `Total`, `Due`, `Remaining`, `Period`, `Status`, landlord details, `Paid`, and `Actions`. Additional landlord information remains available in the record details.
- **Salary status columns**: show one `Payment` state and a separate `Bank match` state. Do not repeat the salary record's paid/pending state in an extra column; preserve cancellation in the Payment state.
- Blank salary periods remain available for entry in the main worksheet. **Unpaid** shows only positive remaining balances.
- **Salaries**: offer `Both pay periods`, `1–15 · due 16th`, and `16–end · due 1st` filters plus `Paid`, `Unpaid`, and `Reversed` payment filters. Show employee pay rate as read-only (`/hr` or `/mo`); edit rates only on Employees. Keep legacy monthly records intact and avoid generating half-month drafts where a monthly record already exists.
- **Electricity / Internet table columns**: `Store`, `Provider`, `Account #`, `Login / Info`, `Period`, `Due`, `Total`, `Paid`, `Remaining`, `Status`, `Actions`.
- **All / other expense table columns**: `Store`, `Category`, `Landlord / Payee`, `Bank / Account`, `Other info`, `Period`, `Due`, `Total`, `Paid`, `Remaining`, `Status`, `Actions`.

- Opening an authorized current or future monthly rent view creates missing bills from saved monthly rent, with no paid balance carried over. Preserve existing bills and use the schedule due day or previous rent due day, defaulting to the 1st if neither exists. Historical views never create bills. Electricity and internet retain monthly blank entry rows because their actual charges can vary.

### Record Payment (`/payments` & Expense Actions)
- Replace generic bill/expense mode switching with a clear **Payment for** category picker (`All open expenses`, `Rent`, `Electricity`, `Internet`, `Salaries`, `Other`), backed by `openOnly` server filtering so open items are never truncated.
- Selecting an expense or store automatically pulls up saved Landlord / Utility / Operating Bank details in clear readable text inputs (`type="text"`), never masked password dots for authorized users.

### Bank Accounts (`/bank-accounts`) vs Statements (`/bank-statements`) vs Match Payments (`/reconciliation`)
- **Bank accounts**: Create, view, and update company bank accounts without uploading a statement first; provide a direct **Statements** link filtered to each account.
- **Statements**: Use a single upload form with one or more files, period start/end, and optional notes. Identify the bank account automatically from explicit account/card headings within the current company and store scope. Never select an arbitrary account. Files without a unique account match remain uploaded in an inactive statement inbox with Needs review status and no ledger transactions; preserve and allow downloading the original. Store-scoped users can list and download only their own unidentified uploads; company-wide authorized users retain workspace access. Uploading alone never verifies a bank payment. Read transactions automatically without a mandatory preview, column-mapping wizard, or balance questions. Preserve the selected dates; allow any number of statements for the same account/period. Process files separately, retain successful uploads when another fails, and prevent duplicate files/transactions. Keep per-file size and parser safety limits. Upload never starts reconciliation; offer Find matches after uploads, carrying the selected bank account to Match payments. Display saved notes in statement details.
- **Match payments**: Confirm suggested matches, match manually, or record missing debits.

### Employee onboarding and bank verification
- Employee actions offer termination, leave, and reactivation while preserving salary history. Inactive employee links cannot be submitted. Documents are available from the Employees table, with review notes saved in the private record history.
- Creating an employee requires a first name, last name, and assigned store, then offers a reusable details and cash reporting link. Its monthly reporting window refreshes automatically without changing the URL; creating a replacement revokes the old link. Inactive employees cannot open or submit it.
- The employee link collects contact and address details, salary type, payment method, bank or Zelle details, and optional SSN, date of birth, driver’s license, identity, and tax documents. Bank proof is required before new bank account details can be submitted.
- Authorized administrators review the bank document, record a $3–$4 microdeposit, and create a short-lived verification link. The employee enters the deposit amount; the link never reveals the expected amount. Limit attempts and record the result without storing sensitive values in audit logs.
- Encrypt employee bank account, routing, SSN, birth date, driver’s license, Zelle details, private transcripts, and uploaded documents at rest. Require `employee.sensitive.manage` and company/store scope to view them.

---

## 3. UI & Copy Rules

- Preserve Azure Mono light and dark themes using tokens in [globals.css](src/app/globals.css) and shared controls in [src/components/ui](src/components/ui).
- Default the first data column to Store on expense tables and Employee on salary and employee tables. Users can drag headers to choose their own order. Persist column order by user, page, and table in this browser.
- Give every table a `Columns` menu so users can choose visible fields. Let the main workspace use available desktop width, and keep inline editors within their existing cells so editing does not resize columns.
- **No subtitles**: Do not add subtitles, taglines, or filler hint text to page headers, stat cards, table cards, or export report headers. Keep labels short and sentence-case (`Upload sheet`, `Record payment`, `Find matches`, `Save changes`, `Add bank account`).
- Keep statuses as plain text with a small colored dot (`StatusBadge`); avoid pill borders or heavy badges.
- Keep desktop sidebar hover expansion and consistent row/divider vertical alignment across expanded/collapsed states.
- Keep "Payment recorded" distinct from "Confirmed in bank" (`reconciled`/`verified`); a proof upload alone never verifies a bank match.
- Give actions immediate pending states, disable duplicate submits, and display errors next to the action.

---

## 4. Security, Integrity & AI Parsing

- Enforce authentication, company scoping, store scoping, and RBAC permission checks on every API route and server service.
- Encrypted `StoreBusinessProfile` and sensitive employee fields remain encrypted at rest in Postgres and gated by explicit permissions (`store.details.manage`, `employee.sensitive.manage`); authorized staff see plain readable values without masked dots, while unauthorized roles never receive protected details.
- Normalize landlord and operating bank-name spacing and casing on read and save without changing bank wording, account numbers, or routing numbers.
- Redact SSNs, DOBs, PINs, and long numeric account/routing strings (`redactSensitiveText`) before sending free-text rows to OpenAI.
- Money is always stored and computed in integer cents (`BigInt`/`number` minor units), never floating point.

---

## 5. Engineering & Release Standards

- Keep changes focused and minimal: reuse existing services, helpers, and shared UI primitives.
- Update `CHANGELOG.md` under `## [Unreleased]` for user-facing changes (required by CI release checks).
- Commit subjects and PR squash titles: 5–10 words, under 60 characters, sentence case (proper names/acronyms capitalized), no `feat:`/`fix:` prefix, and no trailing period.
- Before finishing UI or backend work, run `npm run typecheck`, `npm run lint`, `npm test`, and production `next build`, and verify changed screens in both light/dark themes and desktop/mobile widths.

### Cash management (`/cash`)
- Maintain a running physical-cash ledger per assigned store. A manager confirms a dated opening physical balance with a reason and version check; do not invent a zero opening. Period filters retain earlier cash movements and outstanding loans. Show expected cash held, latest dated physical count, discrepancy at that count, and loans outstanding separately.
- Import only processed Cash tenders and signed Cash returns. Preserve source transaction IDs and provenance; overlapping imports merge unique source rows. Imports never overwrite staff declarations. Locked source expectations cannot change without reopening; later verified reports protect historical movements.
- Employees have two entry flows: itemized cash use (expenses, named employee loans, linked repayments, other explained withdrawals) and transaction references (transaction number and amount). Derive actor and authorized store scope on the server. Each line has a stable ID and memo; receipts can be attached to the report and linked to a line.
- Reference entries default to identification only. Explicit cash treatments distinguish Cash-labelled transactions with no physical cash received from physical cash paid out. Cash-adjusting references must match an imported transaction ID, date, and amount, and cannot be deducted twice. Signed POS returns are already included and must not be subtracted again.
- Expected closing cash = confirmed opening + POS/manual receipts + loan repayments − cash expenses − advances/withdrawals − explicit reference adjustments − physical collections. Actual counts remain separate; require notes for count discrepancies. Use integer cents throughout.
- Managers record an actual collection amount and collector, including partial collections. Collections require a confirmed opening and cannot exceed available cash. Physical collection never verifies a bank deposit. Existing picked-up legacy days retain their historical settled meaning; new ledger reports use collection lines instead of all-or-nothing pickup.
- Retain legacy daily reports and counts unchanged until explicitly converted. Conversion preserves aggregate uses as labelled legacy entries and asks for a new closing count. Loans do not automatically deduct payroll; linked repayments cannot exceed the loan and deleting/reducing repaid loans is blocked.
- Employees use their reusable profile link or account only for currently assigned active stores. Historical reports remain visible. New manual reports remain restricted to the current business month; existing imported reports can be completed later. Opening confirmation, collection, verification and reopening require cash approval permission. Changes append audit history and use version checks; verified/picked-up records and their receipts require reopening before edits.
- Reusable-link employees can upload/download receipts within store scope. New receipt files are encrypted at rest; pre-existing receipt files remain readable. Revoked/inactive links cannot read or mutate them. Exports preserve individual cash lines, references, loan links, receipt labels/files, counts, discrepancies, source totals, and opening balances, with spreadsheet formula injection protection.
