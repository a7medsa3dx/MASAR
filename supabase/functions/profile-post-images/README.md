# Private profile post PNG uploads

Uploads require `TENANT_PROFILE_POST_IMAGE_UPLOAD_ENABLED=true`. The separate
read flag continues to control list and download. Enable upload only on an
isolated Supabase target after verifying the private bucket, image foundation,
and reservation SQL drafts described in the staging runbook. A preview
origin is allowed only when its configured, separate hosted Supabase origin
exactly matches the service's runtime backend.

Send an authenticated POST to `profile-post-images` with a raw PNG body of up
to 5 MiB and these headers:

| Header | Value |
| --- | --- |
| `Content-Type` | `image/png` |
| `X-TeamHub-Post-Id` | UUID of the author's existing private post |
| `X-TeamHub-Upload-Id` | Client-generated UUID for this upload attempt |
| `X-TeamHub-Image-Slot` | Integer from 1 to 4 |

Keep the upload ID, slot and PNG bytes on retry until the service returns
`image_id`, `ordinal` and `mime_type`. A 409 indicates a changed reservation
or an occupied slot. A 429 indicates the reservation rate limit. The response
contains no Storage path or URL. Images are available through the existing
audience-checked download route after finalization.

For isolated integration testing, use synthetic author and viewer accounts.
Verify a duplicate submission returns the same image ID, a conflicting
submission fails, direct bucket access is denied, and an unauthorized viewer
cannot download a finalized image. Verify Storage metadata and grants with the
real SDK and the staged SQL. Ambiguous failures retain their reservation and
any object for an exact retry. Reclaiming abandoned uploads needs a separately
authorized workflow that checks reservation and attachment state.
