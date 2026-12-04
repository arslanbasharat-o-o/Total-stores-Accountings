import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractStreetNumber,
  formatStoreAddress,
  formatStoreAddressLabel,
  parseStoreAddress,
  verifyStoreAddressFields,
} from "@/lib/address";

vi.mock("@/server/ai/openai", () => ({
  openAIIsConfigured: vi.fn(),
  requestOpenAIStructured: vi.fn(),
}));

import { openAIIsConfigured, requestOpenAIStructured } from "@/server/ai/openai";
import {
  classifyAndVerifyStoreAddressesWithAI,
  classifyBillCategoryWithAI,
} from "@/server/ai/address";

const mockedConfigured = vi.mocked(openAIIsConfigured);
const mockedStructured = vi.mocked(requestOpenAIStructured);

beforeEach(() => {
  mockedConfigured.mockReset();
  mockedStructured.mockReset();
});

describe("store address parsing and formatting", () => {
  it("splits comma-separated addresses with comma after state and removes duplicate state suffix on auto-names", () => {
    const parsed = parseStoreAddress({
      name: "1505 W St marys Road, Tucson, AZ, 85745, AZ",
      addressLine1: "1505 W St marys Road, Tucson, AZ, 85745",
      state: "AZ",
    });

    expect(parsed).toMatchObject({
      name: "1505 W St marys Road",
      addressLine1: "1505 W St marys Road",
      city: "Tucson",
      state: "AZ",
      postalCode: "85745",
    });

    expect(verifyStoreAddressFields(parsed)).toEqual({
      verified: true,
      streetNumber: "1505",
      missingFields: [],
      issues: [],
    });
  });

  it("extracts suite/unit lines and normalizes full state names", () => {
    const parsed = parseStoreAddress({
      rawAddress: "120 Example Road, Ste 200, Phoenix, Arizona 85001, USA",
    });
    expect(parsed).toMatchObject({
      addressLine1: "120 Example Road",
      addressLine2: "Ste 200",
      city: "Phoenix",
      state: "AZ",
      postalCode: "85001",
    });
  });

  it("detects missing street numbers and address parts", () => {
    expect(extractStreetNumber("1505 W St Marys Rd")).toBe("1505");
    expect(extractStreetNumber("W St Marys Rd")).toBeNull();

    expect(verifyStoreAddressFields({ addressLine1: "Main St", city: "Tucson", state: "AZ", postalCode: "" })).toMatchObject({
      verified: false,
      streetNumber: null,
      issues: ["street number", "postal code"],
    });
  });

  it("avoids repeating the store name when formatting store address labels", () => {
    expect(
      formatStoreAddressLabel({
        name: "1505 W St marys Road, Tucson, AZ, 85745, AZ",
        addressLine1: "1505 W St marys Road, Tucson, AZ, 85745",
        state: "AZ",
      }),
    ).toBe("1505 W St marys Road, Tucson, AZ 85745");

    expect(
      formatStoreAddressLabel({
        name: "Downtown",
        addressLine1: "101 Main St",
        city: "Chicago",
        state: "IL",
        postalCode: "60601",
      }),
    ).toBe("101 Main St, Chicago, IL 60601 · Downtown");

    expect(
      formatStoreAddress({
        addressLine1: "101 Main St",
        city: "Chicago",
        state: "IL",
        postalCode: "60601",
      }),
    ).toBe("101 Main St, Chicago, IL 60601");
  });
});

describe("AI address verification and bill category classification", () => {
  it("uses OpenAI structured classification to verify and complete unsplit addresses", async () => {
    mockedConfigured.mockResolvedValueOnce(true);
    mockedStructured.mockResolvedValueOnce({
      items: [
        {
          index: 0,
          addressLine1: "1505 W St Marys Rd",
          addressLine2: null,
          city: "Tucson",
          state: "AZ",
          postalCode: "85745",
        },
      ],
    });

    const [verified] = await classifyAndVerifyStoreAddressesWithAI([
      { rawAddress: "1505 W St marys Road Tucson Arizona" },
    ]);

    expect(verified).toMatchObject({
      addressLine1: "1505 W St Marys Rd",
      city: "Tucson",
      state: "AZ",
      postalCode: "85745",
      aiVerified: true,
    });
    expect(verified.verification.verified).toBe(true);
  });

  it("classifies a bill into an active expense category using OpenAI", async () => {
    mockedConfigured.mockResolvedValueOnce(true);
    mockedStructured.mockResolvedValueOnce({ categoryCode: "UTILITIES" });

    const match = await classifyBillCategoryWithAI({
      description: "Tucson Electric Power monthly service",
      vendorName: "TEP",
      categories: [
        { id: "cat-1", code: "RENT", name: "Rent" },
        { id: "cat-2", code: "UTILITIES", name: "Utilities" },
      ],
    });

    expect(match).toEqual({ id: "cat-2", code: "UTILITIES", name: "Utilities" });
  });
});
