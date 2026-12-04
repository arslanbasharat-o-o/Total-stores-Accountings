-- CreateEnum
CREATE TYPE "SupplyOrderStatus" AS ENUM ('SUBMITTED', 'FULFILLED', 'CANCELLED');

-- CreateTable
CREATE TABLE "SupplyItem" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "SupplyItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplyOrder" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "status" "SupplyOrderStatus" NOT NULL DEFAULT 'SUBMITTED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fulfilledAt" TIMESTAMP(3),

    CONSTRAINT "SupplyOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplyOrderLine" (
    "orderId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "SupplyOrderLine_pkey" PRIMARY KEY ("orderId","itemId")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplyItem_companyId_name_unit_key" ON "SupplyItem"("companyId", "name", "unit");

-- CreateIndex
CREATE INDEX "SupplyOrder_companyId_storeId_createdAt_idx" ON "SupplyOrder"("companyId", "storeId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyOrder_requestedById_requestId_key" ON "SupplyOrder"("requestedById", "requestId");

-- CreateIndex
CREATE INDEX "SupplyOrderLine_itemId_idx" ON "SupplyOrderLine"("itemId");

-- AddForeignKey
ALTER TABLE "SupplyItem" ADD CONSTRAINT "SupplyItem_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyOrder" ADD CONSTRAINT "SupplyOrder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyOrder" ADD CONSTRAINT "SupplyOrder_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyOrder" ADD CONSTRAINT "SupplyOrder_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyOrderLine" ADD CONSTRAINT "SupplyOrderLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SupplyOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyOrderLine" ADD CONSTRAINT "SupplyOrderLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "SupplyItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO "Role" ("id", "key", "name", "description")
VALUES ('role_supply_requester', 'SUPPLY_REQUESTER', 'Store Supplies User', 'Orders supplies and views supply history for assigned stores.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "Permission" ("id", "key", "group", "description")
VALUES ('perm_supply_view', 'supply.view', 'Supplies', 'View assigned store supply orders and reports.'),
       ('perm_supply_order', 'supply.order', 'Supplies', 'Request supplies for assigned stores.'),
       ('perm_supply_manage', 'supply.manage', 'Supplies', 'Manage the supply catalog and fulfill orders.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id
FROM "Role" r CROSS JOIN "Permission" p
WHERE p.key IN ('supply.view','supply.order','supply.manage')
AND (r.key IN ('SUPER_ADMIN','FINANCE_MANAGER')
  OR (r.key IN ('STORE_MANAGER','SUPPLY_REQUESTER') AND p.key IN ('supply.view','supply.order')))
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
