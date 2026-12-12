# Public companies and recruiting interest

The dedicated `/companies.html` page provides the public directory and an exact
company page. Its public response includes only the chosen name, summary and
one sanitized PNG logo, plus a slug for navigation. It reads a dedicated
publication table, without accessing the platform registry. A hidden or
inactive company has no public page. Published names and summaries are
separate from internal company settings.

The same page uses the existing Supabase Auth project. It can reuse the
personal browser session or sign in with the same Auth account. Owners and
active admins can publish or hide a company's page. An owner can grant or
revoke recruiting access for an existing active member by account UUID.
The inbox is available only to that company owner and delegated recruiters.
An admin who has not been delegated recruiting access may edit the public
page but cannot read the inbox.

## Interface for the CV work

Optional fields are `title`, `bio`, `experience`, `education`, `skills`, and
`achievements`. The bridge reads these strings from the existing private
`personal_cvs.fields` record for the verified Auth subject. The sender checks
the fields to include per request. The server snapshots only those fields
for the receiving company. This is separate from CV public visibility.
Without the independent CV schema, a message-only request still works.
Neither the photo, attachments, email, nor internal company data enter the
recruiting snapshot. A retry returns the same receipt when the message and
field selection match. Changed retries are rejected. One request per company
and account is retained. This workflow creates no company membership.

## Isolated preview

Apply the workspace and account prerequisites and
`20261212_public_companies_interest.sql.draft` only to an isolated instance.
For the CV acceptance case, also apply the independent CV schema. Enable
`TENANT_PUBLIC_COMPANIES_INTEREST_ENABLED=true` on the isolated Edge function.
Where an actual browser calls the Edge function directly, pair the approved
staging origin and backend through the existing staging origin settings.

Set the standard preview variables in `TEAMHUB_PRO_STAGING_RUNBOOK.md`, then
set `TEAMHUB_PUBLIC_COMPANIES_INTEREST_ENABLED=true` and run
`node scripts/build-public-companies-preview.mjs <new-preview-directory>`.
This adds navigation only in the generated preview. The source page and
service are both off by default.

## Verification

- Run `node --test tests/public-companies-handler.test.mjs` for the Edge gate,
  public request shape and verified actor assignment.
- Run `TEAMHUB_PGLITE_MODULE=/path/to/pglite/dist/index.js node --test tests/public-companies-interest-sql.test.mjs`
  for the local SQL fixture.
- `tests/public-companies-browser.mjs` targets an isolated gateway at
  `127.0.0.1:19440` and preview at `127.0.0.1:19441`. Set
  `TEAMHUB_PLAYWRIGHT_MODULE`, `TEAMHUB_BROWSER_SUPABASE_SDK` and
  `TEAMHUB_FIXTURE_RECRUITER_ID`. Seed two companies with slugs `north`
  and `south` and UUID suffixes `11` and `22` as specified in the test.
  Use four synthetic verified Auth accounts under example.com with the local
  fixture passwords specified in the test. Seed North/South owners, an
  undelegated North member, and an applicant with an empty membership list
  and the two test CV fields. Route Auth, PostgREST and the checked-in
  `public-companies` Edge entry point through the loopback gateway.

The browser suite passed against actual local GoTrue, PostgreSQL,
PostgREST and Deno Edge with a synthetic schema. It covered publish/hide,
PNG logo, private CV consent, exact retry, two company inboxes, grant/revoke,
and no applicant memberships through actual tenant RLS. Hosted staging,
production rollout and a recruiter response workflow were outside this run.
