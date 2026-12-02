import { readFileSync } from "node:fs";

const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const changelog = readFileSync("CHANGELOG.md", "utf8");
const tag = process.env.RELEASE_TAG;
const parts = version.split(".");
const isInteger = (value) =>
  value.length > 0 && [...value].every((character) => character >= "0" && character <= "9");
const isSemver =
  parts.length === 3 &&
  parts.every((part) => isInteger(part) && (part === "0" || part[0] !== "0"));

if (!tag) {
  throw new Error("RELEASE_TAG is required.");
}

if (!isSemver) {
  throw new Error(`package.json version ${version} must use MAJOR.MINOR.PATCH.`);
}

if (tag !== `v${version}`) {
  throw new Error(`Release tag ${tag} does not match package version ${version}.`);
}

const headingPrefix = `## [${version}] - `;
const releaseHeading = changelog.split(/\r?\n/u).find((line) => line.startsWith(headingPrefix));
const releaseDate = releaseHeading?.slice(headingPrefix.length);

if (
  !releaseDate ||
  releaseDate.length !== 10 ||
  releaseDate[4] !== "-" ||
  releaseDate[7] !== "-"
) {
  throw new Error(`CHANGELOG.md needs a dated heading for ${version}.`);
}

const [yearText, monthText, dayText] = [
  releaseDate.slice(0, 4),
  releaseDate.slice(5, 7),
  releaseDate.slice(8, 10),
];

if (![yearText, monthText, dayText].every(isInteger)) {
  throw new Error(`CHANGELOG.md has an invalid release date: ${releaseDate}.`);
}

const [year, month, day] = [yearText, monthText, dayText].map(Number);
const parsedDate = new Date(Date.UTC(year, month - 1, day));

if (
  parsedDate.getUTCFullYear() !== year ||
  parsedDate.getUTCMonth() !== month - 1 ||
  parsedDate.getUTCDate() !== day
) {
  throw new Error(`CHANGELOG.md has an invalid release date: ${releaseDate}.`);
}

console.log(`Release ${tag} matches package version and changelog.`);
