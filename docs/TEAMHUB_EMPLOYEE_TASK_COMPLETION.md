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

This draft does not reopen the legacy notebook writer or change production flags. The isolated preview builder can add the Today
button with `TEAMHUB_EMPLOYEE_COMPANY_TASK_COMPLETION_ENABLED=true`. It is
independent of the backend flag, requires an explicit company workspace,
and uses an exact current session and a deliberate confirmation. The task
list refreshes after a receipt or conflict. Verify real notebook columns,
policies and update hooks in isolated staging before enabling a route.

The [native operational fixture](TEAMHUB_NATIVE_OPERATIONAL_ACCEPTANCE.md)
runs the actual completion handler against real loopback Auth and PostgREST
when both are configured. Reads use the actual tenant guard with an own-row
fixture policy. It verifies microsecond revision conflicts, retry without a
second update, correct employee read-back, the other company's unchanged
task, and the original note unchanged. The table projection is synthetic;
this test is not a claim about deployed notebook hooks. New row creation
remains closed until those INSERT hooks are reviewed.
