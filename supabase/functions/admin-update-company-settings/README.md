# Reviewed work schedule (isolated development only)

The existing settings function remains disabled by default. For a non-legacy
company with the new company attendance calendar enabled, an additional
`TENANT_COMPANY_WORK_SCHEDULE_REVIEW_ENABLED=true` requires schedule edits
to send the explicit company ID, both new hours, and an
`expected_work_schedule` containing the previous exact database values for
`work_start`, `work_end`, and `timezone` (explicit null if unset). New hours
use HH:MM, with 24:00 permitted as an end boundary. Do not combine this
operation with other settings. Do not truncate the previous time values to
display precision: any stored seconds must be compared exactly.

A successful response contains only `success` and `work_schedule` with company
ID, hours and zone. On stale data or an unconfirmed response, refresh from the
authoritative company context and ask for a fresh confirmation, not an automatic
retry. This compares and writes the two hours in one scoped database operation.
It does not change timezone, employee overrides, the legacy company behavior,
or previously recorded attendance. Separate hosted acceptance and approval
are still required; browser activation is not included.
