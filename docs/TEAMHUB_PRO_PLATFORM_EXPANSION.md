# TEAMHUB PRO — Platform Expansion Engineering Plan

## Scope approved for development

Preserve the existing attendance, employee management, sales, reporting, notes, tasks, and company operations. Extend TEAMHUB PRO into a multi-company professional platform with:

1. Global smart search for discoverable people and companies. Search starts at 3 characters, supports Arabic/English and partial name/username matches, and opens permitted profiles.
2. Professional profiles with explicit visibility/discovery controls.
3. Private-first employee achievements and ratings. The employee sees them privately first and must explicitly publish each eligible item to their profile. Confidential customer, sales, attendance, and internal company data must never be exposed as public profile content.
4. Connections and messaging: same-company colleague communication; cross-company connection requests with accept/decline before chat; follow/unfollow people and companies.
5. Company pages with logo, cover, public posts/news, and employee listings only where the employee's privacy setting permits.
6. Platform safety: verification, recommendations, block/report, moderation, and strict separation between platform administration and private company data.

## Repository and delivery safety

- Active repository: `a7medsa3dx/TeamHub-Pro`.
- Production branch: `main`.
- Development branch created from `main`: `feat/teamhub-pro-social-expansion`.
- Do not merge to `main` or deploy without explicit approval.
- Do not apply SQL, alter live Supabase tables, modify live records, or change RLS policies without showing the complete proposed change and receiving explicit approval.
- Existing app functionality and current employee/company data must remain intact.

## Read-only audit findings (2026-12-05)

- The current frontend is a single `index.html` application (~22,175 lines), with PWA assets alongside it.
- Supabase currently has a single `company_settings` row and no company registry/membership model in the public schema. The current `profiles` table has `id`, `employee_code`, `full_name`, `role`, `active`, `job_title`, `avatar_url`, and `username`; it has no platform-wide discoverability or profile-visibility settings.
- `profiles` RLS currently permits profile reads only by the profile owner or company owner. A public/global search cannot safely be implemented by weakening this table policy.
- Existing `employee_chat_messages` is an employee-to-owner thread model keyed by `employee_id`; it is not a safe direct-message/conversation model for cross-company chat.
- Existing tables have RLS enabled. New platform entities must also have RLS enabled and explicit participant/ownership checks.
- No live schema or data was changed during this audit.

## Required backend design before activation

The current database is company-centric and does not yet represent multiple companies. Cross-company functionality therefore needs a deliberate tenant model, not a UI-only change.

Proposed additions for review (not applied):

- `platform_companies`: company identity, public page fields, verification/moderation state.
- `platform_memberships`: links an authenticated profile to a company and a company role; supports active/suspended membership.
- Profile discovery/privacy fields: discoverability and profile visibility, plus a connection-visibility choice of `any_teamhub_user`, `company_only`, or `nobody`.
- `platform_connections`: directional connection requests and accepted relationships, with requester, recipient, status, and timestamps.
- `platform_follows`: follower/followed entity relationships for people and companies.
- `platform_conversations` and `platform_conversation_members`: explicit conversation membership, participant-scoped access, and support for one-to-one direct messages.
- `platform_messages`: messages readable only by conversation members, with sender identity and read state.
- `platform_profile_ratings` or achievement records: subject, author/source, period, score/category, private-by-default state, and explicit publication timestamp/consent.
- `platform_blocks` and `platform_reports`: blocking and abuse reporting.
- A narrow search RPC or Edge Function returning only approved public profile fields. It must not expose private profile fields, employee codes, customer data, sales, attendance, private chats, or internal notes.

Tenant isolation must be designed for the existing operational tables before onboarding additional companies. Existing operational records must remain attached to their current company; access must be checked server-side and enforced by RLS. Platform administrators must not automatically gain access to private operational data.

## Implementation phases

### Phase 1 — Safe platform foundation
- Define company/membership mapping for the existing company without changing live records.
- Define profile privacy/discovery model and public-field allowlist.
- Prepare a read-only compatibility/security review and a complete SQL/RLS proposal for approval.
- Build profile and global-search UI behind a feature flag; do not activate data access until the approved backend exists.

### Phase 2 — Social graph
- Connection requests, accept/decline, follow/unfollow, block/report.
- Same-company chat and cross-company chat only after an accepted connection.
- Keep the existing owner/employee chat unchanged.

### Phase 3 — Ratings and company pages
- Private ratings/achievements first; explicit per-item publish action.
- Company pages and public posts/news with moderated publishing.
- Employee listing visibility follows each employee's privacy setting.

### Phase 4 — Security and release validation
- Test RLS with owner, employee, suspended account, unrelated company member, blocked user, and unauthenticated contexts.
- Verify Arabic/English, RTL/LTR, responsive layouts, and light/dark themes.
- Run regression checks for attendance, sales, reports, notes, tasks, and existing messaging.
- Merge and deploy only after explicit approval.

## Approval gate

Before any live Supabase change, present:
1. Exact tables/columns/indexes/functions/policies to be added or changed.
2. The tenant-migration approach for existing data.
3. The full SQL and RLS policy definitions.
4. The expected impact and rollback plan.

Wait for explicit approval before applying any of it.


## Expanded tenant/security audit (read-only, 2026-12-05)

A catalog-level read-only inspection of the live project found:

- 58 public base tables; none currently has a `company_id`, `tenant_id`, or `organization_id` column. The current operational schema is therefore not tenant-partitioned at the row level.
- 192 RLS policies exist in the public schema. Existing policies commonly rely on the single-company `is_owner()` model and/or `auth.uid()`; these cannot simply be reused for multiple companies without adding membership-aware predicates.
- Supabase security lint currently reports 10 `SECURITY DEFINER` functions executable by `anon`, as well as authenticated-callable privileged functions. This is a pre-existing security review item and must be triaged function-by-function; blindly revoking access could break current attendance and application workflows.
- The current `profiles` policy is intentionally private (self or owner read). Do not broaden it for search. Search must use a purpose-built, narrow public projection/RPC or Edge Function that enforces discoverability, account status, blocks, and field allowlists.
- The existing `employee_code` uniqueness is currently table-local; the platform-wide username requirement must be enforced globally in a dedicated identity namespace/unique index after collision analysis, while employee codes remain company-scoped.

### Tenant migration implications

The first database migration must establish a canonical company record for the existing business and map every existing profile and operational row to that company before any second company can be onboarded. Because all 58 current tables lack a tenant key, the migration inventory must classify each table as (a) company-owned, (b) user-owned, (c) platform-global/reference, or (d) derived/audit data. Foreign-key chains and trigger/RPC behavior must be mapped so tenant identity cannot be forged or changed by clients. RLS policies must then verify active membership in the row's company for every read/write path, including nested child tables and privileged functions.

No tenant columns, records, policies, grants, functions, or live data were changed. The above are findings and design requirements only.


## Relationship, trigger, view, and RPC dependency audit (read-only, 2026-12-05)

### Referential integrity
- The live schema contains 100 foreign-key constraints across 51 child tables and 18 referenced tables.
- Most operational records reach a person through `profiles.id`; many child tables reach their parent record through a second FK. Tenant enforcement must validate the tenant of both sides of each relationship, not only the row being written.
- Examples of critical chains: `daily_reports -> profiles`, `daily_report_customers -> daily_reports -> profiles`, `daily_report_customer_apps -> daily_report_customers`; `employee_customers -> profiles/master_customers/ad_campaigns`, `employee_customer_apps -> employee_customers`; `sales_transactions -> profiles`, `customer_sale_executions -> sales_transactions/employee_sale_requests/master_customers`; and notes/chat/reactions/replies through their parent rows.
- Before tenant migration, inventory and reconcile all composite/atypical FKs. The current catalog includes unusual multi-column constraints around employee chat reply threading and employment terms acknowledgements/responses; do not drop or rewrite these as part of a broad automated migration.

### Trigger dependency groups
- Attendance: attendance insert/update triggers apply deductions and mirror late-attendance alerts.
- Sales/customer identity: employee customer intake/normalization, synchronization to master customer records, app synchronization, identity-conflict tracking, and assignment alerts.
- Employee communications: note sharing scope, note due guards, note reaction alerts, manager/deduction/smart-message mirroring into employee chat.
- HR/policy: leave-limit enforcement, employment-term publication/immutability, and policy vote processing.
- Platformization must preserve trigger behavior while ensuring each trigger derives tenant identity from trusted parent ownership and cannot synchronize records across tenants. Trigger functions must be audited individually before any tenant-aware rewrite.

### Views and derived data
The public schema includes views such as `campaign_summary`, `master_app_summary`, `master_customer_employee_apps`, `monthly_company_sales_performance`, `monthly_employee_sales_performance`, and `owner_customer_overview`. Several are company-wide or owner-oriented aggregations. Each view must be reviewed for invoker/definer security behavior and tenant filtering; adding tenant columns to base tables alone does not make existing aggregates tenant-safe.

### Security-definer RPC review
- The 10 security-definer functions with anon execute grants are not all equivalent. Some explicitly require `auth.uid()` and bind the requested employee to the caller (e.g. daily-report eligibility, attendance check-in/out, employee ownership, active-employee checks, avatar update); one admin-oriented voting function checks owner role. Others, including a missing-checkout notification helper, need closer review of why anonymous execution is granted and whether it is intended.
- Do not mass-revoke EXECUTE grants. Build an explicit per-function matrix of caller identity, tenant scope, input validation, side effects, search_path safety, and required grants, then test existing workflows before changing any grant.
- Some security-definer functions set `search_path` to `public` only; others use an empty or explicit path. Any rewrite must schema-qualify objects and use a safe fixed search_path to avoid object-shadowing risks.

