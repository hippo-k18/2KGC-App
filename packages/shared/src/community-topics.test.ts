import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  TOPICS_PER_DAY,
  canDeleteOwnTopic,
  mergeTopics,
  nextTopicQuota,
  realTopicReplacing,
  resolveTopicChoice,
  searchTopics,
  sortTopics,
  suggestTopics,
  topicKey,
  topicTitleProblem,
  topicsFromPosts,
  utcDayIndex,
  type TopicRecord,
} from "./community-topics.js";

const t = (id: string, title: string, extra: Partial<TopicRecord> = {}): TopicRecord => ({
  id,
  title,
  status: "visible",
  pinned: false,
  createdAt: 0,
  lastPostAt: 0,
  postCount: 0,
  ...extra,
});

describe("topicKey", () => {
  it("makes one key of every casing and spacing of a name", () => {
    expect(topicKey("GraphRAG")).toBe("graphrag");
    expect(topicKey("  graphrag ")).toBe("graphrag");
    expect(topicKey("Meetups & dinners in NYC!")).toBe("meetups-dinners-in-nyc");
    expect(topicKey("--Jobs--")).toBe("jobs");
    expect(topicKey("C++")).toBe("c");
  });

  it("is the same function the rules compute", () => {
    const rules = readFileSync(new URL("../../../firestore.rules", import.meta.url), "utf8");
    expect(rules).toContain("return t.lower().replace('[^a-z0-9]+', '-').replace('^-+|-+$', '');");
    expect(rules).toContain(`request.resource.data.count <= ${TOPICS_PER_DAY}`);
  });
});

describe("topicTitleProblem", () => {
  it("allows 3 to 60 characters with two letters or numbers", () => {
    expect(topicTitleProblem(" NLP ")).toBeNull();
    expect(topicTitleProblem("R&D")).toBeNull();
    expect(topicTitleProblem("ab")).toMatch(/3 characters/);
    expect(topicTitleProblem("x".repeat(61))).toMatch(/60/);
    expect(topicTitleProblem("C++")).toMatch(/two letters/);
  });

  it("keeps organizer-sounding names for the organizers", () => {
    for (const name of ["Official updates", "Ask the organisers", "Announcements", "KGC team", "Staff room"]) {
      expect(topicTitleProblem(name), name).toMatch(/organizers/);
    }
  });
});

describe("resolveTopicChoice and suggestTopics", () => {
  const topics = [
    t("graphrag", "GraphRAG", { lastPostAt: 5 }),
    t("graph-databases", "Graph databases", { lastPostAt: 9 }),
    t("demo-topic-jobs", "Jobs", { sample: true }),
  ];

  it("posts with no topic when the field is empty", () => {
    expect(resolveTopicChoice("   ", topics)).toEqual({ kind: "none" });
  });

  it("joins the existing topic whatever the casing typed", () => {
    for (const typed of ["graphrag", "GRAPHRAG", " GraphRAG "]) {
      const c = resolveTopicChoice(typed, topics);
      expect(c.kind === "existing" && c.topic.id).toBe("graphrag");
    }
  });

  it("makes a new topic from text that matches none, under its key", () => {
    expect(resolveTopicChoice("Climbing  gyms", topics)).toEqual({ kind: "new", id: "climbing-gyms", title: "Climbing gyms" });
  });

  it("says why text cannot be a topic", () => {
    expect(resolveTopicChoice("Official", topics).kind).toBe("invalid");
  });

  it("prefers a real topic over a sample one with the same name", () => {
    const both = [...topics, t("jobs", "jobs")];
    const c = resolveTopicChoice("Jobs", both);
    expect(c.kind === "existing" && c.topic.id).toBe("jobs");
  });

  it("offers matching topics as you type, exact match first", () => {
    expect(suggestTopics(topics, "graph").map((x) => x.id)).toEqual(["graph-databases", "graphrag"]);
    expect(suggestTopics(topics, "GRAPHRAG").map((x) => x.id)).toEqual(["graphrag"]);
    expect(suggestTopics(topics, "rag").map((x) => x.id)).toEqual(["graphrag"]);
    expect(suggestTopics(topics, "")).toEqual([]);
  });
});

