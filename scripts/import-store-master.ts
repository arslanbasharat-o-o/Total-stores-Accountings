/**
 * Merge the store master workbook (e.g. "Stores_Master (1).xlsx") into the
 * application database as clean store records.
 *
 * The workbook is the source of truth. Every sheet is read (consolidated
 * "Master"/"Master-Rent" tab plus the regional tabs), merged per store, and
 * applied on top of existing records: known values are corrected, missing
 * values are filled, and records that do not exist yet are created. Nothing is
 * deleted.
 *
 * Writes go through the same services the app uses, so private details stay
 * encrypted and audit entries are recorded.
 *
 * Usage:
 *   SETTINGS_ENCRYPTION_KEY=... DATABASE_URL=... \
 *     npx tsx scripts/import-store-master.ts "/path/Stores_Master (1).xlsx" [--apply]
 *
 * Without --apply the script only prints the merge plan (dry run).
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/db";
import { ROLE_KEYS } from "@/lib/constants";
import { addressMatchKey, extractStreetNumber, findMatchingStore, parseStoreAddress } from "@/lib/address";
import { normalizeUSState } from "@/lib/us-states";
import type { AuthUser } from "@/lib/auth/access";
import { getStoreBusinessDetails, type StoreBusinessDetails } from "@/server/services/store-business-profile";
import { updateStore } from "@/server/services/masterData";

function cellText(cell: ExcelJS.Cell | undefined): string {
  if (!cell) return "";
  let value: unknown = cell.value;
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    const asRecord = value as Record<string, unknown>;
    if ("richText" in asRecord && Array.isArray(asRecord.richText)) {
      value = (asRecord.richText as { text?: string }[]).map((part) => part.text ?? "").join("");
    } else if ("text" in asRecord && typeof asRecord.text === "string") {
      value = asRecord.text;
    } else if ("result" in asRecord) {
      value = asRecord.result;
    } else if (value instanceof Date) {
      value = value.toISOString().slice(0, 10);
    } else {
      value = "";
    }
  }
  return String(value ?? "").trim().replace(/\s+/g, " ").trim();
}

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim());
const stripHash = (value: string) => value.replace(/^\s*#\s*/, "").trim();
const digitsOrText = (value: string) => stripHash(value);

interface PartialStore {
  address: string;
  state: string;
  name: string;
  storeNumber: string;
  phone: string;
  details: Record<string, string>;
  memo: string;
}

const DETAIL_KEYS = [
  "taxId", "paymentProvider", "paymentProviderAccount", "operatingBankName", "operatingBankAccount",
  "operatingBankRouting", "landlordContact", "landlordInfo", "landlordPayee", "landlordBankName",
  "landlordBankAccount", "landlordBankRouting", "securityProvider", "securityAccount",
  "electricityProvider", "electricityAccount", "electricityLogin",
  "internetProvider", "internetAccount", "internetUsername", "internetPassword",
  "spectrumAccount", "spectrumPassword", "gasAccount", "b2bAccountId", "progressiveAccount",
  "networkIp", "networkDns", "networkNetmask", "networkGateway", "intercomPin", "notes",
] as const;

type DetailKey = (typeof DETAIL_KEYS)[number];

function emptyDetails(): Record<string, string> {
  return Object.fromEntries(DETAIL_KEYS.map((key) => [key, ""]));
}

/** Normalize a rent cell into a plain decimal string, or "" when not a usable amount. */
function normalizeRent(raw: string): { rent: string; note: string } {
  const value = raw.trim();
  if (!value) return { rent: "", note: "" };
  const cleaned = value.replace(/[$,\s]/g, "");
  if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
    const amount = Number(cleaned);
    if (!Number.isFinite(amount) || amount <= 0) return { rent: "", note: "" };
    return { rent: cleaned, note: "" };
  }
  return { rent: "", note: value };
}

function setIf(details: Record<string, string>, key: DetailKey, value: string | undefined | null) {
  const clean = text(value);
  if (!clean) return;
  details[key] = clean;
}

/**
 * Turn a raw contact cell into readable text:
 *   `Bennett, Avary" <Avary.Bennett@colliers.com>`  →  `Avary Bennett (Avary.Bennett@colliers.com)`
 *   `Alyssa <a@x.com> Heather <b@x.com`            →  `Alyssa (a@x.com); Heather (b@x.com)`
 */
