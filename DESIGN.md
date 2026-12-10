# Total Stores Management — Design & Product Specification

## 1. Product Architecture & Navigation

Every route has one clear job and uses plain, store-staff vocabulary. Exclude redundant workflows (`Regular bills` is merged into **Bills**).

| Section | Nav label | Route | Purpose |
| --- | --- | --- | --- |
| Overview | **Dashboard** | `/dashboard` | Period totals, pending-by-category cards (`Rent`, `Electricity`, `Internet`, `Salaries`, active categories), payment progress, attention queue, and charts. |
| Overview | **Reports** | `/reports` | Payables report, aging, expense matrix, store profile, comparison, and clean PDF/XLSX exports. |
| Bills | **Rent** | `/payables?category=RENT` | Rent bills with dedicated Store, Landlord, Landlord Contact, Landlord Bank, Bank Account, Routing, Other Info, Period, Due, Total, Paid, and Remaining columns. |
| Bills | **Electricity** | `/payables?category=ELECTRICITY` | Electricity bills with Store, Provider, Account #, Login/Info, Period, Due, Total, Paid, and Remaining columns. |
| Bills | **Internet** | `/payables?category=INTERNET` | Internet bills with Store, Provider, Account #, Login/Info, Period, Due, Total, Paid, and Remaining columns. |
| Bills | **Salaries** | `/salaries` | Add individual or bulk salary records manually, upload payroll spreadsheets (`.xlsx`/`.csv`) with AI-assisted parsing, edit unpaid salaries, and record salary payments. |
| Bank activity | **Payments** | `/payments` | Record single or bulk payments (selecting Rent, Electricity, Internet, Salaries, or Other to auto-load store/landlord details in plain text), upload proofs, edit, approve, and reverse payments. |
| Bank activity | **Bank accounts** | `/bank-accounts` | Manage company bank and card accounts (`nickname`, `institution`, `last4`, `type`, `store`, `active`). Dedicated screen; never redirect to Statements. |
| Bank activity | **Statements** | `/bank-statements` | Upload or manually enter bank statements (`.csv`, `.xlsx`, `.pdf`, or manual transaction rows). |
| Bank activity | **Match payments** | `/reconciliation` | Match bank statement entries to recorded payments, inspect exceptions, and record missing debits. |
| Stores & team | **Store supplies** | `/supplies` | Manage the supply catalog, place and fulfill store supply orders, and review usage estimates (streamlined order-placement view for store supply users). |
| Stores & team | **Stores** | `/stores` | Manage stores (single, bulk manual entry, or sheet import), verified U.S. addresses, monthly rent, landlord details, bank details, and utility accounts in readable plain text for authorized roles. |
| Stores & team | **Employees** | `/employees` | Manage employee profiles (single, bulk manual entry, or sheet import), store assignments, bank/routing details, and pay rates. |
| System | **Settings** | `/settings` | Workspace rules, security controls, AI provider integration, user access, and data reset. |

`/payables` also hosts **All bills** and **Schedules** tabs; `/recurring` permanently redirects to `/payables?tab=schedules`.

---

## 2. Key Screen Specifications

### Dashboard (`/dashboard`)
- **Top summary row**: `Bills this period`, `Payments recorded`, `Payments confirmed`, `Still to pay`.
- **Category pending cards**: Show `Rent`, `Electricity`, `Internet`, `Salaries`, plus any active category with bills in the selected period. Display pending (unpaid remaining) amount, pending vs total bill count, and link directly to `/payables?categoryId=...`.
- **Payment progress & type breakdown**: Show `All bills`, `Rent`, `Electricity`, `Internet`, and `Salaries`.

### Bills (`/payables` — Rent, Electricity, Internet, All bills, Schedules)
- **Tabs**: `Rent`, `Electricity`, `Internet`, `Salaries`, `All bills`, and `Schedules` (managing recurring templates and "Create bills for month").
- **Rent table columns**: `Store`, `Landlord`, `Landlord contact`, `Landlord bank`, `Landlord bank account`, `Routing`, `Other info`, `Period`, `Due`, `Total`, `Paid`, `Remaining`, `Status`, `Actions`.
- **Electricity / Internet table columns**: `Store`, `Provider`, `Account #`, `Login / Info`, `Period`, `Due`, `Total`, `Paid`, `Remaining`, `Status`, `Actions`.
- **All bills table columns**: `Store`, `Category`, `Landlord / Payee`, `Bank / Account`, `Other info`, `Period`, `Due`, `Total`, `Paid`, `Remaining`, `Status`, `Actions`.

### Record Payment (`/payments` & Bills Actions)
- Replace generic bill/expense mode switching with a clear **Payment for** category picker (`All open bills`, `Rent`, `Electricity`, `Internet`, `Salaries`, `Other`).
- Selecting a bill or store automatically pulls up saved Landlord / Utility / Operating Bank details in clear readable text inputs (`type="text"`), never masked password dots for authorized users.

### Bank Accounts (`/bank-accounts`) vs Statements (`/bank-statements`) vs Match Payments (`/reconciliation`)
- **Bank accounts**: Create, view, and update company bank accounts without uploading a statement first; provide a direct **Statements** link filtered to each account.
- **Statements**: Upload and inspect statement files per bank account.
- **Match payments**: Confirm suggested matches, match manually, or record missing debits.

---

## 3. UI & Copy Rules

- Preserve Azure Mono light and dark themes using tokens in [globals.css](src/app/globals.css) and shared controls in [src/components/ui](src/components/ui).
- **No subtitles**: Do not add subtitles, taglines, or filler hint text to page headers, stat cards, table cards, or export report headers. Keep labels short and sentence-case (`Upload sheet`, `Record payment`, `Find matches`, `Save changes`, `Add bank account`).
- Keep statuses as plain text with a small colored dot (`StatusBadge`); avoid pill borders or heavy badges.
- Keep desktop sidebar hover expansion and consistent row/divider vertical alignment across expanded/collapsed states.
- Keep "Payment recorded" distinct from "Confirmed in bank" (`reconciled`/`verified`); a proof upload alone never verifies a bank match.
- Give actions immediate pending states, disable duplicate submits, and display errors next to the action.

---

## 4. Security, Integrity & AI Parsing

- Enforce authentication, company scoping, store scoping, and RBAC permission checks on every API route and server service.
- Encrypted `StoreBusinessProfile` and sensitive employee fields remain encrypted at rest in Postgres and gated by explicit permissions (`store.details.manage`, `employee.sensitive.manage`); authorized staff see plain readable values without masked dots, while unauthorized roles never receive protected details.
- Redact SSNs, DOBs, PINs, and long numeric account/routing strings (`redactSensitiveText`) before sending free-text rows to OpenAI.
- Money is always stored and computed in integer cents (`BigInt`/`number` minor units), never floating point.

---

## 5. Engineering & Release Standards

- Keep changes focused and minimal: reuse existing services, helpers, and shared UI primitives.
- Update `CHANGELOG.md` under `## [Unreleased]` for user-facing changes (required by CI release checks).
- Commit subjects and PR squash titles: 5–10 words, under 60 characters, sentence case (proper names/acronyms capitalized), no `feat:`/`fix:` prefix, and no trailing period.
- Before finishing UI or backend work, run `npm run typecheck`, `npm run lint`, `npm test`, and production `next build`, and verify changed screens in both light/dark themes and desktop/mobile widths.
