import { describe, expect, it } from "vitest";
import {
  applyMerchDiscount,
  merchPickupList,
  merchPromoItem,
  merchStripeUnits,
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

describe("merchStripeUnits: a free-item code can only ever free one item (T594)", () => {
  const products = new Map([["tshirt", "prod_shirt"]]);
  /**
   * Stripe's arithmetic for an amount-off coupon limited to a product: the
   * amount comes off the units sold as that product, never more than they
   * cost together.
   */
  const stripeDiscount = (units: { quantity: number; productId?: string; line: MerchLine }[], amountOff: number) =>
    Math.min(
      amountOff,
      units.filter((u) => u.productId === "prod_shirt").reduce((n, u) => n + u.quantity * u.line.unitPriceCents, 0),
    );
  const at = (price: number, line: MerchLine): MerchLine => ({ ...line, unitPriceCents: price });

  it("sells exactly one shirt as the shirt's product, across every design and size", () => {
    const cart = [shirt("M", 3), shirt("L", 2, "a little semantics"), socks(2)];
    const units = merchStripeUnits(cart, products);
    expect(units.filter((u) => u.productId).map((u) => [u.line.size, u.quantity])).toEqual([["M", 1]]);
    // Nothing lost or added: the same units, design and size as the cart.
    expect(units.reduce((n, u) => n + u.quantity, 0)).toBe(7);
    expect(units.filter((u) => u.line.size === "M").reduce((n, u) => n + u.quantity, 0)).toBe(3);
  });

  it("after a price drop ($35 code, $25 shirt) two shirts get one free and the other at full price", () => {
    const cart = [at(2500, shirt("M", 2))];
    // Before T594 every unit sold as the product: $35 off spread over two shirts.
    const before = stripeDiscount(cart.map((line) => ({ line, quantity: line.quantity, productId: "prod_shirt" })), 3500);
    expect(before).toBe(3500);
    expect(applyMerchDiscount(cart, "tshirt", before, "ALUMNI").filter((l) => l.promotionCode)).toHaveLength(2);

    const now = stripeDiscount(merchStripeUnits(cart, products), 3500);
    expect(now).toBe(2500);
    const charged = applyMerchDiscount(cart, "tshirt", now, "ALUMNI");
    expect(charged.filter((l) => l.promotionCode)).toEqual([
      expect.objectContaining({ quantity: 1, unitPriceCents: 0, promotionCode: "ALUMNI" }),
    ]);
    expect(merchTotalCents(charged)).toBe(2500);
  });

  it("at the price the code was made, or above it, still one item at most", () => {
    for (const price of [3500, 4000]) {
      const cart = [at(price, shirt("S", 4)), at(price, shirt("XL", 1))];
      expect(stripeDiscount(merchStripeUnits(cart, products), 3500)).toBeLessThanOrEqual(price);
    }
  });

  it("leaves items without a product, and carts without products, as they were", () => {
    const cart = [socks(3), shirt("M", 2)];
    expect(merchStripeUnits(cart, new Map())).toEqual(cart.map((line) => ({ line, quantity: line.quantity })));
  });
});
