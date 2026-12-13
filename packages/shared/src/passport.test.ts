import { describe, expect, it } from "vitest";

import { classifyScan } from "./networking.js";
import {
  BOOTH_CODE_ALPHABET,
  boothCodeFromBytes,
  boothQrPayload,
  boothVisits,
  drawWinners,
  formatBoothCode,
  parseBoothCode,
  passportEntrants,
} from "./passport.js";
import { readScannedCode } from "./leads-core.js";

describe("booth codes", () => {
  it("are 8 unambiguous letters from random bytes", () => {
    const code = boothCodeFromBytes([0, 1, 2, 3, 30, 31, 200, 255]);
    expect(code).toHaveLength(8);
    for (const ch of code) expect(BOOTH_CODE_ALPHABET).toContain(ch);
    expect(BOOTH_CODE_ALPHABET).not.toMatch(/[01OIL]/);
    expect(() => boothCodeFromBytes([1, 2, 3])).toThrow();
  });

  it("parse from the QR, or typed with a dash, spaces or lower case", () => {
    expect(parseBoothCode("kgc-booth:ABCD2345")).toBe("ABCD2345");
    expect(parseBoothCode("abcd-2345")).toBe("ABCD2345");
    expect(parseBoothCode(" ab cd 23 45 ")).toBe("ABCD2345");
    expect(parseBoothCode(formatBoothCode("ABCD2345"))).toBe("ABCD2345");
    expect(parseBoothCode("ABCD234")).toBeNull();
    expect(parseBoothCode("ABCD0O1I")).toBeNull();
    expect(parseBoothCode(42)).toBeNull();
  });

  it("are never taken for a badge or a contact code, and vice versa", () => {
    const qr = boothQrPayload("ABCD2345");
    expect(classifyScan(qr)).toEqual({ kind: "booth", code: "ABCD2345" });
    expect(classifyScan("abcd-2345")).toEqual({ kind: "booth", code: "ABCD2345" });
    // The check-in desk refuses a booth QR outright.
    expect(readScannedCode(qr)).toBeNull();
    // A six-letter claim code is still a badge, not a booth.
    expect(classifyScan("ABC234").kind).toBe("badge");
    expect(classifyScan("kgc-booth:nope").kind).toBe("other");
  });
});

describe("passportEntrants", () => {
  const booths = new Set(["a", "b", "c"]);

  it("counts scanned stamps at listed booths only, and never device ones", () => {
    const list = passportEntrants(
      [
        { uid: "ana", boothId: "a", source: "scan", at: 1 },
        { uid: "ana", boothId: "b", source: "scan", at: 3 },
        { uid: "ana", boothId: "c", source: "scan", at: 2 },
        { uid: "ana", boothId: "gone", source: "scan", at: 9 },
        { uid: "ben", boothId: "a", source: "device" },
        { uid: "ben", boothId: "b", source: "device" },
        { uid: "ben", boothId: "c", source: "device" },
        { uid: "cat", boothId: "a", source: "scan", at: 5 },
        { uid: "cat", boothId: "a", source: "device" },
      ],
      booths,
    );
    expect(list).toEqual([
      { uid: "ana", stamped: 3, device: 0, finished: true, lastAt: 3 },
      { uid: "cat", stamped: 1, device: 0, finished: false, lastAt: 5 },
      { uid: "ben", stamped: 0, device: 3, finished: false },
    ]);
  });

  it("finishes nobody when there are no booths, and honours a lower bar", () => {
    expect(passportEntrants([{ uid: "a", boothId: "x", source: "scan" }], new Set())).toEqual([]);
    const two = passportEntrants(
      [
        { uid: "ana", boothId: "a", source: "scan" },
        { uid: "ana", boothId: "b", source: "scan" },
      ],
      booths,
      2,
    );
    expect(two[0].finished).toBe(true);
  });
});

describe("boothVisits", () => {
  it("counts distinct scanned visitors per booth and day", () => {
    const v = boothVisits([
      { uid: "ana", boothId: "a", source: "scan", day: "2027-05-04" },
      { uid: "ana", boothId: "a", source: "scan", day: "2027-05-05" },
      { uid: "ben", boothId: "a", source: "scan", day: "2027-05-05" },
      { uid: "cat", boothId: "a", source: "device" },
    ]);
    expect(v.get("a")).toEqual({ total: 2, byDay: { "2027-05-04": 1, "2027-05-05": 1 } });
  });
});

describe("drawWinners", () => {
  it("draws distinct people, at most everyone", () => {
    const seq = [2, 0, 0];
    const out = drawWinners(["a", "b", "c", "d"], 2, () => seq.shift() ?? 0);
    expect(out).toEqual(["c", "b"]);
    expect(drawWinners(["a"], 5, () => 0)).toEqual(["a"]);
    expect(drawWinners([], 1, () => 0)).toEqual([]);
  });
});
