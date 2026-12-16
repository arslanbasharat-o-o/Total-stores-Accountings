import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [base, head] = process.argv.slice(2);
if (!base || !head) {
  throw new Error("Usage: node scripts/check-migration-safety.mjs <base> <head>");
}

const changed = execFileSync(
  "git",
  ["diff", "--name-status", `${base}...${head}`, "--", "prisma/migrations"],
  { encoding: "utf8" },
)
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => line.split("\t"));

const unsafeSql = [
  /\bDROP\s+(?:TABLE|COLUMN|SCHEMA|TYPE|INDEX|CONSTRAINT)\b/i,
  /\bTRUNCATE\b/i,
  /\bDELETE\s+FROM\b/i,
  /(?:^|;)\s*UPDATE\s+(?:"[^"]+"|[A-Za-z_][\w.]*)\s+SET\b/im,
  /\bRENAME\s+(?:COLUMN|TO)\b/i,
  /\bALTER\s+(?:TABLE|COLUMN)[\s\S]{0,250}\b(?:TYPE|SET\s+NOT\s+NULL|DROP\s+DEFAULT)\b/i,
];

const approvedOperations = new Map([
  [
    "prisma/migrations/20261216190000_cash_reports/migration.sql",
    [`UPDATE "EmployeeProfileLink"
SET "persistent" = true
WHERE "usedAt" IS NULL AND "expiresAt" > CURRENT_TIMESTAMP;`],
  ],
  [
    "prisma/migrations/20261214130000_employee_secure_onboarding/migration.sql",
    [
      `UPDATE "Employee"
SET
  "firstName" = split_part(trim("name"), ' ', 1),
  "lastName" = COALESCE(NULLIF(trim(substr(trim("name"), length(split_part(trim("name"), ' ', 1)) + 2)), ''), '');`,
    ],
  ],
  [
    "prisma/migrations/20261214140000_salary_twice_monthly/migration.sql",
    [
      `DROP INDEX "SalaryRecord_employeeId_storeId_periodYear_periodMonth_key";
CREATE UNIQUE INDEX "SalaryRecord_employeeId_storeId_periodYear_periodMonth_periodIndex_key"
ON "SalaryRecord"("employeeId", "storeId", "periodYear", "periodMonth", "periodIndex");`,
      `DROP INDEX "SalaryRecord_periodYear_periodMonth_idx";
CREATE INDEX "SalaryRecord_periodYear_periodMonth_periodIndex_idx"
ON "SalaryRecord"("periodYear", "periodMonth", "periodIndex");`,
      `DROP INDEX "SalaryRecord_storeId_periodYear_periodMonth_idx";
CREATE INDEX "SalaryRecord_storeId_periodYear_periodMonth_periodIndex_idx"
ON "SalaryRecord"("storeId", "periodYear", "periodMonth", "periodIndex");`,
    ],
  ],
]);

function stripApprovedOperations(path, sql) {
  let remaining = sql;
  for (const statement of approvedOperations.get(path) ?? []) {
    const firstIndex = remaining.indexOf(statement);
    if (firstIndex < 0 || remaining.indexOf(statement, firstIndex + statement.length) >= 0) {
      throw new Error(`Expected reviewed migration operation is missing or repeated in ${path}.`);
    }
    remaining = `${remaining.slice(0, firstIndex)}${remaining.slice(firstIndex + statement.length)}`;
  }
  return remaining;
}

let added = 0;
for (const [status, ...paths] of changed) {
  const path = paths.at(-1);
  if (!path?.endsWith(".sql")) continue;
  if (status !== "A") {
    throw new Error(
      `Refusing to deploy changed historical migration ${path}; add a new migration instead.`,
    );
  }

  added += 1;
  const sql = stripApprovedOperations(path, readFileSync(path, "utf8"));
  if (unsafeSql.some((pattern) => pattern.test(sql))) {
    throw new Error(
      `Migration ${path} contains a destructive or data-rewriting operation. ` +
        "Review it with a preservation plan before production deployment.",
    );
  }
}

console.log(
  added === 0
    ? "No new production migrations to review."
    : `${added} additive migration file(s) passed the safety scan.`,
);