### Global username uniqueness — existing state
The live `profiles` table already has two unique indexes enforcing case-insensitive username uniqueness: `profiles_username_global_unique_idx` on `lower(btrim(username))` and `profiles_username_lower_uidx` on `lower(username)`. The first also trims whitespace. This means global uniqueness is already enforced at the database index level for the existing profile namespace; do not add a third index. The two overlapping indexes are redundant candidates for a later reviewed cleanup, not an immediate change. `employee_code` currently has a unique index on the table and must become company-scoped only after tenant identity is introduced and collisions are checked.

## Proposed tenant classification and migration sequence (proposal only)

### Classification
- Company-owned operational data: attendance, schedules, leave, reports, campaigns, sales, employee customer records, assignments, deductions, HR terms, company targets, notes/tasks, manager alerts, work-policy content, custom sections/records, and employee chat/preferences. These require a direct tenant key or an unambiguous, enforced path to a tenant-owned parent.
- User-owned identity/preferences: `profiles` identity and personal settings, avatar, chat preferences, push subscriptions. A person may eventually have multiple memberships; user identity must not be duplicated per company. Membership-specific role, employee code, employment status, and job title belong in `platform_memberships`, not in the global identity row.
- Company configuration: `company_settings` must transition from a single-row singleton assumption to one settings record per company; app-wide settings must be classified key-by-key as platform-global or company-specific.
- Platform-global/reference data: application/reference catalogs only if confirmed to be shared; otherwise clone or scope them per company. This classification must be explicit rather than inferred from table names.
- Derived/audit data: views, summary data, notifications, audit rows, and trigger-created records inherit tenant scope from their source row and must not be independently exposed without tenant filtering.

### Safe rollout order
1. Freeze a baseline: schema dump, row counts, constraints, policies, grants, trigger definitions, function definitions, view definitions, and storage bucket policies.
2. Add the platform company registry and memberships in a non-production migration branch; create one canonical company for the existing operation and map the current owner/employees to it.
3. Add nullable tenant keys to company-owned root tables first, backfill every existing row to the canonical company, validate zero unmapped rows, then enforce NOT NULL and tenant-aware unique constraints.
4. Propagate tenant identity to dependent tables with composite foreign keys or validated parent joins; reject mismatched parent/child company IDs. Preserve all existing IDs and business history.
5. Rewrite RLS around active membership and role within the row's company; test owner, employee, suspended member, unrelated tenant, anonymous, and platform moderator separately.
6. Rewrite triggers, RPCs, views, Edge Functions, Storage policies, Realtime publication access, and frontend queries to carry tenant context from trusted membership. Client-supplied company IDs are never authority.
7. Introduce global search through a dedicated allowlisted RPC/Edge Function. It returns only public fields for discoverable active profiles/companies and applies block/visibility rules; never query the private `profiles` table directly from global search.
8. Run regression tests for all current workflows and tenant-crossing negative tests. Only then enable multi-company onboarding behind a feature flag.

### Explicit unresolved checks before a production SQL proposal
- Export and review complete table definitions and all constraints, including check constraints, unique constraints, generated columns, and composite FKs.
- Review all 192 RLS policies in table groups with the full policy expressions and test cases, not just policy counts.
- Inspect Storage bucket/object policies and Edge Function authorization, including employee account create/reset/update and attendance endpoints.
- Inspect Realtime publications and subscriptions, scheduled jobs, and any external integrations that bypass normal RLS.
- Confirm how the existing company is represented in application configuration and whether all 58 tables contain only this company's operational data.

**No live database objects, policies, grants, records, or deployments were modified. This section is an engineering proposal, not executable migration SQL.**


## Storage, Realtime, Edge Function, and RLS surface audit (read-only, 2026-12-05)

### RLS policy shape
- The 192 public policies are spread across the 58 public tables. The current policy model repeatedly delegates company-wide access to `is_owner()` and employee self-access to `auth.uid()`. Those predicates are single-company assumptions; future policies must bind each row to the active company membership and then apply the existing role/ownership rule inside that tenant.
- Do not replace all `is_owner()` calls with a broad platform-admin check. A platform moderator/admin must not inherit company owner access to attendance, sales, customers, payroll/terms, notes, or private chat.
- Parent/child tables require tenant-consistent policies. For example, access to `daily_report_customer_apps` must prove access to its customer and report, and access to chat reactions/replies must prove access to the parent message/thread.

### Storage
- Current object policies use the single-company helpers `is_owner()` and `is_active_employee()`, or user-ID folder prefixes.
- `company-media` has public read. This is suitable only for intentionally public assets; it must not become a container for private company documents when multiple companies are onboarded.
- `employee-chat-files` access is currently based on owner or a user-ID folder prefix. A future direct-message model must authorize file reads/writes through conversation membership, not merely uploader identity.
- `employee-signatures` is scoped to the owner or the employee's own user-ID folder. Preserve its private status and make company membership/authorized HR access explicit.
- Storage object names and bucket policies need a tenant-aware path/authorization scheme; bucket names alone do not isolate companies.

### Realtime
Current `supabase_realtime` publication includes `customer_sale_executions`, `employee_chat_messages`, `employee_daily_notes`, `employee_note_reactions`, `employee_note_replies`, and `employee_sale_requests`. Realtime subscriptions must be tested for tenant leakage and remain subject to table RLS. New social messages should be published only after conversation-member authorization is implemented.

### Edge Function sample reviewed: `admin-create-employee`
- The function has JWT verification disabled at the gateway but explicitly validates the bearer token with `auth.getUser`, then checks that the caller has an active `owner` profile using the service-role client. It validates username/code/name/password and relies on database uniqueness as the final race-safe guard; profile insert failure triggers Auth user cleanup.
- This is a manual-auth pattern, not an unauthenticated endpoint. It must be retained or strengthened deliberately during multi-company conversion: replace global owner assumption with an authorized company membership role, set the membership/company from trusted server-side context, and never accept a client-supplied company ID as proof of authority.
- The employee-code check and username pre-check are convenience checks only; the unique database constraints remain the authoritative concurrency protection. The username lookup should normalize consistently with the database index.

### Next security implementation artifact
Before generating the full migration SQL, create a per-table tenant map containing: ownership class, tenant root or derivation path, parent FK chain, existing RLS predicate, triggers, views/RPC dependencies, storage/realtime exposure, backfill source, and negative cross-tenant test. This is required to avoid breaking the existing attendance, sales, HR, and messaging workflows.


## Initial 58-table tenant ownership matrix (proposal only)

| Existing table | Proposed ownership / tenant derivation | Notes |
|---|---|---|
| `ad_campaigns` | Company-owned root | `created_by` is an actor, not tenant authority |
| `app_settings` | Unclassified key-by-key | Split platform-global keys from company configuration |
| `application_types` | Company catalog by default; global only if deliberately shared | Avoid one company's custom catalog changing another's |
| `attendance` | Company-owned; derive from `employee_id -> membership` | GPS and attendance remain private |
| `attendance_deduction_settings` | Company-owned configuration | One configuration set per tenant |
| `company_settings` | Company-owned root/configuration | Replace singleton assumption with company FK |
| `custom_sections` | Company-owned root | |
| `custom_fields` | Child of `custom_sections` | Enforce same-tenant section |
| `custom_records` | Child of `custom_sections`; creator is actor | Enforce same-tenant section and creator membership |
| `customer_assignments` | Company-owned; employee and master customer must share tenant | Validate both assignee and assigner memberships |
| `customer_identity_conflicts` | Company-owned; derive through employee customer and master customer | Do not permit cross-company customer identity matching |
| `customer_sale_executions` | Company-owned; validate employee, sale request, transaction, and master customer tenant | All linked records must resolve to the same tenant |
| `daily_report_customer_apps` | Child of daily-report customer | Parent chain determines tenant |
| `daily_report_customers` | Child of daily report | Parent chain determines tenant |
| `daily_report_deduction_settings` | Company-owned configuration | |
| `daily_report_deferrals` | Company-owned; employee and creator are tenant members | |
| `daily_report_exemptions` | Company-owned; employee and creator are tenant members | |
| `daily_reports` | Company-owned; employee and campaign must share tenant | |
| `employee_chat_messages` | Company-owned legacy thread; employee and sender must be members | Preserve legacy owner/employee thread; new DMs use separate conversation tables |
| `employee_chat_preferences` | User-owned preference | Identity preference, not company membership |
| `employee_chat_reactions` | Child of chat message; reactor must be authorized thread participant | |
| `employee_customer_apps` | Child of employee customer; catalog item must be same tenant or approved global reference | |
| `employee_customers` | Company-owned; employee, campaign, master customer, source report same tenant | Sensitive customer information |
| `employee_daily_notes` | Company-owned; author and permitted audience must be members | Preserve public/private sharing only within intended scope |
| `employee_days_off` | Company-owned; employee and creator are members | |
| `employee_deduction_notifications` | Child of deduction and employee | |
| `employee_deductions` | Company-owned; employee is a member | |
| `employee_employment_acknowledgements` | Company-owned; terms and employee must belong to same tenant | Preserve composite relationship integrity |
| `employee_employment_responses` | Company-owned; terms and employee must belong to same tenant | Preserve composite relationship integrity |
| `employee_employment_terms` | Company-owned; employee and creator are members | Compensation and terms are private HR data |
| `employee_leave_settings` | Company-owned; employee is a member | |
| `employee_note_audience` | Child of note; audience user must be eligible member | |
| `employee_note_reactions` | Child of note; reactor must be eligible member | |
| `employee_note_replies` | Child of note; employee/owner actor must be same-tenant participants | |
| `employee_push_subscriptions` | User-owned device endpoint | Notification payload must still respect company membership and authorization |
| `employee_sale_requests` | Company-owned; employee and reviewer are members | |
| `employee_smart_message_deliveries` | Company-owned; recipient is a member | |
| `employee_smart_messages` | Company-owned; target employee is a member | |
| `employee_task_settings` | Company-owned; target employee and creator are members | |
| `employee_task_settings_audit` | Company-owned; target employee and changer are members | |
| `employee_work_schedules` | Company-owned; employee is a member | |
| `leave_requests` | Company-owned; employee and reviewer are members | |
| `leaves` | Company-owned; employee and reviewer are members | |
| `manager_alerts` | Company-owned; employee target and actor scope must be validated | |
| `master_customer_apps` | Child of master customer; application catalog must be same tenant or approved global | |
| `master_customers` | Company-owned customer identity | Never globally share customer records between companies by default |
| `monthly_company_targets` | Company-owned root | Unique key becomes (company_id, month_start) |
| `monthly_employee_targets` | Company-owned; employee is a member | Unique key becomes (company_id, employee_id, month_start) |
| `profiles` | Global person identity | Move company role, employee code, job title, employment status to memberships; retain global username uniqueness |
| `sales_transactions` | Company-owned; employee and creator must be members | |
| `work_policy_acknowledgements` | Company-owned; release and employee must share tenant | |
| `work_policy_articles` | Child of work-policy release | |
| `work_policy_proposals` | Company-owned; base release/article and creator must share tenant | |
| `work_policy_releases` | Company-owned root | Published-version uniqueness becomes tenant-scoped |
| `work_policy_round_members` | Child of vote round; employee must be tenant member | |
| `work_policy_vote_rounds` | Child of proposal | |
| `work_policy_votes` | Child of vote round; voter must be eligible tenant member | |
| `work_schedules` | Company-owned; employee is a member | |

