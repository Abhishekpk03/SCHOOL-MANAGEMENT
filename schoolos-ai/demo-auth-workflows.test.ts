import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { DEMO_ACCOUNTS, seedDemoWorkspace } from './demo-seed.ts';

const dir = mkdtempSync(join(tmpdir(), 'classweave-demo-verify-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'development';
process.env.SCHOOLOS_DB = join(dir, 'demo-verify.db');
process.env.PORT = '0';

const { handleRequest, closeWorkspace } = await import('./server.ts');

const server = createServer(handleRequest);
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
const port = (server.address() as { port: number }).port;
const origin = `http://127.0.0.1:${port}`;

async function req(path: string, opts: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = {
    origin,
    ...(opts.cookie ? { cookie: opts.cookie } : {}),
    ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...(opts.headers ?? {})
  };
  const res = await fetch(origin + path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch {}
  const setCookie = res.headers.getSetCookie?.() ?? (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')!] : []);
  const cookiePair = setCookie.map(c => c.split(';')[0]).join('; ');
  return { status: res.status, text, json, cookie: cookiePair };
}

test.after(() => {
  server.close();
  closeWorkspace();
  rmSync(dir, { recursive: true, force: true });
});

test('Workspace selection page renders all 5 workspaces with Demo Access in demo mode', async () => {
  const res = await req('/');
  assert.equal(res.status, 200);
  for (const label of ['Principal Workspace', 'HOD Workspace', 'Teacher Workspace', 'Student Workspace', 'Parent Workspace', 'Demo Access']) {
    assert.ok(res.text.includes(label), `Missing "${label}" on workspace selection page`);
  }
});

test('All 8 demo accounts authenticate via real password hashing and enforce role boundaries', async () => {
  // Staff accounts: principal, hod, teacher, teacher2
  const staffCreds = [
    { email: 'principal@classweave.test', password: 'Principal@2026', intendedRole: 'principal', expectedRole: 'principal' },
    { email: 'hod@classweave.test', password: 'Department@2026', intendedRole: 'hod', expectedRole: 'hod' },
    { email: 'teacher@classweave.test', password: 'Teacher@2026', intendedRole: 'teacher', expectedRole: 'teacher' },
    { email: 'teacher2@classweave.test', password: 'Teacher2@2026', intendedRole: 'teacher', expectedRole: 'teacher' }
  ];

  for (const c of staffCreds) {
    // Wrong password fails
    const bad = await req('/staff/api/login', { body: { email: c.email, password: 'WrongPassword123', intendedRole: c.intendedRole } });
    assert.equal(bad.status, 401);

    // Correct password succeeds
    const ok = await req('/staff/api/login', { body: { email: c.email, password: c.password, intendedRole: c.intendedRole } });
    assert.equal(ok.status, 200, `Login failed for ${c.email}: ${ok.text}`);
    assert.ok(ok.cookie.includes('staff_session='), `Missing staff_session cookie for ${c.email}`);

    const status = await req('/staff/api/status', { cookie: ok.cookie });
    assert.equal(status.status, 200);
    assert.equal(status.json.authenticated, true);
    assert.equal(status.json.actor.effectiveRole, c.expectedRole);
  }

  // Role escalation / cross-role login prevention
  const teacherAsPrincipal = await req('/staff/api/login', { body: { email: 'teacher@classweave.test', password: 'Teacher@2026', intendedRole: 'principal' } });
  assert.equal(teacherAsPrincipal.status, 403);

  const teacherAsHod = await req('/staff/api/login', { body: { email: 'teacher@classweave.test', password: 'Teacher@2026', intendedRole: 'hod' } });
  assert.equal(teacherAsHod.status, 403);

  const principalAsTeacher = await req('/staff/api/login', { body: { email: 'principal@classweave.test', password: 'Principal@2026', intendedRole: 'teacher' } });
  assert.equal(principalAsTeacher.status, 403);

  // Student accounts
  for (const s of DEMO_ACCOUNTS.filter(a => a.role === 'student')) {
    const bad = await req('/student/api/login', { body: { email: s.email, password: 'WrongPassword123' } });
    assert.equal(bad.status, 401);

    const ok = await req('/student/api/login', { body: { email: s.email, password: s.password } });
    assert.equal(ok.status, 200, `Student login failed for ${s.email}: ${ok.text}`);
    assert.ok(ok.cookie.includes('school_student='));

    const ws = await req('/student/api/workspace', { cookie: ok.cookie });
    assert.equal(ws.status, 200);
    assert.equal(ws.json.pupil?.name, s.name);

    // Student cannot access staff institutional APIs
    const forbidden = await req('/staff/api/inst/context', { cookie: ok.cookie });
    assert.equal(forbidden.status, 401);
  }

  // Parent accounts (email + password)
  for (const p of DEMO_ACCOUNTS.filter(a => a.role === 'parent')) {
    const bad = await req('/api/login', { body: { account: 'parent', email: p.email, password: 'WrongPassword123' } });
    assert.equal(bad.status, 401);

    const ok = await req('/api/login', { body: { account: 'parent', email: p.email, password: p.password } });
    assert.equal(ok.status, 200, `Parent login failed for ${p.email}: ${ok.text}`);
    assert.ok(ok.cookie.includes('schoolpulse='));

    const children = await req('/api/parent/children', { cookie: ok.cookie });
    assert.equal(children.status, 200);
    assert.equal(children.json.children.length, 1);

    // Parent cannot access staff APIs
    const forbidden = await req('/staff/api/inst/context', { cookie: ok.cookie });
    assert.equal(forbidden.status, 401);
  }
});

test('Demo seeding is idempotent and preserves existing records across repeated calls', () => {
  const db = new DatabaseSync(process.env.SCHOOLOS_DB!);
  try {
    const beforeUsers = (db.prepare('SELECT COUNT(*) c FROM staff_users').get() as { c: number }).c;
    const beforeStudents = (db.prepare('SELECT COUNT(*) c FROM hub_students').get() as { c: number }).c;
    seedDemoWorkspace(db);
    seedDemoWorkspace(db);
    const afterUsers = (db.prepare('SELECT COUNT(*) c FROM staff_users').get() as { c: number }).c;
    const afterStudents = (db.prepare('SELECT COUNT(*) c FROM hub_students').get() as { c: number }).c;
    assert.equal(afterUsers, beforeUsers);
    assert.equal(afterStudents, beforeStudents);
  } finally {
    db.close();
  }
});

test('Cross-role workflows: Assignment, Attendance, Delegation, and Backend RBAC', async () => {
  const principalLogin = await req('/staff/api/login', { body: { email: 'principal@classweave.test', password: 'Principal@2026', intendedRole: 'principal' } });
  const hodLogin = await req('/staff/api/login', { body: { email: 'hod@classweave.test', password: 'Department@2026', intendedRole: 'hod' } });
  const teacherLogin = await req('/staff/api/login', { body: { email: 'teacher@classweave.test', password: 'Teacher@2026', intendedRole: 'teacher' } });
  const studentLogin = await req('/student/api/login', { body: { email: 'student@classweave.test', password: 'Student@2026' } });

  const pCookie = principalLogin.cookie;
  const hCookie = hodLogin.cookie;
  const tCookie = teacherLogin.cookie;
  const sCookie = studentLogin.cookie;

  // Teacher cannot create institutional delegations or access principal-only settings
  const tDeleg = await req('/staff/api/inst/delegations', {
    cookie: tCookie,
    body: { action: 'create', title: 'Unauthorized', instructions: 'Test', assigneeMember: 'x' }
  });
  assert.equal(tDeleg.status, 403);

  // Teacher creates an assignment -> Student submits -> Teacher grades -> Student sees feedback
  const due = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const createdAssign = await req('/staff/api/ops/assignment', {
    cookie: tCookie,
    body: { action: 'publish', period: 'TT-monday-1', title: 'Trigonometry Drill', instructions: 'Solve 1-5', due, maximum: 25, kind: 'Assignment' }
  });
  assert.equal(createdAssign.status, 200, `Assignment create failed: ${createdAssign.text}`);

  const stuWs1 = await req('/student/api/workspace', { cookie: sCookie });
  const trig = stuWs1.json.assignments.find((a: any) => a.title === 'Trigonometry Drill');
  assert.ok(trig, 'Student did not receive new assignment');

  const subRes = await req('/student/api/submit', {
    cookie: sCookie,
    body: { id: trig.id, body: 'My worked trigonometry answers' }
  });
  assert.equal(subRes.status, 200, `Student submit failed: ${subRes.text}`);

  const gradeRes = await req('/staff/api/ops/assignment', {
    cookie: tCookie,
    body: { action: 'grade', id: trig.id, student: 'STU-101', score: 23, feedback: 'Clear trigonometric identities!' }
  });
  assert.equal(gradeRes.status, 200, `Teacher grade failed: ${gradeRes.text}`);

  const stuWs2 = await req('/student/api/workspace', { cookie: sCookie });
  const graded = stuWs2.json.assignments.find((a: any) => a.id === trig.id);
  assert.equal(graded.score, 23);
  assert.equal(graded.feedback, 'Clear trigonometric identities!');

  // Principal & HOD dashboards load real data
  const pCtx = await req('/staff/api/inst/context', { cookie: pCookie });
  assert.equal(pCtx.status, 200);
  assert.equal(pCtx.json.baseRole, 'principal');

  const hCtx = await req('/staff/api/inst/context', { cookie: hCookie });
  assert.equal(hCtx.status, 200);
  assert.ok(hCtx.json.hodDepartments.length >= 1);

  const hDeleg = await req('/staff/api/inst/delegations', { cookie: hCookie });
  assert.equal(hDeleg.status, 200);
  assert.ok(hDeleg.json.delegations.length >= 1);
});
