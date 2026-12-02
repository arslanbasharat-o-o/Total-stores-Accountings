import { readFileSync } from "node:fs";

const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
const packageLock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const rootLockVersion = packageLock.packages?.[""]?.version;

if (packageJson.version !== packageLock.version || packageJson.version !== rootLockVersion) {
  console.error(
    `Version mismatch: package.json=${packageJson.version}, package-lock.json=${packageLock.version}, lock root=${rootLockVersion}.`,
  );
  process.exitCode = 1;
} else {
  console.log(`Application version ${packageJson.version} matches package-lock.json.`);
}
