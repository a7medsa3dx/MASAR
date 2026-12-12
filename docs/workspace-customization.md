# تقرير مساحات العمل والتخصيص

الفرع `codex/workspace-onboarding-customization` من `codex/full-release-audit@e2f0bf1`. سجل التنفيذ حتى `5977676`. التغييرات تجريبية ولا تتضمن نشرًا أو ترحيلًا إنتاجيًا.

## مراجعة الأساس

دخل التسجيل والسيرة من `codex/personal-signup-cv` في فرع التكامل الشخصي عبر #11 ثم إلى فرع المراجعة عبر #12. بقي #10 مسودة لوجهة أخرى و#9 توسعة منفصلة. لم نستبدل ملفات التكامل بتلك الفروع. استُخدم مسار التحقق والدعوات القائم، وعلاقات العضوية والفرق ودالة إنشاء المالك ومسودة الأنظمة الحالية. تعرض واجهات custom_sections وcustom_fields القائمة تعريفات أقسام قديمة، ولا تقدم إصدارًا ثابتًا للنماذج أو سجل اعتماد. بقيت مستقلة.

## المراحل

| آخر commit للمرحلة | الملفات والتسليم | التحقق |
|---|---|---|
| 3581cda | supabase/drafts/20261212_workspace_setup.sql.draft لإنشاء الشركة والملف والأقسام والفرق وسياسة الأدوار | اختُبرت لاحقًا مع المرحلة الثالثة |
| 5f2f780 | supabase/drafts/20261212_workspace_forms.sql.draft للإصدارات والقيم والاعتمادات | اختُبرت لاحقًا مع المرحلة الثالثة |
| ca3654e | scripts/workspace-fixture.sql وscripts/workspace-fixture.sh وscripts/workspace-services.sh وscripts/workspace-integration.mjs | نجح PostgreSQL وAuth وREST |
| 52d7fdd | personal.html وplatform/personal-account-entry.mjs وplatform/personal-account-shell.mjs وplatform/workspace-panel.mjs وscripts/build-staging-preview.mjs وtests/workspace-browser.mjs وتنسيق اختبار التكامل | نجح Chromium بعد انتظار اكتمال الخروج |
| b2c5d36 | supabase/drafts/20261212_workspace_storage.sql.draft وتحديث forms واللوحة وfixture وintegration وbrowser وإضافة tests/workspace-panel.test.mjs | نجحت صلاحيات التخزين على جداول محاكاة |
| 5977676 | scripts/workspace-integration.mjs وtests/workspace-browser.mjs | نجحت أنواع القيم المتبقية ومنع الاعتماد الذاتي ووصول رد متأخر بعد التبديل |

## التشغيل المعزول فقط

استخدم حاويات جديدة دون أي بيانات فعلية. يبين scripts/workspace-fixture.sh ترتيب التنفيذ بدقة. ملف scripts/workspace-fixture.sql ينشئ بدائل محلية لجداول المنصة والأدوار ولا يُنفذ على Supabase. الترتيب داخل supabase/drafts بامتداد .sql.draft هو

1. 20261205_workspace_membership_foundation
2. 20261207_company_workspace_settings
3. 20261205_workspace_membership_rls
4. 20261207_company_teams_foundation
5. 20261207_atomic_company_bootstrap
6. 20261212_company_enabled_modules
7. 20261212_workspace_setup
8. 20261212_workspace_forms
9. 20261212_workspace_storage عند وجود مخزن معزول. تُرفض المرفقات بدونه.

على Node 24 وChromium، ثبّت playwright-core وesbuild و@supabase/supabase-js و@electric-sql/pglite في مجلد أب خارج المستودع. أوامر إعادة الاختبار من الجذر بعد تشغيل Docker هي

```bash
docker network create th-fixture
docker run -d --network th-fixture --name th-pg -e POSTGRES_PASSWORD=fixture postgres:17
until docker exec th-pg pg_isready -U postgres; do sleep 1; done
bash scripts/workspace-fixture.sh th-pg
bash scripts/workspace-services.sh th-pg th-fixture
until curl -fsS http://127.0.0.1:19999/health && curl -fsS http://127.0.0.1:13000/ >/dev/null; do sleep 1; done
node scripts/workspace-integration.mjs th-pg
node tests/workspace-browser.mjs th-pg
TEAMHUB_PLAYWRIGHT_MODULE="$PWD/../node_modules/playwright-core/index.mjs" node tests/personal-account-browser.mjs
TEAMHUB_PGLITE_MODULE="$PWD/../node_modules/@electric-sql/pglite/dist/index.js" node --test tests/*.test.mjs
docker stop th-pg-auth th-pg-rest th-pg
```

