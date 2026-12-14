import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../platform-preview.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(m => m[1]).filter(Boolean);
assert.ok(scripts.length, 'Expected an inline demo script');
for (const [index, source] of scripts.entries()) {
  new vm.Script(source, { filename: `platform-preview.html:inline-script-${index + 1}` });
}

for (const id of ['discover', 'profile', 'connections', 'companies', 'query', 'results', 'suggestions', 'requests', 'contacts', 'companyList']) {
  assert.match(html, new RegExp(`id=["']${id}["']`), `Missing preview element: ${id}`);
}
for (const marker of ['setTimeout(search,400)', 'Array.from(q).length<3', 'data-tab', 'discoverable', 'Demo · Local only', 'activeCompany', 'newCompanyName', 'data-company-switch', 'memberships.push', 'safeText', 'Workspace created locally.']) {
  assert.ok(html.includes(marker), `Missing expected preview behavior: ${marker}`);
}
assert.ok(!/supabase\.co|service_role|SUPABASE_ANON_KEY/i.test(html), 'Demo preview must not contain Supabase credentials or endpoints');
assert.match(html, /لا يوجد اتصال بقاعدة البيانات/, 'Preview must clearly disclose that it is local demo data');

console.log('Platform preview validation passed: script syntax, key UI, debounced search, and demo-only boundary.');
