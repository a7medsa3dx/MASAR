# Personal account and company features

Keep new entrypoints in platform modules. Do not extend the legacy employee
login branches or use `APP.profile` as a personal access decision.
`personal-area-route.mjs` is a default-off navigation contract. It needs a
server-verified active account of the same identity; it does not use membership
to authenticate a personal account and never grants workspace access.
The existing company dashboard gate is unchanged. In particular, an accepted
invitation adds a company membership to the same global identity.

Before connecting personal navigation, provide a verified personal identity
source that remains available without company membership. Do not use SDK
user metadata or a response that does not identify its subject. Keep public
registration and email verification behind a separate switch until isolated
checks pass. The first profile is text-based with one replaceable avatar;
PDF and other CV attachments are out of scope.

Keep published company summaries separate from company settings and from the
privileged platform registry. An authenticated non-member can eventually send
a recruiting interest request from a published company profile. This is not a
company invitation, a job listing, or a membership; the receiving company must
authorize its recruiter explicitly and no operational data is disclosed.
Job listing and search are deferred. The employee Today projects card remains
hidden until there is a real, actionable assignment from an authorized actor.

### Verified personal identity (development only)

The default-off `personal-identity` Edge handler separates personal verification
from company lookup. It uses the signed-in session's own confirmed email
identity and active profile status, without reading a company or membership
table. It requires the matching MFA assurance level if a verified factor exists.
It returns only the user's ID and confirmation state (never an email address,
company, role, profile fields or tokens); this cannot authorize workspace
access and does not create a profile. No browser route uses it by default.
The opt-in client accepts only a current, matching session and narrow reply.
Verify the actual Auth user fields, MFA state and profile contract in an
isolated staging environment before any deployment or activation decision.

### Personal signup and CV preview

The opt-in preview adds a standalone personal route using the same Supabase
Auth project and user ID, with a separate browser storage key from the employee
shell. Signup uses email, a global username and a password. The PKCE email
callback verifies the Auth account through the existing personal identity
endpoint. The service-only provisioning RPC creates the matching profile
after confirmation, using the existing unique username index. The legacy role
and employee code are empty. Personal profiles start private, undiscoverable,
and outside the workspace backfill. A username conflict after confirmation is
recoverable in the same session.

The CV stores six text fields and at most one replaceable JPEG. The browser
scales and compresses the image to at most 720 pixels per side and 256 KiB.
The Edge function decodes and re-encodes it before saving single-row private
data. Each published field and the photo need explicit consent. The exact-ID
visitor projection serves only opted-in content to verified identities,
respects bilateral blocks, and is independent of the global directory.
The personal page provides an owner edit screen and a publication preview.
There is no directory or standalone public navigation link for the visitor
component in this change.

Paste an existing invitation link from the same preview after sign-in.
Acceptance uses the existing invitation Edge endpoint and the same confirmed
Auth account. That endpoint alone adds membership. The CV remains attached to
the same person. The personal route does not open a company workspace.

For isolated setup, verify the tenant RLS and username migrations, the stable
Auth email and profile privacy drafts, and the invitation schema first.
Review the local profiles schema and the nullable legacy role/code columns
in the provisioning draft. Apply the two `20261212_personal_*` drafts to the
isolated database only. Configure email confirmation and allowlist the exact
preview callback `/personal/confirm` on that preview's origin. Open the
confirmation in the browser where registration began so PKCE can recover its
verifier. Enable `PERSONAL_IDENTITY_ENABLED` and
`TENANT_PERSONAL_SIGNUP_CV_ENABLED` only on the isolated Edge services.
Build the preview with `TEAMHUB_PERSONAL_SIGNUP_CV_ENABLED=true` in addition
to the existing explicit preview origin and backend settings.

### Isolated service acceptance

The personal signup/CV implementation at commit `e17da63` passed a Chromium
journey against real local GoTrue v2.185.0, PostgreSQL 17.9 and PostgREST 14.3
with the three checked-in Deno Edge handlers. The environment used a fresh
minimal test schema and two synthetic companies. A loopback gateway routed
requests to these services. A local SMTP sink captured the real GoTrue
confirmation message and the browser followed its link and exchanged the
PKCE code. No outbound email provider was used.

