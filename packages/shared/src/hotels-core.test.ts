import { describe, expect, it } from "vitest";
import { bookByText, checkHotel, compareHotels, hotelUrl, isDay, servableHotel, type HotelInput } from "./hotels-core.js";

const input = (over: Partial<HotelInput> = {}): HotelInput => ({
  name: "Hotel One", url: "https://example.com/book?a=1&b=2", address: "", rate: "", bookBy: "", note: "", ...over,
});

describe("hotelUrl", () => {
  it("takes https and keeps the query", () => {
    expect(hotelUrl(" https://example.com/book?a=1&b=2 ")).toBe("https://example.com/book?a=1&b=2");
  });
  it("refuses everything else", () => {
    for (const bad of ["http://example.com", "javascript:alert(1)", "example.com", "", "https://", "https://bank.com@evil.example/", undefined, 4]) {
      expect(hotelUrl(bad)).toBeNull();
    }
  });
});

describe("checkHotel", () => {
  it("passes a hotel with only a name and a link", () => {
    expect(checkHotel(input()).errors).toEqual({});
  });
  it("trims, and names each bad field", () => {
    const { hotel, errors } = checkHotel(input({ name: " H ", url: "http://x.com", bookBy: "2027-02-30", note: "n".repeat(401) }));
    expect(hotel.name).toBe("H");
    expect(Object.keys(errors).sort()).toEqual(["bookBy", "name", "note", "url"]);
  });
});

describe("servableHotel", () => {
  it("needs visible to be exactly true, a name and an https link", () => {
    const ok = { name: "H", url: "https://example.com", visible: true };
    expect(servableHotel(ok)).toBe(true);
    expect(servableHotel({ ...ok, visible: false })).toBe(false);
    expect(servableHotel({ ...ok, visible: undefined })).toBe(false);
    expect(servableHotel({ ...ok, visible: "true" as never })).toBe(false);
    expect(servableHotel({ ...ok, url: "http://example.com" })).toBe(false);
    expect(servableHotel({ ...ok, name: " " })).toBe(false);
  });
});

describe("dates and order", () => {
  it("knows a real day", () => {
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2027-02-29")).toBe(false);
    expect(isDay("2027-13-01")).toBe(false);
    expect(isDay("soon")).toBe(false);
  });
  it("words the book-by date, counting the day itself", () => {
    expect(bookByText("2027-04-10", "2027-04-10")).toBe("Book by April 10, 2027");
    expect(bookByText("2027-04-10", "2027-04-11")).toBe("The book-by date was April 10, 2027");
    expect(bookByText(undefined, "2027-04-11")).toBe("");
    expect(bookByText("soon", "2027-04-11")).toBe("");
  });
  it("sorts by order, then name", () => {
    const rows = [{ name: "B", order: 1 }, { name: "A", order: 1 }, { name: "Z", order: 0 }];
    expect(rows.sort(compareHotels).map((r) => r.name)).toEqual(["Z", "A", "B"]);
  });
});
