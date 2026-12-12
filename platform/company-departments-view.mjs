const q = (selector, host) => host.querySelector(selector);
const qa = (selector, host) => Array.from(host.querySelectorAll(selector));
const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

export async function renderCompanyDepartments({host,viewOpen,provider,supabase,locale}) {
  if (!host?.isConnected || !viewOpen()) return;
  const tr = (ar, english) => locale === 'en' ? english : ar;
  host.innerHTML = '<section class="card" data-company-custom><h3>' + tr('إدارات الشركة المخصصة', 'Company custom departments') +
    '</h3><p class="muted">' + tr('عرض الإعدادات فقط، من غير تعديل أو عرض سجلات.', 'Read-only configuration. Records and editing are unavailable.') +
    '</p><div id="companyCustomResult" aria-live="polite"></div></section>';
  const resultHost = q('#companyCustomResult', host);
  const current = () => host.isConnected && resultHost.isConnected && viewOpen();
  let generation = 0;
  const load = async (page=0) => {
    if (!current()) return;
    const ticket = ++generation;
    const activePage = () => current() && ticket === generation;
    resultHost.textContent = tr('جارٍ تحميل الإدارات…', 'Loading departments…');
    try {
      const {loadCompanyCustomDepartments,loadCompanyCustomDepartmentFields} = await import("./company-custom-departments-client.mjs");
      if (!activePage()) return;
      const result = await loadCompanyCustomDepartments({supabase,contextProvider:provider,page});
      if (!activePage() || !result?.isCurrent()) return;
      resultHost.innerHTML = (result.rows.length ? '<div class="stack">' + result.rows.map(row =>
        '<article class="card"><h4>' + esc(row.title) + '</h4>' +
        (row.description ? '<p>' + esc(row.description) + '</p>' : '') +
        '<p class="muted">' + (row.active ? tr('ظاهرة', 'Visible') : tr('مخفية', 'Hidden')) +
        ' · ' + esc(String(row.field_count)) + ' ' + tr('خانة', 'fields') +
        '</p><details data-company-custom-fields><summary>' + tr('تفاصيل الخانات', 'Field definitions') +
        '</summary><div aria-live="polite"></div></details></article>').join('') +
        '</div>' : '<p class="empty">' + tr('مفيش إدارات في الصفحة دي.', 'No departments on this page.') + '</p>') +
        '<div class="row">' + (page ? '<button class="btn sec" type="button" data-company-custom-prev>' + tr('السابق', 'Previous') + '</button>' : '') +
        (result.hasNext ? '<button class="btn sec" type="button" data-company-custom-next>' + tr('التالي', 'Next') + '</button>' : '') + '</div>';
      const prev = q('[data-company-custom-prev]',resultHost), next = q('[data-company-custom-next]',resultHost);
      if (prev) prev.onclick = () => { if (result.isCurrent()) void load(page-1); };
      if (next) next.onclick = () => { if (result.isCurrent()) void load(page+1); };
      const types = new Map([
        ['text',tr('نص قصير','Short text')],['textarea',tr('نص طويل','Long text')],
        ['number',tr('رقم','Number')],['money',tr('مبلغ','Amount')],['date',tr('تاريخ','Date')],
        ['select',tr('قائمة اختيارات','Dropdown')],['phone',tr('رقم هاتف','Phone')],
        ['checkbox',tr('نعم / لا','Yes / no')]
      ]);
      qa('[data-company-custom-fields]',resultHost).forEach((section,i) => {
        const row = result.rows[i], box = q('div',section);
        let request = 0;
        const loadFields = async (fieldPage=0) => {
          const token = ++request;
          const canRender = () => activePage() && result.isCurrent() && section.isConnected && section.open && token === request;
          if (!canRender()) return;
          box.textContent = tr('جارٍ تحميل الخانات…','Loading fields…');
          try {
            const fields = await loadCompanyCustomDepartmentFields({
              supabase,contextProvider:provider,companyId:result.companyId,sectionId:row.id,page:fieldPage
            });
            if (!canRender() || !fields?.isCurrent()) return;
            box.innerHTML = (fields.rows.length ? '<ul>' + fields.rows.map(f =>
              '<li><b>' + esc(f.label) + '</b> · ' + esc(types.get(f.field_type) || tr('نوع آخر','Other type')) +
              (f.required ? ' · ' + tr('إلزامية','Required') : '') +
              (f.show_in_table ? ' · ' + tr('تظهر في الجدول','Shown in table') : '') + '</li>').join('') +
              '</ul>' : '<p class="empty">' + tr('لا توجد خانات في الصفحة دي.','No fields on this page.') + '</p>') +
              (fieldPage ? '<button type="button" class="btn sec" data-field-prev>' + tr('السابق','Previous') + '</button>' : '') +
              (fields.hasNext ? '<button type="button" class="btn sec" data-field-next>' + tr('التالي','Next') + '</button>' : '');
            const back=q('[data-field-prev]',box), more=q('[data-field-next]',box);
            if (back) back.onclick=() => void loadFields(fieldPage-1);
            if (more) more.onclick=() => void loadFields(fieldPage+1);
          } catch {
            if (canRender()) box.textContent=tr('تعذر تحميل خانات الإدارة.','Department fields could not load.');
          }
        };
        section.ontoggle=() => {
          if (section.open) void loadFields();
          else { ++request; box.replaceChildren(); }
        };
      });
    } catch {
      if (activePage()) resultHost.textContent = tr('تعذر تحميل إدارات الشركة.', 'Company departments could not load.');
    }
  };
  await load();
}
