# Private note creation (isolated draft)

The flag is off by default and the Edge accepts only its independently paired
isolated origin. It checks the verified user identity and any enrolled MFA.
The new SQL drafts ship with **no** application role grant. Only the disposable
Auth/PostgREST test grants access to the wrapper. Before any hosted grant,
verify the exact notebook table, existing policies/writers, and equivalent
session assurance on every path that could call the SQL wrapper directly.
The Edge flag and CORS are not SQL authorization.

Send only a selected company ID, a stable version-4 request UUID, an optional
title (explicit null if omitted), and body. Retry an uncertain exact request
with its original ID and unchanged text, or reconcile it with the scoped
notebook first. The receipt includes only company ID, note ID, and private
visibility. This is not an edit, delete, publication, task, or audience API.