This matrix is an initial ownership classification based on current column names and FK relationships. It is not a final DDL plan: each row still requires validation against actual data, all constraints, policies, triggers, and frontend/Edge Function usage. In particular, global-vs-company scope for `app_settings` and `application_types` must be decided explicitly before migration.

## Role and permission matrix (design baseline; not active)

### Role definitions
- Anonymous: no authenticated session.
- Authenticated without active membership: valid platform identity, but no active company membership.
- Employee member: active employee membership in the relevant company.
- Company owner/admin: active administrative membership; authority is limited to that company.
- Platform moderator: platform safety/verification role; it does not imply company membership or company-data access.
- Suspended/inactive member: membership is inactive/suspended; no operational access through that membership.

### Permission matrix
| Action / data | Anonymous | No active membership | Employee member | Company owner/admin | Platform moderator | Suspended/inactive |
|---|---|---|---|---|---|---|
| Discover/search people | Public discoverable allowlist only | Same, if platform account eligible | Same | Same | Same; moderation metadata only | Public only if global account remains eligible |
| Public profile | Published fields only | Published fields only | Published fields only | Published fields only | Published fields plus narrowly scoped moderation indicators | Published fields only |
| Private profile fields | No | No | Self; colleague fields only if authorized | Own-company fields required for admin duty | No by default; audited support grant only | No |
| Public company page | Published content | Published content | Published content | Published content plus own-company page controls | Moderation queue/actions only | Published content |
| Internal company directory | No | No | Active same-company colleagues, visibility permitting | Active members of own company | No by default | No |
| Connection request | No | If platform access and recipient settings allow | If recipient allows; block rules apply | Same; no admin bypass | No moderator bypass | No |
| Accept/decline request | No | Own inbound request only if enabled | Own inbound request | Own inbound request | No | No |
| Follow/unfollow | No | If platform access enabled | Yes, subject to blocks | Yes | Ordinary-user rules only | No |
| Direct messages | No | No absent an eligible relationship | Same-company authorized chat; cross-company only after accepted connection | Own-company authorized chat; cross-company only after accepted connection | No by moderator role | No |
| Ratings/achievements | Published items only | Published items only | Own private items; explicit publish; shared items | Authorized own-company evaluation workflow; no publishing for employee absent consent | Reported public content moderation only | No private items |
| Block/report | Report public content | If platform account enabled | Yes | Yes | Process reports; no silent bypass of blocks | No new interactions |
| Attendance | No | No | Own records | Own-company authorized HR/admin scope | No | No |
| Sales/customers | No | No | Same-company records permitted by job role | Own-company admin scope | No | No |
| HR/leave/terms | No | No | Own records and permitted workflows | Own-company HR/admin scope | No | No |
| Reports/targets | No | No | Own reports and explicitly shared metrics | Own-company reports/configuration | No | No |
| Notes/tasks | No | No | Own and explicitly shared same-company items | Own-company management scope | No | No |
| Private files/signatures | No | No | Own and authorized same-company files | Own-company files for authorized duties | No by default | No |
| Manage company members/settings | No | No | No | Own company only | No; verification is separate platform action | No |
| Platform moderation | No | No | No | No unless separately assigned | Yes, least-privilege and audited | No |

### Mandatory authorization invariants
1. Company role is valid only with active membership for the exact tenant owning the row.
2. Owner/admin authority never crosses companies. Platform moderator is not a company owner.
3. Client-supplied company, employee, sender, recipient, parent, or storage identifiers are not proof of authority. Derive actor from validated JWT and tenant from trusted membership/parent rows.
4. Suspended membership loses operational access immediately. A person active in another company may access only that other company.
5. Global search uses a narrow allowlisted projection and never grants direct read access to private profiles.
6. Blocks apply to discovery/contact actions. Pending connection is not messaging permission; accepted connection is required for cross-company DMs.
7. Moderator access to private company data requires a separately approved, time-limited, reason-coded, audited support grant. No default grant exists.
8. Service-role Edge Functions must re-check actor, membership, role, tenant, target ownership, and action on every request; service role bypasses RLS.

## Cross-tenant and platform authorization test plan (required before multi-company activation)

### Test fixtures
Use isolated synthetic tenants A and B. Each has an owner/admin, active employees, a suspended member, attendance, sales, customer, report, notes/tasks, private files, and chat participants. Add a moderator with no company membership, an authenticated identity with no active membership, an anonymous client, and users with blocked, pending, and accepted relationship states.

### RLS and tenant-boundary negative tests
- [ ] Tenant A employee SELECT against every tenant-B operational root and child table returns zero rows.
- [ ] Tenant A employee INSERT/UPDATE/DELETE using tenant-B company ID is rejected.
- [ ] Tenant A owner/admin cannot read or mutate tenant-B attendance, sales, customers, reports, HR, notes, tasks, or files.
- [ ] Platform moderator cannot query private operational rows through tables, views, RPCs, SECURITY DEFINER functions, or Realtime.
- [ ] No-membership and suspended-membership users cannot access operational data.
- [ ] A user suspended in A but active in B can access B only.
- [ ] Anonymous clients cannot read private profiles, operational tables, or private objects.
- [ ] Test SELECT/INSERT/UPDATE/DELETE independently; verify USING and WITH CHECK and prevent tenant reassignment.

### Forged identifiers and relational integrity
- [ ] Forged company ID cannot grant access or create a cross-tenant row.
- [ ] Forged employee ID cannot create attendance, sales, reports, notes, or tasks for another user without explicit company permission.
- [ ] Forged parent ID cannot attach a child row to a parent in another tenant.
- [ ] Forged sender/recipient IDs cannot impersonate or redirect notifications.
- [ ] Composite FKs or equivalent trusted validation reject child-parent tenant mismatch.
- [ ] Employee, reviewer, assignee, campaign, customer, sale, and report references resolve to the same tenant where applicable.
- [ ] Username remains globally unique after consistent case/whitespace normalization; employee codes become tenant-scoped only after approved migration.
- [ ] Concurrent duplicate username creation is rejected by the unique index, not just a preflight lookup.

### Social graph and discoverability
- [ ] Search returns only active, discoverable profiles and approved public fields.
- [ ] Search excludes employee codes, login aliases, phone/email, private profile metadata, attendance, customer/sales data, private ratings, and internal notes.
- [ ] Private profiles are omitted from search and cannot be opened by guessing IDs.
- [ ] Blocks prevent search/contact actions per policy and cannot be bypassed through alternate endpoints.
- [ ] Pending connection cannot create a conversation or send a DM.
- [ ] Accepted connection enables only the intended pairwise conversation; declined request does not.
- [ ] Unfollow does not change connection status; block overrides follow/connection and stops new delivery.
- [ ] Company employee listings honor each employee's visibility setting.

### Storage and signed URLs
- [ ] Tenant A cannot list, upload, overwrite, delete, or download tenant-B private objects by guessing bucket/path.
- [ ] Changing path prefix or metadata cannot move an object into another tenant's authorization scope.
- [ ] Employee signatures remain private; access is limited to employee and explicitly authorized same-company HR roles.
- [ ] DM attachments require current conversation membership; uploader identity alone is insufficient.
- [ ] Revoked membership/block/conversation access prevents new signed URL issuance; signed URL lifetime is bounded.
- [ ] Public company media contains only intentionally public assets, never private HR/customer/chat documents.

