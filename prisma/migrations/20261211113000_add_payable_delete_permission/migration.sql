INSERT INTO "Permission" ("id", "key", "group", "description")
VALUES ('perm_payable_delete', 'payable.delete', 'Payables & expenses', 'Delete an unlinked expense after an audited confirmation.')
ON CONFLICT ("key") DO UPDATE
SET "group" = EXCLUDED."group",
    "description" = EXCLUDED."description";

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE p."key" = 'payable.delete'
  AND r."key" = 'FINANCE_MANAGER'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
