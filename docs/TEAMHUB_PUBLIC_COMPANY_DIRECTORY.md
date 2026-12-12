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
