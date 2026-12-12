# Employee task completion (isolated preview only)

This path uses the existing private personal notebook's task row, not a
project, assigned task system, shared note, or new task table. It is disabled
by default. To verify in isolated staging, review
`20261213_company_employee_task_completion.sql.draft` after the company
membership, tenant notebook and modules drafts. The endpoint additionally
requires the verified staging origin and
`TENANT_COMPANY_EMPLOYEE_TASK_COMPLETION_ENABLED=true`.

The server checks the authenticated active member, selected company,
enabled Tasks module and private task owned by that employee. It accepts
only the company ID, task ID and exact displayed update/create timestamp.
A stale incomplete task requires a refresh. An already completed matching
task returns its current state without reapplying a write. The exact row
has its completion flag and timestamp changed together, and an unexpected
row change rolls back the transaction. No note text, task sharing,
reassignment, creation, reopening or project link is changed.

This draft does not reopen the legacy notebook writer or add an employee
button yet. Validate real notebook columns, policies and update hooks in an
isolated environment before enabling any route.
