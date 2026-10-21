// End to end: teacher makes a session in the viewer, a student with the code finishes and sends, the teacher loads and sees them.
import { spawn, execFileSync } from 'child_process';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { root, loadPlaywright } from './_env.mjs';

const PORT = 8798, BASE = `http://127.0.0.1:${PORT}`, TOKEN = 'e2e-token';
const persist = fs.mkdtempSync(path.join(os.tmpdir(), 'tenshion-e2e-'));
const wr = process.env.WRANGLER || 'wrangler';
execFileSync(wr, ['d1', 'migrations', 'apply', 'tenshion', '--local', '--persist-to', persist], { cwd: root, stdio: 'pipe' });
const dev = spawn(wr, ['dev', '--local', '--ip', '127.0.0.1', '--port', String(PORT), '--persist-to', persist, '--var', `TEACHER_TOKEN:${TOKEN}`], { cwd: root, stdio: 'pipe' });
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
let browser;
try {
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE + '/api/info/NOPE')).status) break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  browser = await loadPlaywright().chromium.launch();
  const t = await (await browser.newContext()).newPage();
  const errs = []; t.on('pageerror', (e) => errs.push(String(e)));

  // teacher: connect and create a session
  await t.goto(BASE + '/viewer.html');
  await t.fill('#tok', TOKEN); await t.click('[data-act="signin"]');
  await t.fill('#slabel', 'Period 4 A'); await t.click('#newsess button[type="submit"]');
  await t.waitForSelector('.sess code');
  const code = (await t.textContent('.sess code')).trim();
  ok(/^[A-Z2-9]{8}$/.test(code), 'session code shown: ' + code);

  // student: bad code, then good code, finish (seeded finished state), results are sent
  const s = await (await browser.newContext()).newPage(); s.on('pageerror', (e) => errs.push(String(e)));
  await s.goto(BASE + '/test.html');
  await s.fill('#nm', 'Dana'); await s.fill('#sc', 'WRONGCODE'); await s.click('#go');
  await s.waitForFunction(() => /not found/i.test(document.querySelector('#wmsg').textContent));
  ok(true, 'unknown code refused on the welcome screen');
  await s.goto(BASE + '/test.html?c=' + code.slice(0, 4).toLowerCase() + '-' + code.slice(4));
  ok((await s.inputValue('#sc')).length > 0, 'code prefilled from link');
  await s.fill('#nm', 'Dana'); await s.click('#go');
  await s.waitForSelector('text=Before you start');
  ok(true, 'valid code lets the student in');
  await s.evaluate(() => { const k = 'sd1.session', S = JSON.parse(localStorage.getItem(k)); S.finished = true; S.finishedAt = new Date().toISOString(); S.idx = S.seq.length; localStorage.setItem(k, JSON.stringify(S)); });
  await s.reload();
  await s.waitForFunction(() => /Sent to your teacher/.test(document.querySelector('#msg').textContent), null, { timeout: 15000 });
  ok(true, 'student sees "Sent to your teacher"');

  // teacher: load the session, find the student, filter
  await t.click(`[data-act="sload"][data-code="${code}"]`);
  await t.waitForSelector('tr[data-stu]');
  ok((await t.textContent('#sessions')).includes('1 result'), 'session list shows 1 result');
  ok((await t.textContent('#main')).includes('Dana'), 'Dana appears in the students table');
  ok((await t.textContent('#main')).includes('Period 4 A'), 'class column carries the session label');
  await t.fill('#q', 'zzz'); ok(!(await t.textContent('#main')).includes('Dana'), 'name search filters');
  await t.fill('#q', 'dan'); ok((await t.textContent('#main')).includes('Dana'), 'name search finds Dana');
  await t.click('tr[data-stu]'); await t.waitForSelector('text=Every screen, in order'); ok(true, 'student detail opens');

  // close: new student is refused
  await t.goto(BASE + '/viewer.html'); await t.click(`[data-act="stoggle"][data-code="${code}"]`);
  await t.waitForSelector('.pill:not(.live)');
  await s.goto(BASE + '/test.html?c=' + code); await s.evaluate(() => localStorage.clear()); await s.reload();
  await s.fill('#nm', 'Eli'); await s.click('#go');
  await s.waitForFunction(() => /closed/i.test(document.querySelector('#wmsg').textContent));
  ok(true, 'closed session turns students away');
  ok(errs.length === 0, 'no page errors ' + errs.join('|'));
} catch (e) { fails++; console.log('ERROR', e); }
if (browser) await browser.close();
dev.kill('SIGTERM'); fs.rmSync(persist, { recursive: true, force: true });
console.log(fails ? `${fails} FAILED` : 'Session e2e passed'); process.exit(fails ? 1 : 0);