- Unconfirmed signup could not open the CV.
- The confirmed account had zero visible companies through actual PostgREST
  and RLS, including after a CV save.
- The CV persisted after reload and the replacement JPEG changed the bytes
  read back from the database through the actual Edge handler.
- The existing invitation handler accepted the invitation on the same Auth
  ID. The CV remained intact and RLS returned only the invited company.

This is acceptance against isolated local Supabase components and a fixture
schema. Hosted email delivery and the full staging schema are separate from
this run. No hosted project, employee data, or production keys were used.

### Recruiting interest integration contract (no implementation here)

The CV text allowlist is `title` (120), `bio` (1200), `experience` (3600),
`education` (2400), `skills` (1600), and `achievements` (2400 characters).
A separate explicit per-request consent selection may include these fields and
optionally the single normalized JPEG. Public visibility is not consent to
send a recruiting request. The receiving service must derive the sender from
verified Auth, validate the selected allowlist server-side, and never expose
unselected fields, raw private CV rows, Auth email, staff code, role, or tokens.
No membership or workspace access may result from interest. No PDF.

### Follow-up acceptance gates (not yet executed)

Require minimum length 8, uppercase English letter and digit in isolated Auth
configuration as well as the signup client. For local GoTrue, verify support
for GOTRUE_PASSWORD_MIN_LENGTH=8 and GOTRUE_PASSWORD_REQUIRED_CHARACTERS=ABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789
against the installed version before starting the isolated service. Test direct
Auth signup with short, missing-uppercase and missing-digit passwords using
fresh synthetic emails; require a password-specific rejection, not a UI error.
Never change hosted employee Auth settings. Re-run the browser journey with a
compliant fixture password and the full isolated schema. Test existing staff
login and company selection, zero memberships before invitation, wrong-account
and revoked invitation rejection, field privacy, image replacement and CV
persistence after invitation. Latest upstream efd7f31 adds pending invitation
revocation and changes the invitation endpoint; include those changes in the
isolated compatibility run before marking acceptance complete. The earlier
fixture-schema acceptance above is historical, not a new test result.

### Read-only company membership preview

The isolated preview can opt in with both `TEAMHUB_PERSONAL_SIGNUP_CV_ENABLED=true`
and `TEAMHUB_PERSONAL_WORKSPACE_LIST_ENABLED=true`. The list is off otherwise.
It shows names from the verified account's active memberships in active companies.
The existing memberships and companies SELECT policies remain the access boundary;
the query requests only linked company IDs and names. It is not a public directory,
does not create or switch memberships, and does not persist company details.
A confirmed invitation refreshes the list; sign-out removes it immediately when the
session ends. The membership query still needs isolated PostgREST acceptance before
rollout; Chromium's synthetic API fixture and local SQL policy checks are separate.

### Explicit company creation in preview

Company creation is a separate opt-in, `TEAMHUB_PERSONAL_COMPANY_CREATE_ENABLED=true`,
in addition to both personal preview flags above. The existing server gate
`TENANT_COMPANY_CREATION_ENABLED` must also be enabled on the isolated backend.
It uses the existing atomic `company-create` route and requires an explicit
workspace address. If a response is lost, refresh the list before retrying with
the same address; the unique address rejects a duplicate without claiming that
the first request succeeded. A verified receipt adds no automatic workspace switch.
No existing company's rules are copied or changed.

### Read-only module status

The personal preview can explicitly opt in with
`TEAMHUB_PERSONAL_WORKSPACE_MODULES_ENABLED=true` plus the signup and membership
list flags. Select a company explicitly from “My companies” to read its
module flags. This does not change the operational company or enable anything.
The preview checks owner/admin membership in the same request that returns
flags, using the existing RLS on memberships, companies and module settings.
Unconfigured modules are shown as off; missing or denied responses are not
shown as settings. This list does not imply each module is ready to run.
