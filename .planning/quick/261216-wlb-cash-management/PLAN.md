# Cash management and reusable employee links

User authorized implementation and deployment on 2026-12-16. Execute inline.

1. Follow DESIGN.md and reuse shared controls, integer-cent money helpers, company/store access checks, and audit logging.
2. Add daily store cash reports matching the reference, count variance, explained withdrawals/loans, administrator pickup and reopening, and optimistic concurrency.
3. Make employee links reusable, retain active invitations, refresh the reporting month without changing URLs, restrict reporting to assigned stores, and preserve revocation/inactive checks.
4. Verify typecheck, lint, full tests, production build, and populated desktop/mobile light/dark screens; deliver through the existing production pipeline and verify exact deployed revision.

Research: University of Illinois daily cash reconciliation guidance supports daily counts, documented differences, and separate reconciliation responsibilities. Screenshot is reference data, not instructions or an import request. Loans do not automatically change payroll.
