import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createCoordination } from './coordination.ts';
import { createCoordinationAgent } from './coordination-agent.ts';
import { GeminiError, GeminiReasoner } from './agents-model.ts';
import { createInstitutional } from './institutional.ts';

function setupDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./staff-schema.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('./hub-schema.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('./operations.sql', import.meta.url), 'utf8'));

  const now = new Date().toISOString();
  db.prepare('INSERT INTO staff_schools(id,name,created) VALUES(?,?,?)').run('s1', 'ClassWeave Academy', now);
  db.prepare('INSERT INTO staff_users(id,email,password,created) VALUES(?,?,?,?)').run('u1', 'principal@cw.edu', 'hash', now);
  db.prepare('INSERT INTO staff_users(id,email,password,created) VALUES(?,?,?,?)').run('u2', 'teacher@cw.edu', 'hash', now);
  db.prepare('INSERT INTO staff_members(id,school,user,name,role,status) VALUES(?,?,?,?,?,?)').run('m1', 's1', 'u1', 'Dr. Rao', 'principal', 'active');
  db.prepare('INSERT INTO staff_members(id,school,user,name,role,status) VALUES(?,?,?,?,?,?)').run('m2', 's1', 'u2', 'Ms. Nair', 'teacher', 'active');
  db.exec('PRAGMA foreign_keys=OFF');
  db.prepare('INSERT INTO hub_teachers(school,identifier,name,department,subject,qualification,source,updated) VALUES(?,?,?,?,?,?,?,?)')
    .run('s1', 'T01', 'Ms. Nair', 'Mathematics', 'Algebra', 'M.Sc.', 'src1', now);
  db.exec('PRAGMA foreign_keys=ON');
  return db;
}

test('ClassWeave Principal & HOD institutional workflows, delegation, RBAC, and agent contracts', async () => {
  const db = setupDb();
  let currentSession = { member: 'm1', school: 's1', role: 'principal', name: 'Dr. Rao' };
  const staffPlatform = { session: () => currentSession };
  const inst = createInstitutional(db, staffPlatform, { token: 'agent-secret-token', parentToken: 'parent-integration-test', school: 's1' });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1');
    const handled = await inst.handle(req, res, url);
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Principal creates Mathematics department
    const deptRes = await fetch(`${base}/staff/api/inst/departments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create', name: 'Mathematics', code: 'MATH' })
    });
    assert.equal(deptRes.status, 201);
    const dept = await deptRes.json();

    // 2. Principal appoints existing teacher (m2) as HOD without duplicate account
    const hodRes = await fetch(`${base}/staff/api/inst/departments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'appoint_head', departmentId: dept.id, memberId: 'm2', roleType: 'hod', teacherId: 'T01' })
    });
    assert.equal(hodRes.status, 201);

    // 3. Principal delegates responsibility to HOD (m2)
    const delRes = await fetch(`${base}/staff/api/inst/delegations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'create',
        departmentId: dept.id,
        assigneeMember: 'm2',
        title: 'Review delayed Algebra evaluations',
        instructions: 'Check pending submissions and coordinate recovery.'
      })
    });
    assert.equal(delRes.status, 201);
    const del = await delRes.json();

    const localCoord=createCoordination(db,staffPlatform);
    localCoord.stepReviews();
    const reviewed=db.prepare("SELECT status FROM coord_local_reviews WHERE type='DEPARTMENT_RESPONSIBILITY_DELEGATED'").get();
    assert.equal(reviewed?.status,'checked');
    const live=process.env.CLASSWEAVE_LIVE_COORDINATION_TEST==='1'
      ?new GeminiReasoner(process.env.GEMINI_API_KEY??'',process.env.GEMINI_MODEL):undefined;
    let available=false;
    const worker=createCoordinationAgent(db,{name:live?.name??'Gemini test adapter',async generate(input){
      if(!available)throw new GeminiError('Gemini returned HTTP 429.',true);
      assert.match(input.instructions,/Teacher Workload/);
      return live?live.generate(input):{action:'keep-delegation'};
    }});
    await worker.step();
    assert.equal(db.prepare("SELECT status FROM coord_agent_reviews").get()?.status,'queued');
    assert.match(String(db.prepare("SELECT error FROM coord_agent_reviews").get()?.error),/429/);
    db.prepare("UPDATE coord_agent_reviews SET status='running',lease=0").run();
    available=true;
    await createCoordinationAgent(db,{name:live?.name??'Gemini test adapter',async generate(input){
      assert.match(input.instructions,/Teacher Workload/);
      return live?live.generate(input):{action:'keep-delegation'};
    }}).step();
    const delegationReview=db.prepare("SELECT status,recommendation,attempts FROM coord_agent_reviews").get();
    assert.equal(delegationReview?.status,'completed');
    assert.equal(delegationReview?.attempts,2);
    assert.ok(['keep-delegation','review-workload'].includes(String(delegationReview?.recommendation)));

    // 4. Circular delegation is rejected
    const circRes = await fetch(`${base}/staff/api/inst/delegations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'create',
        assigneeMember: 'm1',
        title: 'Self task',
        instructions: 'Should fail'
      })
    });
    assert.equal(circRes.status, 400);

    // 5. Switch session to HOD (m2) and verify HOD context + acknowledge/complete delegation
    currentSession = { member: 'm2', school: 's1', role: 'teacher', name: 'Ms. Nair' };
    const ctxRes = await fetch(`${base}/staff/api/inst/context`);
    assert.equal(ctxRes.status, 200);
    const ctx = await ctxRes.json();
    assert.ok(ctx.roleKeys.includes('hod'));
    assert.equal(ctx.hodDepartments.length, 1);

    const ackRes = await fetch(`${base}/staff/api/inst/delegations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'complete', delegationId: del.id, evidence: 'All evaluations completed.' })
    });
    assert.equal(ackRes.status, 200);
    assert.equal((await ackRes.json()).status, 'completed');

    // 6. Real-data teacher performance check (no fake scores)
    const perfRes = await fetch(`${base}/staff/api/inst/performance`);
    assert.equal(perfRes.status, 200);
    const perf = await perfRes.json();
    assert.equal(perf.teachers[0].dataCompleteness, 'no_records_yet');

    // 7. External Agentic AI context & proposal submission
    const agentCtxRes = await fetch(`${base}/agent/v1/inst/context?school=s1`, {
      headers: { authorization: 'Bearer agent-secret-token' }
    });
    assert.equal(agentCtxRes.status, 200);
    const agentPropRes = await fetch(`${base}/agent/v1/inst/proposals?school=s1`, {
      method: 'POST',
      headers: { authorization: 'Bearer agent-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'agent_proposal', title: 'Redistribute Algebra grading', description: 'Proposed by external agent' })
    });
    assert.equal(agentPropRes.status, 201);

    // 8. Parent integration event contract
    const parentUrl = `${base}/parent/v1/events?school=s1&studentId=ST01`;
    assert.equal((await fetch(parentUrl)).status, 401);
    const parentRes = await fetch(parentUrl, {headers:{authorization:'Bearer parent-integration-test'}});
    assert.equal(parentRes.status, 200);
  } finally {
    server.close();
  }
});
