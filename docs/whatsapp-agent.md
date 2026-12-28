# WhatsApp agent API

In Settings → Integrations, an administrator with settings management permission can create a key for their own account. Copy it once and store it in the agent's secret store. Rotating or revoking immediately invalidates the old key. The key inherits the owner's current permissions and workspace access.

POST to `/api/integrations/whatsapp` over HTTPS with `Authorization: Bearer <key>` and `Content-Type: application/json`.

```json
{"companyId":"<workspace id>","messages":[{"role":"user","content":"What bills are outstanding?"}]}
```

The response contains `data.reply`, `data.links` and, for a proposed change, `data.pendingAction` with a summary and token. Supply recent conversation messages in chronological order when needed. The existing assistant configuration or local fallback handles the request.

Show the pending summary to the authenticated boss and obtain explicit approval before POSTing to `/api/integrations/whatsapp/confirm` with `{"companyId":"<workspace id>","token":"<pending token>","confirmed":true}`. Never confirm automatically. The agent must authenticate the WhatsApp sender and restrict this integration to the intended boss. Do not expose keys or confirmation tokens in chat or logs. The API does not configure a WhatsApp provider or verify sender identity itself.
