import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Vitest global setup.
 *
 * The application code reads configuration from `process.env` at import time
 * (Prisma in particular). Vitest does not load `.env` automatically, so we
 * parse it here — before any test file imports application modules — and force
 * the database connection onto the dedicated test database.
 */
function loadDotEnv() {
  try {
    const content = readFileSync(path.resolve(process.cwd(), ".env"), "utf8");
    for (const line of content.split("\n")) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      let value = match[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[match[1]] === undefined) process.env[match[1]] = value;
    }
  } catch {
    // .env is optional; the individual variables may be provided by CI.
  }
}

loadDotEnv();

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  "postgresql://arslanbasharat@localhost:5432/total_stores_test?schema=public";

// Always point Prisma at the isolated test database, never the dev database.
process.env.DATABASE_URL = testDatabaseUrl;
(process.env as Record<string, string | undefined>).NODE_ENV = "test";
process.env.SESSION_SECRET ??= "test-session-secret-test-session-secret";
process.env.STORAGE_DIR ??= "./storage/test-uploads";