### Realtime and notifications
- [ ] Tenant-A subscriptions never receive tenant-B events for every published table.
- [ ] Parent/child event payloads do not leak data through nested IDs or fields.
- [ ] Suspended members and removed conversation participants stop receiving subsequent events.
- [ ] Push recipient is derived from the authorized source row, never a client-supplied recipient.
- [ ] Lock-screen previews obey privacy settings and do not disclose confidential content by default.
- [ ] Platform moderator receives no company events by virtue of moderator role.

### Edge Functions and privileged paths
- [ ] Every endpoint validates method, JWT/session, global account status, active membership, role, and target tenant as applicable.
- [ ] Every service-role query is scoped using server-derived actor/membership context.
- [ ] Create/reset/update employee endpoints cannot affect another company and audit actor, target, and tenant.
- [ ] Attendance derives employee identity only from JWT; schedules, company settings, attendance, and deductions derive from that employee's active membership.
- [ ] Push endpoints verify source-event authorization and derive recipient from trusted message/task relationships.
- [ ] Scheduled/secret dispatch rejects missing/incorrect secrets, is rate-limited, observable, and safely rotatable.
- [ ] SECURITY DEFINER RPCs have explicit EXECUTE allowlists, safe fixed search_path, schema-qualified references, caller checks, and tenant predicates.
- [ ] Errors do not expose service-role details, secrets, or private record existence.

### Regression and release gates
- [ ] Existing single-company login, attendance, offsite attendance, breaks, checkout, leave, sales, reports, notes/tasks, legacy chat, and push pass in staging.
- [ ] Existing history and row IDs remain intact after backfill.
- [ ] Backfill has zero unmapped operational rows and zero cross-tenant FK mismatches before constraints are enforced.
- [ ] RLS tests use actual anon/authenticated JWT claims, not only service-role SQL sessions.
- [ ] Automated tests cover each table, view, RPC, Edge Function, Storage bucket, and Realtime publication.
- [ ] Feature flag remains off until all negative tests and regression gates pass; rollback is rehearsed.

## Additional read-only Edge Function review (2026-12-05)

### employee-login (ACTIVE; gateway JWT verification disabled; password auth occurs inside function)
- Normalizes submitted username to lowercase and accepts username only; employee codes are not login aliases.
- Uses service role to find profile, maps employee code to the legacy Auth email alias, signs in with password, and verifies Auth user ID equals profile ID.
- Checks global profile active status before returning the session. An inactive profile does not receive a session from this function.
- Multi-company gap: authentication remains tied to one global profile and legacy employee-code email mapping. After authentication, establish allowed active membership context; distinguish global account suspension from a single-company membership suspension.
- Tests: unknown username/password indistinguishable; inactive identity gets no session; normalization matches global unique index; employee code is not accepted as username.

### employee-account-update (ACTIVE; gateway JWT verification disabled; manual JWT validation)
- Validates bearer token with auth.getUser; allows active owner/employee profiles to update only their own username.
- Preflight duplicate lookup is convenience only; database unique index remains concurrency-safe.
- Username is a global identity attribute. Ensure normalization matches lower(btrim(username)); endpoint must never update another profile.
- CORS includes current and legacy Pages origins; legacy origin cleanup is a separate release decision.

### admin-reset-employee-password (ACTIVE; gateway JWT verification disabled; manual JWT validation)
- Validates caller JWT and requires active global profile role owner; target must be a profile with role employee.
- Service-role target lookup is global and does not verify target belongs to caller's company.
- Multi-tenant blocker: require active owner/admin membership and verify target has active membership in that same company before reset. Add audit logging and explicit rules for suspended employees and privileged targets.

### employee-attendance (ACTIVE; gateway JWT verification disabled; manual JWT validation)
- Validates bearer token and derives employee profile ID from auth.getUser; employee ID is not accepted from request body.
- Requires profile role employee and active=true; loads the single company settings row and accesses attendance by authenticated profile ID.
- Request body selects action and GPS values. Office GPS accuracy/radius checks and attendance transitions are server-side.
- Multi-tenant blocker: settings, schedules, offsite authorization, attendance rows, and deductions must derive from authenticated employee's active membership, never an untrusted tenant field.
- Tests: forged employee/company ID, suspended membership, multiple memberships, cross-tenant settings, duplicate attendance race, all action transitions.

### send-chat-push (ACTIVE; gateway JWT verification enabled; user token also validated)
- Authenticates caller, checks active profile, loads legacy chat message, and verifies message sender equals caller before deriving recipient from legacy thread.
- Caller cannot directly supply recipient; test mode sends only to caller.
- Multi-tenant gap: active global owner lookup must become same-tenant/thread membership lookup. Future DMs must respect conversation membership, blocks, and suspensions.
- Push preview currently includes message body or attachment name; expanded platform needs privacy-controlled preview detail.

### push-dispatch (ACTIVE; gateway JWT verification disabled; custom dispatch secret)
- Uses server-side dispatch secret, then privileged queries for chat notices and due task reminders.
- Message path selects a legacy message by supplied message ID and sends to its employee_id; authorization relies on dispatch secret and source-row logic, not a user JWT actor.
- Task path scans due employee_daily_notes and sends to employee_id; current implementation is a service-role single-company scheduled workflow.
- Multi-tenant blocker: source row tenant, recipient membership, task audience/assignment, and visibility must all be checked. Verify invocation is scheduler-only; add secret rotation, rate limits, and audit.
- Tests: forged message IDs, invalid/missing secret, repeated invocation, task ownership/audience, inactive recipient, cross-tenant dispatch.

**Review boundary:** Source inspection only. No Edge Function, SQL, policy, grant, live record, or deployment was changed.


## Deeper database API security review (read-only, 2026-12-05)

### Supabase Security Advisor snapshot
The project's security checks completed and reported:
- 10 SECURITY DEFINER functions executable by `anon`.
- 22 SECURITY DEFINER functions executable by `authenticated`.
- Leaked-password protection disabled in Auth.
- `pg_net` installed in the exposed `public` schema.

These are findings to triage, not proof that every function is exploitable. Several functions explicitly reject a null `auth.uid()` or check active profile/owner status inside their body. Nevertheless, anonymous EXECUTE should be removed from functions that do not have an intentional public contract. For authenticated EXECUTE, review each function's internal authorization, parameter ownership, tenant scope, and return data. Do not bulk-revoke or blindly change functions to SECURITY INVOKER: some are deliberately used as controlled RLS helpers or transactional workflows.

### Anonymous SECURITY DEFINER function triage
The 10 flagged function signatures are:
- `can_employee_submit_daily_report(uuid,date)`: returns false when `auth.uid()` is null or differs from the supplied employee ID; still unnecessary public EXECUTE.
- `check_in(double precision,double precision,text)` and `check_out(double precision,double precision,text)`: function bodies require a non-null authenticated user and validate own profile/device; remove anon EXECUTE and retain authenticated path if required by the client.
- `employee_owns_customer(uuid)`: checks ownership against `auth.uid()`; anon receives false, but public EXECUTE is unnecessary.
- `employee_sales_contribution()` and `employee_sales_contribution(date)`: delegated function checks active employee; anon EXECUTE is unnecessary.
- `is_active_employee()`: identity helper; anonymous invocation has no useful authorized identity and should not be public.
- `notify_missing_checkout()`: body requires active employee and only checks caller's own attendance; this is not a public API and should not be anon-callable.
- `set_my_avatar_url(text)`: body checks active employee and updates only `auth.uid()`; remove anon EXECUTE.
- `start_work_policy_vote(uuid)`: body checks owner role; remove anon EXECUTE.
**Proposed remediation (not applied):** establish an explicit EXECUTE allowlist by signature. Revoke anon from all ten unless a documented public use case is proven. Keep authenticated grants only where the app calls the function, and verify JWT/role/ownership/tenant checks. Run app regression tests after any grant adjustment.

### Authenticated SECURITY DEFINER functions: key review points
The 22 flagged signatures include customer operations, employee deductions, sale approval, customer assignment, attendance RPCs, sales contribution, commission/report functions, role helpers, colleague listing, notification acknowledgement, policy settings, and employee task settings.
- `assign_customers(uuid[],uuid,text)`: checks global `is_owner()` and that target is an active employee, then assigns arbitrary selected master customer IDs. In a multi-tenant model, validate that actor, target employee, every selected master customer, and all linked application rows belong to the same company.
- `add_customer_to_master(uuid,text)`: checks global owner and customer existence, but no tenant ownership boundary. Scope customer and master record to the actor's active company.
- `admin_add_employee_deduction(uuid,numeric,text,date)`: checks primary owner and target role, but does not verify target company membership. Add same-company membership check and audit actor/tenant.
- `approve_employee_sale_request(uuid)`: checks global owner and request state, then reads customer/application data and writes sale/execution rows. Ensure request, customer, application type, sales transaction, and execution all resolve to one tenant.
- `set_employee_task_setting(uuid,text,jsonb,date,text)`: primary-owner-only and validates setting keys/types, but target lookup is global. Scope employee and audit rows to the same tenant.
- `set_deduction_policy_settings(...)`: owner-gated but updates singleton company settings; must become tenant-specific and membership-authorized.
- `get_monthly_commissions(date)` and `team_sales_overview(date)`: owner-gated but aggregate across all active employees in the current global model; scope to one active company membership after tenant conversion.
- `employee_sales_contribution(date)`: employee identity is derived from `auth.uid()`, but the company denominator currently aggregates all sales globally. It must aggregate only the employee's active tenant.
- `list_colleagues()`: returns all active non-owner profiles globally. This is a direct cross-company directory risk after multiple tenants exist; restrict to same-company active memberships and approved discoverability.
- `mark_employee_deduction_notification_seen(uuid)`: correctly restricts update to caller's own notification and active profile; future membership suspension must also block access.
- `can_employee_submit_daily_report(uuid,date)`: ties employee ID to `auth.uid()`, but campaign, schedule, exemption, and settings lookups must be scoped to that employee's tenant.