describe("listing topics", () => {
  it("puts pinned topics first, then the most recently active", () => {
    const list = [
      t("a", "Alpha", { createdAt: 10 }),
      t("b", "Beta", { lastPostAt: 30 }),
      t("c", "Gamma", { pinned: true, createdAt: 1 }),
    ];
    expect(sortTopics(list).map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(sortTopics(list, new Map([["a", 50]])).map((x) => x.id)).toEqual(["c", "a", "b"]);
  });

  it("searches title and description, every word", () => {
    const list = [t("a", "Climbing", { description: "Bouldering after talks" }), t("b", "Jobs")];
    expect(searchTopics(list, "after BOULDER").map((x) => x.id)).toEqual(["a"]);
    expect(searchTopics(list, "")).toHaveLength(2);
  });

  it("keeps one topic per name and drops hidden ones", () => {
    const merged = mergeTopics(
      [t("graphrag", "GraphRAG"), t("spam", "Spam", { status: "hidden" })],
      [t("demo-topic-graphrag", "graphrag", { sample: true }), t("demo-topic-jobs", "Jobs", { sample: true })],
    );
    expect(merged.map((x) => x.id).sort()).toEqual(["demo-topic-jobs", "graphrag"]);
  });

  it("lets only the creator delete, and only while empty", () => {
    const mine = t("x", "Mine", { createdBy: "u1" });
    expect(canDeleteOwnTopic(mine, "u1", 0)).toBe(true);
    expect(canDeleteOwnTopic(mine, "u2", 0)).toBe(false);
    expect(canDeleteOwnTopic({ ...mine, postCount: 1 }, "u1", 0)).toBe(false);
    expect(canDeleteOwnTopic(mine, "u1", 1)).toBe(false);
  });
});

describe("the daily limit", () => {
  it("counts up within a day and starts again on the next", () => {
    const day = utcDayIndex(Date.UTC(2027, 3, 1, 12));
    expect(nextTopicQuota(null, day, "a")).toEqual({ day, count: 1, lastTopicId: "a" });
    expect(nextTopicQuota({ day, count: 2 }, day, "b")).toEqual({ day, count: 3, lastTopicId: "b" });
    expect(nextTopicQuota({ day: day - 1, count: TOPICS_PER_DAY }, day, "c")?.count).toBe(1);
    expect(nextTopicQuota({ day, count: TOPICS_PER_DAY }, day, "d")).toBeNull();
  });

  it("uses UTC days, as the rules do", () => {
    expect(utcDayIndex(86_400_000 - 1)).toBe(0);
    expect(utcDayIndex(86_400_000)).toBe(1);
  });
});

describe("topicsFromPosts", () => {
  it("makes one topic per typed name, started by the first poster", () => {
    const topics = topicsFromPosts([
      { id: "p2", topic: "graphrag", authorId: "b", atMs: 20 },
      { id: "p1", topic: "GraphRAG", authorId: "a", atMs: 10 },
      { id: "p3", authorId: "c", atMs: 30 },
      { id: "p4", topic: "Jobs", authorId: "d", atMs: 40 },
    ]);
    expect(topics).toEqual([
      { id: "graphrag", title: "GraphRAG", createdBy: "a", createdAtMs: 10, postCount: 2, lastPostAtMs: 20, lastPostId: "p2" },
      { id: "jobs", title: "Jobs", createdBy: "d", createdAtMs: 40, postCount: 1, lastPostAtMs: 40, lastPostId: "p4" },
    ]);
  });
});

describe("realTopicReplacing (T584)", () => {
  const topics = [
    t("meetups", "Meetups"),
    t("demo-topic-jobs", "Jobs", { sample: true }),
  ];

  it("finds the real topic that took a sample topic's name", () => {
    expect(realTopicReplacing("meetups ", topics)?.id).toBe("meetups");
    expect(realTopicReplacing("MEETUPS", topics)?.id).toBe("meetups");
  });

  it("never answers with another sample topic, or for no title", () => {
    expect(realTopicReplacing("Jobs", topics)).toBeUndefined();
    expect(realTopicReplacing(undefined, topics)).toBeUndefined();
    expect(realTopicReplacing("", topics)).toBeUndefined();
  });
});
