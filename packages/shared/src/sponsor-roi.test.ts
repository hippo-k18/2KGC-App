import { describe, expect, it } from "vitest";

import {
  SPONSOR_EVENT_CAPS,
  addToDay,
  bannerFromDoc,
  bannerIsLive,
  bannerWeight,
  bannersFor,
  eventDay,
  eventKey,
  leaderboardClash,
  normaliseEventBatch,
  parseEventKey,
  percent,
  roiTotals,
  rollupDay,
  rotationCycle,
  rotationShares,
  type BannerRow,
} from "./sponsor-roi.js";
import { DEFAULT_SPONSOR_TIERS } from "./sponsor-tiers.js";

const banner = (over: Partial<BannerRow> = {}): BannerRow => ({
  id: "b1",
  eventId: "kgc-2027",
  sponsorId: "acme",
  imageURL: "https://x/a.png",
  link: "sponsor",
  placements: ["home"],
  active: true,
  ...over,
});

describe("bannerFromDoc", () => {
  it("drops unknown placements, a non-https url and an out-of-range weight", () => {
    const b = bannerFromDoc("b1", {
      sponsorId: "acme",
      imageURL: "https://x/a.png",
      placements: ["home", "popup", "home"],
      link: "url",
      url: "javascript:alert(1)",
      weight: 99,
      active: true,
      startsOn: "2027-05-03",
      endsOn: "May 7",
    });
    expect(b?.placements).toEqual(["home"]);
    expect(b?.link).toBe("sponsor");
    expect(b?.url).toBeUndefined();
    expect(b?.weight).toBe(5);
    expect(b?.endsOn).toBeUndefined();
  });

  it("is null without artwork or a sponsor", () => {
    expect(bannerFromDoc("b", { sponsorId: "acme" })).toBeNull();
    expect(bannerFromDoc("b", { imageURL: "https://x" })).toBeNull();
    expect(bannerFromDoc("b", undefined)).toBeNull();
  });
});

describe("liveness and placement", () => {
  it("respects active and inclusive dates", () => {
    const b = banner({ startsOn: "2027-05-03", endsOn: "2027-05-07" });
    expect(bannerIsLive(b, "2027-05-02")).toBe(false);
    expect(bannerIsLive(b, "2027-05-03")).toBe(true);
    expect(bannerIsLive(b, "2027-05-07")).toBe(true);
    expect(bannerIsLive(b, "2027-05-08")).toBe(false);
    expect(bannerIsLive({ ...b, active: false }, "2027-05-04")).toBe(false);
  });

  it("filters by placement and drops sponsors no longer listed", () => {
    const list = [banner(), banner({ id: "b2", placements: ["agenda"] }), banner({ id: "b3", sponsorId: "gone" })];
    expect(bannersFor(list, "home", "2027-05-04").map((b) => b.id)).toEqual(["b1", "b3"]);
    expect(bannersFor(list, "home", "2027-05-04", new Set(["acme"])).map((b) => b.id)).toEqual(["b1"]);
  });
});

describe("weights and rotation", () => {
  const tierOf = (id: string) => ({ acme: "platinum", beta: "silver" })[id];

  it("uses its own weight, else the tier size, else 1", () => {
    expect(bannerWeight({ sponsorId: "acme", weight: 2 }, tierOf, DEFAULT_SPONSOR_TIERS)).toBe(2);
    expect(bannerWeight({ sponsorId: "acme" }, tierOf, DEFAULT_SPONSOR_TIERS)).toBe(3);
    expect(bannerWeight({ sponsorId: "beta" }, tierOf, DEFAULT_SPONSOR_TIERS)).toBe(1);
    expect(bannerWeight({ sponsorId: "nobody" }, tierOf, DEFAULT_SPONSOR_TIERS)).toBe(1);
  });

  it("shows a weight-3 banner three times per cycle, never three in a row", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const c = { id: "c" };
    const cycle = rotationCycle([
      { item: a, weight: 3 },
      { item: b, weight: 1 },
      { item: c, weight: 1 },
    ]).map((x) => x.id);
    expect(cycle).toHaveLength(5);
    expect(cycle.filter((x) => x === "a")).toHaveLength(3);
    expect(cycle.join("")).not.toContain("aaa");
    // The same on every phone, whatever order the documents arrive in.
    expect(
      rotationCycle([
        { item: c, weight: 1 },
        { item: a, weight: 3 },
        { item: b, weight: 1 },
      ]).map((x) => x.id),
    ).toEqual(cycle);
  });

  it("is empty for nothing, and shares add up to one", () => {
    expect(rotationCycle([])).toEqual([]);
    const s = rotationShares([
      { id: "a", weight: 3 },
      { id: "b", weight: 1 },
    ]);
    expect(s.get("a")).toBe(0.75);
    expect(s.get("b")).toBe(0.25);
  });
});

