import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const expectedCommit = process.argv[2];
if (!expectedCommit || !/^[a-f0-9]{40}$/.test(expectedCommit)) {
  throw new Error("Pass the full commit SHA that this run checks.");
}

const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const tag = `v${version}`;
execFileSync("git", ["fetch", "--tags", "origin"], { stdio: "inherit" });

const exists = spawnSync("git", ["rev-parse", "--verify", `refs/tags/${tag}`], {
  stdio: "ignore",
});
if (exists.status === 0) {
  const taggedCommit = execFileSync("git", ["rev-list", "-n", "1", tag], {
    encoding: "utf8",
  }).trim();
  if (taggedCommit !== expectedCommit) {
    throw new Error(
      `Release version ${version} is already tagged on another commit. Bump the app version before deploying again.`,
    );
  }
  console.log(`${tag} already names this exact commit; reruns are safe.`);
} else {
  console.log(`${tag} is available for the commit after deployment succeeds.`);
}
