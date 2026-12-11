INSERT INTO "Permission" ("id", "key", "group", "description")
VALUES ('perm_payment_delete', 'payment.delete', 'Payments & banking', 'Delete an unconfirmed payment after an audited confirmation.')
ON CONFLICT ("key") DO UPDATE
SET "group" = EXCLUDED."group",
    "description" = EXCLUDED."description";

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE p."key" = 'payment.delete'
  AND r."key" = 'FINANCE_MANAGER'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