describe("leaderboardClash", () => {
  it("refuses a second sponsor on the leaderboard over overlapping dates", () => {
    const held = banner({ id: "lb1", placements: ["leaderboard"], startsOn: "2027-05-03", endsOn: "2027-05-05" });
    const rival = banner({ id: "lb2", sponsorId: "beta", placements: ["leaderboard"], startsOn: "2027-05-05" });
    expect(leaderboardClash([held], rival)?.id).toBe("lb1");
    expect(leaderboardClash([held], { ...rival, startsOn: "2027-05-06" })).toBeNull();
    expect(leaderboardClash([held], { ...rival, active: false })).toBeNull();
    expect(leaderboardClash([{ ...held, active: false }], rival)).toBeNull();
    // The same sponsor may run two leaderboard artworks.
    expect(leaderboardClash([held], { ...rival, sponsorId: "acme" })).toBeNull();
  });
});

describe("event batches", () => {
  it("keeps only valid lines, folds duplicates and caps counts", () => {
    const out = normaliseEventBatch([
      { sponsorId: "acme", placement: "home", kind: "impression", bannerId: "b1", count: 50 },
      { sponsorId: "acme", placement: "home", kind: "impression", bannerId: "b1", count: 50 },
      { sponsorId: "acme", placement: "profile", kind: "profile", count: 1 },
      { sponsorId: "acme", placement: "home", kind: "profile", count: 1 },
      { sponsorId: "acme", placement: "profile", kind: "impression", bannerId: "b1", count: 1 },
      { sponsorId: "acme", placement: "home", kind: "tap", count: 1 },
      { sponsorId: "../x", placement: "home", kind: "tap", bannerId: "b1", count: 1 },
      { sponsorId: "acme", placement: "popup", kind: "tap", bannerId: "b1", count: 1 },
      { sponsorId: "acme", placement: "home", kind: "steal", bannerId: "b1", count: 1 },
      { sponsorId: "acme", placement: "home", kind: "tap", bannerId: "b1", count: -4 },
      "junk",
    ]);
    expect(out).toEqual([
      { sponsorId: "acme", placement: "home", kind: "impression", bannerId: "b1", count: SPONSOR_EVENT_CAPS.impression },
      { sponsorId: "acme", placement: "profile", kind: "profile", count: 1 },
    ]);
    expect(normaliseEventBatch("nope")).toEqual([]);
  });

  it("round-trips keys", () => {
    const e = { sponsorId: "acme", placement: "agenda" as const, kind: "tap" as const, bannerId: "b_1-x" };
    expect(parseEventKey(eventKey(e))).toEqual(e);
    expect(parseEventKey(eventKey({ sponsorId: "acme", placement: "profile", kind: "document" }))).toEqual({
      sponsorId: "acme",
      placement: "profile",
      kind: "document",
    });
    expect(parseEventKey("acme|nowhere|tap|-")).toBeNull();
  });

  it("never adds past the per-person daily cap", () => {
    const line = { sponsorId: "acme", placement: "home" as const, kind: "tap" as const, bannerId: "b1", count: 15 };
    const first = addToDay({}, [line]);
    expect(first.added).toBe(15);
    const second = addToDay(first.counts, [line]);
    expect(second.added).toBe(5);
    expect(second.counts[eventKey(line)]).toBe(SPONSOR_EVENT_CAPS.tap);
    expect(addToDay(second.counts, [line]).added).toBe(0);
    // The web's document has no person behind it, so no cap.
    expect(addToDay(second.counts, [line], false).counts[eventKey(line)]).toBe(35);
  });
});

