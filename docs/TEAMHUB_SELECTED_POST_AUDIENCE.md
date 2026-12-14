# Selected connections for profile posts: draft

The proposed custom audience is narrower than “all connections.” An author
could choose particular people, each with a current accepted connection to
the author. That choice applies to a single post and binds to the acceptance
record and timestamp. A cancelled or reconsidered connection does not restore
an old selection on reacceptance. Either direction of blocking, an inactive
account, the author's more restrictive profile preference, or removal of the
post prevents the draft check from allowing access. Search discovery is
independent; selecting an accepted connection does not enable search.

The base post remains private. This adds no permissions, read endpoint or
write route. The existing public/private paths are intentionally unaffected.
The codebase currently shares the text/image visibility base, but the
comments and reactions paths independently require a public parent, and
the global profile API requests public posts only. The reporting draft also
uses the existing text/image decision. A future rollout must first specify
the private/base-post transition and check the same audience on each surface
(text, attachments, comments, reactions, reports, and notifications). Keep
direct feeds and search free of selected posts. Verify that blocking cancels
the accepted connection so that an unblock cannot silently restore prior
selections. Keep edits, author-only drafts and attachment management separate
from recipient access.

Fixture: `node scripts/check-profile-text-posts-local.mjs`. It runs draft
SQL with synthetic identities; it does not verify hosted Auth or Storage.
