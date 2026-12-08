import { isUSState, normalizeUSState } from "@/lib/us-states";

export interface StoreAddressInput {
  rawAddress?: string | null;
  name?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
}

export interface ParsedStoreAddress {
  name: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface AddressVerificationResult {
  verified: boolean;
  streetNumber: string | null;
  missingFields: ("addressLine1" | "streetNumber" | "city" | "state" | "postalCode")[];
  issues: string[];
}

const UNIT_PATTERN = /^(?:apt|apartment|ste|suite|unit|bldg|building|fl|floor|rm|room|lot|#)\b/i;
const ZIP_PATTERN = /^\d{5}(?:-\d{4})?$/;
const COUNTRY_SUFFIX = /,?\s*(?:u\.?s\.?a?\.?|united states(?: of america)?)\s*$/i;

function cleanPart(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").replace(/^,+|,+$/g, "").trim();
}

export function extractStreetNumber(addressLine1: string | null | undefined): string | null {
  const line = cleanPart(addressLine1);
  if (!line) return null;
  const match = line.match(/^(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+\S/);
  return match?.[1] ?? null;
}

function stripDuplicateTrailingState(raw: string): string {
  let current = cleanPart(raw).replace(COUNTRY_SUFFIX, "").trim();
  // Remove redundant trailing ", XX" or ", XX," when "... XX, 12345" or "... XX 12345" is already right before it.
  const dupMatch = current.match(/^(.+\b([A-Za-z]{2})[,\s]+\d{5}(?:-\d{4})?)\s*,\s*([A-Za-z]{2})$/);
  if (dupMatch && normalizeUSState(dupMatch[2]) === normalizeUSState(dupMatch[3]) && isUSState(dupMatch[2])) {
    current = dupMatch[1].trim();
  }
  return current;
}

function splitSingleAddressString(rawInput: string): {
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
} {
  const raw = stripDuplicateTrailingState(rawInput);
  if (!raw) {
    return { addressLine1: "", addressLine2: "", city: "", state: "", postalCode: "" };
  }

  // Case 1: Comma-separated segments such as:
  // "1505 W St marys Road, Tucson, AZ, 85745"
  // "1505 W St marys Road, Ste 200, Tucson, AZ 85745"
  // "120 Example Road, Phoenix, Arizona 85001"
  const parts = raw.split(",").map((part) => cleanPart(part)).filter(Boolean);
  if (parts.length >= 2) {
    let working = [...parts];
    let postalCode = "";
    let state = "";
    let city = "";

    const last = working[working.length - 1];
    // Last token is just a ZIP: "..., Tucson, AZ, 85745"
    if (ZIP_PATTERN.test(last)) {
      postalCode = last;
      working.pop();
      if (working.length >= 2) {
        const maybeState = normalizeUSState(working[working.length - 1]);
        if (isUSState(maybeState)) {
          state = maybeState;
          working.pop();
        }
      }
    } else {
      // Last token ends with "<State> <ZIP>" e.g. "Tucson, AZ 85745" or "AZ 85745" or "Arizona 85745"
      const stateZip = last.match(/^(.*?)\s+([A-Za-z]{2}|[A-Za-z][A-Za-z\s]{2,20}),?\s+(\d{5}(?:-\d{4})?)$/);
      if (stateZip && isUSState(stateZip[2])) {
        const prefix = cleanPart(stateZip[1]);
        state = normalizeUSState(stateZip[2]);
        postalCode = stateZip[3];
        working.pop();
        if (prefix) working.push(prefix);
      } else {
        const justStateZip = last.match(/^([A-Za-z]{2}|[A-Za-z][A-Za-z\s]{2,20})\s+(\d{5}(?:-\d{4})?)$/);
        if (justStateZip && isUSState(justStateZip[1])) {
          state = normalizeUSState(justStateZip[1]);
          postalCode = justStateZip[2];
          working.pop();
        } else if (isUSState(last) && working.length >= 3) {
          state = normalizeUSState(last);
          working.pop();
        }
      }
    }

    if ((state || postalCode) && working.length >= 2) {
      city = working.pop() ?? "";
    }

    if (working.length >= 1 && (city || state || postalCode)) {
      let addressLine1 = working[0];
      let addressLine2 = "";
      if (working.length >= 2) {
        const second = working.slice(1).join(", ");
        if (UNIT_PATTERN.test(second) || working.length === 2) {
          addressLine2 = second;
        } else {
          addressLine1 = working.join(", ");
        }
      }
      return { addressLine1, addressLine2, city, state, postalCode };
    }
  }

  // Case 2: No useful commas, e.g. "2516 mares rd sw albuquerque nm 87105" or "120 Example Road Phoenix AZ 85001"
  const tailMatch = raw.match(/^(.+?)\s+([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  if (tailMatch && isUSState(tailMatch[2])) {
    const beforeState = cleanPart(tailMatch[1]);
    const streetCityMatch = beforeState.match(
      /^(\d+\S*\s+.+?\b(?:street|st|road|rd|avenue|ave|boulevard|blvd|drive|dr|lane|ln|court|ct|way|parkway|pkwy|circle|cir|place|pl|terrace|ter|trail|trl|highway|hwy)\b\.?(?:\s+(?:nw|ne|sw|se|n|s|e|w)\b\.?)?)\s+([A-Za-z][A-Za-z.\s]{1,40})$/i,
    );
    const streetLine = streetCityMatch ? cleanPart(streetCityMatch[1]) : beforeState;
    let city = streetCityMatch ? cleanPart(streetCityMatch[2]) : "";
    if (city && UNIT_PATTERN.test(city)) city = "";
    if (/^abq$/i.test(city)) city = "Albuquerque";
    return {
      addressLine1: streetLine,
      addressLine2: "",
      city,
      state: normalizeUSState(tailMatch[2]),
      postalCode: tailMatch[3],
    };
  }

  return { addressLine1: raw, addressLine2: "", city: "", state: "", postalCode: "" };
}

function addressNorm(value: string | null | undefined): string {
  return cleanPart(value).toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function addressMatchKey(value: string | null | undefined): string {
  return cleanPart(value)
    .toLowerCase()
    .replace(/\babq\b/g, "albuquerque")
    .replace(/\b(st|street)\b/g, "street")
    .replace(/\b(rd|road)\b/g, "road")
    .replace(/\b(ave|avenue)\b/g, "avenue")
    .replace(/\b(blvd|boulevard)\b/g, "boulevard")
    .replace(/\b(dr|drive)\b/g, "drive")
    .replace(/\b(ln|lane)\b/g, "lane")
    .replace(/\b(ct|court)\b/g, "court")
    .replace(/\b(hwy|highway)\b/g, "highway")
    .replace(/\b(pkwy|parkway)\b/g, "parkway")
    .replace(/\b(cir|circle)\b/g, "circle")
    .replace(/\b(pl|place)\b/g, "place")
    .replace(/\b(ter|terrace)\b/g, "terrace")
    .replace(/\b(trl|trail)\b/g, "trail")
    .replace(/\b(n|north)\b/g, "north")
    .replace(/\b(s|south)\b/g, "south")
    .replace(/\b(e|east)\b/g, "east")
    .replace(/\b(w|west)\b/g, "west")
    .replace(/[^a-z0-9]/g, "");
}

export interface MatchableStore {
  id: string;
  code: string;
  name: string;
  storeNumber?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
}

export function findMatchingStore<T extends MatchableStore>(stores: T[], rawValue: string | null | undefined): T | undefined {
  const raw = cleanPart(rawValue);
  if (!raw) return undefined;
  const lower = raw.toLowerCase();

  const exactByCodeOrNumber = stores.find(
    (s) => s.code.toLowerCase() === lower || (s.storeNumber && s.storeNumber.toLowerCase() === lower),
  );
  if (exactByCodeOrNumber) return exactByCodeOrNumber;

  const exactByName = stores.filter((s) => s.name.trim().toLowerCase() === lower);
  if (exactByName.length === 1) return exactByName[0];

  const wanted = addressMatchKey(raw);
  if (!wanted) return undefined;

  const parsedInput = parseStoreAddress({ rawAddress: raw });
  const wantedLine1 = addressMatchKey(parsedInput.addressLine1 || raw);
  const inputNumber = extractStreetNumber(parsedInput.addressLine1 || raw);

  const addressMatches = stores.filter((store) => {
    const parts = [store.addressLine1, store.addressLine2, store.city, store.state, store.postalCode].filter(Boolean) as string[];
    const combined = addressMatchKey(parts.join(" "));
    const line1Key = addressMatchKey(store.addressLine1);
    const nameKey = addressMatchKey(store.name);
    if (combined && (combined === wanted || combined.includes(wanted) || wanted.includes(combined))) return true;
    if (line1Key && (line1Key === wantedLine1 || line1Key === wanted || wanted.startsWith(line1Key))) return true;
    if (nameKey && (nameKey === wanted || nameKey === wantedLine1)) return true;
    if (inputNumber && store.addressLine1) {
      const storeNumber = extractStreetNumber(store.addressLine1);
      if (storeNumber && storeNumber.toLowerCase() === inputNumber.toLowerCase()) {
        const inputWords = (parsedInput.addressLine1 || raw).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3);
        const storeWords = store.addressLine1.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3);
        if (inputWords.some((w) => w !== inputNumber.toLowerCase() && storeWords.includes(w))) {
          return (!parsedInput.postalCode || !store.postalCode || parsedInput.postalCode === store.postalCode);
        }
      }
    }
    return false;
  });

  return addressMatches.length === 1 ? addressMatches[0] : undefined;
}

export function parseStoreAddress(input: StoreAddressInput): ParsedStoreAddress {
  const rawName = cleanPart(input.name);
  const rawLine1 = cleanPart(input.rawAddress ?? input.addressLine1);
  const explicitLine2 = cleanPart(input.addressLine2);
  const explicitCity = cleanPart(input.city);
  const explicitStateRaw = cleanPart(input.state);
  const explicitState = explicitStateRaw ? normalizeUSState(explicitStateRaw) : "";
  const explicitPostal = cleanPart(input.postalCode);
  const country = cleanPart(input.country);

  const candidateToSplit = rawLine1 || (rawName && /\d/.test(rawName) ? rawName : "");
  const split = splitSingleAddressString(candidateToSplit);

  const addressLine1 = split.addressLine1 || rawLine1;
  const addressLine2 = explicitLine2 || split.addressLine2;
  const city = explicitCity || split.city;
  const state = (explicitState && isUSState(explicitState) ? explicitState : "") || split.state || explicitState;
  const postalCode = explicitPostal || split.postalCode;

  // If the store name was auto-set to the raw unsplit full address (with or without trailing state),
  // shorten the store display name to the clean street address while preserving distinct custom names.
  let name = rawName;
  if (!name) {
    name = addressLine1;
  } else if (addressLine1) {
    const cleanedCandidateName = stripDuplicateTrailingState(name);
    const fullWithCityStateZip = [addressLine1, addressLine2, city, state, postalCode].filter(Boolean).join(" ");
    const normName = addressNorm(cleanedCandidateName);
    const normLine1 = addressNorm(rawLine1);
    const normFull = addressNorm(fullWithCityStateZip);
    if (normName === normLine1 || (normFull && normName === normFull)) {
      name = addressLine1;
    }
  }

  return {
    name,
    addressLine1,
    addressLine2,
    city,
    state,
    postalCode,
    country,
  };
}

export function verifyStoreAddressFields(fields: {
  addressLine1?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
}): AddressVerificationResult {
  const addressLine1 = cleanPart(fields.addressLine1);
  const city = cleanPart(fields.city);
  const state = cleanPart(fields.state);
  const postalCode = cleanPart(fields.postalCode);
  const streetNumber = extractStreetNumber(addressLine1);

  const missingFields: AddressVerificationResult["missingFields"] = [];
  const issues: string[] = [];

  if (!addressLine1) {
    missingFields.push("addressLine1");
    issues.push("street address");
  } else if (!streetNumber) {
    missingFields.push("streetNumber");
    issues.push("street number");
  }

  if (!city) {
    missingFields.push("city");
    issues.push("city");
  }

  if (!state || !isUSState(normalizeUSState(state))) {
    missingFields.push("state");
    issues.push("state");
  }

  if (!postalCode || !ZIP_PATTERN.test(postalCode)) {
    missingFields.push("postalCode");
    issues.push("postal code");
  }

  return {
    verified: issues.length === 0,
    streetNumber,
    missingFields,
    issues,
  };
}

export function formatStoreAddress(store: {
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
}): string {
  const parsed = parseStoreAddress({
    addressLine1: store.addressLine1,
    addressLine2: store.addressLine2,
    city: store.city,
    state: store.state,
    postalCode: store.postalCode,
  });
  const stateZip = [parsed.state, parsed.postalCode].filter(Boolean).join(" ");
  return [parsed.addressLine1, parsed.addressLine2, parsed.city, stateZip].filter(Boolean).join(", ");
}

export function formatStoreAddressLabel(store: {
  name: string;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
}): string {
  const parsed = parseStoreAddress(store);
  const address = formatStoreAddress(parsed);
  if (!address) return parsed.name || store.name;
  const normName = addressNorm(parsed.name || store.name);
  const normLine1 = addressNorm(parsed.addressLine1);
  const normAddr = addressNorm(address);
  if (!normName || normName === normLine1 || normAddr.includes(normName)) {
    return address;
  }
  return `${address} · ${parsed.name || store.name}`;
}
