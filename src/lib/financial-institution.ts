const PARTICLES = new Set(["and", "of", "the", "for", "at", "by"]);
const STANDARD_FORMS: Record<string, string> = {
  "bb&t": "BB&T",
  bmo: "BMO",
  citi: "Citi",
  cibc: "CIBC",
  dba: "DBA",
  fdic: "FDIC",
  fsb: "FSB",
  hsbc: "HSBC",
  inc: "Inc",
  jpmorgan: "JPMorgan",
  llc: "LLC",
  llp: "LLP",
  na: "NA",
  "n.a": "N.A",
  "n.a.": "N.A.",
  pnc: "PNC",
  pllc: "PLLC",
  td: "TD",
  us: "US",
  "u.s": "U.S",
  "u.s.": "U.S.",
};

function titleCase(value: string): string {
  return value
    .toLocaleLowerCase("en-US")
    .replace(/(^|[-'’])([a-z])/g, (_match, separator: string, letter: string) => separator + letter.toLocaleUpperCase("en-US"));
}

function normalizeToken(token: string, index: number): string {
  const match = token.match(/^([^a-z0-9]*)([a-z0-9][a-z0-9.'&/-]*)([^a-z0-9]*)$/i);
  if (!match) return token;
  const [, prefix, core, suffix] = match;
  const lower = core.toLocaleLowerCase("en-US");
  if (index > 0 && PARTICLES.has(lower)) return `${prefix}${lower}${suffix}`;
  return `${prefix}${STANDARD_FORMS[lower] ?? titleCase(core)}${suffix}`;
}

/** Normalize casing and spacing without guessing or changing the institution's wording. */
export function normalizeFinancialInstitutionName(value: string): string {
  return value.trim().split(/\s+/).filter(Boolean).map(normalizeToken).join(" ");
}
