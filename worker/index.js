// tenSHion Diagnostic API. Static files come from the assets binding (dist/site); /api/* lives here.
//   public : GET  /api/info/:code      -> { label, open }
//            POST /api/submit/:code    -> store one results JSON (the same object the test downloads)
//   teacher: Authorization: Bearer <TEACHER_TOKEN>
//            GET  /api/ping
//            GET  /api/sessions                    list with submission counts
//            POST /api/sessions {label, days}      create, returns { code }
//            PATCH /api/sessions/:code {closed}    close or reopen
//            DELETE /api/sessions/:code            delete a session and its results
//            GET  /api/sessions/:code/results      array of results objects

const MAX_BODY = 512 * 1024;       // one student's results, bytes
const MAX_PER_SESSION = 400;       // submissions per session code
const MAX_DAYS = 120;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });
const fail = (status, error) => json({ error }, status);

export const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function newCode() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  let c = ''; for (const x of b) c += ALPHABET[x % ALPHABET.length];
  return c;
}
function same(a, b) { // constant-time string compare
  a = String(a); b = String(b); let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
function isTeacher(req, env) {
  const t = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return !!env.TEACHER_TOKEN && !!t && same(t, env.TEACHER_TOKEN);
}
const studentKey = (r) => `${String((r.student && r.student.name) || '').trim().toLowerCase()}|${String(r.form || '')}|${String(r.blocks || '')}`;

async function getSession(env, code) {
  return env.DB.prepare('SELECT code, label, created_at, expires_at, closed FROM sessions WHERE code = ?').bind(code).first();
}
const isOpen = (s) => !!s && !s.closed && s.expires_at > new Date().toISOString();

async function submit(req, env, code) {
  const s = await getSession(env, code);
  if (!isOpen(s)) return fail(s ? 403 : 404, s ? 'This session is closed.' : 'Unknown session code.');
  const len = Number(req.headers.get('content-length') || 0);
  if (len > MAX_BODY) return fail(413, 'Too large.');
  const text = await req.text();
  if (text.length > MAX_BODY) return fail(413, 'Too large.');
  let r; try { r = JSON.parse(text); } catch { return fail(400, 'Not JSON.'); }
  if (!r || r.kind !== 'start-diagnostic' || !r.student || !String(r.student.name || '').trim() || !Array.isArray(r.records)) return fail(400, 'Not a results file.');
  const skey = studentKey(r), name = String(r.student.name).trim().slice(0, 80);
  const existing = await env.DB.prepare('SELECT 1 AS x FROM submissions WHERE code = ? AND skey = ?').bind(code, skey).first();
  if (!existing) {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM submissions WHERE code = ?').bind(code).first();
    if (n.n >= MAX_PER_SESSION) return fail(429, 'This session is full.');
  }
  await env.DB.prepare(
    'INSERT INTO submissions (code, skey, name, received_at, body) VALUES (?, ?, ?, ?, ?) ' +
    'ON CONFLICT(code, skey) DO UPDATE SET received_at = excluded.received_at, body = excluded.body, name = excluded.name'
  ).bind(code, skey, name, new Date().toISOString(), text).run();
  return json({ ok: true });
}

async function teacherApi(req, env, parts) { // parts = path after /api/
  if (parts[0] === 'ping') return json({ ok: true });
  if (parts[0] !== 'sessions') return fail(404, 'Not found.');
  const code = parts[1] && normCode(parts[1]);
  if (!code) {
    if (req.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT s.code, s.label, s.created_at, s.expires_at, s.closed, COUNT(b.id) AS n, MAX(b.received_at) AS last ' +
        'FROM sessions s LEFT JOIN submissions b ON b.code = s.code GROUP BY s.code ORDER BY s.created_at DESC LIMIT 100').all();
      const now = new Date().toISOString();
      return json({ sessions: results.map((x) => ({ ...x, closed: !!x.closed, open: !x.closed && x.expires_at > now })) });
    }
    if (req.method === 'POST') {
      let b = {}; try { b = await req.json(); } catch { /* defaults */ }
      const label = String(b.label || '').trim().slice(0, 60);
      if (!label) return fail(400, 'Give the session a label, for example "P4 Form A".');
      const days = Math.min(MAX_DAYS, Math.max(1, Math.floor(Number(b.days) || 14)));
      const now = new Date(), exp = new Date(now.getTime() + days * 864e5);
      for (let i = 0; i < 5; i++) {
        const c = newCode();
        try {
          await env.DB.prepare('INSERT INTO sessions (code, label, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(c, label, now.toISOString(), exp.toISOString()).run();
          return json({ code: c, label, expires_at: exp.toISOString() }, 201);
        } catch (e) { if (!/UNIQUE|constraint/i.test(String(e))) throw e; }
      }
      return fail(500, 'Could not make a code. Try again.');
    }
    return fail(405, 'Method not allowed.');
  }
  const s = await getSession(env, code);
  if (!s) return fail(404, 'Unknown session code.');
  if (parts[2] === 'results' && req.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT body FROM submissions WHERE code = ? ORDER BY received_at').bind(code).all();
    const out = [];
    for (const r of results) { try { const o = JSON.parse(r.body); o.session = code; out.push(o); } catch { /* skip corrupt row */ } }
    return json({ label: s.label, results: out });
  }
  if (!parts[2] && req.method === 'PATCH') {
    let b = {}; try { b = await req.json(); } catch { return fail(400, 'Not JSON.'); }
    if (typeof b.closed === 'boolean') await env.DB.prepare('UPDATE sessions SET closed = ? WHERE code = ?').bind(b.closed ? 1 : 0, code).run();
    if (b.extendDays) {
      const exp = new Date(Date.now() + Math.min(MAX_DAYS, Math.max(1, Math.floor(Number(b.extendDays)))) * 864e5).toISOString();
      await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE code = ?').bind(exp, code).run();
    }
    return json({ ok: true });
  }
  if (!parts[2] && req.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM submissions WHERE code = ?').bind(code).run();
    await env.DB.prepare('DELETE FROM sessions WHERE code = ?').bind(code).run();
    return json({ ok: true });
  }
  return fail(405, 'Method not allowed.');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const parts = url.pathname.slice(5).split('/').filter(Boolean);
    try {
      if (parts[0] === 'info' && parts[1] && req.method === 'GET') {
        const s = await getSession(env, normCode(parts[1]));
        return s ? json({ label: s.label, open: isOpen(s) }) : fail(404, 'Unknown session code.');
      }
      if (parts[0] === 'submit' && parts[1] && req.method === 'POST') return await submit(req, env, normCode(parts[1]));
      if (!isTeacher(req, env)) return fail(401, 'Teacher token required.');
      return await teacherApi(req, env, parts);
    } catch (e) {
      console.error(e);
      return fail(500, 'Server error.');
    }
  }
};
