const q = (selector, host) => host.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

export async function renderCompanyTeams({host,viewOpen,provider,supabase,locale,windowRef=globalThis.window}) {
  if (!host?.isConnected || !viewOpen()) return;
  const en = locale === 'en', tr = (ar, english) => en ? english : ar;
  const canCreate = () => windowRef?.TEAMHUB_COMPANY_TEAM_CREATE_ENABLED === true;
  const canReadStaff = () => windowRef?.TEAMHUB_COMPANY_TEAM_STAFF_ENABLED === true;
  const canAssign = () => canReadStaff() && windowRef?.TEAMHUB_COMPANY_TEAM_STAFF_ASSIGN_ENABLED === true;
  const canRemove = () => canReadStaff() && windowRef?.TEAMHUB_COMPANY_TEAM_STAFF_REMOVE_ENABLED === true;
  host.innerHTML = '<section class="card"><h3>' + tr('فرق العمل النشطة', 'Active work teams') +
    '</h3><p class="muted">' + (canAssign() ? tr('اعرض الموظفين أو اسند موظف نشط لفريق في الشركة دي.', 'View staff or assign an active employee to a team in this workspace.') :
      canRemove() ? tr('اعرض الموظفين أو فك إسنادهم من الفريق فقط.', 'View staff or remove their team assignment only.') :
      canReadStaff() ? tr('أسماء الموظفين للعرض بس. تعديل العضويات مش متاح هنا.', 'Staff names are read-only. Assignment changes are unavailable.') :
      canCreate() ? tr('أسماء الأعضاء وتعديل العضويات مش متاحين هنا.', 'Staff names and assignment changes are unavailable.') :
      tr('عرض فقط، من غير أسماء الأعضاء أو تعديل العضويات.', 'Read-only. Staff names and assignment changes are unavailable.')) +
    '</p><div data-company-team-create></div><div id="companyTeamOverview" aria-live="polite"></div></section>';
  const panel = q('#companyTeamOverview', host);
  const current = () => host.isConnected && panel.isConnected && viewOpen();
  const load = async (page=0) => {
    if (!current()) return;
    panel.textContent = tr('جارٍ تحميل الفرق…', 'Loading teams…');
    try {
      const {loadCompanyTeamOverview} = await import("./company-team-overview-client.mjs");
      if (!current()) return;
      const result = await loadCompanyTeamOverview({supabase,contextProvider:provider,page});
      if (!current() || !result?.isCurrent()) return;
      panel.innerHTML = (result.rows.length ? '<div class="stack">' + result.rows.map(team =>
        '<article class="card"><h4>' + esc(team.name) + '</h4>' +
        (team.description ? '<p>' + esc(team.description) + '</p>' : '') +
        '<p class="muted">' + tr('الأعضاء النشطون: ', 'Active members: ') + esc(String(team.member_count)) + ' · ' +
        (team.has_leader ? tr('له قائد نشط', 'Active leader assigned') : tr('بدون قائد نشط', 'No active leader')) + '</p>' +
        (canReadStaff() ? '<details data-team-staff><summary>' + tr('أسماء الموظفين النشطين', 'Active staff names') +
          '</summary><div data-team-staff-result aria-live="polite"></div></details>' : '') + '</article>').join('') +
        '</div>' : '<p class="empty">' + tr('لا توجد فرق نشطة في الصفحة دي.', 'No active teams on this page.') + '</p>') +
        '<div class="row">' + (page ? '<button class="btn sec" type="button" data-company-team-prev>' + tr('السابق', 'Previous') + '</button>' : '') +
        (result.hasNext ? '<button class="btn sec" type="button" data-company-team-next>' + tr('التالي', 'Next') + '</button>' : '') + '</div>';
      if (canReadStaff()) {
        const sections = Array.from(panel.querySelectorAll('[data-team-staff]'));
        for (const [i, details] of sections.entries()) {
          details.addEventListener('toggle', async function openStaff() {
            if (!details.open || !canReadStaff() || !current() || !result.isCurrent()) return;
            details.removeEventListener('toggle',openStaff);
            try {
              const {bindCompanyTeamStaff} = await import("./company-team-staff-list.mjs");
              const visible = () => canReadStaff() && current() && result.isCurrent() && details.isConnected;
              if (!visible()) return;
              bindCompanyTeamStaff({details,provider,supabase,team:result.rows[i],current:visible,tr,
                assignmentEnabled:canAssign,removalEnabled:canRemove});
              if (details.open) details.ontoggle();
            } catch {
              if (current() && result.isCurrent() && details.isConnected) {
                q('[data-team-staff-result]',details).textContent = tr('تعذّر تحميل أسماء الفريق.', 'Could not load team names.');
                details.addEventListener('toggle',openStaff);
              }
            }
          });
        }
      }
      const prev = q('[data-company-team-prev]',panel), next = q('[data-company-team-next]',panel);
      if (prev) prev.onclick = () => { if (result.isCurrent()) void load(page-1); };
      if (next) next.onclick = () => { if (result.isCurrent()) void load(page+1); };
    } catch {
      if (current()) {
        panel.innerHTML = '<p>' + tr('تعذر تحميل فرق الشركة.', 'Company teams could not load.') +
          '</p><button class="btn sec" type="button" data-company-team-retry>' + tr('حاول تاني', 'Try again') + '</button>';
        q('[data-company-team-retry]',panel).onclick = () => void load(page);
      }
    }
  };
  if (canCreate() && current()) {
    const createHost = q('[data-company-team-create]',host);
    try {
      const {mountCompanyTeamCreate} = await import("./company-team-create-view.mjs");
      if (current()) mountCompanyTeamCreate({host:createHost,provider,supabase,current,tr,enabled:canCreate,refresh:() => load()});
    } catch {
      if (current()) createHost.textContent = tr('إنشاء الفرق مش متاح دلوقتي.', 'Team creation is unavailable right now.');
    }
  }
  await load();
}
