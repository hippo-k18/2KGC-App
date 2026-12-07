import { describe, expect, it } from "vitest";

import { parseStreamSource } from "./stream-core";
import { carriesZoomPasscode, normaliseMeetingNumber, parseZoomJoin, type ZoomJoinInput } from "./zoom-core";

const ok = (input: ZoomJoinInput) => {
  const r = parseZoomJoin(input);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe("parseZoomJoin, links", () => {
  it("reads a meeting link and moves its pwd out of the public link", () => {
    const v = ok({ link: "https://us06web.zoom.us/j/85012345678?pwd=Ab12Cd34Ef56.1" });
    expect(v.meetingNumber).toBe("85012345678");
    expect(v.kind).toBe("meeting");
    expect(v.publicUrl).toBe("https://us06web.zoom.us/j/85012345678");
    expect(v.linkPwd).toBe("Ab12Cd34Ef56.1");
    expect(v.joinUrl).toBe("https://us06web.zoom.us/j/85012345678?pwd=Ab12Cd34Ef56.1");
    expect(carriesZoomPasscode(v.publicUrl)).toBe(false);
  });

  it("reads a webinar link as a webinar", () => {
    const v = ok({ link: "https://kgc.zoom.us/w/91234567890?tk=abc&pwd=xyz" });
    expect(v.kind).toBe("webinar");
    expect(v.meetingNumber).toBe("91234567890");
    // A registrant token is somebody's personal key: dropped with the rest.
    expect(v.publicUrl).toBe("https://kgc.zoom.us/w/91234567890");
  });

  it("reads the web client's two spellings", () => {
    expect(ok({ link: "https://zoom.us/wc/join/123456789" }).meetingNumber).toBe("123456789");
    expect(ok({ link: "https://zoom.us/wc/123456789/join?pwd=a" }).meetingNumber).toBe("123456789");
  });

  it("accepts a personal or registration link with no number, for the handoff only", () => {
    const v = ok({ link: "https://zoom.us/webinar/register/WN_abcDEF" });
    expect(v.meetingNumber).toBeNull();
    expect(v.kind).toBe("webinar");
  });

  it("refuses non-Zoom, look-alike and http links", () => {
    expect(parseZoomJoin({ link: "https://zoom.us.evil.example/j/123456789" }).ok).toBe(false);
    expect(parseZoomJoin({ link: "http://zoom.us/j/123456789" }).ok).toBe(false);
    expect(parseZoomJoin({ link: "zoommtg://zoom.us/join?confno=123456789" }).ok).toBe(false);
    expect(parseZoomJoin({ link: "not a link" }).ok).toBe(false);
  });
});

describe("parseZoomJoin, typed ID and passcode", () => {
  it("builds a public link from a typed ID with spaces", () => {
    const v = ok({ meetingId: "850 1234 5678", passcode: "a1B2c3" });
    expect(v.meetingNumber).toBe("85012345678");
    expect(v.passcode).toBe("a1B2c3");
    expect(v.publicUrl).toBe("https://zoom.us/j/85012345678");
    expect(v.joinUrl).toBe(v.publicUrl);
  });

  it("refuses an ID that is not 9 to 11 digits", () => {
    expect(parseZoomJoin({ meetingId: "12345" }).ok).toBe(false);
    expect(parseZoomJoin({ meetingId: "123456789012" }).ok).toBe(false);
  });

  it("refuses a passcode Zoom would not accept", () => {
    expect(parseZoomJoin({ meetingId: "123456789", passcode: "has space" }).ok).toBe(false);
    expect(parseZoomJoin({ meetingId: "123456789", passcode: "elevenchars" }).ok).toBe(false);
  });

  it("refuses a link and an ID that disagree", () => {
    const r = parseZoomJoin({ link: "https://zoom.us/j/111111111", meetingId: "222222222" });
    expect(r.ok).toBe(false);
  });

  it("takes both when they agree, keeping the typed passcode and the link pwd apart", () => {
    const v = ok({ link: "https://zoom.us/j/111111111?pwd=tok", meetingId: "111 111 111", passcode: "p@ss" });
    expect(v.passcode).toBe("p@ss");
    expect(v.linkPwd).toBe("tok");
  });

  it("asks for something when given nothing", () => {
    expect(parseZoomJoin({}).ok).toBe(false);
  });
});

describe("helpers", () => {
  it("normalises meeting numbers", () => {
    expect(normaliseMeetingNumber("850-1234-5678")).toBe("85012345678");
    expect(normaliseMeetingNumber("abc")).toBeNull();
  });

  it("spots a passcode in any case", () => {
    expect(carriesZoomPasscode("https://zoom.us/j/1?PWD=x")).toBe(true);
    expect(carriesZoomPasscode("https://zoom.us/j/1")).toBe(false);
  });

  it("parseStreamSource never puts a Zoom passcode in a stream document", () => {
    const r = parseStreamSource("zoom", "https://zoom.us/j/123456789?pwd=secret");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(carriesZoomPasscode(r.value.watchUrl)).toBe(false);
      expect(carriesZoomPasscode(r.value.embedUrl)).toBe(false);
    }
  });
});