### View grants and security mode
All six inspected public views are configured with `security_invoker=true`, which is the desired baseline because underlying table grants/RLS are applied as the caller. However, the current privilege snapshot shows `anon SELECT` granted on:
- `master_customer_employee_apps`
- `monthly_company_sales_performance`
- `monthly_employee_sales_performance`
- `owner_customer_overview`

The other inspected views (`campaign_summary`, `master_app_summary`) were not granted to anon. Even with security-invoker mode and underlying RLS, the four anon grants are unnecessary for authenticated business data and should be removed after confirming no public client depends on them. This is a grant change to the live API and was **not applied**.

Specific view observations:
- `monthly_employee_sales_performance` projects employee code, full name, targets, sales totals, commission, and achievement metrics. It must remain restricted to authorized same-company audiences.
- `monthly_company_sales_performance` aggregates company targets and sales; it must not become a cross-tenant aggregate.
- `owner_customer_overview` contains customer phone, notes, employee attribution, app details, and master-customer matching indicators. It is highly sensitive and must be owner/admin-only within one company.
- `master_customer_employee_apps` includes employee/customer linkage, employee name, application type, and amounts. It is sensitive cross-employee data and must remain behind appropriate company RLS.
- `campaign_summary` and `master_app_summary` currently call `is_owner()`; migrate that check to active owner/admin membership in the tenant that owns the campaign/application data.

### Broad authenticated read policies
The policy scan identified unconditional authenticated SELECT policies on `app_settings`, `company_settings`, and `monthly_company_targets`. These are currently single-company singleton/configuration tables. In a multi-company architecture, unconditional reads are not safe as a tenant policy: replace them with explicit same-company membership and field-level exposure rules. Do not assume all company settings are appropriate for every employee; separate public operational settings from owner-only secrets/configuration.

Other policies commonly combine `is_active_employee()` and `is_owner()`, or use global `auth.uid()` ownership. This is coherent for the present one-company model but cannot enforce tenant isolation without company membership checks and tenant-consistent parent references. Review policies table-by-table; do not mechanically append a tenant predicate without examining parent relationships and intended sharing.

### Safe remediation order (proposal only)
1. Build a complete function-signature-to-client-call inventory and explicit anon/authenticated/service-role EXECUTE allowlist.
2. Confirm no public consumer needs anon access to the four sensitive views; prepare a separate grant-only change proposal.
3. Convert global helpers (`is_owner`, `is_active_employee`, colleague lookup, settings lookups) into tenant-aware helpers only after the membership schema and canonical company are approved.
4. Add tenant-aware constraints and same-company parent checks before changing policies or privileged RPCs.
5. Rework each SECURITY DEFINER function with explicit actor/tenant authorization, fixed safe search_path, schema-qualified objects, and minimal return columns.
6. Rebuild view definitions and grants after underlying tables have tenant keys; test with real anon/authenticated JWT contexts.
7. Review Auth leaked-password protection and `pg_net` schema placement as separate security configuration changes; do not change either during the data migration without a separately documented rollout.
8. Keep the current production grants, functions, views, and Auth settings unchanged until a reviewed change plan and explicit production approval exist.

**Review boundary:** This section is based on catalog/metadata and function-definition reads. No grants, function bodies, view definitions, Auth settings, extensions, policies, or live data were changed.


## Target identity and tenant data model (conceptual; no executable migration)

### Separation of concerns
The platform must distinguish a person from their employment in a company:
- **Global person identity (`profiles`)**: one Auth user ID, globally unique normalized username, platform display name/avatar/bio, global account status, and profile discovery/privacy preferences. No company role or employee code should define the person's global identity.
- **Company (`companies`)**: tenant root with public company profile, operational settings, verification/status, and lifecycle state.
- **Company membership (`company_memberships`)**: relationship between one person and one company. Holds company role (owner/admin/manager/employee), membership status, employee code, job title, department, employment dates, and company-specific profile overrides.
- **Platform role assignment**: a separate least-privilege platform authorization record for moderator/support/verification roles. It is never inferred from company role and never grants tenant operational access.
- **Social graph**: connections, follows, blocks, reports, and direct conversations are platform-level relationships between global person IDs. Company content and private workspaces remain tenant-scoped.

### Proposed logical keys and constraints
This is a design contract, not SQL:
- `companies.id` is the tenant primary key.
- `company_memberships` has a primary key and unique `(company_id,user_id)`; normalized employee code is unique on `(company_id, lower(trim(employee_code)))` where non-null.
- `profiles.username` remains globally unique after lower/trim normalization. Do not scope username uniqueness by company.
- Operational tables carry `company_id` and preserve their current row IDs/history. Employee-owned rows keep `employee_id` as global profile ID but require a composite reference `(company_id,employee_id)` to a unique `(company_id,user_id)` membership key. This prevents attaching an employee from another tenant.
- Tenant-owned parent/child rows use composite references such as `(company_id,parent_id)` to a unique `(company_id,id)` key. This applies to customer/app rows, campaign/report rows, sale/execution rows, note/reply/reaction rows, leave/approval rows, and chat/thread/attachment rows as appropriate.
- Any relation to a company-owned entity must validate both entity ID and company ID. A UUID alone is not authorization.
- Company settings and singleton configuration become company-keyed rows; no global singleton such as `id=true` remains for tenant-specific operational configuration.
- Customer records, customer identities, app amounts, assignments, and customer history remain isolated per company by default. Cross-company customer sharing is not implied by global person connections.

### Authorization helper contract
Implement helpers only after membership schema exists:
- `is_active_company_member(company_id)`: true only when `auth.uid()` has an active membership in that exact company and the global account is eligible.
- `has_company_role(company_id, allowed_roles[])`: checks both active membership and allowed role in the exact company.
- `can_access_conversation(conversation_id)`: derives access from active conversation membership and block/suspension policy.
- `can_discover_profile(profile_id)`: enforces global account eligibility, discoverability, field allowlist, and block rules.
- `is_platform_moderator()`: grants only platform moderation actions; never returns true for company membership and is never substituted for `has_company_role`.
- Helpers must derive the actor from `auth.uid()`; callers cannot pass an actor ID as authority. Avoid trusting client-settable JWT metadata for company roles.

### Canonical first-company backfill
1. Create one canonical company record representing the current TEAMHUB company.
2. Create one company membership for every existing profile; transfer owner/employee role, employee code, job title, active employment status, and relevant work metadata to that membership without deleting historical profile identity.
3. Backfill every operational row using the reviewed 58-table ownership matrix and trusted parent/employee relationships. Do not guess when ownership is ambiguous; quarantine unresolved rows for manual review.
4. Preserve all existing primary IDs, timestamps, relationships, attachments, sales, customer history, attendance, reports, leave history, and audit records.
5. Validate exact row counts before/after, zero unassigned operational rows, zero cross-tenant parent links, zero invalid employee memberships, and reconciled aggregate totals for sales/reports/customers.
6. Add tenant-aware unique constraints and composite FKs only after the backfill validation passes.
7. Update helper functions, RLS policies, views, RPCs, triggers, Edge Functions, Storage policies, and Realtime configuration in dependency order.
8. Keep a compatibility period where the existing company behaves exactly as before; do not expose company creation/multi-tenant onboarding until the isolation suite passes.

### Ordered delivery phases
- **Phase A — model and inventory:** finish schema mapping, classify global vs tenant-owned data, map all RPC/view/trigger/Edge Function dependencies, define acceptance criteria.
- **Phase B — staging migration rehearsal:** create isolated staging copy, add company/membership model, backfill canonical company, verify counts and composite relationships. No production writes.
- **Phase C — authorization conversion:** add tenant-aware helpers and policies; update each RPC/trigger/view and service-role function; add Storage/Realtime scoping; run negative tests under actual JWT roles.
- **Phase D — app compatibility:** add company context selection only where a person has multiple active memberships; retain simple sign-in for one-company users; route all operational reads/writes through the active membership; preserve the current single-company UI.
- **Phase E — social platform:** release global discoverable profile, company public pages, connection/follow/block/report, and pairwise messaging behind feature flags; keep internal company chat and records distinct.
- **Phase F — controlled launch:** migrate production only after explicit approval, backups, maintenance window, rehearsed rollback, verified no data loss, and all security/regression gates green.

### Rollback and operational safety
- Never drop or repurpose legacy columns in the first migration. Add, backfill, dual-read/dual-write only when safe, verify, then plan later cleanup separately.
- Take and verify a recoverable backup before production DDL/data migration.
- Migration must be restartable or have a documented checkpoint strategy; do not rely on a single irreversible transaction for a long backfill.
- Do not enable new company signup or cross-company discovery until tenant enforcement is complete on every API surface.
- Keep a written rollback path for schema, application build, Edge Functions, Storage policies, and Realtime.
- Production migration and security grant changes remain gated by explicit approval; "continue development" authorizes branch/staging work, not unreviewed changes to live Supabase.

