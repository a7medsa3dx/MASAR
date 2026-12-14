import test from "node:test";
import assert from "node:assert/strict";
import {
  createPrivateAchievement, publishAchievement, toPublicAchievement
} from "../platform/achievement-policy.mjs";

const input = {
  id: "ach-1", subjectUserId: "u1", category: "leadership",
  title: "Team leadership recognition", description: "Recognized for mentoring."
};

test("achievements are private by default", () => {
  const achievement = createPrivateAchievement(input);
  assert.equal(achievement.visibility, "private");
  assert.equal(achievement.publishedAt, null);
  assert.equal(toPublicAchievement(achievement), null);
});

test("only the subject can publish with explicit consent and a valid timestamp", () => {
  const achievement = createPrivateAchievement(input);
  assert.throws(() => publishAchievement(achievement, "u2", true, "2026-12-05T12:00:00Z"));
  assert.throws(() => publishAchievement(achievement, "u1", false, "2026-12-05T12:00:00Z"));
  assert.throws(() => publishAchievement(achievement, "u1", true, "not-a-date"));
  assert.equal(publishAchievement(achievement, "u1", true, "2026-12-05T12:00:00Z").visibility, "public");
});

test("public projection includes only approved achievement fields", () => {
  const published = publishAchievement(createPrivateAchievement(input), "u1", true, "2026-12-05T12:00:00Z");
  const card = toPublicAchievement(published);
  assert.deepEqual(Object.keys(card), [
    "id", "subjectUserId", "category", "title", "description", "publishedAt"
  ]);
});

test("confidential operational fields are rejected from public achievements", () => {
  const published = publishAchievement(createPrivateAchievement(input), "u1", true, "2026-12-05T12:00:00Z");
  assert.throws(() => toPublicAchievement({ ...published, saleAmount: 50000 }));
  assert.throws(() => toPublicAchievement({ ...published, customerPhone: "+201000000000" }));
});
