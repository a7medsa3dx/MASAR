import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bridge = readFileSync(new URL("../platform/legacy-global-social-bridge.mjs", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("legacy social bridge is opt-in and requires an authenticated Supabase session", () => {
  assert.match(bridge, /TEAMHUB_GLOBAL_SOCIAL_ENABLED === true/);
  assert.match(bridge, /db\.auth\.getSession/);
  assert.match(bridge, /db\.auth\.onAuthStateChange/);
  assert.match(bridge, /if \(session\?\.user\?\.id\) mount\(\);\s*else unmount\(\)/);
  assert.match(bridge, /TEAMHUB_CONNECTION_MESSAGING_ENABLED === true/);
  assert.match(bridge, /windowRef\?\.getAppLocale\?\.\(\)/);
});

test("legacy shell loads the bridge without enabling global social features by default", () => {
  assert.match(html, /legacy-global-social-bridge\.mjs/);
  assert.doesNotMatch(html, /TEAMHUB_GLOBAL_SOCIAL_ENABLED\s*=\s*true/);
  assert.doesNotMatch(html, /TEAMHUB_CONNECTION_MESSAGING_ENABLED\s*=\s*true/);
});


test("legacy social bridge renders discoverable public profile fields locally", () => {
  assert.match(bridge, /teamhub-global-profile-preview/);
  assert.match(bridge, /profile\.displayName/);
  assert.match(bridge, /profile\.username/);
  assert.match(bridge, /profile\.headline/);
  assert.match(bridge, /profileRoot\.replaceChildren\(\)/);
  assert.doesNotMatch(bridge, /teamhub:open-global-profile/);
});

test("profile privacy is separately opt-in and clears on identity transition", () => {
  assert.match(bridge, /TEAMHUB_PROFILE_PRIVACY_ENABLED === true/);
  assert.match(bridge, /privacyView\?\.destroy\(\)/);
  assert.match(bridge, /if \(id !== sessionUserId\) unmount\(\)/);
  assert.doesNotMatch(html, /TEAMHUB_PROFILE_PRIVACY_ENABLED\s*=\s*true/);
});

test("own profile text posts stay separately off and clear with the main social session", () => {
  assert.match(bridge, /TEAMHUB_PROFILE_TEXT_POSTS_ENABLED === true/);
  assert.match(bridge, /textPostsView\?\.destroy\(\)/);
  assert.match(bridge, /mountProfileTextPostsView\(\{root:postsRoot,supabase:db,sessionUserId/);
  assert.match(bridge, /TEAMHUB_PROFILE_TEXT_POST_PUBLICATION_ENABLED === true/);
  assert.match(bridge, /publicationEnabled:textPostPublicationEnabled === true/);
  assert.doesNotMatch(html, /TEAMHUB_PROFILE_TEXT_POST_PUBLICATION_ENABLED\s*=\s*true/);
  assert.doesNotMatch(html, /TEAMHUB_PROFILE_TEXT_POSTS_ENABLED\s*=\s*true/);
});

test("public profile post viewer has its own opt-in and is cleared with the preview", () => {
  assert.match(bridge, /TEAMHUB_PUBLIC_PROFILE_TEXT_POSTS_ENABLED === true/);
  assert.match(bridge, /mountPublicProfileTextPostsView\(/);
  assert.match(bridge, /publicPostsView\?\.destroy\(\)/);
  assert.doesNotMatch(html, /TEAMHUB_PUBLIC_PROFILE_TEXT_POSTS_ENABLED\s*=\s*true/);
});

test("post reaction controls require a separate browser opt-in", () => {
  assert.match(bridge, /TEAMHUB_PROFILE_TEXT_POST_REACTIONS_ENABLED === true/);
  assert.match(bridge, /reactionsEnabled:publicTextPostReactionsEnabled === true/);
  assert.doesNotMatch(html, /TEAMHUB_PROFILE_TEXT_POST_REACTIONS_ENABLED\s*=\s*true/);
});

test("own post editing is disabled without its separate browser flag", () => {
  assert.match(bridge, /TEAMHUB_PROFILE_TEXT_POST_EDITING_ENABLED === true/);
  assert.match(bridge, /editingEnabled:textPostEditingEnabled === true/);
  assert.doesNotMatch(html, /TEAMHUB_PROFILE_TEXT_POST_EDITING_ENABLED\s*=\s*true/);
});

test("post removal requires its separate default-off browser flag", () => {
  assert.match(bridge, /TEAMHUB_PROFILE_TEXT_POST_REMOVAL_ENABLED === true/);
  assert.match(bridge, /removalEnabled:textPostRemovalEnabled === true/);
  assert.doesNotMatch(html, /TEAMHUB_PROFILE_TEXT_POST_REMOVAL_ENABLED\s*=\s*true/);
});

test("post comments require a separate browser opt-in", () => {
  assert.match(bridge, /TEAMHUB_PROFILE_TEXT_POST_COMMENTS_ENABLED === true/);
  assert.match(bridge, /commentsEnabled:publicTextPostCommentsEnabled === true/);
  assert.doesNotMatch(html, /TEAMHUB_PROFILE_TEXT_POST_COMMENTS_ENABLED\s*=\s*true/);
});

test("My Comments management is independently off and cleared with the signed-in shell", () => {
  assert.match(bridge, /TEAMHUB_PROFILE_TEXT_POST_COMMENT_REMOVAL_ENABLED === true/);
  assert.match(bridge, /if \(ownCommentsEnabled === true\)/);
  assert.match(bridge, /ownCommentsView\?\.destroy\(\)/);
  assert.doesNotMatch(html, /TEAMHUB_PROFILE_TEXT_POST_COMMENT_REMOVAL_ENABLED\s*=\s*true/);
});

test("public rating badge is independently off and scoped to the opened preview", () => {
  assert.match(bridge, /TEAMHUB_PUBLIC_PROFILE_RATING_BADGE_ENABLED === true/);
  assert.match(bridge, /profileRoot\.append\(card\);[\s\S]*mountPublicProfileRatingBadge\(/);
  assert.match(bridge, /publicRatingBadge\?\.destroy\(\)/);
  assert.match(bridge, /card\.parentNode===pinnedRoot/);
  assert.doesNotMatch(html, /TEAMHUB_PUBLIC_PROFILE_RATING_BADGE_ENABLED\s*=\s*true/);
});
