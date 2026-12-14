ALTER TABLE "SalaryImport" ADD COLUMN "periodIndex" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SalaryImportRow" ADD COLUMN "periodIndex" INTEGER;
ALTER TABLE "SalaryRecord" ADD COLUMN "periodIndex" INTEGER NOT NULL DEFAULT 0;

DROP INDEX "SalaryRecord_employeeId_storeId_periodYear_periodMonth_key";
CREATE UNIQUE INDEX "SalaryRecord_employeeId_storeId_periodYear_periodMonth_periodIndex_key"
ON "SalaryRecord"("employeeId", "storeId", "periodYear", "periodMonth", "periodIndex");

DROP INDEX "SalaryRecord_periodYear_periodMonth_idx";
CREATE INDEX "SalaryRecord_periodYear_periodMonth_periodIndex_idx"
ON "SalaryRecord"("periodYear", "periodMonth", "periodIndex");

DROP INDEX "SalaryRecord_storeId_periodYear_periodMonth_idx";
CREATE INDEX "SalaryRecord_storeId_periodYear_periodMonth_periodIndex_idx"
ON "SalaryRecord"("storeId", "periodYear", "periodMonth", "periodIndex");
