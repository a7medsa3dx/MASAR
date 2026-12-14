/**
 * Safe integration adapter for the legacy single-file application.
 *
 * The company context stays disabled until tenant schema, RLS, Edge Functions
 * and resource cutover are verified in staging. This adapter only exposes an
 * event-driven seam and never rewrites the legacy profile or data access.
 */
import { consumeCompanyInviteLink, installCompanyInviteLink } from "./company-invite-link.mjs";
import { installEmployeeReportCompanySelector } from "./employee-report-company-selector.mjs";
import { installEmployeeEmploymentSummary } from "./employee-company-employment-summary.mjs";
import { installEmployeeCompanyAccount } from "./employee-company-account-view.mjs";
import { installEmployeeAssignedProjects } from "./employee-assigned-projects-view.mjs";
import { installCompanyEmployeeMonthlySales } from "./company-employee-monthly-sales-view.mjs";
import { installEmployeeCompanyNotebook } from "./employee-company-notebook-view.mjs";
import { installEmployeeSaleRequestHistory } from "./company-employee-sale-request-history-view.mjs";
import { installEmployeeSaleApplicationCatalog } from "./company-employee-sale-application-catalog.mjs";
import { installCompanyEmployeeInitialReport } from "./company-employee-initial-report-view.mjs";
import { installEmployeeCompanyCustomers } from "./employee-company-customers-view.mjs";
import { installEmployeePrivateRatings } from "./employee-private-ratings-view.mjs";
import { installEmployeeCompanyUpcomingLeaves } from "./employee-company-upcoming-leaves.mjs";
import { installEmployeeCompanyLeaveRequests } from "./employee-company-leave-requests-view.mjs";
import { installCompanyLeaveReview } from "./company-leave-review-view.mjs";
import { installManagerWorkspacePicker } from "./company-manager-workspace-picker.mjs";
import { installCompanyStaffRoster } from "./company-staff-roster-view.mjs";
import { installCompanyManagerAttendance } from "./company-manager-attendance-view.mjs";
import { installCompanyEmployeeAttendanceHistory } from "./company-employee-attendance-history.mjs";
import { installCompanyOffsiteAttendance } from "./company-offsite-attendance-view.mjs";
import { installTeamLeaderDashboard } from "./company-team-leader-dashboard.mjs";
import { installCompanyDashboardEntry } from "./company-dashboard-entry.mjs";
import { installCompanyPrivateRatingAuthor } from "./company-private-rating-author-view.mjs";
import { installCompanyRatingBadgePermission } from "./company-rating-badge-permission-view.mjs";
import { createCompanyContextProvider } from "./company-context-provider.mjs";

export function bootLegacyCompanyContext({
  windowRef = globalThis.window,
  supabase = windowRef?.db,
  enabled = false,
  firstInviteClientConfig,
  readAssignedProjects,
  employeeDevicePreferences,
  onAccessRevoked = () => {},
  onWorkspaceChanged = () => {},
  onLeaveApproved,
  onError = error => windowRef?.console?.error?.("TEAMHUB company context bootstrap failed", error)
} = {}) {
  if (!windowRef || typeof windowRef !== "object") {
    throw new TypeError("A window reference is required");
  }

  const existing = windowRef.teamHubCompanyContextProvider;
  if (existing) return existing;
  const invite = consumeCompanyInviteLink(windowRef);

  let emittedDuringStart = false;
  const emit = snapshot => {
    emittedDuringStart = true;
    try {
      if (typeof windowRef.dispatchEvent === "function" &&
          typeof windowRef.CustomEvent === "function") {
        windowRef.dispatchEvent(new windowRef.CustomEvent(
          "teamhub:company-context-change",
          { detail: snapshot }
        ));
      }
    } catch (error) {
      onError(error);
    }
  };

  const provider = createCompanyContextProvider({
    windowRef,
    supabase,
    enabled,
    onChange: emit
  });
  windowRef.teamHubCompanyContextProvider = provider;
  if (provider.enabled) {
    windowRef.teamHubCompanyDashboardEntry=installCompanyDashboardEntry({windowRef,provider,onAccessRevoked,onWorkspaceChanged});
    installManagerWorkspacePicker({windowRef,provider});
    windowRef.teamHubTeamLeaderDashboard=installTeamLeaderDashboard({windowRef,provider,supabase});
  }
  installCompanyInviteLink({windowRef,provider,supabase,invite,firstInviteClientConfig});
  installEmployeeReportCompanySelector({windowRef,provider});
  installCompanyEmployeeMonthlySales({windowRef,provider,supabase});
  installEmployeeAssignedProjects({windowRef,provider,readProjects:readAssignedProjects});
  installEmployeeCompanyAccount({windowRef,provider,supabase,preferences:employeeDevicePreferences});
  installEmployeeEmploymentSummary({windowRef,provider,supabase});
  installEmployeeSaleRequestHistory({windowRef,provider,supabase});
  installEmployeeSaleApplicationCatalog({windowRef,provider,supabase});
  installEmployeeCompanyNotebook({windowRef,provider,supabase});
  installCompanyEmployeeInitialReport({windowRef,provider,supabase});
  installEmployeeCompanyCustomers({windowRef,provider,supabase});
  installEmployeePrivateRatings({windowRef,provider,supabase});
  installEmployeeCompanyUpcomingLeaves({windowRef,provider,supabase});
  installEmployeeCompanyLeaveRequests({windowRef,provider,supabase});
  installCompanyLeaveReview({windowRef,provider,supabase,onApproved:onLeaveApproved});
  if (provider.enabled) windowRef.teamHubCompanyStaffRoster = installCompanyStaffRoster({
    windowRef,provider,supabase,sectionId:"companyStaffSection"
  });
  installCompanyManagerAttendance({windowRef,provider,supabase});
  installCompanyEmployeeAttendanceHistory({windowRef,provider,supabase});
  installCompanyOffsiteAttendance({windowRef,provider,supabase});
  installCompanyPrivateRatingAuthor({windowRef,provider,supabase});
  installCompanyRatingBadgePermission({windowRef,provider,supabase});

  Promise.resolve()
    .then(() => provider.start())
    .then(snapshot => {
      // Enabled runtimes publish through onChange. Disabled mode has no
      // Auth listener, so publish its initial closed snapshot exactly once.
      if (!emittedDuringStart) emit(snapshot);
    })
    .catch(error => onError(error));

  return provider;
}