**Status:** Conceptual architecture and rollout sequence only. No SQL migration file was created or executed in this step.


## Frontend-to-database dependency inventory (read-only, 2026-12-05)

Inspected the production entry point on the development branch:
- `index.html` is approximately 1.19 MB and remains a single-file application.
- The browser code directly queries **50 distinct public tables/views** through Supabase JS. This means tenant isolation must be enforced in RLS and database objects, not just by hiding UI or filtering client queries.
- The browser invokes **10 distinct RPC functions**: `add_customer_to_master`, `admin_add_employee_deduction`, `approve_employee_sale_request`, `employee_sales_contribution`, `list_colleagues`, `mark_employee_deduction_notification_seen`, `notify_missing_checkout`, `set_deduction_policy_settings`, `set_employee_task_setting`, and `set_my_avatar_url`.
- The browser invokes these **6 unique Edge Functions**: `admin-create-employee`, `admin-reset-employee-password`, `employee-account-update`, `employee-attendance`, `employee-login`, and `send-chat-push`. (Six unique function slugs are present; repeated calls to account-update and send-chat-push are multiple call sites.)
- The 50 direct table/view dependencies are:
  `ad_campaigns`, `app_settings`, `application_types`, `attendance`, `attendance_deduction_settings`, `campaign_summary`, `company_settings`, `custom_fields`, `custom_records`, `custom_sections`, `customer_assignments`, `customer_identity_conflicts`, `customer_sale_executions`, `daily_report_deduction_settings`, `daily_report_deferrals`, `daily_report_exemptions`, `daily_reports`, `employee_chat_messages`, `employee_chat_preferences`, `employee_chat_reactions`, `employee_customer_apps`, `employee_customers`, `employee_daily_notes`, `employee_days_off`, `employee_deduction_notifications`, `employee_deductions`, `employee_employment_acknowledgements`, `employee_employment_responses`, `employee_employment_terms`, `employee_leave_settings`, `employee_note_audience`, `employee_note_reactions`, `employee_note_replies`, `employee_push_subscriptions`, `employee_sale_requests`, `employee_smart_message_deliveries`, `employee_smart_messages`, `employee_task_settings`, `employee_work_schedules`, `manager_alerts`, `master_customer_apps`, `master_customer_employee_apps`, `master_customers`, `monthly_company_sales_performance`, `monthly_company_targets`, `monthly_employee_sales_performance`, `monthly_employee_targets`, `owner_customer_overview`, `profiles`, and `sales_transactions`.
- The source also accesses Storage buckets `company-media`, `employee-chat-files`, and `employee-signatures`; these are not table dependencies and must be audited separately.
- The shared client state object currently centers on a global `profile` and `isOwner` flag and has no explicit active-company membership context. Existing data loaders commonly query global profiles by role/active status and rely on RLS to constrain data.

### Frontend migration implications
1. Add a resolved `activeMembership` / `activeCompany` context to the authenticated app state only after the membership schema and session-selection rules are defined. Never derive role from a client-side flag.
2. Keep global profile identity separate from selected company membership. When a user belongs to multiple companies, company switching must invalidate and reload all company-scoped caches, subscriptions, pending forms, and realtime channels.
3. Audit every one of the 50 table/view call sites and tag it global, tenant-scoped, or user-owned. Apply explicit `company_id` filters for query efficiency, but treat RLS as the security boundary.
4. Update all 10 RPC call sites and the six unique Edge Function integrations to pass only business inputs. Actor ID and tenant authorization must be derived and verified server-side; a client company ID may select context but cannot prove access.
5. Replace global owner UI gating with membership-role capability checks. A platform moderator should see separate moderation screens and must not inherit company dashboard navigation or company data.
6. Preserve existing owner/employee experiences when a person has one active company. Do not force a company picker on existing users until multiple active memberships actually exist.
7. Use an incremental adapter layer rather than rewriting the entire 1.19 MB entry point at once. Migrate one bounded feature group at a time, with regression coverage and a reversible feature flag.

**Source boundary:** This inventory was extracted from the checked-in `index.html` only. No frontend application code was changed in this step; the production entry point remains untouched.


## Identity and membership contract (implemented as testable domain rules)

The branch now includes `platform/identity-contract.mjs` with a matching Node test suite. These rules define the intended separation between a person’s global identity and each company membership:

- A person has one globally unique canonical username; username comparison uses the same trim / NFKC / lowercase normalization as the identity helper.
- A person may belong to multiple companies, but may have only one membership per person/company pair.
- Employee codes are unique within a company, not globally; the same code may exist in two different companies.
- A globally suspended identity cannot access any company, even if a membership is active.
- A suspended/left/invited membership affects only that company relationship and does not itself suspend the global identity.
- Only active owners/admins can invite members; admins cannot invite or delegate the owner role.
- A company must retain at least one active owner; removing its last active owner is rejected by the domain contract.

These are domain-level checks and regression tests, not enforcement. Before production rollout, the same invariants must be enforced atomically by trusted backend operations and database constraints/RLS. No live database objects or records were changed as part of this work.


## Implemented platform-domain contracts (development branch)

The development branch now contains isolated, testable pure-JavaScript contracts (not yet wired to production data):

- `platform/tenant-core.mjs`: canonical username and membership validation, tenant-scoped access, same-company member management, and membership lifecycle.
- `platform/identity-contract.mjs`: global identity status, global username uniqueness, one membership per user/company, company-scoped employee-code uniqueness, invitation role restrictions, and last-active-owner protection.
- `platform/company-context.mjs`: deterministic active-company resolution; multiple memberships require explicit company selection; global suspension overrides every membership; action permissions derive from the resolved membership.
- `platform/discovery-policy.mjs`: minimum three Unicode characters for search, active/discoverable profile filtering, bidirectional block filtering, and a strict public-profile field allowlist.
- `platform/relationship-policy.mjs`: connection privacy, request lifecycle, active-account checks, same-company messaging eligibility, cross-company accepted-connection requirement, block checks, and conversation-member read eligibility.

Matching Node test suites are wired into GitHub Actions. The preview search now runs automatically after 400 ms with a three-character minimum; the manual search button was removed. The preview remains local demo data only.

These helpers are not an authorization boundary. Production integration still requires trusted server-side data loading, database constraints, RLS, RPC/Edge Function review, and tests against synthetic tenants. The live schema and frontend entrypoint remain unchanged. See [SECURITY_REMEDIATION_REGISTER.md](./SECURITY_REMEDIATION_REGISTER.md) for the read-only production findings and remediation sequence.


## Additional safety and reputation contracts

- `platform/safety-policy.mjs`: follow eligibility for people/companies, active-state checks, reciprocal block prevention, report target/reason validation, and public-company page visibility.
- `platform/achievement-policy.mjs`: achievements are private by default; only the subject can publish with explicit consent; public projections use an allowlist and reject confidential operational fields (customer details, sales amounts, attendance, salary, internal notes, employee codes, reports, and chat content).
- Both modules have dedicated Node test suites and are included in GitHub Actions.


- `platform/profile-visibility.mjs`: profile visibility modes (public, accepted connections, shared company, private), reciprocal block checks, active-account checks, and explicit employee consent before listing on a company page. Dedicated tests are included in CI.


## Foundation validation checkpoint (2026-12-05)

The development branch now contains pure domain contracts and automated tests for:
- global identity normalization, unique usernames, company-scoped employee codes, and membership uniqueness;
- active-company selection, global account suspension, membership suspension, and role/action resolution;
- tenant row ownership, parent/child company matching, privileged member actions, and tenant-scoped storage/conversation attachment access;
- discoverability allowlists, profile visibility, directory consent, connection lifecycle, cross-company chat eligibility, block/report rules, and private-first achievement publication;
- static authentication contracts for the current employee login, employee creation, password reset, and username-update Edge Functions.

Conversation-message eligibility now rejects suspended global accounts even when a conversation membership row remains. The quality workflow includes these contract tests and type-checks the four existing account Edge Functions.

**Important boundary:** these are domain-contract and static source tests, not a live RLS proof or integration test. The current production schema still has no tenant key on its 58 public tables, and the existing UI/Edge Functions are not yet tenant-aware. Multi-company access, global discovery, cross-company messaging, and platform pages are therefore NOT enabled in the production application. They require an approved additive schema/migration proposal, a dedicated staging Supabase project, actual RLS/Storage/Realtime/Edge Function enforcement, frontend integration, and two-tenant integration tests.


## Tenant integration inventory

The read-only ownership map is maintained in [TEAMHUB_PRO_TENANT_OWNERSHIP_MAP.md](./TEAMHUB_PRO_TENANT_OWNERSHIP_MAP.md). It records the current 58-table/6-view schema, frontend table/view/Storage/RPC/Edge Function call surfaces, tenant ownership candidates, Storage and Realtime boundaries, and the staged implementation sequence. This is an inventory and proposed map, not production activation.


## Server-side tenant authorization scaffold

Added `supabase/functions/_shared/tenant-auth.ts` as a server-only contract for future Edge Function integration. It resolves global account status, active memberships, explicit company selection when multiple memberships exist, active company state, database-loaded role, same-company target membership, and same-company employee password-reset eligibility. It intentionally fails closed until the membership schema exists.