تشغّل المعاينة المعزولة الخيارين personalSignupEnabled وworkspaces معًا في buildStagingPreview. بقيت إعدادات personal.html معطلة. منفذ 19999 لـ GoTrue v2.185.0 ومنفذ 13000 لـ PostgREST v12.2.12. جرى التسجيل الفعلي وتسجيل الدخول وتجديد الجلسة والخروج. استُخدم PostgreSQL 17 مع حسابات اصطناعية، وأُدخلت ملفات profiles والعضويات الإضافية مباشرة في fixture. اختبرنا شركات للحضور فقط وللمبيعات فقط وللمهام، والعضوية المزدوجة والتراجع الذري ورفض الصلاحيات والتكرار المتزامن والرفض وإعادة الإرسال والتعطيل وحفظ التاريخ.

نجح 1024 اختبار Node دون فشل أو تخطٍّ. نجح اختبار Chromium للحساب الشخصي باستخدام SDK محاكى. استخدم اختبار مساحات العمل Chromium بعرض 390 و1440 وSDK فعليًا مع توجيه الطلبات محليًا ومحاكاة personal-identity فقط للهوية وغياب وظائف CV. اختُبرت سياسات storage.objects على PostgreSQL دون خادم تخزين ملفات. لم تُشغّل بيئة Supabase كاملة أو اختبارات إنتاج أو اختبارات أجهزة فعلية.

## عقود التكامل والمراجعة

- تستخدم الواجهة workspace_list ثم workspace_context لكل اختيار. يتحقق الخادم من auth.uid والعضوية والحالة. تعديل الشركة متاح للمالك وadmin للشركات المنشأة عبر onboard_workspace فقط. تُعرض العضويات القديمة مع توجيه للواجهة الحالية. لا توجد ترقية تلقائية أو قراءة لبيانات الليثي. يعيد الغلاف ضبط الخصومات والتوقيت داخل نفس المعاملة. الحضور في الشركات المسجّلة عبر هذه الواجهة يتطلب إعدادًا صريحًا قبل التفعيل.
- لا تغيير في company_enabled_modules أو set_company_module. الغياب يعني التعطيل. employees نطاق إداري أساسي. يجب تنسيق private.workspace_can(company,module,action) مع حراس الأنظمة التشغيلية لدى المطور الآخر قبل ربط الواجهات القديمة. لا تعتمد على حجب الأزرار. لا تُعمّم السياسة على الشركات القديمة. يتطلب استخدام الدالة الخاصة من دوال الخادم تحديد صلاحيات الاستدعاء ومراعاة هوية المستخدم الفعلية.
- النماذج سجلات مستقلة حسب النظام. لا تكتب في سجلات المبيعات أو العملاء أو الحضور القديمة. تحتاج إضافة ربط بمعرّف سجل موثوق داخل الشركة لكل نموذج تشغيلي. تُحفظ النسخة والقيم السابقة، ويُمنع تحرير سجل بإصدار أقدم بعد تغيير النموذج. الحقل الإلزامي يطبق على من يملك حق إدخاله. يعتمد ترتيب الحقول على order وقواعد التحقق على النوع والخيارات والحدود فقط.
- workspace_action يستخدم token ثابتًا لكل محاولة منطقية وexpected لإصدار النموذج عند الإضافة أو مراجعة السجل عند التعديل. تحفظ form_events المنفذ والتاريخ والقيم والسبب. لا تستدعِ إجراء بيع من المتصفح بناء على حالة النموذج. على الخادم ربط الطلب بمعرّف بيع من الشركة نفسها والتحقق من الإصدار والاعتماد النهائي وتسجيل استهلاك الحدث مرة واحدة بمفتاح (c,m,id,revision) في معاملة مع الدالة المالية المتفق عليها. لم تُعدّل أي دالة مالية.
- صلاحيات الأدوار تخص النماذج الجديدة. قائد الفريق يراجع أعضاء فريقه والمدير يراجع على مستوى الشركة. يسمح للمالك وadmin بالمراجعة مع منع الاعتماد الذاتي وتكرار المراجع في مرحلتين. توزيع الفريق متاح للموظف وقائد الفريق وفق قيد company_team_memberships الحالي. الإدارات تنظيمية والتوزيع عبر الفريق، والمسميات على العضوية. تغيير الرتبة يبقى في مسار العضويات الموثوق.
- التخزين يتطلب bucket خاصًا ومراجعة أي سياسات سابقة أوسع على storage.objects. اختبر الرفع والتنزيل الفعليين والتنظيف الدوري للمرفقات غير المرتبطة قبل التفعيل. لا توجد روابط عامة.
- مواضع التعارض الأرجح هي personal-account-shell وpersonal-account-entry وpersonal.html ومولّد المعاينة. راجع توقيعات الإنشاء والأدوار ومفاتيح الأنظمة مع الفرع الموازي. يلزم اختبار سياسات RLS مجتمعة مع بقية مسودات العزل، مع باقي مسودات التشغيل قبل الاستخدام الواسع. لم يتغير index.html ولا تسجيل الدخول القديم.

