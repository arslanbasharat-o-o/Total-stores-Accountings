INSERT INTO "Permission" ("id", "key", "group", "description")
VALUES ('perm_payment_edit', 'payment.edit', 'Payments & banking', 'Edit unconfirmed payment details.')
ON CONFLICT ("key") DO UPDATE
SET "group" = EXCLUDED."group",
    "description" = EXCLUDED."description";

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE p."key" = 'payment.edit'
  AND r."key" IN ('FINANCE_MANAGER', 'ACCOUNTANT')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
