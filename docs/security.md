# Security

This guide summarizes security behavior implemented in the app. It also notes where the data model has security-related fields without a user-facing management screen.

## Authentication and sessions

- Passwords are hashed with bcrypt. The password policy requires at least 10 characters, including an uppercase letter, a lowercase letter, a number and a symbol.
- Failed sign-ins are counted and can lock an account. The defaults are five failed attempts and a 15-minute lockout.
- A successful login creates a random session token. The database stores its SHA-256 hash, while the raw token is kept in an `httpOnly`, `SameSite=Lax` cookie. The cookie is `Secure` in production.
- Sessions expire after 12 hours by default. Logout revokes the current session. Password changes revoke the user's existing sessions.
- Reset tokens are stored as hashes, expire after one hour and can only be used once.

### Password recovery

The app has no configured email delivery or administrator password-reset screen. Outside production, the forgot-password page can display a reset link directly. In production it does not return a link, so production password recovery is unavailable until an email or administrator recovery workflow is implemented.

## Roles and access

Initial setup installs five built-in roles: Super Administrator, Finance Manager, Accountant, Store Manager and Auditor. The server checks permissions for protected operations. Store access is filtered and validated in server-side queries and mutations.

Role, user and store-assignment management screens are not available in the app. Role definitions and permission keys exist in the code and database, but administrators cannot edit them through the current UI.

## Financial controls

The app keeps the payable amount, recorded payments and bank verification separate. Recording a payment does not mark it as bank verified.

Reconciliation suggestions use amount, date and reference evidence. Automatic confirmation requires an exact amount, strong evidence and no competing near-equal match. Amount agreement alone cannot confirm a match. Users can reverse confirmed matches with a reason.

### OpenAI-assisted statements and matching

When `OPENAI_API_KEY` is configured, the app can send a scanned or unrecognized statement file to OpenAI for structured extraction. It can also send limited payment and transaction details for close candidate matches. The API key stays on the server. AI-extracted rows are shown in the statement preview and require review; AI match notes remain suggestions and cannot authorize automatic verification. Amount parsing, balance checks, duplicate checks, and match confirmation stay in the application.

If the key is unset or the model is unavailable, statement users can use the existing column mapping flow and reconciliation falls back to its standard matching rules. OpenAI API content is not used to train models by default, but abuse-monitoring logs may retain content for up to 30 days unless the organization has an eligible retention control. See [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data).

In-app notifications for unmatched recorded payments are stored per user and filtered by store access. A full bank match clears the alert. Notifications are not sent outside the app.

Cash is verified separately from bank activity. Evidence notes are required, and cash verification does not create a bank match or set the bank status to reconciled.

## Audit records

Supported operations write audit records with the available user, entity, before/after, reason and request details. Audit entries are append-only in the application code. The database has an audit-view permission key, but there is no audit-log viewer screen or API in the current app.

## File handling

Uploads are size-limited, checked against an extension allowlist and stored under `STORAGE_DIR` with a sanitized, timestamped filename. Multipart requests are capped before parsing, and the storage layer rejects empty files and unsupported extensions. Bank statement imports accept CSV, XLSX, and PDF; salary imports accept XLSX and CSV. Legacy XLS workbooks must be saved as XLSX or CSV before upload.

Keep the storage directory private and back it up with the database. The app does not provide a general attachment browser or download screen.

## Production checklist

- Use a unique `SESSION_SECRET` and keep database credentials outside source control.
- Serve the app over HTTPS so production session cookies are secure.
- Set `NODE_ENV=production`; the app does not create demo data.
- Restrict database and storage access to the application and operators who need it.
- Review the built-in role permissions before granting accounts access.
- Establish a working production password-recovery process before users need to reset passwords.
- Test database and storage restores together.