## متابعة PR #13

- يلزم إدخال وقتي بداية ونهاية العمل، ودقائق الاستراحة والسماح، ومركز الموقع ونطاقه قبل تفعيل الحضور في الشركة الجديدة. يمكن للمالك أو المسؤول تعديل القيم من «إعدادات الحضور». الحارس على جدول تفعيل الأنظمة ينطبق أيضًا على الاستدعاء المباشر لـ `set_company_module`. الشركات القديمة تظل على إعداداتها.
- تستخدم سجلات النماذج مفتاح متابعة ثابتًا بحد 25 نتيجة افتراضيًا و50 كحد أقصى. تعرض الواجهة آخر 25 حدثًا للسجل، ويمكن تحميل الأحداث الأقدم من نفس السجل. تعرض قوائم مساحات العمل والإدارات والفرق والأعضاء 25 نتيجة في كل دفعة، ويعرض ملخص الفريق عدد الأعضاء للمسؤول. يعاد ضبط المؤشرات عند فتح نظام أو شركة أخرى.
- يظل `workspace-forms` خاصًا. يجمع الـfixture سياسات تخزين الشركات والمنشورات الخاصة والمرفقات المتوفرة في الفرع. تمنع سياسات RLS التقييدية استبدال الملفات أو حذفها بحساب عميل، حتى مع وجود سياسة سماح أوسع. تنتهي حجوزات الرفع غير المرتبطة بعد 24 ساعة. سكربت التنظيف يحجز دفعة محدودة، ويحذف البايتات عبر Storage API، ثم يقفل الحجز بعد التحقق من غياب الملف. يعاد التقاط الحجوزات عند إعادة تشغيل السكربت بعد انقطاع. المرفقات المحفوظة في سجل تبقى محفوظة للتاريخ حتى بعد إخفائه.
- للتجربة بقاعدة محلية فارغة، شغّل `scripts/workspace-fixture.sh DB storage-bootstrap` قبل بدء Storage، ثم `scripts/workspace-fixture.sh DB real-storage` بعد أن ينشئ Storage جداوله. يجب أن يشترك Storage وGoTrue وPostgREST في سر توقيع الاختبار، وأن يكون لـ PostgREST وصول إلى دور `service_role` في الـfixture فقط. استخدم `WORKSPACE_STORAGE_ORIGIN` لعنوان Storage المحلي المباشر، و`WORKSPACE_LOCAL_URL` للبوابة المحلية التي توجه `/auth/v1` و`/rest/v1` و`/storage/v1`، و`WORKSPACE_LOCAL_SERVICE_KEY` لمفتاح الخدمة المحلي. بعدها شغّل `node scripts/workspace-integration.mjs DB` و`node tests/workspace-browser.mjs DB`. يمكن تشغيل دفعة تنظيف محلية منفردة بـ `node scripts/workspace-clean-orphans.mjs`.
