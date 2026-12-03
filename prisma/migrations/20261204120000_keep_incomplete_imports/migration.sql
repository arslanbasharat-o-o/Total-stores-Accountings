CREATE TABLE "ImportDraft" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "encrypted" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ImportDraft_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ImportDraft_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ImportDraft_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ImportDraft_ownerId_companyId_kind_fileHash_key" ON "ImportDraft"("ownerId", "companyId", "kind", "fileHash");
CREATE INDEX "ImportDraft_ownerId_companyId_kind_createdAt_idx" ON "ImportDraft"("ownerId", "companyId", "kind", "createdAt");
