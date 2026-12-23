import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const eventName = process.env.GITHUB_EVENT_NAME;
const eventPath = process.env.GITHUB_EVENT_PATH;

if (!eventName || !eventPath) {
  throw new Error("Run this check inside GitHub Actions.");
}

const event = JSON.parse(readFileSync(eventPath, "utf8"));
const failures = [];
const properCapitalization = new Set([
  "AI",
  "API",
  "America",
  "Chicago",
  "CodeQL",
  "CSV",
  "Docker",
  "Drop",
  "ESLint",
  "Git",
  "GitHub",
  "Linux",
  "Nearby",
  "Next.js",
  "Node.js",
  "OpenAI",
  "PDF",
  "PostgreSQL",
  "Postgres",
  "Prisma",
  "React",
  "SQLite",
  "Total",
  "TypeScript",
  "USD",
  "Wireless",
  "XLSX",
]);

function checkSubject(subject, source) {
  const firstLine = subject.split(/\r?\n/u, 1)[0].trim();
  const wordCount = firstLine.split(/\s+/u).filter(Boolean).length;
  const characterCount = [...firstLine].length;

  if (wordCount < 5 || wordCount > 10) {
    failures.push(`${source}: use 5–10 words (found ${wordCount}).`);
  }

  if (characterCount >= 60) {
    failures.push(`${source}: keep it under 60 characters (found ${characterCount}).`);
  }

  if (!/^\p{Lu}/u.test(firstLine)) {
    failures.push(`${source}: start with an uppercase letter (sentence case).`);
  }

  const capitalizedWords = (firstLine.match(/[\p{L}][\p{L}\p{M}.'’-]*/gu) || []).slice(1);
  const unexpectedCapitalization = capitalizedWords.filter(
    (word) => /^\p{Lu}\p{Ll}/u.test(word) && !properCapitalization.has(word),
  );
  if (unexpectedCapitalization.length > 0) {
    failures.push(`${source}: use sentence case; capitalize proper names only.`);
  }

  if (/^(?:feat|fix|chore|docs|refactor|test|ci|build|perf|style|revert)(?:\([^)]*\))?:/iu.test(firstLine)) {
    failures.push(`${source}: remove the conventional-commit prefix.`);
  }

  if (/\.$/u.test(firstLine)) {
    failures.push(`${source}: omit the trailing period.`);
  }
}

if (eventName === "pull_request") {
  const pullRequest = event.pull_request;
  checkSubject(pullRequest.title, "Pull request title");

  if (pullRequest.user?.login === "dependabot[bot]") {
    console.log("Skipping Dependabot-generated commit subjects; the squash subject is checked on push.");
  } else {
    const baseSha = pullRequest.base.sha;
    const headSha = pullRequest.head.sha;
    const commits = execFileSync(
      "git",
      ["log", "--format=%H%x09%s", `${baseSha}..${headSha}`],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .filter(Boolean);

    const pullRequestCommits = commits.map((commit) => commit.slice(commit.indexOf("\t") + 1));

    if (pullRequestCommits.length === 0) {
      failures.push("No pull request commits were found to check.");
    }

    pullRequestCommits.forEach((subject, index) => {
      checkSubject(subject, `Commit ${index + 1}`);
    });
  }
} else if (eventName === "push") {
  const subject = event.head_commit?.message;
  if (subject) checkSubject(subject, "Pushed commit");
} else {
  console.log(`Skipping commit-subject check for ${eventName}.`);
}

if (failures.length > 0) {
  console.error("Commit subjects must be clean, specific headlines. Check AGENTS.md for the style guide.");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else if (eventName === "pull_request" || eventName === "push") {
  console.log("Commit subject format passed.");
}
