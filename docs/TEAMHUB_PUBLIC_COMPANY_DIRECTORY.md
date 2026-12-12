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
