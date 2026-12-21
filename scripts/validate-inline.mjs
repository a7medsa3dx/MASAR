import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const blocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
const inline = blocks.filter(([, attrs]) => !/\bsrc\s*=/.test(attrs));
assert.ok(inline.length > 0, 'Expected inline application scripts');

let checked = 0;
for (const [, attrs, source] of inline) {
  if (/type\s*=\s*["'](?:application\/(?:ld\+)?json|importmap)["']/i.test(attrs)) continue;
  if (!source.trim()) continue;
  new vm.Script(source, { filename: `index.html:inline-script-${++checked}` });
}

for (const id of ['loginSection', 'loginForm', 'username', 'password', 'loginButton', 'newEmployeeUsername']) {
  assert.match(html, new RegExp(`id=["']${id}["']`), `Missing expected login element: ${id}`);
}
for (const marker of ['MASAR', 'employee_daily_notes', 'employee_note_audience', 'employee_note_reactions', 'list_colleagues']) {
  assert.ok(html.includes(marker), `Missing expected application marker: ${marker}`);
}

console.log(`Validated ${checked} inline JavaScript blocks and essential MASAR UI markers.`);
