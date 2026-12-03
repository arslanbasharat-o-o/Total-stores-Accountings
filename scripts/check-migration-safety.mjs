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
  const sql = readFileSync(path, "utf8");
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