The Deno test suite `tests/tenant-auth-edge.test.ts` covers unauthenticated/inactive identities, no membership, multiple memberships, forged company selection, suspended company denial, and same-company versus cross-company privileged actions. CI runs these tests and type-checks the shared module.

This resolver is **not yet wired into the existing production account Edge Functions**. They continue to implement the legacy single-company profile model. The new migration and RLS SQL files remain `.sql.draft` artifacts, not applied migrations. A staging Supabase database and two-tenant integration run are still required before any frontend or server cutover.


## First tenant-aware Edge Function integration

Added `supabase/functions/company-context/index.ts`. It verifies the bearer token through Supabase Auth, checks global account status, loads active memberships and active companies from the database, returns the user's available workspaces, requires explicit selection when multiple active memberships exist, and resolves the selected role from database state. Its static contract checks and Deno type-check are included in CI.

Updated `admin-reset-employee-password` on the development branch to resolve the acting user's active company membership, require owner/admin within that company, load the target membership within that same company, and permit password resets only for active member-role targets. It preserves the single-company flow by auto-resolving the only active membership; multi-company actors receive a company-selection response. This is branch code only and requires the membership schema before it can run.

The employee-creation endpoint and the 60 frontend employee-code call sites still require the stable Auth-email and membership cutover described in the tenant ownership map. No current production endpoint or UI has been replaced or deployed.


## Stable Auth identity decoupling

A second migration draft, `supabase/drafts/20261205_stable_auth_email.sql.draft`, adds a stable global `profiles.auth_email` mapping backfilled from the actual `auth.users.email` values. The precheck found all six current profiles have a matching Auth user and non-empty email, with no duplicate Auth emails. The draft retains the legacy employee-code column and its global unique constraint until the frontend cutover is complete.

On the development branch, `employee-login` now authenticates using `profiles.auth_email` instead of deriving an Auth email from employee_code. `admin-create-employee` generates a unique synthetic Auth email independent of employee_code and stores it in `auth_email`. These changes require the draft migration before deployment. Employee code remains globally unique for now because the current UI still has 60 employee-code references and no company context; relaxing that constraint is a later phase.


## Tenant-aware employee creation

The development-branch `admin-create-employee` endpoint now resolves the actor's active company membership, requires owner/admin in that company, checks the username globally, checks the employee code against both the legacy profile constraint and the selected company's membership, creates a stable Auth email independent of employee code, and inserts the new profile plus an active `member` membership. If membership creation fails, it compensates by removing the newly created profile/Auth user. Existing single-company callers can omit `company_id`; multi-company callers must select a company.

**Temporary compatibility limitation:** the legacy `profiles.employee_code` global unique constraint is intentionally retained until the 60 frontend call sites move to membership data. Therefore, duplicate employee codes across different companies are still blocked in this intermediate branch. The final company-scoped employee-code behavior requires the UI cutover and a later approved migration that removes the legacy global constraint.


## Latest engineering checkpoint (2026-12-05)

- Feature branch: `feat/teamhub-pro-social-expansion`; 131 commits ahead of `main`, 0 behind at this checkpoint; 41 changed files in the branch comparison.
- Latest complete CI run: `47552044696` / run 558 — static validation, all Node policy/draft tests, Deno tenant authorization tests, and Edge Function type-checks passed. Production smoke is intentionally skipped on a feature branch.
- Added/updated tenant-aware branch code for company context, employee creation, password reset, and stable Auth email mapping.
- Added three un-applied SQL drafts: workspace/membership foundation, fail-closed membership RLS, and stable Auth email mapping.
- `index.html` has an earlier avatar-endpoint refactor on this branch, but no company switcher or operational-table tenant filters have been activated.
- No live Supabase writes, schema changes, Auth changes, Edge Function deployments, merge, or production deploy occurred.

This checkpoint closes the initial tenant identity/backend contract work, not the complete multi-company rollout. The remaining release blockers are staging execution, complete profile RLS and operational-table ownership conversion, frontend membership adapter and 60 employee-code call-site migration, Storage/Realtime/push isolation, and two-tenant end-to-end regression.


## Profile access and self-service identity checkpoint (2026-12-06)

- `employee-account-update` now verifies the bearer token, resolves the caller's active global account and active company membership, and updates only that authenticated user's global username. Multi-company users must provide an explicit company selection. It no longer authorizes based on the legacy `profiles.role` / `profiles.active` pair.
- `employee-login` now requires both the legacy active flag and the new global `account_status = 'active'`, and continues to authenticate with the stable `auth_email` mapping. This keeps legacy deactivation fail-closed while separating global account suspension from membership state.
- Added `supabase/drafts/20261206_profiles_tenant_rls.sql.draft`: it removes the three known legacy global-owner profile policies and permits only self profile reads or profile reads by active same-company owners/admins/managers. It intentionally creates no direct client write policies.
- Added static tests for the profile RLS draft and the tenant-aware account-update endpoint.

**Important release dependency:** the current UI still has 31 direct `profiles` call sites. The no-write profile RLS draft must not be applied until all legitimate profile edits (employee details, avatar, and other self-service fields) are routed through narrowly scoped authenticated Edge Functions or a reviewed column-level design. No live profile policies or account rows were changed.


## Company-specific employee profile fields and avatar write cutover (2026-12-06)

The membership foundation draft now includes company-scoped `display_name` and `job_title`, backfilled from the legacy profile fields. New employee creation initializes these fields on the new membership. The company-context endpoint returns the membership-specific display name and job title, so a person can hold different job titles/display names in different companies without changing their global identity profile.

Added `admin-update-company-member` on the development branch. It authenticates the caller, requires an active owner/admin membership in the selected company, targets only a `member` membership in that same company, and updates only the membership's display name, job title, and active/suspended membership state. It never edits the target's global account status or global profile fields. A globally suspended account cannot be reactivated by changing a company membership.

Added `employee-avatar-update` as a self-only endpoint. It verifies the bearer token, requires the caller's legacy active flag and global account status to be active, accepts only the caller's own avatar path under the public `company-media` bucket, and updates only that caller's `profiles.avatar_url`. The development-branch UI now routes owner and employee avatar save/reset actions through this endpoint instead of direct profile writes or the legacy `set_my_avatar_url` RPC.

A separate SQL draft defers revocation of EXECUTE on the legacy public SECURITY DEFINER avatar RPC until after the new UI and Edge Function have been deployed and smoke-tested. The RPC was confirmed to have EXECUTE grants for both `anon` and `authenticated` in production; no grant has been changed.


## Legacy account-state reconciliation checkpoint

A fresh read-only production query confirmed the owner profile `ADMIN001` is active, while all five existing employee profiles (`EMP001`–`EMP005`) currently have legacy `active=false`. The workspace foundation draft maps this to global account suspension, but now preserves all five company memberships as active membership records. Global suspension and company membership status are separate: a globally suspended account remains a member record but cannot authenticate/use the platform; a company can independently suspend a membership without globally disabling the person's account in other workspaces. These five statuses require explicit business review before any staging backfill is accepted. No live data was changed.


## Operational schema and RLS inventory expansion (2026-12-06)

Added two read-only catalog-derived design documents:

- `docs/TEAMHUB_PRO_TENANT_BACKFILL_FK_GRAPH.md` records the 94-FK dependency graph, direct profile ownership references, parent-child backfill rules, and the composite constraints that must survive tenantization.
- `docs/TEAMHUB_PRO_RLS_POLICY_CUTOVER.md` records the current 192-policy inventory: 134 permissive, 58 restrictive, 124 policies referencing `is_owner()`, and 61 referencing `is_active_employee()`. It explains why simply adding permissive tenant policies would not isolate data and proposes restrictive company guards after verified company_id backfill.

No operational table has been altered. The RLS plan explicitly requires a restrictive tenant guard and same-company parent/child constraints; old global owner policies cannot be left as independent permissive alternatives.


## Operational tenant-column backfill draft (2026-12-06)

Added `supabase/drafts/20261206_operational_company_id_backfill.sql.draft`. It is based on the full live table inventory and adds a non-null `company_id`, FK to `companies`, and company index to all 52 company-owned operational tables. The six tables excluded are the global identity/catalog or legacy singleton settings tables: `profiles`, `app_settings`, `application_types`, `company_settings`, `attendance_deduction_settings`, and `daily_report_deduction_settings`.

The draft also creates `company_workspace_settings` and copies the singleton company location, timezone, working hours, attendance radius/grace/break settings, branding URLs, attendance deductions, and daily-report deduction settings into a company-keyed row. The old singleton tables remain untouched for compatibility.

For the transition window only, the 52 operational tables receive a default pointing to the one legacy workspace so old single-company clients can continue inserting rows. Those defaults must be removed before multi-company memberships are enabled; new tenant-aware clients must send the resolved company context. This draft does not add tenant RLS guards. Existing global policies still apply until the restrictive tenant guard cutover is separately tested and approved.


## Company context includes tenant settings

The development-branch `company-context` endpoint now loads `company_workspace_settings` for the selected active company and returns those settings with the resolved membership context. It returns a clear `COMPANY_SETTINGS_NOT_READY` response rather than silently falling back to the legacy singleton settings if the tenant settings backfill has not been completed. This endpoint now depends on the operational company ID/settings draft and its read-only RLS grant.


## Restrictive operational tenant guard draft