function normalizeContact(raw: string): string {
  let value = text(raw).replace(/[\u201c\u201d\u2018\u2019"]/g, "").replace(/\s+/g, " ").trim();
  if (!value) return "";
  value = value.replace(/<\s*([^<>\s()]+@[^<>\s()]+)\s*>?/g, "($1)");
  value = value.replace(/(^|[\s,;])([^<>\s(),;]+@[^<>\s(),;]+)/g, (_match, prefix: string, email: string) => `${prefix}(${email})`);
  value = value.replace(/\s*-\s*(?=\()/g, " ");
  value = value.replace(/\)\s+(?=[A-Z])/g, "); ");
  value = value
    .split(";")
    .map((segment) => {
      const part = segment.trim();
      const swapped = part.match(/^([A-Za-z][A-Za-z'.-]*(?:\s+[A-Za-z][A-Za-z'.-]*)?),\s*([A-Za-z][A-Za-z'.-]*)(.*)$/);
      return swapped ? `${swapped[2]} ${swapped[1]}${swapped[3]}` : part;
    })
    .join("; ");
  return value.replace(/\s+/g, " ").replace(/\s*;\s*/g, "; ").trim();
}

function readSheetRows(workbook: ExcelJS.Workbook, names: string[]): ExcelJS.Worksheet | undefined {
  for (const name of names) {
    const sheet = workbook.getWorksheet(name);
    if (sheet) return sheet;
  }
  return undefined;
}

/** When a row has no landlord/company but the contact email names a known property manager, use that. */
const CONTACT_COMPANY_BY_DOMAIN: Record<string, string> = {
  "colliers.com": "Colliers",
  "mas-res.com": "MAS Residential",
  "thepmacorp.com": "The PMA Corp",
  "lbm-re.com": "LBM Real Estate",
  "brentwooddev.com": "Brentwood Development",
  "larsenbaker.com": "Larsen Baker",
  "professionalgamingllc.com": "Professional Gaming LLC",
  "faststopla.com": "Fast Stop",
};

function companyFromContact(contact: string): string {
  const match = contact.match(/@([a-z0-9.-]+\.[a-z]{2,})/i);
  if (!match) return "";
  const domain = match[1].toLowerCase();
  if (CONTACT_COMPANY_BY_DOMAIN[domain]) return CONTACT_COMPANY_BY_DOMAIN[domain];
  const base = domain.split(".")[0].replace(/[-_]+/g, " ").trim();
  if (!base || ["gmail", "yahoo", "hotmail", "outlook", "icloud", "aol"].includes(base)) return "";
  return base.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

// ---------------------------------------------------------------------------
// Sheet parsers. Column indexes are 1-based to match the workbook.
// ---------------------------------------------------------------------------

function parseMasterRow(row: ExcelJS.Row, state: string): PartialStore | null {
  const address = cellText(row.getCell(2));
  if (!address) return null;
  const details = emptyDetails();
  const memo = cellText(row.getCell(17));
  const operationRent = normalizeRent(cellText(row.getCell(11)));
  setIf(details, "operatingBankAccount", digitsOrText(cellText(row.getCell(3))));
  setIf(details, "operatingBankRouting", digitsOrText(cellText(row.getCell(4))));
  setIf(details, "taxId", cellText(row.getCell(5)));
  setIf(details, "landlordPayee", cellText(row.getCell(6)));
  setIf(details, "landlordContact", normalizeContact(cellText(row.getCell(7))));
  setIf(details, "landlordBankAccount", digitsOrText(cellText(row.getCell(8))));
  setIf(details, "landlordBankRouting", digitsOrText(cellText(row.getCell(9))));
  setIf(details, "landlordBankName", cellText(row.getCell(10)));
  setIf(details, "paymentProviderAccount", cellText(row.getCell(13)));
  if (cellText(row.getCell(13))) setIf(details, "paymentProvider", "VidaPay");
  setIf(details, "electricityAccount", cellText(row.getCell(15)));
  setIf(details, "internetAccount", cellText(row.getCell(16)));
  if (operationRent.rent) details.rentAmount = operationRent.rent;
  if (operationRent.note) details.notes = operationRent.note;
  return {
    address,
    state,
    name: "",
    storeNumber: cellText(row.getCell(14)),
    phone: cellText(row.getCell(12)),
    details,
    memo,
  };
}

function parseArizonaRow(row: ExcelJS.Row): PartialStore | null {
  const address = cellText(row.getCell(1));
  if (!address) return null;
  const details = emptyDetails();
  setIf(details, "operatingBankAccount", digitsOrText(cellText(row.getCell(2))));
  setIf(details, "operatingBankRouting", digitsOrText(cellText(row.getCell(3))));
  setIf(details, "taxId", cellText(row.getCell(5)));
  setIf(details, "landlordPayee", cellText(row.getCell(6)));
  setIf(details, "landlordContact", normalizeContact(cellText(row.getCell(7))));
  setIf(details, "landlordBankAccount", digitsOrText(cellText(row.getCell(8))));
  setIf(details, "landlordBankRouting", digitsOrText(cellText(row.getCell(9))));
  setIf(details, "landlordBankName", cellText(row.getCell(10)));
  const rent = normalizeRent(cellText(row.getCell(11)));
  const electric = cellText(row.getCell(4));
  if (/^\d{6,}$/.test(electric.replace(/\s/g, ""))) setIf(details, "electricityAccount", electric);
  else if (electric) setIf(details, "electricityLogin", electric);
  setIf(details, "paymentProviderAccount", cellText(row.getCell(13)));
  if (cellText(row.getCell(13))) setIf(details, "paymentProvider", "VidaPay");
  setIf(details, "networkIp", cellText(row.getCell(14)));
  setIf(details, "networkDns", cellText(row.getCell(15)));
  setIf(details, "networkNetmask", cellText(row.getCell(16)));
  setIf(details, "networkGateway", cellText(row.getCell(17)));
  setIf(details, "b2bAccountId", cellText(row.getCell(20)));
  setIf(details, "progressiveAccount", cellText(row.getCell(21)));
  if (cellText(row.getCell(22))) { setIf(details, "securityProvider", "ADT"); setIf(details, "securityAccount", cellText(row.getCell(22))); }
  const cox = cellText(row.getCell(23));
  if (cox) { setIf(details, "internetProvider", "COX"); setIf(details, "internetAccount", cox); }
  setIf(details, "internetUsername", cellText(row.getCell(24)));
  setIf(details, "internetPassword", cellText(row.getCell(25)));
  if (rent.rent) details.rentAmount = rent.rent;
  return { address, state: "AZ", name: "", storeNumber: cellText(row.getCell(18)), phone: cellText(row.getCell(12)), details, memo: "" };
}

function parseLouisianaRow(row: ExcelJS.Row): PartialStore | null {
  const address = cellText(row.getCell(1));
  if (!address) return null;
  const details = emptyDetails();
  setIf(details, "paymentProviderAccount", cellText(row.getCell(2)));
  if (cellText(row.getCell(2))) setIf(details, "paymentProvider", "VidaPay");
  setIf(details, "taxId", cellText(row.getCell(3)));
  setIf(details, "operatingBankAccount", digitsOrText(cellText(row.getCell(4))));
  setIf(details, "operatingBankRouting", digitsOrText(cellText(row.getCell(5))));
  setIf(details, "landlordPayee", cellText(row.getCell(6)));
  setIf(details, "landlordBankName", cellText(row.getCell(7)));
  setIf(details, "landlordBankAccount", digitsOrText(cellText(row.getCell(8))));
  setIf(details, "landlordBankRouting", digitsOrText(cellText(row.getCell(9))));
  setIf(details, "landlordContact", normalizeContact(cellText(row.getCell(10))));
  const rent = normalizeRent(cellText(row.getCell(11)));
  const link = cellText(row.getCell(12));
  if (/lus\.org/i.test(link)) setIf(details, "electricityProvider", "LUS");
  else if (link) setIf(details, "electricityProvider", "Entergy");
  setIf(details, "electricityLogin", cellText(row.getCell(13)));
  setIf(details, "electricityAccount", cellText(row.getCell(14)));
  setIf(details, "internetProvider", cellText(row.getCell(15)));
  setIf(details, "internetAccount", cellText(row.getCell(16)));
  if (rent.rent) details.rentAmount = rent.rent;
  return { address, state: "LA", name: "", storeNumber: cellText(row.getCell(17)), phone: "", details, memo: "" };
}

const COMPANY_LIKE = /\b(llc|inc|ltd|corp|holdings|group|properties|investments|partners|trust|realty|company)\b/i;

function parseAlabamaRow(row: ExcelJS.Row): PartialStore | null {
  const address = cellText(row.getCell(1));
  if (!address) return null;
  const details = emptyDetails();
  setIf(details, "paymentProviderAccount", cellText(row.getCell(2)));
  setIf(details, "taxId", cellText(row.getCell(3)));
  setIf(details, "operatingBankAccount", digitsOrText(cellText(row.getCell(4))));
  setIf(details, "operatingBankRouting", digitsOrText(cellText(row.getCell(5))));
  const contact = cellText(row.getCell(6));
  const info = cellText(row.getCell(7));
  setIf(details, "landlordContact", normalizeContact(contact));
  if (info) {
    setIf(details, "landlordInfo", info);
    if (!contact || COMPANY_LIKE.test(info)) setIf(details, "landlordPayee", COMPANY_LIKE.test(info) ? info : "");
  }
  setIf(details, "landlordBankName", cellText(row.getCell(8)));
  setIf(details, "landlordBankAccount", digitsOrText(cellText(row.getCell(9))));
  setIf(details, "landlordBankRouting", digitsOrText(cellText(row.getCell(10))));
  const rent = normalizeRent(cellText(row.getCell(11)));
  if (cellText(row.getCell(12))) { setIf(details, "securityProvider", "ADT"); setIf(details, "securityAccount", cellText(row.getCell(12))); }
  setIf(details, "spectrumAccount", cellText(row.getCell(13)));
  setIf(details, "spectrumPassword", cellText(row.getCell(14)));
  setIf(details, "intercomPin", cellText(row.getCell(15)));
  if (rent.rent) details.rentAmount = rent.rent;
  return { address, state: "AL", name: "", storeNumber: "", phone: "", details, memo: "" };
}

function parseNewMexicoRow(row: ExcelJS.Row): PartialStore | null {
  const address = cellText(row.getCell(1));
  if (!address) return null;
  const details = emptyDetails();
  setIf(details, "taxId", cellText(row.getCell(2)));
  setIf(details, "landlordPayee", cellText(row.getCell(3)));
  setIf(details, "operatingBankAccount", digitsOrText(cellText(row.getCell(4))));
  setIf(details, "operatingBankRouting", digitsOrText(cellText(row.getCell(5))));
  setIf(details, "landlordBankAccount", digitsOrText(cellText(row.getCell(6))));
  setIf(details, "landlordBankRouting", digitsOrText(cellText(row.getCell(7))));
  setIf(details, "landlordBankName", cellText(row.getCell(8)));
  const rent = normalizeRent(cellText(row.getCell(9)));
  setIf(details, "paymentProviderAccount", cellText(row.getCell(11)));
  if (cellText(row.getCell(11))) setIf(details, "paymentProvider", "VidaPay");
  setIf(details, "electricityLogin", cellText(row.getCell(12)));
  setIf(details, "networkIp", cellText(row.getCell(13)));
  setIf(details, "networkDns", cellText(row.getCell(14)));
  setIf(details, "networkNetmask", cellText(row.getCell(15)));
  setIf(details, "networkGateway", cellText(row.getCell(16)));
  setIf(details, "b2bAccountId", cellText(row.getCell(19)));
  if (cellText(row.getCell(20))) { setIf(details, "securityProvider", "ADT"); setIf(details, "securityAccount", cellText(row.getCell(20))); }
  if (cellText(row.getCell(21))) setIf(details, "internetProvider", cellText(row.getCell(21)));
  const pnm = cellText(row.getCell(22));
  if (pnm && /\d/.test(pnm)) { setIf(details, "electricityProvider", "PNM"); setIf(details, "electricityAccount", pnm); }
  setIf(details, "gasAccount", cellText(row.getCell(23)));
  if (rent.rent) details.rentAmount = rent.rent;
  return { address, state: "NM", name: "", storeNumber: cellText(row.getCell(17)), phone: cellText(row.getCell(10)), details, memo: "" };
}

// Addresses the deterministic parser cannot split cleanly on its own.
const ADDRESS_FIXES: Record<string, { addressLine1: string; addressLine2: string; city: string }> = {
  [addressMatchKey("4016 N 1st Ave,140 Tucson, AZ, 85719")]: { addressLine1: "4016 N 1st Ave", addressLine2: "140", city: "Tucson" },
  [addressMatchKey("5550 S 12th Ave Suite 116, Tucson,  AZ, 85706")]: { addressLine1: "5550 S 12th Ave", addressLine2: "Suite 116", city: "Tucson" },
  [addressMatchKey("5480 East Speedway Blvd,101C Tuscon, AZ, 85712")]: { addressLine1: "5480 East Speedway Blvd", addressLine2: "101C", city: "Tucson" },
  [addressMatchKey("3040 PELHAM PKY,AL 35124")]: { addressLine1: "3040 Pelham Pkwy", addressLine2: "", city: "Pelham" },
  [addressMatchKey("9168 PARKWAY E BIRMINGHAM AL 35206")]: { addressLine1: "9168 Parkway E", addressLine2: "", city: "Birmingham" },
  [addressMatchKey("470 1ST ST SW ALABSTER AL 35007")]: { addressLine1: "470 1st St SW", addressLine2: "", city: "Alabaster" },
  [addressMatchKey("38 GREEN SPRINGS HWY, HOMEWOOD AL 35209")]: { addressLine1: "38 Green Springs Hwy", addressLine2: "", city: "Homewood" },
  [addressMatchKey("2003 Southern Blvd SE, Suite 110, Rio Rancho NM 87124")]: { addressLine1: "2003 Southern Blvd SE", addressLine2: "Suite 110", city: "Rio Rancho" },
  [addressMatchKey("2018 E Irrvington Road, Tucson,  AZ 85714")]: { addressLine1: "2018 E Irvington Road", addressLine2: "", city: "Tucson" },
};

const FIELD_LABELS: Record<string, string> = {
  taxId: "EIN", paymentProvider: "Payment provider", paymentProviderAccount: "Provider account ID",
  operatingBankName: "Store bank name", operatingBankAccount: "Store bank account", operatingBankRouting: "Store bank routing",
  landlordContact: "Landlord contact", landlordInfo: "Landlord info", landlordPayee: "Landlord / company",
  landlordBankName: "Landlord bank", landlordBankAccount: "Landlord bank account", landlordBankRouting: "Landlord routing",
  securityProvider: "Security provider", securityAccount: "Security account",
  electricityProvider: "Electricity provider", electricityAccount: "Electricity account", electricityLogin: "Electricity login",
  internetProvider: "Internet provider", internetAccount: "Internet account", internetUsername: "Internet username",
  internetPassword: "Internet password", spectrumAccount: "Spectrum account", spectrumPassword: "Spectrum password",
  gasAccount: "Gas account", b2bAccountId: "B2B account access ID", progressiveAccount: "Progressive account",
  networkIp: "IP address", networkDns: "DNS", networkNetmask: "Netmask", networkGateway: "Gateway",
  intercomPin: "Intercom PIN", notes: "Private notes", rentAmount: "Monthly rent",
};

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) throw new Error("Pass the workbook path, e.g. scripts/import-store-master.ts \"/path/Stores_Master (1).xlsx\" [--apply]");

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);

  const sheets: { name: string; state: string; precedence: number; parse: (row: ExcelJS.Row) => PartialStore | null }[] = [
    { name: "Master-Rent", state: "", precedence: 0, parse: (row) => parseMasterRow(row, cellText(row.getCell(1))) },
    { name: "Master", state: "", precedence: 0, parse: (row) => parseMasterRow(row, cellText(row.getCell(1))) },
    { name: "Arizona", state: "AZ", precedence: 1, parse: parseArizonaRow },
    { name: "Louisiana", state: "LA", precedence: 1, parse: parseLouisianaRow },
    { name: "Alabama", state: "AL", precedence: 1, parse: parseAlabamaRow },
    { name: "New Mexico", state: "NM", precedence: 1, parse: parseNewMexicoRow },
  ];

  const merged = new Map<string, PartialStore>();
  const parsedByKey = new Map<string, ReturnType<typeof parseStoreAddress>>();
  const precedenceByKey = new Map<string, number>();

  for (const spec of sheets) {
    const sheet = readSheetRows(workbook, [spec.name]);
    if (!sheet) continue;
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const record = spec.parse(row);
      if (!record || !record.address) continue;
      if (/^(home|put\b|add\b)/i.test(record.address)) continue;
      const key = addressMatchKey(record.address);
      if (!key) continue;
      const fix = ADDRESS_FIXES[key];
      const parsed = parseStoreAddress({ rawAddress: record.address });
      if (fix) {
        parsed.addressLine1 = fix.addressLine1;
        parsed.addressLine2 = fix.addressLine2;
        parsed.city = fix.city;
      }
      parsed.state = normalizeUSState(parsed.state) || normalizeUSState(record.state) || parsed.state;
      const store = { addressLine1: parsed.addressLine1, addressLine2: parsed.addressLine2, city: parsed.city, state: parsed.state, postalCode: parsed.postalCode };
      const previous = merged.get(key);
      if (!previous) {
        merged.set(key, { ...record, address: JSON.stringify(store) });
        parsedByKey.set(key, parsed);
        precedenceByKey.set(key, spec.precedence);
      } else {
        // A regional sheet always replaces a consolidated-tab value for the same store.
        const override = spec.precedence >= (precedenceByKey.get(key) ?? 0);
        for (const [field, value] of Object.entries(record.details)) {
          if (value && (override || !previous.details[field])) previous.details[field] = value;
        }
        if (record.storeNumber && (override || !previous.storeNumber)) previous.storeNumber = record.storeNumber;
        if (record.phone && (override || !previous.phone)) previous.phone = record.phone;
        if (record.memo && (override || !previous.memo)) previous.memo = record.memo;
        precedenceByKey.set(key, Math.max(precedenceByKey.get(key) ?? 0, spec.precedence));
      }
    }
  }

  // Finalize each store's details.
  interface FinalRecord {
    parsed: ReturnType<typeof parseStoreAddress>;
    storeNumber: string;
    phone: string;
    detailsFull: Record<string, string>;
  }
  const finals: FinalRecord[] = [];
  for (const [key, record] of merged) {
    const parsed = parsedByKey.get(key)!;
    const details = { ...emptyDetails(), ...record.details };
    if (record.memo) details.notes = [details.notes, record.memo].filter(Boolean).join(" · ");
    // A workbook "landlord" cell that is really a rent note belongs in private notes.
    if (details.landlordPayee && /\b(paid|advance|autopay|auto pay)\b/i.test(details.landlordPayee)) {
      details.notes = [details.notes, details.landlordPayee].filter(Boolean).join(" · ");
      details.landlordPayee = "";
    }
    // Avoid storing the same Spectrum line as both an internet and a spectrum account.
    if (details.internetAccount && details.internetAccount === details.spectrumAccount) details.internetAccount = "";
    // Fill the landlord/company from the contact's organization when the sheet leaves it blank.
    if (!details.landlordPayee && details.landlordContact) details.landlordPayee = companyFromContact(details.landlordContact);
    if (details.notes) {
      details.notes = [...new Set(details.notes.split(" · ").map((part) => part.trim()).filter(Boolean))].join(" · ");
    }
    finals.push({ parsed, storeNumber: record.storeNumber, phone: record.phone, detailsFull: details });
  }

  const company = await prisma.company.findFirst({ select: { id: true, code: true, currency: true } });
  if (!company) throw new Error("No company found in this database.");
  if (args.includes("--dump")) {
    for (const record of finals) {
      const p = record.parsed;
      console.log("\n### " + [p.addressLine1, p.addressLine2, p.city, p.state, p.postalCode].filter(Boolean).join(", ") + `  #${record.storeNumber || "-"}`);
      for (const [k, v] of Object.entries(record.detailsFull)) if (v) console.log("   " + k + " = " + v);
    }
    await prisma.$disconnect();
    return;
  }
  const admin = await prisma.user.findFirst({
    where: { role: { key: ROLE_KEYS.SUPER_ADMIN } },
    select: { id: true, email: true, name: true, mustChangePassword: true, twoFactorEnabled: true },
  });
  if (!admin) throw new Error("No SUPER_ADMIN user found to attribute the import to.");
  const auth: AuthUser = {
    id: admin.id, email: admin.email, name: admin.name, roleKey: ROLE_KEYS.SUPER_ADMIN, roleName: "Administrator",
    permissions: [], storeIds: [], companyIds: [company.id],
    mustChangePassword: admin.mustChangePassword, twoFactorEnabled: admin.twoFactorEnabled,
  };

  const existing = await prisma.store.findMany({
    where: { companyId: company.id },
    select: { id: true, code: true, name: true, storeNumber: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, phone: true, currency: true },
  });

  let created = 0;
  let updated = 0;
  let unchanged = 0;
  const newStores: string[] = [];

  for (const record of finals) {
    const parsed = record.parsed;
    const fullAddress = [parsed.addressLine1, parsed.addressLine2, parsed.city, parsed.state, parsed.postalCode].filter(Boolean).join(", ");
    const match =
      findMatchingStore(existing, fullAddress) ??
      existing.find((store) =>
        store.addressLine1 &&
        extractStreetNumber(store.addressLine1) === extractStreetNumber(parsed.addressLine1) &&
        addressMatchKey(store.postalCode ?? "") === addressMatchKey(parsed.postalCode),
      );
    const label = `${parsed.state} · ${fullAddress}`;

    if (!match) {
      newStores.push(`${label}  (store number ${record.storeNumber || "-"})`);
      if (apply) {
        const code = `SHEET-${createHash("sha256").update(`${company.id}:${addressMatchKey(parsed.addressLine1)}`).digest("hex").slice(0, 20).toUpperCase()}`;
        const createdStore = await prisma.store.create({
          data: {
            companyId: company.id, code, name: parsed.addressLine1, storeNumber: record.storeNumber || null,
            addressLine1: parsed.addressLine1 || null, addressLine2: parsed.addressLine2 || null,
            city: parsed.city || null, state: parsed.state || null, postalCode: parsed.postalCode || null,
            phone: record.phone || null, status: "ACTIVE", currency: company.currency,
          },
          select: { id: true },
        });
        const current = await getStoreBusinessDetails(auth, createdStore.id);
        await updateStore(auth, createdStore.id, { businessDetails: mergeDetails(current, record.detailsFull) });
        created += 1;
        console.log(`CREATED  ${label}`);
      }
      continue;
    }

    const current = await getStoreBusinessDetails(auth, match.id);
    const storeFields: Record<string, string> = {
      name: parsed.addressLine1,
      storeNumber: record.storeNumber,
      addressLine1: parsed.addressLine1,
      addressLine2: parsed.addressLine2,
      city: parsed.city,
      state: parsed.state,
      postalCode: parsed.postalCode,
      phone: record.phone,
    };
    const storeChanges: string[] = [];
    for (const [key, value] of Object.entries(storeFields)) {
      const next = text(value);
      const prev = text((match as unknown as Record<string, string>)[key]);
      if (next && next !== prev && addressMatchKey(next) !== addressMatchKey(prev)) storeChanges.push(key);
    }
    const detailChanges: string[] = [];
    for (const key of [...DETAIL_KEYS, "rentAmount"]) {
      const next = text((record.detailsFull as Record<string, string>)[key]);
      if (!next) continue;
      const prev = text((current as unknown as Record<string, string>)[key]);
      const same = key === "rentAmount"
        ? Math.round(Number(next) * 100) === Math.round(Number(prev) * 100)
        : next === prev;
      if (!same) detailChanges.push(FIELD_LABELS[key] ?? key);
    }

    if (storeChanges.length === 0 && detailChanges.length === 0) {
      unchanged += 1;
      continue;
    }

    console.log(`UPDATE   ${label}`);
    if (storeChanges.length) console.log(`         store:   ${storeChanges.join(", ")}`);
    if (detailChanges.length) console.log(`         details: ${detailChanges.join(", ")}`);
    if (apply) {
      await updateStore(auth, match.id, {
        ...Object.fromEntries(Object.entries(storeFields).filter(([, value]) => text(value))),
        businessDetails: mergeDetails(current, record.detailsFull),
      });
      console.log(`         applied`);
    }
    updated += 1;
  }

  console.log("\n" + "=".repeat(70));
  console.log(`Records in workbook: ${finals.length}`);
  console.log(`${apply ? "Applied" : "Planned"}: ${updated} updates, ${apply ? created : newStores.length} new, ${unchanged} unchanged`);
  if (newStores.length) {
    console.log("\nNew stores:");
    for (const line of newStores) console.log("  + " + line);
  }
  if (!apply) console.log("\nDry run only. Re-run with --apply to write.");
}

/** Keep existing values when the workbook has nothing new; otherwise the workbook wins. */
function mergeDetails(current: StoreBusinessDetails, incoming: Record<string, string>): StoreBusinessDetails {
  const merged: Record<string, string> = {};
  for (const key of [...DETAIL_KEYS, "rentAmount"] as const) {
    const next = text(incoming[key]);
    merged[key] = next || text((current as unknown as Record<string, string>)[key]);
  }
  return merged as unknown as StoreBusinessDetails;
}

main()
  .catch((error: unknown) => {
    console.error("Import failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
