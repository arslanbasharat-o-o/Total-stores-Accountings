UPDATE "Company"
SET "timezone" = 'America/Chicago'
WHERE "timezone" = 'America/New_York';

ALTER TABLE "Company"
  ALTER COLUMN "timezone" SET DEFAULT 'America/Chicago',
  DROP COLUMN "name",
  DROP COLUMN "brandName",
  DROP COLUMN "legalName";
