# First response to an employee assignment (draft)

This POST route is off unless `TENANT_EMPLOYEE_ASSIGNMENT_RESPONSE_ENABLED` is explicitly set to `true`. The SQL draft still grants no execute to browser or service API roles. Keep both off until trigger behavior, result type and grants are verified on isolated staging.

With the current employee bearer session, send only
`{company_id,assignment_id,result,employee_note}`. The result is one of
`accepted`, `refused`, `no_answer`, `needs_time`, `wrong_number`.
The note is required as a key, with null or at most 2,000 characters.
A confirmed reply returns the exact company, assignment ID and result without
contact data or the note. A 409 requires a refresh of the current company’s
assignment list; resolved assignments cannot be edited or written again.
No new assignment expiry rule is assumed; the row must still be pending and
the effective company task setting allows responding.
