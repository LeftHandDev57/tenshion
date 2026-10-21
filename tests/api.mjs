// Worker API test: runs `wrangler dev --local` against a throwaway D1 and exercises the session flow.
import { spawn, execFileSync } from 'child_process';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { root } from './_env.mjs';

const PORT = 8799, BASE = `http://127.0.0.1:${PORT}`, TOKEN = 'test-token-123';
const persist = fs.mkdtempSync(path.join(os.tmpdir(), 'tenshion-d1-'));
const wr = process.env.WRANGLER || 'wrangler';
execFileSync(wr, ['d1', 'migrations', 'apply', 'tenshion', '--local', '--persist-to', persist], { cwd: root, stdio: 'pipe' });
const dev = spawn(wr, ['dev', '--local', '--ip', '127.0.0.1', '--port', String(PORT), '--persist-to', persist, '--var', `TEACHER_TOKEN:${TOKEN}`], { cwd: root, stdio: 'pipe' });
dev.stdout.on('data', (d) => process.env.DEBUG_DEV && process.stdout.write(d)); dev.stderr.on('data', (d) => process.env.DEBUG_DEV && process.stdout.write(d));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
const call = async (method, p, body, auth = true, raw = false) => {
  const r = await fetch(BASE + p, { method, headers: { ...(auth ? { Authorization: 'Bearer ' + TOKEN } : {}), ...(body && !raw ? { 'content-type': 'application/json' } : {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
  let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j };
};
const result = (name, extra = {}) => ({ kind: 'start-diagnostic', v: 1, version: '1.0.2', student: { name, code: 'P4' }, form: 'A', blocks: null, records: [{ kind: 'item', id: 'x1' }], ...extra });
try {
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE + "/api/info/NOPE")).status) break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  ok((await call('GET', '/api/sessions', null, false)).s === 401, 'teacher routes need a token');
  ok((await call('GET', '/api/ping')).s === 200, 'ping with token');
  const bad = await fetch(BASE + '/api/ping', { headers: { Authorization: 'Bearer wrong' } }); ok(bad.status === 401, 'wrong token rejected');
  ok((await call('POST', '/api/sessions', { label: '' })).s === 400, 'label required');
  const mk = await call('POST', '/api/sessions', { label: 'P4 Form A', days: 7 });
  ok(mk.s === 201 && /^[A-Z2-9]{8}$/.test(mk.j.code), 'session created with 8-char code');
  const code = mk.j.code;
  ok((await call('GET', `/api/info/${code.toLowerCase().slice(0, 4)}-${code.slice(4)}`, null, false)).j.label === 'P4 Form A', 'info accepts lowercase and dashes, no token');
  ok((await call('GET', '/api/info/ZZZZZZZZ', null, false)).s === 404, 'unknown code 404');
  ok((await call('POST', `/api/submit/${code}`, result('Ana'), false)).s === 200, 'student submits without token');
  ok((await call('POST', `/api/submit/${code}`, result('ana', { records: [{ kind: 'item', id: 'x1' }, { kind: 'item', id: 'x2' }] }), false)).s === 200, 'resubmission accepted');
  ok((await call('POST', `/api/submit/${code}`, result('Ben'), false)).s === 200, 'second student');
  ok((await call('POST', `/api/submit/${code}`, result('Cy', { blocks: 'ABC' }), false)).s === 200, 'partial-sitting student');
  ok((await call('POST', `/api/submit/${code}`, { hello: 1 }, false)).s === 400, 'junk rejected');
  ok((await call('POST', `/api/submit/${code}`, 'not json', false, true)).s === 400, 'non-JSON rejected');
  ok((await call('POST', `/api/submit/${code}`, JSON.stringify(result('Big', { pad: 'x'.repeat(600 * 1024) })), false, true)).s === 413, 'oversize rejected');
  ok((await call('POST', '/api/submit/ZZZZZZZZ', result('Ana'), false)).s === 404, 'submit to unknown code 404');
  ok((await call('GET', `/api/sessions/${code}/results`, null, false)).s === 401, 'results need a token');
  const rs = await call('GET', `/api/sessions/${code}/results`);
  ok(rs.j.results.length === 3, 'three results (Ana overwritten, not duplicated)');
  ok(rs.j.results.find((r) => r.student.name.toLowerCase() === 'ana').records.length === 2, 'latest Ana submission kept');
  ok(rs.j.results.every((r) => r.session === code), 'results carry the session code');
  const ls = await call('GET', '/api/sessions');
  ok(ls.j.sessions[0].n === 3 && ls.j.sessions[0].open === true, 'list shows count and open');
  ok((await call('PATCH', `/api/sessions/${code}`, { closed: true })).s === 200, 'close session');
  ok((await call('POST', `/api/submit/${code}`, result('Late'), false)).s === 403, 'closed session refuses results');
  ok((await call('GET', `/api/info/${code}`, null, false)).j.open === false, 'info reports closed');
  await call('PATCH', `/api/sessions/${code}`, { closed: false });
  ok((await call('POST', `/api/submit/${code}`, result('Late'), false)).s === 200, 'reopened session accepts results');
  ok((await call('DELETE', `/api/sessions/${code}`)).s === 200, 'delete session');
  ok((await call('GET', `/api/sessions/${code}/results`)).s === 404, 'deleted session gone');
  const home = await fetch(BASE + '/'); ok(home.status === 200 && /tenSHion/i.test(await home.text()), 'static site served by the same Worker');
} catch (e) { fails++; console.log('ERROR', e); }
dev.kill('SIGTERM'); fs.rmSync(persist, { recursive: true, force: true });
console.log(fails ? `${fails} FAILED` : 'API tests passed'); process.exit(fails ? 1 : 0);
