/**
 * Explicit ownership map for every static Supabase resource referenced by index.html.
 * This is a migration inventory, not an authorization layer. Tenant enforcement
 * must still be implemented in trusted server code and RLS before multi-company use.
 */
export const FRONTEND_RESOURCE_DOMAINS = Object.freeze({
  identity_company: Object.freeze([
    "profiles", "company_settings", "app_settings"
  ]),
  people_hr_attendance: Object.freeze([
    "employee_employment_acknowledgements",
    "employee_employment_responses", "employee_employment_terms",
    "attendance", "employee_days_off", "employee_leave_settings",
    "employee_deduction_notifications", "attendance_deduction_settings",
    "daily_report_deduction_settings", "employee_deductions",
    "employee_work_schedules"
  ]),
  sales_customers_reporting: Object.freeze([
    "sales_transactions", "monthly_company_sales_performance",
    "monthly_employee_sales_performance", "monthly_company_targets",
    "monthly_employee_targets", "daily_reports", "campaign_summary",
    "ad_campaigns", "daily_report_deferrals", "daily_report_exemptions",
    "owner_customer_overview", "employee_customers", "master_customers",
    "master_customer_apps", "master_customer_employee_apps",
    "customer_sale_executions", "customer_identity_conflicts",
    "customer_assignments", "employee_customer_apps", "employee_sale_requests"
  ]),
  communications_notifications: Object.freeze([
    "employee_smart_messages", "employee_smart_message_deliveries",
    "manager_alerts", "employee_chat_preferences",
    "employee_chat_messages", "employee_chat_reactions",
    "employee_push_subscriptions", "employee_note_audience",
    "employee_daily_notes", "employee_note_reactions", "employee_note_replies"
  ]),
  workspace_customization: Object.freeze([
    "application_types", "employee_task_settings", "custom_sections",
    "custom_fields", "custom_records"
  ]),
  storage_assets: Object.freeze([
    "company-media", "employee-chat-files", "employee-signatures"
  ])
});


/**
 * Data-ownership classification for the legacy frontend cutover.
 * This is a planning contract only: it does not add filters or grant access.
 */
export const FRONTEND_RESOURCE_OWNERSHIP = Object.freeze({
  profiles: "global_identity",
  app_settings: "platform_configuration",
  application_types: "shared_catalog",
  company_settings: "legacy_singleton",
  "company-media": "tenant_storage_public",
  "employee-chat-files": "tenant_storage_private",
  "employee-signatures": "tenant_storage_private"
});

export function classifyFrontendResource(resource) {
  const explicit = FRONTEND_RESOURCE_OWNERSHIP[resource];
  if (explicit) return explicit;
  const known = Object.values(FRONTEND_RESOURCE_DOMAINS).some(items => items.includes(resource));
  return known ? "tenant_owned" : null;
}

export const FRONTEND_RPC_DOMAINS = Object.freeze({
  add_customer_to_master: "sales_customers_reporting",
  set_employee_task_setting: "workspace_customization",
  admin_add_employee_deduction: "people_hr_attendance",
  set_deduction_policy_settings: "people_hr_attendance",
  notify_missing_checkout: "people_hr_attendance",
  mark_employee_deduction_notification_seen: "people_hr_attendance",
  employee_sales_contribution: "sales_customers_reporting",
  list_colleagues: "communications_notifications",
  approve_employee_sale_request: "sales_customers_reporting"
});

export const FRONTEND_EDGE_DOMAINS = Object.freeze({
  "employee-attendance": "people_hr_attendance",
  "admin-create-employee": "people_hr_attendance",
  "admin-reset-employee-password": "people_hr_attendance",
  "employee-login": "identity_company",
  "employee-avatar-update": "identity_company",
  "employee-account-update": "identity_company",
  "send-chat-push": "communications_notifications"
});

const extract = (source, pattern, group = 1) =>
  [...source.matchAll(pattern)].map(match => match[group]);

export function buildFrontendResourceInventory(source) {
  const tableCalls = extract(source, /\.from\(\s*["']([^"']+)["']\s*\)/g);
  const rpcCalls = extract(source, /\.rpc\(\s*["']([^"']+)["']/g);
  const edgeCalls = extract(source, /functions\.invoke\(\s*["']([^"']+)["']/g);
  const tableResources = [...new Set(tableCalls)].sort();
  const rpcResources = [...new Set(rpcCalls)].sort();
  const edgeResources = [...new Set(edgeCalls)].sort();
  const tableDomains = Object.fromEntries(
    Object.entries(FRONTEND_RESOURCE_DOMAINS).flatMap(([domain, resources]) =>
      resources.map(resource => [resource, domain])
    )
  );
  return Object.freeze({
    tableCallCount: tableCalls.length,
    tableResources: Object.freeze(tableResources),
    rpcCallCount: rpcCalls.length,
    rpcResources: Object.freeze(rpcResources),
    edgeCallCount: edgeCalls.length,
    edgeResources: Object.freeze(edgeResources),
    unmappedTables: Object.freeze(tableResources.filter(resource => !tableDomains[resource])),
    unmappedRpcs: Object.freeze(rpcResources.filter(resource => !FRONTEND_RPC_DOMAINS[resource])),
    unmappedEdges: Object.freeze(edgeResources.filter(resource => !FRONTEND_EDGE_DOMAINS[resource]))
  });
}