Added `supabase/drafts/20261206_operational_tenant_rls_guards.sql.draft` with a restrictive `FOR ALL` policy for each of the 52 company-owned operational tables. It checks active account + active membership + active company through the private membership helper in both `USING` and `WITH CHECK`. Because the policies are restrictive, they AND with existing employee/owner permissions rather than being ORed with them; this is specifically designed to stop legacy global `is_owner()` policies from bypassing tenant isolation.

Read-only catalog checks confirm RLS is already enabled on all 58 public tables and all 192 current policies target authenticated (none target anon/public). The new guard is still draft-only. Service-role Edge Functions and SECURITY DEFINER RPCs bypass this guard and must be independently tenant-authorized before multiple company memberships are enabled.


## SECURITY DEFINER RPC audit

Added `docs/TEAMHUB_PRO_RPC_TENANT_CUTOVER.md` after inspecting the live function catalog and bodies. It records the 10 anon-executable SECURITY DEFINER signatures, the authenticated-only privileged RPCs, and the trigger/scheduled function paths that bypass ordinary RLS. High-risk findings include global phone-based customer merging, global sales/commission aggregation, the global colleague list, singleton-settings attendance RPCs, and global owner checks in deductions and work-policy voting. None of these live functions or grants were changed.


## Company-scoped colleague RPC

Prepared a replacement for the legacy global `list_colleagues()` RPC. The new `list_company_members(company_id)` returns only active members of a company where the caller has an active membership, with company-specific display name and job title. The legacy no-argument RPC becomes a compatibility wrapper for users with exactly one active membership and fails closed when multiple memberships exist. This is a SQL draft only and has not been applied.


## Company-scoped sales contribution

Prepared a tenant-aware replacement for `employee_sales_contribution`. The employee's sales and the company denominator are both filtered to the same selected company. The existing no-argument/date-only overloads remain compatible only for users with one active membership; multi-company users must pass the selected company. The SQL is draft-only and awaits staging validation.


## Tenant-aware company settings mutation endpoint

Added `admin-update-company-settings` on the development branch. It authenticates the bearer token, resolves the active company membership from trusted database state, permits only owner/admin membership, validates a strict allowlist of workspace fields (location, radius, working hours, timezone, branding URLs, and deduction settings), checks effective daily-report deduction settings, and updates only the selected company's `company_workspace_settings` row. It does not write the legacy singleton `company_settings` table. The endpoint is not deployed and requires the settings backfill draft first.


## Feature-gated workspace creation endpoint

Added `company-create` on the development branch. It verifies the Auth bearer token and confirmed email, requires an active global account, creates the company, creates the caller's owner membership (role is never accepted from the client), and initializes company-specific settings. It performs cleanup if membership/settings creation fails. The endpoint is deliberately disabled unless the `TENANT_COMPANY_CREATION_ENABLED=true` server environment flag is set; do not enable it until the 52-table company_id backfill, restrictive tenant guards, SECURITY DEFINER RPC replacements, Storage/Realtime isolation, and frontend context switch are complete.


## Engineering checkpoint — 2026-12-06 (run 665)

- Feature branch `feat/teamhub-pro-social-expansion`: 239 commits ahead of `main`, 0 behind; 64 changed files at this checkpoint.
- Latest completed code validation: GitHub Actions run `47623982724` / run 665. All static validation, policy/draft tests, Edge Function auth contract tests, and Deno type-checks passed. Production smoke is skipped on the feature branch.
- New branch-only endpoints: tenant-aware employee update, avatar update, company settings update, company creation (feature-gated), company context, and same-company employee creation/password reset.
- New draft SQL: global Auth email mapping; workspace/membership foundation and RLS; 52-table operational company_id backfill; 52 restrictive operational tenant guards; profile RLS; anon SECURITY DEFINER grant revocation; company-scoped colleague and sales contribution RPCs; deferred avatar RPC revocation.
- The UI change is currently limited to routing avatar save/reset through the self-scoped Edge Function. The full company switcher, membership-based employee lists, company settings form, and operational table reads/writes have not been migrated.
- Company creation is disabled unless `TENANT_COMPANY_CREATION_ENABLED=true`; do not enable before the complete tenant cutover and staging tests.
- No production Supabase schema, data, function, grant, trigger, or cron job was changed. No merge or deploy occurred.



## Latest validation refresh — 2026-12-06 (run 668)

The feature branch is now 242 commits ahead of `main`, 0 behind, with 64 changed files in the comparison. GitHub Actions run `47624077207` / run 668 completed successfully: all static UI checks, 19 migration/policy/RPC draft validations, platform domain tests, Edge Function auth contract tests, and Deno type-checks passed. Production smoke remains skipped because this is a feature branch. This is still engineering validation, not live RLS or two-company integration proof.


## Privileged RPC security checkpoint (2026-12-06)

A fresh read-only production catalog review found 44 `SECURITY DEFINER` function signatures: 10 currently executable by `anon` and 22 by `authenticated`. The ten anon-callable function bodies were inspected; each has an auth UID, active-account, or owner guard, but anonymous execution is unnecessary and is covered by the existing un-applied draft `supabase/drafts/20261206_revoke_anon_definer_rpc.sql.draft`. The review matrix in `docs/SECURITY_DEFINER_RPC_REVIEW.md` records all 22 authenticated signatures and their company-scope conversion requirements.

Added `platform/rpc-tenant-policy.mjs` plus tests for same-company sales aggregation, settings, customer assignment, sale approval, policy voting, and colleague directory access. These are executable authorization specifications only; trusted server/database lookups and real RLS remain required.

Source scan of the current `index.html` identified 10 statically referenced RPC names: `add_customer_to_master`, `admin_add_employee_deduction`, `approve_employee_sale_request`, `employee_sales_contribution`, `list_colleagues`, `mark_employee_deduction_notification_seen`, `notify_missing_checkout`, `set_deduction_policy_settings`, `set_employee_task_setting`, and `set_my_avatar_url`. It also identifies six Edge Function integrations. Twelve of the 22 authenticated SECURITY DEFINER signatures do not appear as literal direct `.rpc()` calls in the current inline UI and must be checked for indirect/legacy callers before grant or function changes.

No live SQL, grants, function definitions, policies, or data were changed. CI run 677 passed the code/tests present at its commit; the subsequent grant-draft test and latest workflow edits require a fresh CI run.


## Composite tenant FK integrity checkpoint

The production FK graph was grouped into 32 operational parent-child links, 56 operational references to profiles, 2 operational references to Auth users, and 3 global application-type references. Added `supabase/drafts/20261206_tenant_composite_foreign_keys.sql.draft` to convert the 90 tenant-sensitive relationships into composite company-keyed FKs while retaining existing FKs. The draft fails closed if the production relationship count changes. This closes a gap that simple restrictive RLS guards cannot close when one person belongs to multiple companies: a row in company A must not reference a parent in company B.

A CI test validates the draft's scope and no-destructive-change requirements. The SQL remains un-applied and requires staging validation; it has not been executed on production.


## Tenant-aware reporting views and frontend cutover inventory

The six existing public views were reviewed. All six already use `security_invoker=true`, so base-table RLS is applied, but their output/aggregations are not yet consistently company-scoped. Added an un-applied draft that appends `company_id` to all six views, groups sales by company, uses company-scoped employee task settings, scopes customer matching within a company, and removes anonymous view access.

Static scans measured production `main` at 270 direct `.from()` chains and the development branch at 268, across 45 base tables, 5 views and 3 Storage buckets. Both have 60 `employee_code` references and zero `company_id` references. Production has 10 literal RPC names and 6 Edge Function names; the branch has 9 RPC names and 7 Edge Function names because it replaces the avatar RPC with `employee-avatar-update`. The baseline and cutover order are documented in `docs/TEAMHUB_PRO_FRONTEND_TENANT_INVENTORY.md` and locked by a CI test. `index.html` itself remains unchanged until the backend schema and company context are proven on staging.


## Storage tenant boundary checkpoint

The three Storage buckets and current object paths were inspected read-only. There are 14 `company-media` objects (4 legacy brand assets, 10 profile avatars), 19 private `employee-chat-files` objects (all personal wallpapers; no existing message attachments), and zero `employee-signatures` objects. Added an un-applied Storage policy draft with company-aware paths and membership checks. It preserves public read for company-media, keeps avatars and wallpapers user-owned, scopes new chat attachments/signatures to a company, and removes the legacy global-owner bypass from the restrictive account-active policy. Existing brand objects stay public/read-only until the frontend uploads new company-scoped paths.


## Operational Edge Function tenantization checkpoint

The three previously recovered live handlers now have tenant-aware branch implementations: attendance, chat push, and scheduled push dispatch. Attendance reads company workspace settings, employee task settings, work schedules, leave days and attendance rows under the resolved company ID, and writes company_id to attendance and deduction rows. Its legacy Friday overrides are restricted to the original workspace slug. Chat push derives company context from the persisted message, validates the sender and recipient through active memberships, and routes employee messages only to an owner/admin in that company. Scheduled push dispatch checks active company membership and global account state before delivery, scopes both task and chat notifications to the row's company, and uses constant-time dispatch-secret comparison.

New Node contract tests cover these behaviors, and CI Deno type-checks the recovered handlers. The latest complete code-validation run is workflow run 744 (static-validation success; production-smoke skipped on the development branch). This remains source-level validation only. These Edge Functions depend on the pending company/membership and operational company_id schema drafts; they must not be deployed until those migrations and staging JWT/RLS integration tests are complete.
