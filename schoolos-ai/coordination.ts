import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { solveSubstitutionCSP, simulatePlans, type ExistingCommitment, type SolverPeriod, type SolverTeacher, type SimulationCandidatePlan } from './solver.ts';

const schemaSql = readFileSync(new URL('./coordination-schema.sql', import.meta.url), 'utf8');
const id = () => randomBytes(16).toString('hex');
const now = () => new Date().toISOString();
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface ImpactNode {
  type: string;
  id: string;
  label: string;
  relation: string;
  depth: number;
  metadata?: Record<string, unknown>;
}

export interface ImpactAnalysisReport {
  root: { type: string; id: string; date?: string };
  directImpacts: ImpactNode[];
  indirectImpacts: ImpactNode[];
  verifiedConstraints: string[];
  uncertainConsequences: string[];
  affectedStudentsCount: number;
  responsibleHods: Array<{ memberId: string; departmentId: string; departmentName: string }>;
  notificationRecipients: Array<{ memberId: string; reason: string }>;
}

export function createCoordination(
  db: DatabaseSync,
  staffPlatform: {
    session(req: IncomingMessage): { member: string; school: string; role: string; name: string } | undefined;
  },
  options: { token?: string; school?: string } = {}
) {
  db.exec(schemaSql);

  const send = (res: ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };

  const readJson = async (req: IncomingMessage, limit = 128_000): Promise<Record<string, unknown>> => {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > limit) throw new Error('Request payload too large.');
    }
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected JSON object.');
    return parsed as Record<string, unknown>;
  };

  const checkAgentAuth = (req: IncomingMessage): boolean => {
    if (!options.token) return false;
    const auth = req.headers.authorization ?? '';
    if (!auth.startsWith('Bearer ')) return false;
    const provided = auth.slice(7).trim();
    if (provided.length !== options.token.length) return false;
    return timingSafeEqual(Buffer.from(provided), Buffer.from(options.token));
  };

  const emitOpsEvent = (school: string, actor: string | null, type: string, entity: string, workflow: string, payload: Record<string, unknown>) => {
    db.prepare('INSERT INTO ops_events(id,school,actor,type,entity,workflow,payload,created) VALUES(?,?,?,?,?,?,?,?)')
      .run(id(), school, actor, type, entity, workflow, JSON.stringify(payload), now());
  };

  const notifyMember = (school: string, member: string, kind: string, entity: string, body: string) => {
    db.prepare('INSERT OR REPLACE INTO ops_inbox(id,school,member,student,kind,entity,body,created,seen) VALUES(?,?,?,NULL,?,?,?,?,NULL)')
      .run(id(), school, member, kind, entity, body, now());
  };

  // --- Institutional Dependency Graph & Cycle-Safe Impact Traversal ---
  const buildCanonicalEdges = (school: string, date?: string) => {
    const edges: Array<{ sType: string; sId: string; sLabel: string; rel: string; tType: string; tId: string; tLabel: string; meta?: Record<string, unknown> }> = [];
    const targetDay = date ? weekdays[new Date(date + 'T12:00:00Z').getUTCDay()] : null;

    const timetable = db.prepare('SELECT identifier, teacher, class, section, subject, day, start, end, room FROM hub_timetable WHERE school=? AND archived=0').all(school) as Array<Record<string, string>>;
    for (const p of timetable) {
      if (targetDay && p.day !== targetDay) continue;
      edges.push({
        sType: 'teacher', sId: p.teacher, sLabel: p.teacher, rel: 'TEACHES',
        tType: 'period', tId: p.identifier, tLabel: `${p.subject} (${p.class} ${p.section} ${p.start}-${p.end})`,
        meta: { class: p.class, section: p.section, subject: p.subject, start: p.start, end: p.end, room: p.room, day: p.day }
      });
      if (p.room) {
        edges.push({
          sType: 'period', sId: p.identifier, sLabel: `${p.subject} ${p.class}`, rel: 'USES_RESOURCE',
          tType: 'room', tId: p.room, tLabel: `Room ${p.room}`
        });
      }
      edges.push({
        sType: 'period', sId: p.identifier, sLabel: `${p.subject} ${p.class}`, rel: 'AFFECTS',
        tType: 'class', tId: `${p.class}:${p.section}`, tLabel: `Class ${p.class} ${p.section}`
      });
    }

    const teachers = db.prepare('SELECT identifier, name, department, member FROM hub_teachers WHERE school=? AND archived=0').all(school) as Array<Record<string, string>>;
    for (const t of teachers) {
      if (t.department) {
        edges.push({
          sType: 'teacher', sId: t.identifier, sLabel: t.name, rel: 'BELONGS_TO',
          tType: 'department', tId: t.department, tLabel: t.department
        });
      }
    }

    const assignments = db.prepare("SELECT id, teacher, class, section, subject, title, due, status FROM ops_assignments WHERE school=? AND status='published'").all(school) as Array<Record<string, string>>;
    for (const a of assignments) {
      const unevaluated = (db.prepare('SELECT COUNT(*) AS c FROM ops_submissions WHERE assignment=? AND score IS NULL').get(a.id) as { c: number }).c;
      edges.push({
        sType: 'teacher', sId: a.teacher, sLabel: a.teacher, rel: 'RESPONSIBLE_FOR',
        tType: 'assignment', tId: a.id, tLabel: `${a.title} (${a.class} ${a.section})`,
        meta: { due: a.due, unevaluatedCount: unevaluated }
      });
      edges.push({
        sType: 'assignment', sId: a.id, sLabel: a.title, rel: 'AFFECTS',
        tType: 'class', tId: `${a.class}:${a.section}`, tLabel: `Class ${a.class} ${a.section}`
      });
    }

    const events = db.prepare("SELECT id, kind, title, date, start_time, end_time, location, organizer_member, participants FROM inst_events_calendar WHERE school=? AND status='scheduled'").all(school) as Array<Record<string, string>>;
    for (const ev of events) {
      if (date && ev.date !== date) continue;
      const participants: string[] = JSON.parse(ev.participants || '[]');
      for (const p of [...new Set([ev.organizer_member, ...participants])]) {
        const t = teachers.find(x => x.member === p || x.identifier === p);
        if (t) {
          edges.push({
            sType: 'teacher', sId: t.identifier, sLabel: t.name, rel: 'SCHEDULED_AT',
            tType: 'meeting', tId: ev.id, tLabel: `${ev.title} (${ev.date} ${ev.start_time}-${ev.end_time})`
          });
        }
      }
    }

    const exams = db.prepare('SELECT id, exam_id, class_name, section, subject, date, start_time, end_time, hall, invigilator_teacher, paper_setter_teacher, evaluator_teacher FROM inst_exam_schedules WHERE school=?').all(school) as Array<Record<string, string>>;
    for (const ex of exams) {
      if (date && ex.date !== date) continue;
      for (const [role, tid] of [['invigilator', ex.invigilator_teacher], ['paper_setter', ex.paper_setter_teacher], ['evaluator', ex.evaluator_teacher]]) {
        if (tid) {
          edges.push({
            sType: 'teacher', sId: tid, sLabel: tid, rel: 'RESPONSIBLE_FOR',
            tType: 'exam', tId: ex.id, tLabel: `Exam ${ex.subject} (${ex.class_name} ${ex.section}) as ${role}`,
            meta: { date: ex.date, start: ex.start_time, end: ex.end_time, hall: ex.hall }
          });
        }
      }
    }

    const bookings = db.prepare("SELECT b.id, b.resource_id, r.name AS resource_name, b.booked_by, b.purpose, b.date, b.start_time, b.end_time FROM inst_resource_bookings b JOIN inst_resources r ON r.id=b.resource_id WHERE b.school=? AND b.status='confirmed'").all(school) as Array<Record<string, string>>;
    for (const b of bookings) {
      if (date && b.date !== date) continue;
      const t = teachers.find(x => x.member === b.booked_by);
      if (t) {
        edges.push({
          sType: 'teacher', sId: t.identifier, sLabel: t.name, rel: 'USES_RESOURCE',
          tType: 'resource_booking', tId: b.id, tLabel: `${b.resource_name}: ${b.purpose} (${b.start_time}-${b.end_time})`
        });
      }
      edges.push({
        sType: 'resource', sId: b.resource_id, sLabel: b.resource_name, rel: 'AFFECTS',
        tType: 'resource_booking', tId: b.id, tLabel: `${b.purpose} (${b.date} ${b.start_time}-${b.end_time})`
      });
    }

    const persisted = db.prepare('SELECT source_type, source_id, relation, target_type, target_id, metadata FROM coord_dependencies WHERE school=?').all(school) as Array<Record<string, string>>;
    for (const pe of persisted) {
      edges.push({
        sType: pe.source_type, sId: pe.source_id, sLabel: pe.source_id, rel: pe.relation,
        tType: pe.target_type, tId: pe.target_id, tLabel: pe.target_id, meta: JSON.parse(pe.metadata || '{}')
      });
    }

    return edges;
  };

  const analyzeImpact = (school: string, rootType: string, rootId: string, date?: string, maxDepth = 3): ImpactAnalysisReport => {
    const edges = buildCanonicalEdges(school, date);
    const visited = new Set<string>([`${rootType}:${rootId}`]);
    const queue: Array<{ type: string; id: string; depth: number }> = [{ type: rootType, id: rootId, depth: 0 }];
    const directImpacts: ImpactNode[] = [];
    const indirectImpacts: ImpactNode[] = [];
    const affectedClasses = new Set<string>();
    const affectedDepartments = new Set<string>();

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr.depth >= maxDepth) continue;

      for (const e of edges) {
        if (e.sType === curr.type && e.sId === curr.id) {
          const targetKey = `${e.tType}:${e.tId}`;
          if (visited.has(targetKey)) continue;
          visited.add(targetKey);

          const node: ImpactNode = {
            type: e.tType, id: e.tId, label: e.tLabel, relation: e.rel, depth: curr.depth + 1, metadata: e.meta
          };
          if (curr.depth === 0) directImpacts.push(node);
          else indirectImpacts.push(node);

          if (e.tType === 'class') affectedClasses.add(e.tId);
          if (e.tType === 'department') affectedDepartments.add(e.tId);
          queue.push({ type: e.tType, id: e.tId, depth: curr.depth + 1 });
        }
      }
    }

    // Count affected students accurately from canonical hub_students
    let affectedStudentsCount = 0;
    for (const clsKey of affectedClasses) {
      const [cls, sec] = clsKey.split(':');
      const cnt = (db.prepare('SELECT COUNT(*) AS c FROM hub_students WHERE school=? AND class=? AND section=? AND archived=0').get(school, cls, sec ?? '') as { c: number }).c;
      affectedStudentsCount += cnt;
    }

    // Identify responsible HODs
    const responsibleHods = db.prepare(
      `SELECT dh.member_id AS memberId, dh.department_id AS departmentId, d.name AS departmentName
       FROM inst_department_heads dh
       JOIN inst_departments d ON d.id = dh.department_id
       WHERE dh.school=? AND dh.active=1 AND d.archived=0`
    ).all(school) as Array<{ memberId: string; departmentId: string; departmentName: string }>;
    const scopedHods = affectedDepartments.size > 0
      ? responsibleHods.filter(h => affectedDepartments.has(h.departmentName) || affectedDepartments.has(h.departmentId))
      : responsibleHods;

    const verifiedConstraints: string[] = [];
    const uncertainConsequences: string[] = [];
    const directPeriods = directImpacts.filter(n => n.type === 'period');
    if (directPeriods.length) verifiedConstraints.push(`${directPeriods.length} scheduled teaching period(s) require coverage or authorized cancellation.`);
    const directExams = directImpacts.filter(n => n.type === 'exam');
    if (directExams.length) verifiedConstraints.push(`${directExams.length} examination responsibility(ies) affected.`);
    const directMeetings = directImpacts.filter(n => n.type === 'meeting');
    if (directMeetings.length) verifiedConstraints.push(`${directMeetings.length} scheduled meeting(s) require rescheduling or delegate attendance.`);
    const pendingEval = directImpacts.filter(n => n.type === 'assignment' && Number(n.metadata?.unevaluatedCount || 0) > 0);
    if (pendingEval.length) uncertainConsequences.push(`${pendingEval.length} published assignment(s) have unevaluated submissions; check whether deadlines overlap with unavailability.`);

    const notificationRecipients = scopedHods.map(h => ({ memberId: h.memberId, reason: `HOD of affected department (${h.departmentName})` }));

    return {
      root: { type: rootType, id: rootId, date },
      directImpacts,
      indirectImpacts,
      verifiedConstraints,
      uncertainConsequences,
      affectedStudentsCount,
      responsibleHods: scopedHods,
      notificationRecipients
    };
  };

  // --- Helper: Gather canonical SolverInput for a school & date ---
  const buildSolverContext = (school: string, date: string, periodIds?: string[], excludedByPeriod: Record<string, string[]> = {}, preservedAssignments: Record<string, string> = {}) => {
    const dayName = weekdays[new Date(date + 'T12:00:00Z').getUTCDay()];
    const allSlots = db.prepare('SELECT identifier, teacher, class, section, subject, day, start, end, room FROM hub_timetable WHERE school=? AND archived=0 AND day=?').all(school, dayName) as Array<Record<string, string>>;
    const teacherRows = db.prepare('SELECT identifier, member, name, department, subject, qualification FROM hub_teachers WHERE school=? AND archived=0').all(school) as unknown as SolverTeacher[];
    const teacherDeptMap = new Map(teacherRows.map(t => [t.identifier, t.department || '']));

    const approvedLeaves = db.prepare("SELECT teacher FROM ops_leave WHERE school=? AND status='approved' AND start<=? AND end>=?").all(school, date, date) as Array<{ teacher: string }>;
    const approvedLeaveTeachers = new Set(approvedLeaves.map(l => l.teacher));

    const periodsToCover: SolverPeriod[] = (periodIds?.length
      ? allSlots.filter(s => periodIds.includes(s.identifier))
      : allSlots.filter(s => approvedLeaveTeachers.has(s.teacher))
    ).map(s => ({
      identifier: s.identifier,
      teacher: s.teacher,
      class: s.class,
      section: s.section,
      subject: s.subject,
      day: s.day,
      start: s.start,
      end: s.end,
      room: s.room || '',
      date,
      department: teacherDeptMap.get(s.teacher) || ''
    }));

    const coverSet = new Set(periodsToCover.map(p => p.identifier));
    const existingCommitments: ExistingCommitment[] = [];
    const dailyLoad: Record<string, number> = {};

    for (const s of allSlots) {
      if (!coverSet.has(s.identifier) && !approvedLeaveTeachers.has(s.teacher)) {
        existingCommitments.push({ kind: 'timetable', teacher: s.teacher, class: s.class, section: s.section, room: s.room, start: s.start, end: s.end });
        dailyLoad[s.teacher] = (dailyLoad[s.teacher] ?? 0) + 1;
      }
    }

    const events = db.prepare("SELECT organizer_member, participants, start_time, end_time, title FROM inst_events_calendar WHERE school=? AND date=? AND status='scheduled'").all(school, date) as Array<Record<string, string>>;
    for (const ev of events) {
      const members = new Set<string>([ev.organizer_member, ...JSON.parse(ev.participants || '[]')]);
      for (const m of members) {
        const t = teacherRows.find(x => x.member === m || x.identifier === m);
        if (t) existingCommitments.push({ kind: 'meeting', teacher: t.identifier, start: ev.start_time, end: ev.end_time, title: ev.title });
      }
    }

    const bookings = db.prepare("SELECT resource_id, start_time, end_time FROM inst_resource_bookings WHERE school=? AND date=? AND status='confirmed'").all(school, date) as Array<Record<string, string>>;
    for (const b of bookings) {
      existingCommitments.push({ kind: 'resource_booking', room: b.resource_id, start: b.start_time, end: b.end_time });
    }

    const weeklyRows = db.prepare('SELECT teacher, COUNT(*) AS c FROM hub_timetable WHERE school=? AND archived=0 GROUP BY teacher').all(school) as Array<{ teacher: string; c: number }>;
    const weeklyLoad = Object.fromEntries(weeklyRows.map(r => [r.teacher, r.c]));

    const subRows = db.prepare("SELECT o.teacher, COUNT(*) AS c FROM ops_offers o JOIN ops_proposals p ON p.id=o.proposal WHERE p.school=? AND o.status='accepted' GROUP BY o.teacher").all(school) as Array<{ teacher: string; c: number }>;
    const substitutionHistoryCount = Object.fromEntries(subRows.map(r => [r.teacher, r.c]));

    const policyRow = db.prepare("SELECT rules_json FROM inst_policies WHERE school=? AND name='teacher_workload_limits'").get(school) as { rules_json: string } | undefined;
    const policyRules = policyRow ? JSON.parse(policyRow.rules_json) : {};

    return {
      periodsToCover,
      teachers: teacherRows,
      existingCommitments,
      approvedLeaveTeachers,
      excludedByPeriod,
      dailyLoad,
      weeklyLoad,
      substitutionHistoryCount,
      preservedAssignments,
      policies: {
        maxPeriodsPerDay: Number(policyRules.maxPeriodsPerDay) || 6,
        maxPeriodsPerWeek: Number(policyRules.maxPeriodsPerWeek) || 30,
        requireSubjectQualification: true
      }
    };
  };

  // --- Cross-Teacher Academic Deadline Coordination ---
  const checkStudentCommitments = (school: string, className: string, section: string, proposedDate: string, excludeAssignmentId?: string) => {
    const assignments = db.prepare(
      "SELECT id, teacher, subject, title, due FROM ops_assignments WHERE school=? AND class=? AND section=? AND status='published'"
    ).all(school, className, section) as Array<Record<string, string>>;
    const exams = db.prepare(
      'SELECT id, subject, date, start_time, end_time FROM inst_exam_schedules WHERE school=? AND class_name=? AND section=?'
    ).all(school, className, section) as Array<Record<string, string>>;
    const events = db.prepare(
      "SELECT id, kind, title, date, start_time, end_time FROM inst_events_calendar WHERE school=? AND status='scheduled'"
    ).all(school) as Array<Record<string, string>>;

    const sameDayAssignments = assignments.filter(a => a.due.slice(0,10) === proposedDate && a.id !== excludeAssignmentId);
    const sameDayExams = exams.filter(e => e.date === proposedDate);
    const sameDayEvents = events.filter(e => e.date === proposedDate);

    // Check 3-day window around proposedDate for exam prep
    const propMs = Date.parse(proposedDate + 'T12:00:00Z');
    const nearbyExams = exams.filter(e => {
      const diff = (Date.parse(e.date + 'T12:00:00Z') - propMs) / 86400000;
      return diff >= 0 && diff <= 2;
    });

    const hardConflicts = sameDayExams.map(e => ({ type: 'examination', title: `${e.subject} Exam (${e.start_time}-${e.end_time})`, date: e.date }));
    const softCongestion = [
      ...sameDayAssignments.map(a => ({ type: 'assignment', title: `${a.subject}: ${a.title}`, date: a.due })),
      ...sameDayEvents.map(ev => ({ type: ev.kind, title: ev.title, date: ev.date }))
    ];

    // Generate 3 alternative dates (+1 to +7 days) with lowest congestion
    const alternatives: Array<{ date: string; existingCount: number }> = [];
    for (let offset = 1; offset <= 7; offset++) {
      const d = new Date(propMs + offset * 86400000).toISOString().slice(0, 10);
      const cnt = assignments.filter(a => a.due.slice(0,10) === d && a.id !== excludeAssignmentId).length
        + exams.filter(e => e.date === d).length * 3;
      alternatives.push({ date: d, existingCount: cnt });
    }
    alternatives.sort((a, b) => a.existingCount - b.existingCount);

    return {
      proposedDate,
      className,
      section,
      hardConflicts,
      sameDayCommitments: softCongestion,
      nearbyExamPrepCount: nearbyExams.length,
      congestionLevel: hardConflicts.length > 0 ? 'blocked_hard_conflict' : softCongestion.length >= 2 || nearbyExams.length > 0 ? 'high' : softCongestion.length === 1 ? 'moderate' : 'low',
      recommendedAlternatives: alternatives.slice(0, 3)
    };
  };

  // --- Workflow Engine State Machine ---
  const VALID_STATES = new Set([
    'observed', 'context_retrieved', 'impact_analyzed', 'plan_proposed',
    'awaiting_authorization', 'executing', 'awaiting_response',
    'verifying', 'resolved', 'replanning', 'escalated', 'failed'
  ]);

  const transitionWorkflow = (school: string, workflowId: string, toState: string, actor: string | null, note: string, patch: Record<string, unknown> = {}) => {
    if (!VALID_STATES.has(toState)) throw new Error(`Invalid workflow state: ${toState}`);
    const wf = db.prepare('SELECT * FROM coord_workflows WHERE id=? AND school=?').get(workflowId, school) as Record<string, unknown> | undefined;
    if (!wf) throw new Error('Workflow not found.');
    const ts = now();
    db.prepare(
      `UPDATE coord_workflows SET
         state=?,
         current_plan_json=COALESCE(?, current_plan_json),
         plan_version=COALESCE(?, plan_version),
         approval_status=COALESCE(?, approval_status),
         verification_status=COALESCE(?, verification_status),
         outcome_json=COALESCE(?, outcome_json),
         updated=?
       WHERE id=? AND school=?`
    ).run(
      toState,
      patch.currentPlan ? JSON.stringify(patch.currentPlan) : null,
      patch.planVersion !== undefined ? Number(patch.planVersion) : null,
      patch.approvalStatus ? String(patch.approvalStatus) : null,
      patch.verificationStatus ? String(patch.verificationStatus) : null,
      patch.outcome ? JSON.stringify(patch.outcome) : null,
      ts, workflowId, school
    );
    db.prepare('INSERT INTO coord_workflow_steps(workflow_id,from_state,to_state,actor,note,payload_json,created) VALUES(?,?,?,?,?,?,?)')
      .run(workflowId, String(wf.state), toState, actor, note, JSON.stringify(patch), ts);
    return { id: workflowId, fromState: wf.state, toState };
  };

  const recoverIncompleteWorkflows = (school: string) => {
    const stalled = db.prepare(
      "SELECT * FROM coord_workflows WHERE school=? AND state IN ('observed','context_retrieved','impact_analyzed','executing','replanning')"
    ).all(school) as Array<Record<string, unknown>>;
    return stalled.map(wf => ({
      id: String(wf.id),
      kind: String(wf.kind),
      state: String(wf.state),
      planVersion: Number(wf.plan_version),
      recoveredAt: now()
    }));
  };

  const handle = async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    const path = url.pathname;
    if (!path.startsWith('/staff/api/coord/') && !path.startsWith('/agent/v1/coord/')) {
      return false;
    }

    try {
      const isAgent = path.startsWith('/agent/v1/coord/');
      let school = '';
      let actorMember: string | null = null;
      let actorRole = 'agent';

      if (isAgent) {
        if (!checkAgentAuth(req)) { send(res, 401, { error: 'Valid agent bearer token required.' }); return true; }
        school = options.school || '';
        if (url.searchParams.has('school') && url.searchParams.get('school') !== school) {
          send(res, 403, { error: 'Agent credential is scoped to another school.' }); return true;
        }
        if (!school) { send(res, 400, { error: 'School parameter required.' }); return true; }
      } else {
        const session = staffPlatform.session(req);
        if (!session) { send(res, 401, { error: 'Authentication required.' }); return true; }
        if (session.role !== 'principal') {
          send(res, 403, { error: 'School-wide coordination requires principal access.' });
          return true;
        }
        school = session.school;
        actorMember = session.member;
        actorRole = session.role;
      }

      // 1. Impact Analysis (Dependency Graph Traversal)
      if ((req.method === 'GET' && (path === '/staff/api/coord/impact' || path === '/agent/v1/coord/impact'))) {
        const rootType = url.searchParams.get('type') || 'teacher';
        const rootId = url.searchParams.get('id') || '';
        const date = url.searchParams.get('date') || undefined;
        if (!rootId) { send(res, 400, { error: 'id parameter is required.' }); return true; }
        const report = analyzeImpact(school, rootType, rootId, date);
        send(res, 200, report);
        return true;
      }

      // 2. Formal CSP Constraint Solver
      if (req.method === 'POST' && (path === '/staff/api/coord/optimize' || path === '/agent/v1/coord/optimize')) {
        const body = await readJson(req);
        const date = String(body.date || new Date().toISOString().slice(0, 10));
        const periodIds = Array.isArray(body.periodIds) ? body.periodIds.map(String) : undefined;
        const excludedByPeriod = (typeof body.excludedByPeriod === 'object' && body.excludedByPeriod ? body.excludedByPeriod : {}) as Record<string, string[]>;
        const preservedAssignments = (typeof body.preservedAssignments === 'object' && body.preservedAssignments ? body.preservedAssignments : {}) as Record<string, string>;
        const solverInput = buildSolverContext(school, date, periodIds, excludedByPeriod, preservedAssignments);
        const result = solveSubstitutionCSP(solverInput);
        send(res, 200, result);
        return true;
      }

      // 3. Counterfactual Institutional Impact Simulator
      if (req.method === 'POST' && (path === '/staff/api/coord/simulate' || path === '/agent/v1/coord/simulate')) {
        const body = await readJson(req);
        const date = String(body.date || new Date().toISOString().slice(0, 10));
        const plans = Array.isArray(body.plans) ? (body.plans as SimulationCandidatePlan[]) : [];
        if (plans.length === 0) { send(res, 400, { error: 'At least one candidate plan is required.' }); return true; }
        const ctx = buildSolverContext(school, date);
        const studentCounts = db.prepare('SELECT class, section, COUNT(*) AS c FROM hub_students WHERE school=? AND archived=0 GROUP BY class, section').all(school) as Array<{ class: string; section: string; c: number }>;
        const studentCountByClass = Object.fromEntries(studentCounts.map(r => [`${r.class}:${r.section}`, r.c]));
        const deadlineRows = db.prepare("SELECT due, COUNT(*) AS c FROM ops_assignments WHERE school=? AND status='published' GROUP BY due").all(school) as Array<{ due: string; c: number }>;
        const existingDeadlinesByDate = Object.fromEntries(deadlineRows.map(r => [r.due, r.c]));

        const comparison = simulatePlans(plans, {
          existingCommitments: ctx.existingCommitments,
          approvedLeaveTeachers: ctx.approvedLeaveTeachers,
          studentCountByClass,
          existingDeadlinesByDate
        });

        const simId = id();
        if (actorMember) {
          db.prepare('INSERT INTO coord_simulations(id,school,kind,created_by,plans_json,comparison_json,created) VALUES(?,?,?,?,?,?,?)')
            .run(simId, school, String(body.kind || 'general'), actorMember, JSON.stringify(plans), JSON.stringify(comparison), now());
        }
        send(res, 200, { simulationId: simId, comparison });
        return true;
      }

      // 4. Cross-Teacher Academic Deadline Coordination
      if (req.method === 'GET' && (path === '/staff/api/coord/commitments' || path === '/agent/v1/coord/commitments')) {
        const className = url.searchParams.get('class') || '';
        const section = url.searchParams.get('section') || '';
        const date = url.searchParams.get('date') || new Date().toISOString().slice(0, 10);
        const excludeId = url.searchParams.get('excludeAssignmentId') || undefined;
        if (!className) { send(res, 400, { error: 'class parameter required.' }); return true; }
        send(res, 200, checkStudentCommitments(school, className, section, date, excludeId));
        return true;
      }

      // 5. Generalized Responsibility Management & Atomic Offers
      if (req.method === 'GET' && (path === '/staff/api/coord/responsibilities' || path === '/agent/v1/coord/responsibilities')) {
        const list = db.prepare('SELECT * FROM coord_responsibilities WHERE school=? ORDER BY created DESC LIMIT 100').all(school);
        const offers = db.prepare('SELECT * FROM coord_responsibility_offers WHERE school=? ORDER BY created DESC LIMIT 100').all(school);
        send(res, 200, { responsibilities: list, offers });
        return true;
      }

      if (req.method === 'POST' && (path === '/staff/api/coord/responsibilities' || path === '/agent/v1/coord/responsibilities')) {
        const body = await readJson(req);
        const action = String(body.action || 'create');
        const ts = now();

        if (action === 'create') {
          if (body.category === 'individual_assessed_work') {
            send(res, 403, { error: 'Individual assessed student work cannot be transferred.' });
            return true;
          }
          const rid = id();
          db.prepare(
            `INSERT INTO coord_responsibilities(id,school,owner_member,owner_teacher,role_key,category,title,related_type,related_id,required_qualifications,required_authority,deadline,estimated_minutes,transferable,exclusive,approval_policy,status,created,updated)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?,?)`
          ).run(
            rid, school, body.ownerMember ? String(body.ownerMember) : actorMember, body.ownerTeacher ? String(body.ownerTeacher) : null,
            String(body.roleKey || 'teacher'), String(body.category || 'department'), String(body.title || ''),
            String(body.relatedType || ''), String(body.relatedId || ''),
            JSON.stringify(body.requiredQualifications ?? []), String(body.requiredAuthority || 'teacher'),
            body.deadline ? String(body.deadline) : null, Number(body.estimatedMinutes || 30),
            body.transferable === false ? 0 : 1, body.exclusive === false ? 0 : 1,
            String(body.approvalPolicy || 'hod_approval'), ts, ts
          );
          send(res, 201, { id: rid, status: 'open' });
          return true;
        }

        if (action === 'offer') {
          const respId = String(body.responsibilityId || '');
          const candidateMember = String(body.candidateMember || '');
          const resp = db.prepare('SELECT * FROM coord_responsibilities WHERE id=? AND school=?').get(respId, school) as Record<string, unknown> | undefined;
          if (!resp) { send(res, 404, { error: 'Responsibility not found.' }); return true; }
          if (!resp.transferable) { send(res, 403, { error: 'This responsibility is non-transferable.' }); return true; }
          const candidate = db.prepare("SELECT id FROM staff_members WHERE school=? AND id=? AND status='active'").get(school, candidateMember);
          if (!candidate) { send(res, 404, { error: 'Eligible school member not found.' }); return true; }
          const oid = id();
          const expiresAt = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
          db.prepare("INSERT INTO coord_responsibility_offers(id,school,responsibility_id,candidate_member,candidate_teacher,portion_note,status,expires_at,created) VALUES(?,?,?,?,?,?,'offered',?,?)")
            .run(oid, school, respId, candidateMember, body.candidateTeacher ? String(body.candidateTeacher) : null, String(body.portionNote || ''), expiresAt, ts);
          db.prepare("UPDATE coord_responsibilities SET status='offered', updated=? WHERE id=?").run(ts, respId);
          notifyMember(school, candidateMember, 'responsibility-offer', oid, `Responsibility offer: ${resp.title}`);
          send(res, 201, { id: oid, status: 'offered' });
          return true;
        }

        if (action === 'accept' || action === 'reject') {
          const offerId = String(body.offerId || '');
          const offer = db.prepare('SELECT * FROM coord_responsibility_offers WHERE id=? AND school=?').get(offerId, school) as Record<string, unknown> | undefined;
          if (!offer || offer.status !== 'offered') { send(res, 409, { error: 'Offer is no longer active.' }); return true; }
          if (action === 'accept') {
            try {
              db.exec('BEGIN IMMEDIATE');
              db.prepare("UPDATE coord_responsibility_offers SET status='accepted', responded_at=? WHERE id=?").run(ts, offerId);
              db.prepare("UPDATE coord_responsibility_offers SET status='withdrawn' WHERE responsibility_id=? AND id<>? AND status='offered'").run(String(offer.responsibility_id), offerId);
              db.prepare("UPDATE coord_responsibilities SET status='accepted', owner_member=?, owner_teacher=COALESCE(?,owner_teacher), version=version+1, updated=? WHERE id=?")
                .run(String(offer.candidate_member), offer.candidate_teacher ? String(offer.candidate_teacher) : null, ts, String(offer.responsibility_id));
              db.exec('COMMIT');
            } catch (e) {
              db.exec('ROLLBACK');
              send(res, 409, { error: 'Responsibility was already accepted by another eligible candidate.' });
              return true;
            }
            send(res, 200, { id: offerId, status: 'accepted' });
            return true;
          } else {
            db.prepare("UPDATE coord_responsibility_offers SET status='rejected', reason=?, responded_at=? WHERE id=?").run(String(body.reason || ''), ts, offerId);
            emitOpsEvent(school, actorMember, 'REPLANNING_REQUIRED', String(offer.responsibility_id), String(offer.responsibility_id), { offerId, reason: body.reason || '' });
            send(res, 200, { id: offerId, status: 'rejected' });
            return true;
          }
        }

        send(res, 400, { error: 'Unsupported responsibility action.' });
        return true;
      }

      // 6. Communication-to-Verified-Action Pipeline
      if (req.method === 'GET' && path === '/staff/api/coord/comm-proposals') {
        const rows = db.prepare('SELECT * FROM coord_comm_proposals WHERE school=? ORDER BY created DESC LIMIT 50').all(school);
        send(res, 200, { proposals: rows });
        return true;
      }

      if (req.method === 'POST' && path === '/staff/api/coord/comm-proposals') {
        const body = await readJson(req);
        const action = String(body.action || 'propose');
        const ts = now();

        if (action === 'propose') {
          const messageId = String(body.messageId || '');
          const msg = db.prepare('SELECT id, conversation, sender, content FROM staff_messages WHERE id=? AND school=?').get(messageId, school) as Record<string, string> | undefined;
          if (!msg) { send(res, 404, { error: 'Source message not found.' }); return true; }
          const text = msg.content.trim();
          const isQuestionOrHypothetical = /\?|\b(maybe|what if|could we|should we|hypothetically)\b/i.test(text) ? 1 : 0;
          const pid = id();
          const extractedKind = String(body.extractedKind || (/meeting|monday|tuesday|wednesday|thursday|friday/i.test(text) ? 'meeting' : 'delegation'));
          const title = String(body.title || text.slice(0, 90));
          db.prepare(
            "INSERT INTO coord_comm_proposals(id,school,conversation_id,message_id,sender_member,extracted_kind,title,structured_payload,confidence,is_question_or_hypothetical,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,'pending_confirmation',?,?)"
          ).run(pid, school, msg.conversation, msg.id, msg.sender, extractedKind, title, JSON.stringify(body.payload ?? { text }), Number(body.confidence ?? 0.8), isQuestionOrHypothetical, ts, ts);
          send(res, 201, { id: pid, status: 'pending_confirmation', isQuestionOrHypothetical: Boolean(isQuestionOrHypothetical) });
          return true;
        }

        if (action === 'confirm' || action === 'dismiss') {
          const proposalId = String(body.proposalId || '');
          const prop = db.prepare('SELECT * FROM coord_comm_proposals WHERE id=? AND school=?').get(proposalId, school) as Record<string, unknown> | undefined;
          if (!prop || prop.status !== 'pending_confirmation') { send(res, 409, { error: 'Proposal already processed.' }); return true; }
          if (action === 'dismiss') {
            db.prepare("UPDATE coord_comm_proposals SET status='dismissed', updated=? WHERE id=?").run(ts, proposalId);
            send(res, 200, { id: proposalId, status: 'dismissed' });
            return true;
          }
          // Create the official record automatically upon explicit confirmation
          let createdType = 'inst_requests';
          const createdId = id();
          const payload = JSON.parse(String(prop.structured_payload || '{}'));
          if (prop.extracted_kind === 'meeting') {
            createdType = 'inst_events_calendar';
            db.prepare(
              "INSERT INTO inst_events_calendar(id,school,kind,title,agenda,location,date,start_time,end_time,participants,organizer_member,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,'scheduled',?,?)"
            ).run(
              createdId, school, 'dept_meeting', String(prop.title), String(payload.text || ''),
              String(payload.location || 'Conference Room'), String(payload.date || ts.slice(0, 10)),
              String(payload.startTime || '10:00'), String(payload.endTime || '11:00'),
              JSON.stringify([prop.sender_member]), actorMember || String(prop.sender_member), ts, ts
            );
          } else {
            db.prepare(
              "INSERT INTO inst_requests(id,school,kind,title,description,requester_member,priority,status,metadata,created,updated) VALUES(?,?,?,?,?,?,'normal','pending',?,?,?)"
            ).run(createdId, school, 'dept_request', String(prop.title), String(payload.text || ''), String(prop.sender_member), JSON.stringify({ sourceMessageId: prop.message_id }), ts, ts);
          }
          db.prepare("UPDATE coord_comm_proposals SET status='executed', created_entity_type=?, created_entity_id=?, updated=? WHERE id=?")
            .run(createdType, createdId, ts, proposalId);
          send(res, 200, { id: proposalId, status: 'executed', createdType, createdId });
          return true;
        }

        send(res, 400, { error: 'Unsupported comm-proposal action.' });
        return true;
      }

      // 7. Closed-Loop Generalized Workflow Engine
      if (req.method === 'GET' && (path === '/staff/api/coord/workflows' || path === '/agent/v1/coord/workflows')) {
        const workflows = db.prepare('SELECT * FROM coord_workflows WHERE school=? ORDER BY updated DESC LIMIT 100').all(school);
        const steps = db.prepare(
          'SELECT s.* FROM coord_workflow_steps s JOIN coord_workflows w ON w.id=s.workflow_id WHERE w.school=? ORDER BY s.seq DESC LIMIT 200'
        ).all(school);
        send(res, 200, { workflows, steps, recovered: recoverIncompleteWorkflows(school) });
        return true;
      }

      if (req.method === 'POST' && (path === '/staff/api/coord/workflows' || path === '/agent/v1/coord/workflows')) {
        const body = await readJson(req);
        const action = String(body.action || 'start');
        const ts = now();

        if (action === 'start') {
          const idem = body.idempotencyKey ? String(body.idempotencyKey) : null;
          if (idem) {
            const existing = db.prepare('SELECT * FROM coord_workflows WHERE school=? AND idempotency_key=?').get(school, idem);
            if (existing) { send(res, 200, { workflow: existing, replayed: true }); return true; }
          }
          const wid = id();
          const corr = String(body.correlationId || wid);
          db.prepare(
            `INSERT INTO coord_workflows(id,school,kind,trigger_event_id,correlation_id,state,affected_entities_json,responsible_authority,current_plan_json,plan_version,verification_required,idempotency_key,created,updated)
             VALUES(?,?,?,?,?,'observed',?,?,?,?,?,?,?,?)`
          ).run(
            wid, school, String(body.kind || 'institutional_coordination'),
            body.triggerEventId ? String(body.triggerEventId) : null, corr,
            JSON.stringify(body.affectedEntities ?? []), String(body.responsibleAuthority || 'principal'),
            JSON.stringify(body.plan ?? {}), 1, body.verificationRequired === false ? 0 : 1, idem, ts, ts
          );
          db.prepare("INSERT INTO coord_workflow_steps(workflow_id,from_state,to_state,actor,note,created) VALUES(?,'none','observed',?,'Workflow started',?)")
            .run(wid, actorMember || actorRole, ts);
          send(res, 201, { id: wid, state: 'observed', correlationId: corr });
          return true;
        }

        if (action === 'transition') {
          const workflowId = String(body.workflowId || '');
          const toState = String(body.toState || '');
          const expectedVersion = body.expectedVersion !== undefined ? Number(body.expectedVersion) : undefined;
          const wf = db.prepare('SELECT plan_version FROM coord_workflows WHERE id=? AND school=?').get(workflowId, school) as { plan_version: number } | undefined;
          if (!wf) { send(res, 404, { error: 'Workflow not found.' }); return true; }
          if (expectedVersion !== undefined && wf.plan_version !== expectedVersion) {
            send(res, 409, { error: 'Stale workflow plan version. Refresh and revalidate before committing.' });
            return true;
          }
          const result = transitionWorkflow(school, workflowId, toState, actorMember || actorRole, String(body.note || ''), body);
          send(res, 200, result);
          return true;
        }

        if (action === 'verify_completion') {
          const workflowId = String(body.workflowId || '');
          const delivered = body.delivered !== false;
          if (delivered) {
            const result = transitionWorkflow(school, workflowId, 'resolved', actorMember || actorRole, 'Outcome verified as completed/delivered.', {
              verificationStatus: 'verified',
              outcome: { delivered: true, verifiedAt: ts, notes: body.notes || '' }
            });
            send(res, 200, result);
          } else {
            // Closed-loop failure recovery: transition to replanning + emit recovery event!
            const result = transitionWorkflow(school, workflowId, 'replanning', actorMember || actorRole, 'Verification reported lesson/task was NOT delivered; recovery triggered.', {
              verificationStatus: 'failed_delivery',
              outcome: { delivered: false, verifiedAt: ts, notes: body.notes || '' }
            });
            emitOpsEvent(school, actorMember, 'LESSON_RECOVERY_REQUIRED', workflowId, workflowId, { notes: body.notes || 'Lesson not delivered' });
            send(res, 200, { ...result, recoveryEventEmitted: true });
          }
          return true;
        }

        send(res, 400, { error: 'Unsupported workflow action.' });
        return true;
      }

      // 8. Evidence-Based Student Interventions
      if (req.method === 'GET' && path === '/staff/api/coord/interventions') {
        const rows = db.prepare('SELECT * FROM coord_student_interventions WHERE school=? ORDER BY created DESC LIMIT 100').all(school);
        send(res, 200, { interventions: rows });
        return true;
      }

      if (req.method === 'POST' && path === '/staff/api/coord/interventions') {
        const body = await readJson(req);
        const ts = now();
        if (body.action === 'update') {
          db.prepare('UPDATE coord_student_interventions SET status=?, outcome_notes=COALESCE(NULLIF(?,\'\'),outcome_notes), updated=? WHERE id=? AND school=?')
            .run(String(body.status || 'in_progress'), String(body.outcomeNotes || ''), ts, String(body.id || ''), school);
          send(res, 200, { ok: true });
          return true;
        }
        const iid = id();
        db.prepare(
          "INSERT INTO coord_student_interventions(id,school,student_id,trigger_evidence,inferred_factors,action_kind,title,status,created_by,created,updated) VALUES(?,?,?,?,?,?,?,'proposed',?,?,?)"
        ).run(
          iid, school, String(body.studentId || ''), String(body.triggerEvidence || ''),
          String(body.inferredFactors || ''), String(body.actionKind || 'study_plan'),
          String(body.title || ''), actorMember || 'agent', ts, ts
        );
        send(res, 201, { id: iid, status: 'proposed' });
        return true;
      }

      send(res, 404, { error: 'Coordination endpoint not found.' });
      return true;
    } catch (err) {
      send(res, 400, { error: err instanceof Error ? err.message : 'Coordination request failed.' });
      return true;
    }
  };

  function stepReviews() {
    const events = db.prepare(`
      SELECT e.id,e.school,e.type,e.entity,e.payload FROM ops_events e
      LEFT JOIN coord_local_reviews r ON r.event=e.id
      WHERE r.event IS NULL AND e.school<>?
      AND e.type IN ('ASSIGNMENT_PUBLISHED','DEPARTMENT_RESPONSIBILITY_DELEGATED','DELEGATION_COMPLETED','DEPARTMENT_ISSUE_ESCALATED','LESSON_RECOVERY_REQUIRED','REPLANNING_REQUIRED',
       'ATTENDANCE_RECORDED','ATTENDANCE_CORRECTED','ASSIGNMENT_GRADED','TIMETABLE_UPDATED')
      ORDER BY e.seq LIMIT 12`).all(options.token ? options.school ?? '' : '') as {id:string;school:string;type:string;entity:string;payload:string}[];
    for (const event of events) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const claim = db.prepare("INSERT OR IGNORE INTO coord_local_reviews VALUES (?,?,?,'running','{}',?)").run(event.id,event.school,event.type,now());
        if (!claim.changes) { db.exec('COMMIT'); continue; }
        let outcome: Record<string,unknown> = {};
        let status = 'superseded';
        let recipient: string | undefined;
        let message = '';
        if (event.type === 'ASSIGNMENT_PUBLISHED') {
          const assignment = db.prepare(`
            SELECT a.id,a.class,a.section,a.due,t.member
            FROM ops_assignments a JOIN hub_teachers t ON t.school=a.school AND t.identifier=a.teacher AND t.archived=0
            WHERE a.school=? AND a.id=? AND a.status='published'`).get(event.school,event.entity) as
            {id:string;class:string;section:string;due:string;member:string|null}|undefined;
          if (assignment) {
            const result = checkStudentCommitments(event.school,assignment.class,assignment.section,assignment.due.slice(0,10),assignment.id);
            outcome = {date:result.proposedDate,congestion:result.congestionLevel,alternatives:result.recommendedAlternatives};
            const needsReview = ['high','blocked_hard_conflict'].includes(result.congestionLevel);
            status = needsReview?'awaiting-review':'checked';
            if (needsReview&&assignment.member) {
              recipient=assignment.member;
              message='Assignment deadline overlaps other academic commitments. Review alternatives with your department before making changes.';
            }
          }
        } else if (event.type === 'ATTENDANCE_RECORDED' || event.type === 'ATTENDANCE_CORRECTED') {
          const {student,date,status:recordedStatus}=JSON.parse(event.payload);
          if(typeof student==='string'&&typeof date==='string'){
            const row=db.prepare('SELECT status FROM ops_register WHERE school=? AND student=? AND date=? AND period=?')
              .get(event.school,student,date,event.entity);
            if(row&&row.status===recordedStatus){
              outcome={recordedStatus:row.status,corrected:event.type==='ATTENDANCE_CORRECTED'};
              status='checked';
            }
          }
        } else if (event.type === 'ASSIGNMENT_GRADED') {
          const {student}=JSON.parse(event.payload);
          if(typeof student==='string'){
            const row=db.prepare(`SELECT s.score,a.maximum FROM ops_submissions s JOIN ops_assignments a ON a.id=s.assignment
              WHERE a.school=? AND a.id=? AND a.status='published' AND s.student=? AND s.score IS NOT NULL`).get(event.school,event.entity,student);
            if(row&&Number(row.maximum)>0){
              outcome={scoreBand:Math.floor(Number(row.score)*4/Number(row.maximum))};
              status='checked';
            }
          }
        } else if (event.type === 'TIMETABLE_UPDATED') {
          const override=db.prepare('SELECT updated FROM ops_overrides WHERE school=? AND proposal=?').get(event.school,event.entity);
          if(override){
            const slot=JSON.parse(String(override.updated));
            outcome={verifiedOverride:true,cancelled:slot.cancelled===true};
            status='checked';
          }
        } else if (event.type === 'LESSON_RECOVERY_REQUIRED') {
          const workflow = db.prepare("SELECT id FROM coord_workflows WHERE school=? AND id=? AND state='replanning'").get(event.school,event.entity);
          if (workflow) {
            status='awaiting-review';
            const principals = db.prepare("SELECT id FROM staff_members WHERE school=? AND role='principal' AND status='active'").all(event.school);
            for (const principal of principals) notifyMember(event.school,String(principal.id),'lesson-recovery-review',event.id,'A verified delivery failure needs a recovery plan. Open school coordination to review it.');
          }
        } else if(event.type==='REPLANNING_REQUIRED') {
          const responsibility = db.prepare('SELECT owner_member,status FROM coord_responsibilities WHERE school=? AND id=?').get(event.school,event.entity);
          if(responsibility&&responsibility.status!=='accepted'){
            status='awaiting-review';
            if(typeof responsibility.owner_member==='string')recipient=responsibility.owner_member;
            message='A responsibility offer was declined. Review the remaining offers before assigning the work.';
          }
        } else {
          const delegation = db.prepare('SELECT id,status,deadline,assignee_member,delegator_member FROM inst_delegations WHERE school=? AND id=?').get(event.school,event.entity) as
            {status:string;deadline:string|null;assignee_member:string;delegator_member:string}|undefined;
          if (delegation) {
            const competing = delegation.deadline ? Number(db.prepare(`
              SELECT COUNT(*) count FROM inst_delegations WHERE school=? AND assignee_member=? AND id<>?
              AND substr(deadline,1,10)=substr(?,1,10) AND status NOT IN ('completed','closed')`)
              .get(event.school,delegation.assignee_member,event.entity,delegation.deadline)?.count ?? 0) : 0;
            outcome = {delegationStatus:delegation.status,otherDelegationsDueSameDay:competing};
            const overloaded=event.type==='DEPARTMENT_RESPONSIBILITY_DELEGATED'&&competing>0&&!['completed','closed'].includes(delegation.status);
            status=overloaded?'awaiting-review':'checked';
            if (overloaded) {
              recipient=delegation.delegator_member;
              message='The assignee has another open delegation due the same day. Review workload before changing the delegation.';
            }
          }
        }
        if (recipient&&db.prepare("SELECT 1 FROM staff_members WHERE school=? AND id=? AND status='active'").get(event.school,recipient)) {
          notifyMember(event.school,recipient,'coordination-review',event.id,message);
        }
        db.prepare('UPDATE coord_local_reviews SET status=?,outcome=?,updated=? WHERE event=?')
          .run(status,JSON.stringify(outcome),now(),event.id);
        db.exec('COMMIT');
      } catch {
        db.exec('ROLLBACK');
        db.prepare("INSERT OR IGNORE INTO coord_local_reviews VALUES (?,?,?,'failed',?,?)")
          .run(event.id,event.school,event.type,JSON.stringify({error:'The source records could not be validated.'}),now());
      }
    }
  }

  return { handle, analyzeImpact, buildSolverContext, checkStudentCommitments, recoverIncompleteWorkflows, stepReviews };
}
