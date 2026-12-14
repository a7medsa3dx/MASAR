# Reporting a profile post: unapplied draft

Section 6.3 calls for reporting and moderation. This first step records only a
post ID, reporting account ID, timestamp and one of four preset reasons.
It stores no copied content, comments or attachment data. A repeat does not
create a new record or overwrite the first report.

The checked-in text and photo paths use the same current post audience helper.
The draft uses it without exposing the helper or adding any permissions. It
also excludes removed posts, anonymous accounts and self-reporting. A guessed,
private, blocked or removed post shares one unavailable result. Access is
checked before duplicate handling; a retry is not a receipt lookup. The
existing audience currently means public/private, not custom groups; do not
enable a wider audience without updating and verifying the shared policy.

There is no user-facing endpoint, moderator queue, hide action, API grant, or
public count. Before activation, review report rate limits, responsible
moderators and acceptable review scope (including their evidence handling),
retention and audit policy, temporary visibility changes and the exact
server-verified identity. Verify in isolated Supabase; the local fixture is
a simulated actor exercising real draft SQL, not a hosted Auth or Storage test:

```sh
node scripts/check-profile-post-images-local.mjs
```
