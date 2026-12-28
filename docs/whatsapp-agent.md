# WhatsApp agent API

In Settings → Integrations, an administrator with settings management permission can create a key for their own account. Copy it once and store it in the agent's secret store. Rotating or revoking immediately invalidates the old key. The key inherits the owner's current permissions and workspace access.

POST to `/api/integrations/whatsapp` over HTTPS with `Authorization: Bearer <key>` and `Content-Type: application/json`.

```json
{"companyId":"<workspace id>","messages":[{"role":"user","content":"What bills are outstanding?"}]}
```

The response contains `data.reply`, `data.links` and, for a proposed change, `data.pendingAction` with a summary and token. Supply recent conversation messages in chronological order when needed. The existing assistant configuration or local fallback handles the request.

Show the pending summary to the authenticated boss and obtain explicit approval before POSTing to `/api/integrations/whatsapp/confirm` with `{"companyId":"<workspace id>","token":"<pending token>","confirmed":true}`. Never confirm automatically. The agent must authenticate the WhatsApp sender and restrict this integration to the intended boss. Do not expose keys or confirmation tokens in chat or logs. The API does not configure a WhatsApp provider or verify sender identity itself.

## Structured tools and JSON context

The vendor-neutral context is available at `/agent-context.json` and the OpenAPI document at `/agent-openapi.json`. Both are public descriptions and contain no credentials.

Use the same bearer key to call `GET /api/integrations/whatsapp/tools?companyId=<workspace id>`. The response lists the tools and argument schemas available to the key owner. Call `POST /api/integrations/whatsapp/tools` with `companyId`, `tool` and `arguments`. Read tools return a result. Mutating tools return a pending action without executing it.

Show the exact proposed change to the authenticated user. Only after explicit approval, send the token to the existing confirm endpoint. Keep tokens and keys out of logs. Confirmations are claimed in the audit log to prevent replay across application processes and restarts. If execution fails after a claim, inspect the outcome before preparing another action.

The bot must verify the sender and enforce its own allowlist. A bearer key identifies the application user, and a confirmation flag by itself does not prove a human approved the change. Carigar-specific import support must be confirmed with the provider.
