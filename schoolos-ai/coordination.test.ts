import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createInstitutional } from './institutional.ts';
import { createCoordination } from './coordination.ts';
import { createCoordinationAgent } from './coordination-agent.ts';
import { GeminiReasoner } from './agents-model.ts';

function setupFullDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./staff-schema.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('./hub-schema.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('./operations.sql', import.meta.url), 'utf8'));

  const now = new Date().toISOString();
  db.exec('PRAGMA foreign_keys=OFF');
  db.prepare('INSERT INTO staff_schools(id,name,created) VALUES(?,?,?)').run('s1', 'ClassWeave Academy', now);
  db.prepare('INSERT INTO staff_users(id,email,password,created) VALUES(?,?,?,?)').run('u1', 'p@cw.edu', 'h', now);
  db.prepare('INSERT INTO staff_users(id,email,password,created) VALUES(?,?,?,?)').run('u2', 't1@cw.edu', 'h', now);
  db.prepare('INSERT INTO staff_users(id,email,password,created) VALUES(?,?,?,?)').run('u3', 't2@cw.edu', 'h', now);
  db.prepare('INSERT INTO staff_users(id,email,password,created) VALUES(?,?,?,?)').run('u4', 't3@cw.edu', 'h', now);

  db.prepare('INSERT INTO staff_members(id,school,user,name,role,status) VALUES(?,?,?,?,?,?)').run('m1', 's1', 'u1', 'Dr. Rao', 'principal', 'active');
  db.prepare('INSERT INTO staff_members(id,school,user,name,role,status) VALUES(?,?,?,?,?,?)').run('m2', 's1', 'u2', 'Ms. Nair', 'teacher', 'active');
  db.prepare('INSERT INTO staff_members(id,school,user,name,role,status) VALUES(?,?,?,?,?,?)').run('m3', 's1', 'u3', 'Mr. Sen', 'teacher', 'active');
  db.prepare('INSERT INTO staff_members(id,school,user,name,role,status) VALUES(?,?,?,?,?,?)').run('m4', 's1', 'u4', 'Ms. Iyer', 'teacher', 'active');

  db.prepare('INSERT INTO hub_teachers(school,identifier,name,department,subject,qualification,member,source,updated) VALUES(?,?,?,?,?,?,?,?,?)')
    .run('s1', 'T1', 'Ms. Nair', 'Mathematics', 'Mathematics', 'M.Sc.', 'm2', 'src1', now);
  db.prepare('INSERT INTO hub_teachers(school,identifier,name,department,subject,qualification,member,source,updated) VALUES(?,?,?,?,?,?,?,?,?)')
    .run('s1', 'T2', 'Mr. Sen', 'Mathematics', 'Mathematics', 'M.Sc.', 'm3', 'src1', now);
  db.prepare('INSERT INTO hub_teachers(school,identifier,name,department,subject,qualification,member,source,updated) VALUES(?,?,?,?,?,?,?,?,?)')
    .run('s1', 'T3', 'Ms. Iyer', 'Science', 'Science, Mathematics', 'M.Sc.', 'm4', 'src1', now);

  db.prepare('INSERT INTO hub_students(school,identifier,name,class,section,source,updated) VALUES(?,?,?,?,?,?,?)')
    .run('s1', 'ST1', 'Aarav', '8', 'A', 'src1', now);
  db.prepare('INSERT INTO hub_students(school,identifier,name,class,section,source,updated) VALUES(?,?,?,?,?,?,?)')
    .run('s1', 'ST2', 'Tara', '8', 'A', 'src1', now);

  // Monday periods
  db.prepare('INSERT INTO hub_timetable(school,identifier,teacher,class,section,subject,day,start,end,room,source,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run('s1', 'P1', 'T1', '8', 'A', 'Mathematics', 'Monday', '09:00', '10:00', '204', 'src1', now);
  db.prepare('INSERT INTO hub_timetable(school,identifier,teacher,class,section,subject,day,start,end,room,source,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run('s1', 'P2', 'T1', '9', 'A', 'Mathematics', 'Monday', '10:00', '11:00', '205', 'src1', now);

  // Approved leave for T1 on Monday 2026-12-07
  db.prepare("INSERT INTO ops_leave(id,school,teacher,member,note,start,end,status,created) VALUES('L1','s1','T1','m2','Conference','2026-12-07','2026-12-07','approved',?)")
    .run(now);
  db.exec('PRAGMA foreign_keys=ON');
  return db;
}

test('Scenarios A-H: Impact analysis, CSP optimization, simulation, deadline check, closed-loop workflows, and crash recovery', async () => {
  const db = setupFullDb();
  let currentSession = { member: 'm1', school: 's1', role: 'principal', name: 'Dr. Rao' };
  const staffPlatform = { session: () => currentSession };
  const inst = createInstitutional(db, staffPlatform, { token: 'agent-tok', school: 's1' });
  const coord = createCoordination(db, staffPlatform, { token: 'agent-tok', school: 's1' });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1');
    if (await coord.handle(req, res, url)) return;
    if (await inst.handle(req, res, url)) return;
    res.writeHead(404); res.end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // Scenario A & F: Dependency impact traversal for T1 on Monday 2026-12-07
    const impRes = await fetch(`${base}/staff/api/coord/impact?type=teacher&id=T1&date=2026-12-07`);
    assert.equal(impRes.status, 200);
    const impact = await impRes.json();
    assert.equal(impact.directImpacts.filter((d: { type: string }) => d.type === 'period').length, 2);
    assert.equal(impact.affectedStudentsCount, 2);

    // Scenario A: CSP Optimization solves P1 & P2 cleanly, then replanning preserves P1 while excluding T2 for P2
    const optRes = await fetch(`${base}/staff/api/coord/optimize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-07' })
    });
    assert.equal(optRes.status, 200);
    const opt = await optRes.json();
    assert.equal(opt.feasible, true);
    assert.equal(opt.optimalPlan.assignments.length, 2);

    const replanRes = await fetch(`${base}/staff/api/coord/optimize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-07', preservedAssignments: { P1: 'T2' }, excludedByPeriod: { P2: ['T2'] } })
    });
    const replan = await replanRes.json();
    assert.equal(replan.feasible, true);
    const p1 = replan.optimalPlan.assignments.find((a: { periodId: string }) => a.periodId === 'P1');
    const p2 = replan.optimalPlan.assignments.find((a: { periodId: string }) => a.periodId === 'P2');
    assert.equal(p1.teacherId, 'T2');
    assert.equal(p2.teacherId, 'T3');

    // Counterfactual Simulator
    const simRes = await fetch(`${base}/staff/api/coord/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        date: '2026-12-07',
        plans: [
          { label: 'Plan A (Valid)', kind: 'substitution', resolvedProblems: 2, unresolvedProblems: 0, changes: [{ periodId: 'P1', newTeacherId: 'T2', className: '8', section: 'A', date: '2026-12-07', start: '09:00', end: '10:00' }] },
          { label: 'Plan B (On Leave Violation)', kind: 'substitution', resolvedProblems: 1, unresolvedProblems: 1, changes: [{ periodId: 'P1', newTeacherId: 'T1', className: '8', section: 'A', date: '2026-12-07', start: '09:00', end: '10:00' }] }
        ]
      })
    });
    assert.equal(simRes.status, 200);
    const sim = await simRes.json();
    assert.equal(sim.comparison[0].label, 'Plan A (Valid)');
    assert.equal(sim.comparison[1].hardConstraintViolations, 1);

    // Scenario B: Cross-teacher academic deadline coordination
    const nowIso = new Date().toISOString();
    db.prepare("INSERT INTO ops_assignments(id,school,teacher,class,section,subject,title,instructions,due,maximum,status,updated) VALUES('A1','s1','T1','8','A','Mathematics','Quiz','Do it','2026-12-08',20,'published',?)").run(nowIso);
    db.prepare("INSERT INTO ops_assignments(id,school,teacher,class,section,subject,title,instructions,due,maximum,status,updated) VALUES('A2','s1','T3','8','A','Science','Lab','Do it','2026-12-08',20,'published',?)").run(nowIso);
    const comRes = await fetch(`${base}/staff/api/coord/commitments?class=8&section=A&date=2026-12-08`);
    const com = await comRes.json();
    assert.equal(com.congestionLevel, 'high');
    assert.equal(com.recommendedAlternatives.length, 3);
    db.prepare('INSERT INTO ops_events(id,school,actor,type,entity,workflow,payload,created) VALUES(?,?,?,?,?,?,?,?)')
      .run('deadline-test','s1','m2','ASSIGNMENT_PUBLISHED','A1','A1','{}',nowIso);
    db.prepare("INSERT INTO ops_assignments(id,school,teacher,class,section,subject,title,instructions,due,maximum,status,updated) VALUES('A3','s1','T3','8','A','Science','Homework','Do it','2026-12-08T10:00:00Z',20,'published',?)").run(nowIso);
    const localCoord=createCoordination(db,staffPlatform);
    localCoord.stepReviews();
    localCoord.stepReviews();
    const deadlineReview=db.prepare("SELECT status FROM coord_local_reviews WHERE event='deadline-test'").get();
    assert.equal(deadlineReview?.status,'awaiting-review');
    const recipients=db.prepare("SELECT member FROM ops_inbox WHERE school='s1' AND entity='deadline-test'").all();
    assert.deepEqual(recipients.map(row=>row.member),['m2']);
    const useLive=process.env.CLASSWEAVE_LIVE_COORDINATION_TEST==='1';
    const model=useLive?new GeminiReasoner(process.env.GEMINI_API_KEY??'',process.env.GEMINI_MODEL):{
      name:'Gemini test adapter',
      async generate(){return {action:'review-alternate-date'};}
    };
    const adviser=createCoordinationAgent(db,model);
    await adviser.step();
    await adviser.step();
    const recommendation=db.prepare('SELECT status,model,recommendation,attempts FROM coord_agent_reviews WHERE event=?').get('deadline-test');
    assert.equal(recommendation?.status,'completed');
    assert.equal(recommendation?.model,model.name);
    assert.ok(['keep-date','review-alternate-date'].includes(String(recommendation?.recommendation)));
    assert.equal(recommendation?.attempts,1);
    assert.equal(db.prepare("SELECT due FROM ops_assignments WHERE id='A1'").get()?.due,'2026-12-08');


    // Scenario D: Responsibility offer + atomic exclusive acceptance + individual assessed work guard
    const blockAssessed = await fetch(`${base}/staff/api/coord/responsibilities`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create', category: 'individual_assessed_work', title: 'Student Essay' })
    });
    assert.equal(blockAssessed.status, 403);

    const respRes = await fetch(`${base}/staff/api/coord/responsibilities`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create', category: 'evaluation', title: 'Grade 8A Algebra Quiz' })
    });
    const resp = await respRes.json();
    const offer1 = await (await fetch(`${base}/staff/api/coord/responsibilities`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'offer', responsibilityId: resp.id, candidateMember: 'm3' })
    })).json();
    const offer2 = await (await fetch(`${base}/staff/api/coord/responsibilities`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'offer', responsibilityId: resp.id, candidateMember: 'm4' })
    })).json();
    const acc1 = await fetch(`${base}/staff/api/coord/responsibilities`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'accept', offerId: offer1.id })
    });
    assert.equal(acc1.status, 200);
    const acc2 = await fetch(`${base}/staff/api/coord/responsibilities`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'accept', offerId: offer2.id })
    });
    assert.equal(acc2.status, 409);

    // Scenario G: Closed-loop workflow engine, stale version rejection, failed delivery recovery, and crash recovery
    const wfStart = await (await fetch(`${base}/staff/api/coord/workflows`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'start', kind: 'leave_coverage', idempotencyKey: 'idem-1' })
    })).json();
    const stale = await fetch(`${base}/staff/api/coord/workflows`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'transition', workflowId: wfStart.id, toState: 'verifying', expectedVersion: 99 })
    });
    assert.equal(stale.status, 409);

    const wfList = await (await fetch(`${base}/staff/api/coord/workflows`)).json();
    assert.equal(wfList.recovered.length, 1);

    const failVerify = await (await fetch(`${base}/staff/api/coord/workflows`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'verify_completion', workflowId: wfStart.id, delivered: false, notes: 'Substitute absent' })
    })).json();
    assert.equal(failVerify.toState, 'replanning');
    assert.equal(failVerify.recoveryEventEmitted, true);
    localCoord.stepReviews();
    localCoord.stepReviews();
    const recovery=db.prepare("SELECT event,status FROM coord_local_reviews WHERE type='LESSON_RECOVERY_REQUIRED'").get();
    assert.equal(recovery?.status,'awaiting-review');
    const recoveryRecipients=db.prepare('SELECT member FROM ops_inbox WHERE entity=?').all(recovery?.event??null);
    assert.deepEqual(recoveryRecipients.map(row=>row.member),['m1']);

    // Scenario H: Communication-to-verified-action pipeline
    db.exec('PRAGMA foreign_keys=OFF');
    db.prepare("INSERT INTO staff_conversations(id,school,type,name,created) VALUES('c1','s1','group','Math Dept',?)").run(nowIso);
    db.prepare("INSERT INTO staff_messages(id,school,conversation,sender,content,kind,created,nonce) VALUES('msg1','s1','c1','m2','Department meeting agreed for Monday at 10:00','text',?,'n1')").run(nowIso);
    db.exec('PRAGMA foreign_keys=ON');

    const commProp = await (await fetch(`${base}/staff/api/coord/comm-proposals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'propose', messageId: 'msg1', extractedKind: 'meeting' })
    })).json();
    assert.equal(commProp.status, 'pending_confirmation');
    const commConf = await (await fetch(`${base}/staff/api/coord/comm-proposals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'confirm', proposalId: commProp.id })
    })).json();
    assert.equal(commConf.status, 'executed');
    assert.equal(commConf.createdType, 'inst_events_calendar');
  } finally {
    server.close();
  }
});
