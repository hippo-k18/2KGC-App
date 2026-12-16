import { describe, expect, it } from "vitest";
import {
  applyMerchDiscount,
  merchPickupList,
  merchPromoItem,
  merchTotalCents,
  toMerchItem,
  type MerchLine,
} from "./merch";

const socks = (quantity = 1): MerchLine => ({ itemId: "socks", name: "KGC socks", quantity, unitPriceCents: 1500 });
const shirt = (size: MerchLine["size"], quantity = 1, optionLabel = "Et al."): MerchLine => ({
  itemId: "tshirt",
  name: "T-shirt",
  optionId: optionLabel.toLowerCase().replace(/\W+/g, "-"),
  optionLabel,
  size,
  quantity,
  unitPriceCents: 3500,
});

describe("applyMerchDiscount (T582)", () => {
  it("makes one T-shirt free and leaves the socks and the other shirts at full price", () => {
    const lines = applyMerchDiscount([socks(2), shirt("L", 2)], "tshirt", 3500, "ALUMNI");
    expect(lines).toEqual([
      socks(2),
      shirt("L", 1),
      { ...shirt("L", 1), unitPriceCents: 0, promotionCode: "ALUMNI" },
    ]);
    expect(merchTotalCents(lines)).toBe(3000 + 3500);
  });

  it("drops the full-price line when its only shirt was the free one", () => {
    const lines = applyMerchDiscount([shirt("M")], "tshirt", 3500, "ALUMNI");
    expect(lines).toEqual([{ ...shirt("M"), unitPriceCents: 0, promotionCode: "ALUMNI" }]);
    expect(merchTotalCents(lines)).toBe(0);
  });

  it("records a part discount as the price paid, when the shirt now costs more than the code covers", () => {
    const lines = applyMerchDiscount([{ ...shirt("S"), unitPriceCents: 4000 }], "tshirt", 3500, "ALUMNI");
    expect(lines).toEqual([{ ...shirt("S"), unitPriceCents: 500, promotionCode: "ALUMNI" }]);
    expect(merchTotalCents(lines)).toBe(500);
  });

  it("changes nothing with no discount, no matching item, or a bad figure", () => {
    const cart = [socks(), shirt("L")];
    expect(applyMerchDiscount(cart, "tshirt", 0, "ALUMNI")).toEqual(cart);
    expect(applyMerchDiscount(cart, "tshirt", Number.NaN, "ALUMNI")).toEqual(cart);
    expect(applyMerchDiscount(cart, "tshirt", -50, "ALUMNI")).toEqual(cart);
    expect(applyMerchDiscount([socks()], "tshirt", 3500, "ALUMNI")).toEqual([socks()]);
    expect(applyMerchDiscount([], "tshirt", 3500, "ALUMNI")).toEqual([]);
  });

  it("never takes more than the shirts cost", () => {
    const lines = applyMerchDiscount([socks(), shirt("L")], "tshirt", 99_999, "ALUMNI");
    expect(merchTotalCents(lines)).toBe(1500);
  });

  it("is the same on a replay and does not change its input", () => {
    const cart = [shirt("L", 3), socks()];
    const before = JSON.stringify(cart);
    const a = applyMerchDiscount(cart, "tshirt", 3500, "ALUMNI");
    const b = applyMerchDiscount(cart, "tshirt", 3500, "ALUMNI");
    expect(a).toEqual(b);
    expect(JSON.stringify(cart)).toBe(before);
    // Applying it again to lines already discounted takes nothing more off them.
    expect(merchTotalCents(applyMerchDiscount(a, "tshirt", 0, "ALUMNI"))).toBe(merchTotalCents(a));
  });

  it("keeps the free shirt on the pickup list under its design and size", () => {
    const lines = applyMerchDiscount([shirt("L", 2, "Et al.")], "tshirt", 3500, "ALUMNI");
    expect(merchPickupList([{ status: "paid", merch: lines }])).toEqual([
      { itemId: "tshirt", name: "T-shirt", optionLabel: "Et al.", size: "L", quantity: 2 },
    ]);
  });
});

describe("merchPromoItem", () => {
  it("reads the item from this event's codes only", () => {
    expect(merchPromoItem({ kgcEvent: "kgc-2027", kgcFreeItem: "tshirt" }, "kgc-2027")).toBe("tshirt");
    expect(merchPromoItem({ kgcEvent: "kgc-2026", kgcFreeItem: "tshirt" }, "kgc-2027")).toBeNull();
    expect(merchPromoItem({ kgcEvent: "kgc-2027" }, "kgc-2027")).toBeNull();
    expect(merchPromoItem({ kgcFreeItem: "tshirt" }, "kgc-2027")).toBeNull();
    expect(merchPromoItem(null, "kgc-2027")).toBeNull();
  });
});

describe("toMerchItem", () => {
  it("carries the Stripe product once the item has one", () => {
    const doc = { eventId: "kgc-2027", name: "T-shirt", priceCents: 3500, currency: "usd", active: true };
    expect(toMerchItem("tshirt", doc).stripeProductId).toBeUndefined();
    expect(toMerchItem("tshirt", { ...doc, stripeProductId: "prod_1" }).stripeProductId).toBe("prod_1");
  });
});
