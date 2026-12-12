# Public company directory preview

This read-only slice of the public-companies candidate reuses the private
publication table. It returns only selected publication fields for active
companies, with 25 results per page and no logo payload in directory lists.
The profile can display one validated PNG within 128 KiB and 512 pixels per
side. No publishing, recruiting, personal CV sharing, job search, or
company membership actions are included. Do not apply the broader candidate
draft on top of this draft; its existing publication table must be reconciled.

Default off. Only on an isolated, paired preview, apply the draft, configure
the existing exact staging origin/backend binding, set the Edge flag
`TENANT_PUBLIC_COMPANY_DIRECTORY_ENABLED=true`, and build with
`TEAMHUB_PUBLIC_COMPANY_DIRECTORY_ENABLED=true`. The read is anonymous with
the isolated project's browser publishable key. Configure the public Edge
route to allow anonymous calls only for isolated acceptance of this read;
no hosted gateway settings have been provisioned or verified.
Browser test uses the real page and Edge handler with a synthetic adapter,
separate from tests of the actual local SQL and its grants.

### Publication editor service draft

Apply `20261212_company_public_page_editor.sql.draft` after the read-only
directory draft. The separate editor service uses the same exact staging
origin and requires `TENANT_COMPANY_PUBLIC_PAGE_EDITOR_ENABLED=true`.
It verifies the signed-in, verified account and its existing MFA, then the
database checks the exact active company owner/admin in the same transaction
as the mutation. There is no direct client execute grant. Editor actions are
get, save hidden text, publish an exact reviewed revision, and hide an exact
revision. Hide before editing a published page; revision conflicts require a
reload. Each mutation records the actor and timestamp privately. Logo editing,
browser controls, recruitment and hosted gateway acceptance are not included.

The isolated personal account UI may enable the editor separately with
`TEAMHUB_PERSONAL_WORKSPACE_PUBLIC_EDITOR_ENABLED=true` alongside the personal
account/list preview flags. Only an explicit company selection opens its
editor. Save keeps text hidden; publish previews and confirms the exact
saved text, not any unsaved input. Hide requires confirmation as well.
Switching companies or signing out discards in-flight display results.
After an uncertain outcome, reload the state instead of resending a mutation.

### Message-only expression of interest (service draft)

The isolated submission service is separately disabled by default. Apply
`20261212_company_interest_submit.sql.draft` after the directory draft and
use `TENANT_COMPANY_INTEREST_SUBMIT_ENABLED=true` only on the paired isolated
backend. Only a confirmed signed-in account may submit, including MFA where
enrolled. No membership is required or created. Only an active published page
can receive an explicit message of 1–1000 characters. While it remains
available, repeating the same message returns the same private receipt;
a different message for that company is rejected. Hiding a page prevents
new submissions and retry reads. No CV, attached files, mail, notifications,
recruiter inbox, listing of other requests, or hosted activation is included.
Reconcile any future recruiting candidate against this private table rather
than applying a duplicate table draft.

### Private owner inbox (service draft)

Apply `20261212_company_interest_inbox.sql.draft` after the message submission
draft. The separately disabled Edge route requires
`TENANT_COMPANY_INTEREST_INBOX_ENABLED=true` on the paired isolated backend,
a verified account (and existing MFA where enrolled), and active **owner**
membership of the exact requested company. Public hiding does not erase
previously received messages. Pages return at most 25 entries and a cursor
using the exact server timestamp and request ID; never round the cursor
through browser date formatting. No applicant metadata, CV, delegated role,
browser inbox, reply controls, or notification delivery is included.

The private inbox may be separately enabled in the isolated personal preview
with `TEAMHUB_PERSONAL_WORKSPACE_INTEREST_INBOX_ENABLED=true` and the personal
account/list flags. It opens only after explicitly choosing an owned company.
The browser renders message/date only, drops previous rows on scope/permission
changes, and copies the exact pagination cursor without rounding.

The application-form preview also needs the public directory and personal
signup preview flags, plus `TEAMHUB_PERSONAL_COMPANY_INTEREST_SEND_ENABLED=true`.
The public page links only its slug. In the verified personal area a published
page is rechecked before the user reviews and confirms their exact message.
An uncertain result retains only the same in-memory submission for retry.
This does not send mail, attach a CV, or grant membership.

### Optional reviewed CV text (service draft)

Apply `20261212_company_interest_cv_consent.sql.draft` after the personal CV
and message-only drafts, and keep that order. Only with
`TENANT_COMPANY_INTEREST_CV_ENABLED=true` on the isolated sender can a
request provide a `reviewed_cv` object; each key is an explicitly selected
field and its value is the exact text the applicant reviewed. Matching own
saved text is copied once; mismatches require a fresh review. The message-only
signature remains valid; an empty selection shares nothing. Retries cannot
change what was shared. No applicant photo, document, email, automatic CV
exposure, or inbox/preview rendering of attachments is included.

The personal applicant preview can expose text selection with
`TEAMHUB_PERSONAL_COMPANY_INTEREST_CV_ENABLED=true` alongside both the public
directory and message-send preview flags. It loads the existing own CV only
when requested, defaults every field to unselected, and shows exact chosen
text before confirmation. A changed saved CV requires a new selection and
confirmation. A CV read error does not stop message-only submission.

### Owner-only shared text detail (service draft)

After the CV consent draft, apply the separate
`20261212_company_interest_shared_cv_read.sql.draft` in isolation. The service
requires `TENANT_COMPANY_INTEREST_SHARED_CV_READ_ENABLED=true` on the exact
paired staging backend plus verified ownership of the requested company.
The exact company and request IDs select a single snapshot. It never joins
the current CV and returns only the six allowed consented text fields, or an
empty object for a message-only request. No changes to inbox lists or client
grants, and no recipient UI or hosted rollout in this slice.

For isolated owner inbox previews, set
`TEAMHUB_PERSONAL_WORKSPACE_INTEREST_SHARED_CV_ENABLED=true` alongside the
existing personal workspace list/inbox options and the independent Edge flag.
The inbox never preloads CV text. Selecting a request loads its saved,
consented text only; selecting another request or leaving the page removes it
from the UI. A message-only request has no shared CV. The toggle defaults off.