describe("rollupDay and roiTotals", () => {
  const k = eventKey;
  const docs = [
    {
      who: "ana",
      counts: {
        [k({ sponsorId: "acme", placement: "home", kind: "impression", bannerId: "b1" })]: 10,
        [k({ sponsorId: "acme", placement: "home", kind: "tap", bannerId: "b1" })]: 1,
        [k({ sponsorId: "acme", placement: "agenda", kind: "impression", bannerId: "b2" })]: 4,
        [k({ sponsorId: "acme", placement: "profile", kind: "profile" })]: 2,
        [k({ sponsorId: "acme", placement: "profile", kind: "document" })]: 1,
      },
    },
    {
      who: "ben",
      counts: {
        [k({ sponsorId: "acme", placement: "home", kind: "impression", bannerId: "b1" })]: 5,
        [k({ sponsorId: "beta", placement: "home", kind: "impression", bannerId: "b9" })]: 3,
        "garbage": 4,
      },
    },
    {
      who: "web",
      counts: { [k({ sponsorId: "acme", placement: "registration", kind: "impression", bannerId: "b3" })]: 7 },
    },
  ];

  it("counts impressions, taps and people per placement", () => {
    const r = rollupDay(docs);
    const acme = r.get("acme")!;
    expect(acme.placements.home).toEqual({ impressions: 15, taps: 1, viewers: 2 });
    expect(acme.placements.agenda).toEqual({ impressions: 4, taps: 0, viewers: 1 });
    // The web is not a person.
    expect(acme.placements.registration).toEqual({ impressions: 7, taps: 0, viewers: 0 });
    expect(acme.profileViews).toBe(2);
    expect(acme.profileViewers).toBe(1);
    expect(acme.documentOpens).toBe(1);
    expect(acme.banners.b1).toEqual({ impressions: 15, taps: 1 });
    expect(r.get("beta")!.placements.home?.impressions).toBe(3);
  });

  it("sums the stored days into the report", () => {
    const day = rollupDay(docs).get("acme")!;
    const t = roiTotals({
      days: { "2027-05-04": day, "2027-05-05": day },
      boothVisits: 12,
      boothVisitsByDay: { "2027-05-04": 5, "2027-05-06": 7 },
      leads: { total: 4, hot: 1, warm: 2, cold: 1 },
    });
    expect(t.impressions).toBe(52);
    expect(t.taps).toBe(2);
    expect(t.byPlacement.map((p) => p.placement)).toEqual(["home", "agenda", "registration"]);
    expect(t.byDay.map((d) => d.day)).toEqual(["2027-05-04", "2027-05-05", "2027-05-06"]);
    expect(t.byDay[2]).toEqual({ day: "2027-05-06", impressions: 0, taps: 0, profileViews: 0, boothVisits: 7 });
    expect(t.boothVisits).toBe(12);
    expect(t.banners.b1).toEqual({ impressions: 30, taps: 2 });
    expect(percent(t.tapRate, t.impressions)).toBe("3.8%");
    expect(percent(0, 0)).toBe("–");
  });

  it("is all zeros for a sponsor with nothing recorded", () => {
    const t = roiTotals(null);
    expect(t.impressions).toBe(0);
    expect(t.byPlacement).toEqual([]);
    expect(t.leads.total).toBe(0);
  });
});

describe("eventDay", () => {
  it("is the New York date, not the UTC one", () => {
    expect(eventDay(new Date("2027-05-05T02:30:00Z"))).toBe("2027-05-04");
    expect(eventDay(new Date("2027-05-05T14:00:00Z"))).toBe("2027-05-05");
  });
});
