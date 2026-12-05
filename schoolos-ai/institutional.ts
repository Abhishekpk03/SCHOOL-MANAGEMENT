import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';

const schemaSql = readFileSync(new URL('./institutional-schema.sql', import.meta.url), 'utf8');

const id = () => randomBytes(16).toString('hex');
const now = () => new Date().toISOString();

export const ALL_PERMISSIONS = [
  'leave_review',
  'leave_approve',
  'teacher_availability_manage',
  'substitution_approve',
  'academic_coordination',
  'department_meetings',
  'workload_review',
  'work_delegation',
  'activity_scheduling',
  'exam_planning',
  'resource_requests',
  'student_followup',
  'staff_performance_review',
  'institutional_reports',
  'official_notifications',
  'finance_oversight',
  'policy_manage',
  'hierarchy_manage'
] as const;

export type Permission = (typeof ALL_PERMISSIONS)[number];

const DEFAULT_ROLES: Array<{ key: string; name: string; description: string; perms: Record<string, string> }> = [
  {
    key: 'principal',
    name: 'Principal',
    description: 'Full institutional oversight, approvals, policies, and delegation.',
    perms: Object.fromEntries(ALL_PERMISSIONS.map(p => [p, 'school']))
  },
  {
    key: 'vice_principal',
    name: 'Vice Principal',
    description: 'Deputy institutional supervision and operational coordination.',
    perms: {
      leave_review: 'school', leave_approve: 'school', substitution_approve: 'school',
      academic_coordination: 'school', workload_review: 'school', work_delegation: 'school',
      activity_scheduling: 'school', exam_planning: 'school', staff_performance_review: 'school',
      institutional_reports: 'school', official_notifications: 'school'
    }
  },
  {
    key: 'hod',
    name: 'Head of Department',
    description: 'Department-scoped academic coordination, workload review, and delegation.',
    perms: {
      leave_review: 'department', academic_coordination: 'department', department_meetings: 'department',
      workload_review: 'department', work_delegation: 'department', activity_scheduling: 'department',
      resource_requests: 'department', student_followup: 'department', staff_performance_review: 'department',
      institutional_reports: 'department', official_notifications: 'department'
    }
  },
  {
    key: 'academic_coordinator',
    name: 'Academic Coordinator',
    description: 'Cross-department curriculum, syllabus, and academic quality coordination.',
    perms: {
      academic_coordination: 'school', activity_scheduling: 'school', student_followup: 'school',
      institutional_reports: 'school', work_delegation: 'department'
    }
  },
  {
    key: 'class_coordinator',
    name: 'Class Coordinator',
    description: 'Class-level student attendance, academic follow-up, and teacher coordination.',
    perms: {
      student_followup: 'class', academic_coordination: 'class', work_delegation: 'class'
    }
  },
  {
    key: 'exam_coordinator',
    name: 'Examination Coordinator',
    description: 'Examination calendar, hall allocation, invigilation, and evaluation coordination.',
    perms: {
      exam_planning: 'school', activity_scheduling: 'school', work_delegation: 'school',
      resource_requests: 'school'
    }
  },
  {
    key: 'finance_admin',
    name: 'Finance Administrator',
    description: 'Fee structures, invoices, collections, concessions, and expense records.',
    perms: { finance_oversight: 'school', institutional_reports: 'school' }
  },
  {
    key: 'resource_admin',
    name: 'Resource Administrator',
    description: 'Classrooms, laboratories, equipment, inventory, and bookings.',
    perms: { resource_requests: 'school', activity_scheduling: 'school' }
  },
  {
    key: 'teacher',
    name: 'Teacher',
    description: 'Classroom teaching, assignments, attendance, and personal workspace.',
    perms: { student_followup: 'own' }
  }
];

const DEFAULT_POLICIES = [
  { category: 'leave', name: 'leave_approval', execution_mode: 'principal_approval', rules: { allowHodReview: true, requireDocumentForMedical: true } },
  { category: 'workload', name: 'teacher_workload_limits', execution_mode: 'hod_approval', rules: { maxPeriodsPerDay: 6, maxPeriodsPerWeek: 30 } },
  { category: 'substitution', name: 'substitution_eligibility', execution_mode: 'teacher_confirm', rules: { preferSameDepartment: true, respectMaxPeriods: true } },
  { category: 'delegation', name: 'task_delegation', execution_mode: 'auto', rules: { allowHodToTeacher: true, preventCircular: true } },
  { category: 'escalation', name: 'overdue_escalation', execution_mode: 'auto', rules: { defaultThresholdHours: 24, escalateToPrincipal: true } },
  { category: 'examination', name: 'examination_approval', execution_mode: 'principal_approval', rules: { restrictDraftPapers: true } },
  { category: 'finance', name: 'financial_authorization', execution_mode: 'principal_approval', rules: { confidentialIndividualFees: true } },
  { category: 'agent', name: 'agent_execution_authority', execution_mode: 'principal_approval', rules: { allowAutoSubstitutionOffers: true, prohibitAutoPunitiveActions: true } }
];

export function createInstitutional(
  db: DatabaseSync,
  staffPlatform: {
    session(req: IncomingMessage): { member: string; school: string; role: string; name: string } | undefined;
  },
  options: { token?: string; parentToken?: string; school?: string } = {}
) {
  db.exec(schemaSql);

  const send = (res: ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };

  const readJson = async (req: IncomingMessage, limit = 64_000): Promise<Record<string, unknown>> => {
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

  const ensureSchoolDefaults = (school: string, actorMember: string) => {
    const existing = db.prepare('SELECT COUNT(*) AS c FROM inst_roles WHERE school=?').get(school) as { c: number };
    if (existing.c === 0) {
      const insertRole = db.prepare('INSERT OR IGNORE INTO inst_roles(id,school,key,name,description,is_system,active,created) VALUES(?,?,?,?,?,1,1,?)');
      const insertPerm = db.prepare('INSERT OR IGNORE INTO inst_role_permissions(role_id,permission,scope,granted) VALUES(?,?,?,1)');
      const ts = now();
      for (const r of DEFAULT_ROLES) {
        const rid = id();
        insertRole.run(rid, school, r.key, r.name, r.description, ts);
        for (const [perm, scope] of Object.entries(r.perms)) {
          insertPerm.run(rid, perm, scope);
        }
      }
    }
    const existingPolicies = db.prepare('SELECT COUNT(*) AS c FROM inst_policies WHERE school=?').get(school) as { c: number };
    if (existingPolicies.c === 0 && actorMember) {
      const ts = now();
      const today = ts.slice(0, 10);
      const insPol = db.prepare('INSERT OR IGNORE INTO inst_policies(id,school,category,name,execution_mode,rules_json,version,effective_date,updated_by,updated) VALUES(?,?,?,?,?,?,1,?,?,?)');
      for (const p of DEFAULT_POLICIES) {
        insPol.run(id(), school, p.category, p.name, p.execution_mode, JSON.stringify(p.rules), today, actorMember, ts);
      }
    }
  };

  const audit = (school: string, actor: string | null, action: string, entityType: string, entityId: string, prev: unknown, next: unknown, authCtx: string) => {
    db.prepare(
      'INSERT INTO inst_audit_log(id,school,actor_member,action,entity_type,entity_id,previous_value,new_value,authorization_context,created) VALUES(?,?,?,?,?,?,?,?,?,?)'
    ).run(id(), school, actor, action, entityType, entityId, prev === undefined ? null : JSON.stringify(prev), next === undefined ? null : JSON.stringify(next), authCtx, now());
  };

  const emitEvent = (school: string, actor: string | null, type: string, entity: string, workflow: string, payload: Record<string, unknown>) => {
    db.prepare(
      'INSERT INTO ops_events(id,school,actor,type,entity,workflow,payload,created) VALUES(?,?,?,?,?,?,?,?)'
    ).run(id(), school, actor, type, entity, workflow, JSON.stringify(payload), now());
  };

  const notifyMember = (school: string, member: string, kind: string, entity: string, body: string) => {
    db.prepare(
      'INSERT OR REPLACE INTO ops_inbox(id,school,member,student,kind,entity,body,created,seen) VALUES(?,?,?,NULL,?,?,?,?,NULL)'
    ).run(id(), school, member, kind, entity, body, now());
  };

  const getMemberRoles = (school: string, memberId: string, baseRole: string) => {
    const hodDepts = db.prepare(
      `SELECT dh.department_id, d.name AS department_name, dh.role_type
       FROM inst_department_heads dh
       JOIN inst_departments d ON d.id = dh.department_id
       WHERE dh.school=? AND dh.member_id=? AND dh.active=1 AND d.archived=0`
    ).all(school, memberId) as Array<{ department_id: string; department_name: string; role_type: string }>;

    const coords = db.prepare(
      'SELECT role_key, scope_type, scope_value FROM inst_coordinators WHERE school=? AND member_id=? AND active=1'
    ).all(school, memberId) as Array<{ role_key: string; scope_type: string; scope_value: string }>;

    const roleKeys = new Set<string>([baseRole]);
    if (hodDepts.length > 0) roleKeys.add('hod');
    for (const c of coords) roleKeys.add(c.role_key);

    return { roleKeys: [...roleKeys], hodDepts, coords };
  };

  const hasPermission = (school: string, memberId: string, baseRole: string, permission: Permission, departmentId?: string): boolean => {
    if (baseRole === 'principal') return true;
    const { roleKeys, hodDepts } = getMemberRoles(school, memberId, baseRole);
    const placeholders = roleKeys.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT rp.scope FROM inst_role_permissions rp
       JOIN inst_roles r ON r.id = rp.role_id
       WHERE r.school=? AND r.key IN (${placeholders}) AND rp.permission=? AND rp.granted=1`
    ).all(school, ...roleKeys, permission) as Array<{ scope: string }>;

    if (rows.length === 0) return false;
    if (rows.some(r => r.scope === 'school')) return true;
    if (departmentId && rows.some(r => r.scope === 'department')) {
      return hodDepts.some(d => d.department_id === departmentId);
    }
    return rows.some(r => r.scope === 'department' || r.scope === 'class' || r.scope === 'own');
  };

  const checkAgentAuth = (req: IncomingMessage): boolean => {
    if (!options.token) return false;
    const auth = req.headers.authorization ?? '';
    if (!auth.startsWith('Bearer ')) return false;
    const provided = auth.slice(7).trim();
    if (provided.length !== options.token.length) return false;
    return timingSafeEqual(Buffer.from(provided), Buffer.from(options.token));
  };

  const handle = async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    const path = url.pathname;
    if (!path.startsWith('/staff/api/inst/') && !path.startsWith('/agent/v1/inst/') && !path.startsWith('/parent/v1/')) {
      return false;
    }

    try {
      // --- External Agentic AI endpoints ---
      if (path.startsWith('/agent/v1/inst/')) {
        if (!checkAgentAuth(req)) {
          send(res, 401, { error: 'Valid agent bearer token required.' });
          return true;
        }
        const school = url.searchParams.get('school') || options.school || '';
        if (!school) {
          send(res, 400, { error: 'School parameter required.' });
          return true;
        }

        if (req.method === 'GET' && path === '/agent/v1/inst/context') {
          const departments = db.prepare('SELECT id, name, code, archived FROM inst_departments WHERE school=? AND archived=0').all(school);
          const heads = db.prepare('SELECT department_id, member_id, teacher_id, role_type, start_date, end_date FROM inst_department_heads WHERE school=? AND active=1').all(school);
          const coordinators = db.prepare('SELECT member_id, role_key, scope_type, scope_value FROM inst_coordinators WHERE school=? AND active=1').all(school);
          const policies = db.prepare('SELECT category, name, execution_mode, rules_json, version, effective_date FROM inst_policies WHERE school=?').all(school);
          const pendingDelegations = db.prepare("SELECT id, assignee_member, department_id, title, priority, deadline, status FROM inst_delegations WHERE school=? AND status NOT IN ('completed','closed')").all(school);
          const escalationRules = db.prepare('SELECT id, name, trigger_type, threshold_hours, escalate_to_role FROM inst_escalation_rules WHERE school=? AND active=1').all(school);
          send(res, 200, { school, departments, heads, coordinators, policies, pendingDelegations, escalationRules });
          return true;
        }

        if (req.method === 'POST' && path === '/agent/v1/inst/proposals') {
          const body = await readJson(req);
          const kind = String(body.kind || 'agent_proposal');
          const title = String(body.title || '').trim();
          const description = String(body.description || '').trim();
          if (!title) { send(res, 400, { error: 'Proposal title is required.' }); return true; }
          const pid = id();
          const ts = now();
          // Find a principal or system member for requester_member
          const principal = db.prepare("SELECT id FROM staff_members WHERE school=? AND role='principal' LIMIT 1").get(school) as { id: string } | undefined;
          if (!principal) { send(res, 400, { error: 'No principal found for school.' }); return true; }
          db.prepare(
            `INSERT INTO inst_requests(id,school,kind,title,description,requester_member,department_id,priority,status,affected_people,proposed_actions,expected_impact,required_authority,metadata,created,updated)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
          ).run(
            pid, school, kind, title, description, principal.id,
            body.departmentId ? String(body.departmentId) : null,
            String(body.priority || 'normal'), 'pending',
            JSON.stringify(body.affectedPeople ?? []),
            JSON.stringify(body.proposedActions ?? []),
            String(body.expectedImpact || ''),
            String(body.requiredAuthority || 'principal'),
            JSON.stringify({ source: 'external_agent', ...(typeof body.metadata === 'object' && body.metadata ? body.metadata : {}) }),
            ts, ts
          );
          emitEvent(school, null, 'AGENT_PROPOSAL_RECEIVED', pid, pid, { kind, title });
          send(res, 201, { id: pid, status: 'pending' });
          return true;
        }

        if (req.method === 'POST' && path === '/agent/v1/inst/observations') {
          const body = await readJson(req);
          const teacherId = String(body.teacherId || '').trim();
          const category = String(body.category || '').trim();
          const analysisPeriod = String(body.analysisPeriod || '').trim();
          const supportingRecords = Array.isArray(body.supportingRecords) ? body.supportingRecords : [];
          if (!teacherId || !category || !analysisPeriod || supportingRecords.length === 0) {
            send(res, 400, { error: 'teacherId, category, analysisPeriod, and non-empty supportingRecords are required.' });
            return true;
          }
          const oid = id();
          const ts = now();
          db.prepare(
            `INSERT INTO inst_performance_observations(id,school,teacher_id,department_id,category,supporting_records,analysis_period,contributing_factors,evidence_limitations,proposed_followup,recommended_authority,required_approval,review_status,source,created,updated)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'pending_review','agent',?,?)`
          ).run(
            oid, school, teacherId, body.departmentId ? String(body.departmentId) : null,
            category, JSON.stringify(supportingRecords), analysisPeriod,
            String(body.contributingFactors || ''), String(body.evidenceLimitations || ''),
            String(body.proposedFollowup || ''), String(body.recommendedAuthority || 'hod'),
            String(body.requiredApproval || 'principal'), ts, ts
          );
          emitEvent(school, null, 'TEACHER_PERFORMANCE_OBSERVATION_RECEIVED', oid, oid, { teacherId, category });
          send(res, 201, { id: oid, reviewStatus: 'pending_review' });
          return true;
        }

        send(res, 404, { error: 'Unknown agent institutional endpoint.' });
        return true;
      }

      // --- Parent Module Integration Contract endpoints ---
      if (path.startsWith('/parent/v1/')) {
        if (req.method === 'GET' && path === '/parent/v1/events') {
          const expected = Buffer.from(options.parentToken ?? '');
          const supplied = Buffer.from(req.headers.authorization ?? '');
          const credential = Buffer.concat([Buffer.from('Bearer '), expected]);
          if (!expected.length || supplied.length !== credential.length || !timingSafeEqual(supplied, credential)) {
            send(res, 401, { error: 'Valid parent integration bearer token required.' });
            return true;
          }
          const school = options.school;
          if (!school || (url.searchParams.has('school') && url.searchParams.get('school') !== school)) {
            send(res, 403, { error: 'This integration is not authorized for the requested school.' });
            return true;
          }
          const studentId = url.searchParams.get('studentId') || '';
          if (!studentId) {
            send(res, 400, { error: 'studentId is required.' });
            return true;
          }
          const events = db.prepare(
            'SELECT id, student_id, event_type, payload, delivery_status, created FROM inst_parent_events WHERE school=? AND student_id=? ORDER BY created DESC LIMIT 50'
          ).all(school, studentId);
          send(res, 200, { school, studentId, events });
          return true;
        }
        send(res, 404, { error: 'Parent integration endpoint not found.' });
        return true;
      }

      // --- Authenticated Staff / Principal / HOD endpoints ---
      const session = staffPlatform.session(req);
      if (!session) {
        send(res, 401, { error: 'Authentication required.' });
        return true;
      }
      ensureSchoolDefaults(session.school, session.member);
      const { roleKeys, hodDepts, coords } = getMemberRoles(session.school, session.member, session.role);

      // 1. Workspace Context & Role Switcher
      if (req.method === 'GET' && path === '/staff/api/inst/context') {
        const roles = db.prepare('SELECT id, key, name, description, is_system, active FROM inst_roles WHERE school=? ORDER BY is_system DESC, name ASC').all(session.school);
        const permissions = db.prepare(
          `SELECT r.key AS role_key, rp.permission, rp.scope, rp.granted
           FROM inst_role_permissions rp JOIN inst_roles r ON r.id = rp.role_id WHERE r.school=?`
        ).all(session.school);
        const departments = db.prepare('SELECT * FROM inst_departments WHERE school=? ORDER BY archived ASC, name ASC').all(session.school);
        const heads = db.prepare(
          `SELECT dh.*, m.name AS member_name, d.name AS department_name
           FROM inst_department_heads dh
           JOIN staff_members m ON m.id = dh.member_id
           JOIN inst_departments d ON d.id = dh.department_id
           WHERE dh.school=? AND dh.active=1`
        ).all(session.school);
        const staffMembers = db.prepare(
          "SELECT id, name, role, department, status FROM staff_members WHERE school=? AND status='active' ORDER BY name ASC"
        ).all(session.school);

        send(res, 200, {
          member: session.member,
          name: session.name,
          baseRole: session.role,
          roleKeys,
          hodDepartments: hodDepts,
          coordinators: coords,
          roles,
          permissions,
          departments,
          heads,
          staffMembers
        });
        return true;
      }

      // 2. Department Management (Create, Update, Archive, Appoint HOD)
      if (req.method === 'POST' && path === '/staff/api/inst/departments') {
        if (!hasPermission(session.school, session.member, session.role, 'hierarchy_manage')) {
          send(res, 403, { error: 'Principal or hierarchy management authority required.' });
          return true;
        }
        const body = await readJson(req);
        const action = String(body.action || 'create');
        const ts = now();

        if (action === 'create') {
          const name = String(body.name || '').trim();
          const code = String(body.code || '').trim();
          const description = String(body.description || '').trim();
          if (!name) { send(res, 400, { error: 'Department name is required.' }); return true; }
          const did = id();
          db.prepare('INSERT INTO inst_departments(id,school,name,code,description,archived,created,updated) VALUES(?,?,?,?,?,0,?,?)')
            .run(did, session.school, name, code, description, ts, ts);
          // Also sync with staff_departments for chat compatibility
          db.prepare('INSERT OR IGNORE INTO staff_departments(id,school,name) VALUES(?,?,?)').run(did, session.school, name);
          audit(session.school, session.member, 'DEPARTMENT_CREATED', 'inst_departments', did, null, { name, code }, session.role);
          send(res, 201, { id: did, name, code, description });
          return true;
        }

        if (action === 'archive' || action === 'restore') {
          const departmentId = String(body.departmentId || '');
          const archived = action === 'archive' ? 1 : 0;
          db.prepare('UPDATE inst_departments SET archived=?, updated=? WHERE id=? AND school=?').run(archived, ts, departmentId, session.school);
          audit(session.school, session.member, action === 'archive' ? 'DEPARTMENT_ARCHIVED' : 'DEPARTMENT_RESTORED', 'inst_departments', departmentId, null, { archived }, session.role);
          send(res, 200, { ok: true });
          return true;
        }

        if (action === 'appoint_head') {
          const departmentId = String(body.departmentId || '');
          const memberId = String(body.memberId || '');
          const roleType = String(body.roleType || 'hod');
          if (!departmentId || !memberId || !['hod', 'deputy_hod', 'acting_hod'].includes(roleType)) {
            send(res, 400, { error: 'Valid departmentId, memberId, and roleType are required.' });
            return true;
          }
          if (roleType === 'hod') {
            db.prepare("UPDATE inst_department_heads SET active=0, end_date=? WHERE school=? AND department_id=? AND role_type='hod' AND active=1")
              .run(ts.slice(0, 10), session.school, departmentId);
          }
          const hid = id();
          db.prepare(
            'INSERT INTO inst_department_heads(id,school,department_id,member_id,teacher_id,role_type,start_date,end_date,active,appointed_by,created) VALUES(?,?,?,?,?,?,?,?,1,?,?)'
          ).run(hid, session.school, departmentId, memberId, body.teacherId ? String(body.teacherId) : null, roleType, ts.slice(0, 10), body.endDate ? String(body.endDate) : null, session.member, ts);
          emitEvent(session.school, session.member, 'DEPARTMENT_HEAD_ASSIGNED', hid, departmentId, { departmentId, memberId, roleType });
          notifyMember(session.school, memberId, 'hod-appointment', hid, `You have been appointed as ${roleType.toUpperCase()} for your department.`);
          audit(session.school, session.member, 'HOD_APPOINTED', 'inst_department_heads', hid, null, { departmentId, memberId, roleType }, session.role);
          send(res, 201, { id: hid, ok: true });
          return true;
        }

        send(res, 400, { error: 'Unsupported department action.' });
        return true;
      }

      // 3. Unified Principal Approval Inbox
      if (req.method === 'GET' && path === '/staff/api/inst/approvals') {
        if (!hasPermission(session.school, session.member, session.role, 'leave_review') && session.role !== 'principal') {
          send(res, 403, { error: 'Approval review permission required.' });
          return true;
        }
        const schoolWide = session.role === 'principal';
        const departmentIds = hodDepts.map(department => department.department_id);
        const departmentNames = hodDepts.map(department => department.department_name);
        const requests = db.prepare(
          `SELECT r.*, m.name AS requester_name, d.name AS department_name
           FROM inst_requests r
           JOIN staff_members m ON m.id = r.requester_member
           LEFT JOIN inst_departments d ON d.id = r.department_id
           WHERE r.school=? AND (?=1 OR r.requester_member=? OR r.department_id IN (SELECT value FROM json_each(?)))
           ORDER BY r.created DESC LIMIT 100`
        ).all(session.school, Number(schoolWide), session.member, JSON.stringify(departmentIds));
        const leaves = db.prepare(
          `SELECT l.*, t.name AS teacher_name, t.department AS department_name
           FROM ops_leave l
           LEFT JOIN hub_teachers t ON t.school = l.school AND t.identifier = l.teacher
           WHERE l.school=? AND (?=1 OR t.department IN (SELECT value FROM json_each(?)))
           ORDER BY l.created DESC LIMIT 100`
        ).all(session.school, Number(schoolWide), JSON.stringify(departmentNames));
        const proposals = schoolWide ? db.prepare(
          'SELECT * FROM ops_proposals WHERE school=? ORDER BY created DESC LIMIT 100'
        ).all(session.school) : [];
        send(res, 200, { requests, leaves, proposals });
        return true;
      }

      if (req.method === 'POST' && path === '/staff/api/inst/approvals') {
        const body = await readJson(req);
        const action = String(body.action || '');
        const ts = now();

        if (action === 'create') {
          const title = String(body.title || '').trim();
          if (!title) { send(res, 400, { error: 'Request title is required.' }); return true; }
          const rid = id();
          db.prepare(
            `INSERT INTO inst_requests(id,school,kind,title,description,requester_member,department_id,priority,status,affected_people,proposed_actions,expected_impact,required_authority,created,updated)
             VALUES(?,?,?,?,?,?,?,?,'pending',?,?,?,?,?,?)`
          ).run(
            rid, session.school, String(body.kind || 'dept_request'), title, String(body.description || ''),
            session.member, body.departmentId ? String(body.departmentId) : null, String(body.priority || 'normal'),
            JSON.stringify(body.affectedPeople ?? []), JSON.stringify(body.proposedActions ?? []),
            String(body.expectedImpact || ''), String(body.requiredAuthority || 'principal'), ts, ts
          );
          audit(session.school, session.member, 'REQUEST_CREATED', 'inst_requests', rid, null, { title }, session.role);
          send(res, 201, { id: rid, status: 'pending' });
          return true;
        }

        const requestId = String(body.requestId || '');
        const existing = db.prepare('SELECT * FROM inst_requests WHERE id=? AND school=?').get(requestId, session.school) as Record<string, unknown> | undefined;
        if (!existing) { send(res, 404, { error: 'Approval request not found.' }); return true; }

        const department = typeof existing.department_id === 'string' ? existing.department_id : undefined;
        const canRecommend = action === 'hod_recommend' && department && hodDepts.some(head => head.department_id === department);
        if (!canRecommend && (action === 'hod_recommend' || !hasPermission(session.school, session.member, session.role, 'leave_approve', department))) {
          send(res, 403, { error: 'Approval authority required.' });
          return true;
        }

        const statusMap: Record<string, string> = {
          approve: 'approved',
          reject: 'rejected',
          clarify: 'clarification_requested',
          return: 'returned',
          hod_recommend: 'hod_recommended',
          withdraw: 'withdrawn',
          reverse: 'reversed'
        };
        const nextStatus = statusMap[action];
        if (!nextStatus) { send(res, 400, { error: 'Unsupported approval action.' }); return true; }

        if (!['pending', 'under_review', 'hod_recommended', 'clarification_requested'].includes(String(existing.status))) {
          send(res, 409, { error: 'This request no longer needs a decision.' });
          return true;
        }
        if (existing.status === nextStatus) { send(res, 200, { id: requestId, status: nextStatus }); return true; }
        db.prepare('UPDATE inst_requests SET status=?, reviewer_member=?, decision_note=?, version=version+1, updated=? WHERE id=? AND school=?')
          .run(nextStatus, session.member, String(body.note || ''), ts, requestId, session.school);
        db.prepare('INSERT INTO inst_approval_history(id,school,request_id,request_source,actor_member,action,note,previous_status,new_status,created) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(id(), session.school, requestId, 'inst_requests', session.member, action, String(body.note || ''), String(existing.status), nextStatus, ts);
        notifyMember(session.school, String(existing.requester_member), 'request-decision', requestId, `Your request "${existing.title}" is now ${nextStatus.replace('_', ' ')}.`);
        audit(session.school, session.member, 'REQUEST_' + action.toUpperCase(), 'inst_requests', requestId, { status: existing.status }, { status: nextStatus }, session.role);
        send(res, 200, { id: requestId, status: nextStatus });
        return true;
      }

      // 4. Multi-level Delegation & Escalation
      if (req.method === 'GET' && path === '/staff/api/inst/delegations') {
        const scopeClause = session.role === 'principal' ? '' :
          'AND (d.assignee_member=? OR d.delegator_member=? OR d.department_id IN (SELECT value FROM json_each(?)))';
        const params = scopeClause ? [session.school, session.member, session.member, JSON.stringify(hodDepts.map(head => head.department_id))] : [session.school];
        const delegations = db.prepare(
          `SELECT d.*, m1.name AS delegator_name, m2.name AS assignee_name, dept.name AS department_name
           FROM inst_delegations d
           JOIN staff_members m1 ON m1.id = d.delegator_member
           JOIN staff_members m2 ON m2.id = d.assignee_member
           LEFT JOIN inst_departments dept ON dept.id = d.department_id
           WHERE d.school=? ${scopeClause}
           ORDER BY d.created DESC LIMIT 100`
        ).all(...params);
        send(res, 200, { delegations });
        return true;
      }

      if (req.method === 'POST' && path === '/staff/api/inst/delegations') {
        const body = await readJson(req);
        const action = String(body.action || 'create');
        const ts = now();

        if (action === 'create') {
          const departmentId = body.departmentId ? String(body.departmentId) : undefined;
          if (session.role !== 'principal' && (!departmentId || !hodDepts.some(head => head.department_id === departmentId))) {
            send(res, 403, { error: 'Choose a department you lead.' });
            return true;
          }
          if (!hasPermission(session.school, session.member, session.role, 'work_delegation', departmentId)) {
            send(res, 403, { error: 'You do not have delegation authority for this scope.' });
            return true;
          }
          const assigneeMember = String(body.assigneeMember || '');
          const title = String(body.title || '').trim();
          const instructions = String(body.instructions || '').trim();
          if (!assigneeMember || !title || !instructions) {
            send(res, 400, { error: 'assigneeMember, title, and instructions are required.' });
            return true;
          }
          if (assigneeMember === session.member) {
            send(res, 400, { error: 'Circular delegation to yourself is not permitted.' });
            return true;
          }
          const assignee = db.prepare(`SELECT m.id,d.name AS department FROM staff_members m
            LEFT JOIN staff_departments d ON d.school=m.school AND d.id=m.department
            WHERE m.id=? AND m.school=? AND m.status='active'`).get(assigneeMember,session.school);
          if (!assignee || (session.role !== 'principal' && !hodDepts.some(head => head.department_id === departmentId && head.department_name === assignee.department))) {
            send(res, 400, { error: 'Choose an active assignee in the authorized scope.' });
            return true;
          }
          const did = id();
          db.prepare(
            `INSERT INTO inst_delegations(id,school,parent_delegation_id,delegator_member,assignee_member,department_id,title,instructions,related_records,priority,deadline,expected_outcome,required_authority,status,created,updated)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'assigned',?,?)`
          ).run(
            did, session.school, body.parentDelegationId ? String(body.parentDelegationId) : null,
            session.member, assigneeMember, departmentId ?? null, title, instructions,
            JSON.stringify(body.relatedRecords ?? []), String(body.priority || 'normal'),
            body.deadline ? String(body.deadline) : null, String(body.expectedOutcome || ''),
            String(body.requiredAuthority || 'department'), ts, ts
          );
          emitEvent(session.school, session.member, 'DEPARTMENT_RESPONSIBILITY_DELEGATED', did, did, { assigneeMember, departmentId, title });
          notifyMember(session.school, assigneeMember, 'delegation-assigned', did, `New delegated responsibility: ${title}`);
          audit(session.school, session.member, 'DELEGATION_CREATED', 'inst_delegations', did, null, { assigneeMember, title }, session.role);
          send(res, 201, { id: did, status: 'assigned' });
          return true;
        }

        const delegationId = String(body.delegationId || '');
        const existing = db.prepare('SELECT * FROM inst_delegations WHERE id=? AND school=?').get(delegationId, session.school) as Record<string, unknown> | undefined;
        if (!existing) { send(res, 404, { error: 'Delegation not found.' }); return true; }

        if (session.role !== 'principal' && existing.assignee_member !== session.member && existing.delegator_member !== session.member) {
          send(res, 403, { error: 'This delegation is assigned to another staff member.' });
          return true;
        }
        if (['completed', 'closed'].includes(String(existing.status))) {
          send(res, 409, { error: 'This delegation is already complete.' });
          return true;
        }
        const validTransitions: Record<string, string> = {
          acknowledge: 'acknowledged',
          review: 'under_review',
          start: 'in_progress',
          await_teacher: 'awaiting_teacher_response',
          await_approval: 'awaiting_approval',
          escalate: 'requires_escalation',
          complete: 'completed',
          close: 'closed'
        };
        const nextStatus = validTransitions[action];
        if (!nextStatus) { send(res, 400, { error: 'Unsupported delegation action.' }); return true; }

        db.prepare("UPDATE inst_delegations SET status=?, completion_evidence=COALESCE(NULLIF(?,''),completion_evidence), updated=? WHERE id=? AND school=?")
          .run(nextStatus, String(body.evidence || ''), ts, delegationId, session.school);
        db.prepare('INSERT INTO inst_delegation_updates(id,delegation_id,actor_member,action,note,status_after,created) VALUES(?,?,?,?,?,?,?)')
          .run(id(), delegationId, session.member, action, String(body.note || ''), nextStatus, ts);

        if (action === 'escalate') {
          db.prepare('INSERT INTO inst_escalation_history(id,school,entity_type,entity_id,from_member,reason,status,created) VALUES(?,?,?,?,?,?,?,?)')
            .run(id(), session.school, 'inst_delegations', delegationId, session.member, String(body.note || 'Escalated by assignee'), 'open', ts);
          emitEvent(session.school, session.member, 'DEPARTMENT_ISSUE_ESCALATED', delegationId, delegationId, { reason: body.note || '' });
          notifyMember(session.school, String(existing.delegator_member), 'delegation-escalated', delegationId, 'A delegated task needs your attention.');
        } else if (action === 'complete') {
          emitEvent(session.school, session.member, 'DELEGATION_COMPLETED', delegationId, delegationId, { evidence: body.evidence || '' });
          notifyMember(session.school, String(existing.delegator_member), 'delegation-completed', delegationId, `Delegated task "${existing.title}" has been completed.`);
        }
        audit(session.school, session.member, 'DELEGATION_' + action.toUpperCase(), 'inst_delegations', delegationId, { status: existing.status }, { status: nextStatus }, session.role);
        send(res, 200, { id: delegationId, status: nextStatus });
        return true;
      }

      // 5. Real-Data Teacher Performance & Attendance Analysis
      if (req.method === 'GET' && path === '/staff/api/inst/performance') {
        if (!hasPermission(session.school, session.member, session.role, 'staff_performance_review')) {
          send(res, 403, { error: 'Performance review authority required.' });
          return true;
        }
        const departmentFilter = url.searchParams.get('department') || '';
        let teachers = db.prepare('SELECT identifier, name, department, subject, qualification FROM hub_teachers WHERE school=? ORDER BY name ASC').all(session.school) as Array<Record<string, string>>;
        if (session.role !== 'principal' && !hasPermission(session.school, session.member, session.role, 'institutional_reports')) {
          const allowedDepts = new Set(hodDepts.map(d => d.department_name));
          teachers = teachers.filter(t => allowedDepts.has(t.department));
        }
        if (departmentFilter) {
          teachers = teachers.filter(t => t.department === departmentFilter);
        }

        const metrics = teachers.map(t => {
          const leaveApproved = (db.prepare("SELECT COUNT(*) AS c FROM ops_leave WHERE school=? AND teacher=? AND status='approved'").get(session.school, t.identifier) as { c: number }).c;
          const leavePending = (db.prepare("SELECT COUNT(*) AS c FROM ops_leave WHERE school=? AND teacher=? AND status LIKE 'awaiting%'").get(session.school, t.identifier) as { c: number }).c;
          const assignmentsTotal = (db.prepare('SELECT COUNT(*) AS c FROM ops_assignments WHERE school=? AND teacher=?').get(session.school, t.identifier) as { c: number }).c;
          const submissionsReceived = (db.prepare(
            `SELECT COUNT(*) AS c FROM ops_submissions s JOIN ops_assignments a ON a.id = s.assignment WHERE a.school=? AND a.teacher=?`
          ).get(session.school, t.identifier) as { c: number }).c;
          const submissionsEvaluated = (db.prepare(
            `SELECT COUNT(*) AS c FROM ops_submissions s JOIN ops_assignments a ON a.id = s.assignment WHERE a.school=? AND a.teacher=? AND s.score IS NOT NULL`
          ).get(session.school, t.identifier) as { c: number }).c;
          const substitutionsCovered = (db.prepare(
            `SELECT COUNT(*) AS c FROM ops_offers o JOIN ops_proposals p ON p.id = o.proposal WHERE p.school=? AND o.teacher=? AND o.status='accepted'`
          ).get(session.school, t.identifier) as { c: number }).c;

          return {
            teacherId: t.identifier,
            name: t.name,
            department: t.department || 'Unassigned',
            subject: t.subject || '',
            approvedLeaveCount: leaveApproved,
            pendingLeaveCount: leavePending,
            assignmentsPublished: assignmentsTotal,
            submissionsReceived,
            submissionsEvaluated,
            pendingEvaluations: Math.max(0, submissionsReceived - submissionsEvaluated),
            substitutionsCovered,
            dataCompleteness: assignmentsTotal > 0 || leaveApproved > 0 ? 'partial_or_active' : 'no_records_yet'
          };
        });

        const observations = db.prepare('SELECT * FROM inst_performance_observations WHERE school=? ORDER BY created DESC LIMIT 50').all(session.school);
        const supportPlans = db.prepare('SELECT * FROM inst_support_plans WHERE school=? ORDER BY created DESC LIMIT 50').all(session.school);
        send(res, 200, { teachers: metrics, observations, supportPlans });
        return true;
      }

      // 6. School Operations: Events, Examinations, Resources
      if (req.method === 'GET' && path === '/staff/api/inst/operations') {
        const events = db.prepare(`SELECT * FROM inst_events_calendar WHERE school=?
          AND (?=1 OR department_id IS NULL OR department_id IN (SELECT value FROM json_each(?)))
          ORDER BY date ASC, start_time ASC LIMIT 100`).all(session.school, Number(session.role === 'principal'), JSON.stringify(hodDepts.map(head => head.department_id)));
        const examinations = db.prepare('SELECT * FROM inst_examinations WHERE school=? ORDER BY start_date ASC LIMIT 50').all(session.school);
        const resources = db.prepare('SELECT * FROM inst_resources WHERE school=? ORDER BY name ASC').all(session.school);
        const bookings = db.prepare(
          `SELECT b.*, r.name AS resource_name FROM inst_resource_bookings b
           JOIN inst_resources r ON r.id = b.resource_id
           WHERE b.school=? AND b.status != 'cancelled' ORDER BY b.date ASC, b.start_time ASC LIMIT 100`
        ).all(session.school);
        send(res, 200, { events, examinations, resources, bookings });
        return true;
      }

      if (req.method === 'POST' && path === '/staff/api/inst/operations') {
        const body = await readJson(req);
        const kind = String(body.kind || '');
        const ts = now();

        if (kind === 'event') {
          const departmentId = String(body.departmentId || '');
          const title = String(body.title || '').trim();
          const date = String(body.date || '');
          if (session.role !== 'principal' && !hodDepts.some(head => head.department_id === departmentId)) {
            send(res, 403, { error: 'Choose a department you lead.' });
            return true;
          }
          if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            send(res, 400, { error: 'Enter an event title and date.' });
            return true;
          }
          const eid = id();
          db.prepare(
            'INSERT INTO inst_events_calendar(id,school,kind,title,agenda,department_id,location,date,start_time,end_time,participants,organizer_member,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
          ).run(
            eid, session.school, String(body.eventKind || 'staff_meeting'), title,
            String(body.agenda || ''), departmentId || null,
            String(body.location || ''), date, String(body.startTime || '09:00'),
            String(body.endTime || '10:00'), JSON.stringify(body.participants ?? []), session.member, 'scheduled', ts, ts
          );
          send(res, 201, { id: eid });
          return true;
        }

        if (kind === 'resource_booking') {
          if (session.role !== 'principal') {
            send(res, 403, { error: 'Resource bookings require principal access.' });
            return true;
          }
          const resourceId = String(body.resourceId || '');
          const date = String(body.date || '');
          const startTime = String(body.startTime || '');
          const endTime = String(body.endTime || '');
          const conflict = db.prepare(
            `SELECT id FROM inst_resource_bookings
             WHERE school=? AND resource_id=? AND date=? AND status='confirmed'
             AND NOT (end_time <= ? OR start_time >= ?)`
          ).get(session.school, resourceId, date, startTime, endTime);
          if (conflict) {
            send(res, 409, { error: 'Resource is already booked for this time slot.' });
            return true;
          }
          const bid = id();
          db.prepare(
            'INSERT INTO inst_resource_bookings(id,school,resource_id,booked_by,purpose,date,start_time,end_time,status,created) VALUES(?,?,?,?,?,?,?,?,"confirmed",?)'
          ).run(bid, session.school, resourceId, session.member, String(body.purpose || ''), date, startTime, endTime, ts);
          send(res, 201, { id: bid });
          return true;
        }

        send(res, 400, { error: 'Unsupported operation kind.' });
        return true;
      }

      // 7. Policies & Audit Log
      if (req.method === 'GET' && path === '/staff/api/inst/policies') {
        const policies = db.prepare('SELECT * FROM inst_policies WHERE school=? ORDER BY category ASC, name ASC').all(session.school);
        const auditLogs = session.role === 'principal'
          ? db.prepare('SELECT * FROM inst_audit_log WHERE school=? ORDER BY created DESC LIMIT 100').all(session.school)
          : [];
        send(res, 200, { policies, auditLogs });
        return true;
      }

      if (req.method === 'POST' && path === '/staff/api/inst/policies') {
        if (!hasPermission(session.school, session.member, session.role, 'policy_manage')) {
          send(res, 403, { error: 'Principal policy management authority required.' });
          return true;
        }
        const body = await readJson(req);
        const policyId = String(body.policyId || '');
        const executionMode = String(body.executionMode || '');
        if (!['auto', 'teacher_confirm', 'hod_approval', 'principal_approval', 'prohibited'].includes(executionMode)) {
          send(res, 400, { error: 'Invalid executionMode.' });
          return true;
        }
        const ts = now();
        const existing = db.prepare('SELECT * FROM inst_policies WHERE id=? AND school=?').get(policyId, session.school) as Record<string, unknown> | undefined;
        if (!existing) { send(res, 404, { error: 'Policy not found.' }); return true; }
        const nextVer = Number(existing.version) + 1;
        db.prepare('UPDATE inst_policies SET execution_mode=?, rules_json=?, version=?, updated_by=?, updated=? WHERE id=? AND school=?')
          .run(executionMode, body.rules ? JSON.stringify(body.rules) : String(existing.rules_json), nextVer, session.member, ts, policyId, session.school);
        db.prepare('INSERT INTO inst_policy_versions(id,policy_id,version,execution_mode,rules_json,effective_date,changed_by,created) VALUES(?,?,?,?,?,?,?,?)')
          .run(id(), policyId, nextVer, executionMode, body.rules ? JSON.stringify(body.rules) : String(existing.rules_json), ts.slice(0, 10), session.member, ts);
        emitEvent(session.school, session.member, 'INSTITUTIONAL_POLICY_UPDATED', policyId, policyId, { executionMode, version: nextVer });
        audit(session.school, session.member, 'POLICY_UPDATED', 'inst_policies', policyId, { executionMode: existing.execution_mode }, { executionMode }, session.role);
        send(res, 200, { id: policyId, version: nextVer, executionMode });
        return true;
      }

      send(res, 404, { error: 'Institutional endpoint not found.' });
      return true;
    } catch (err) {
      send(res, 400, { error: err instanceof Error ? err.message : 'Invalid request.' });
      return true;
    }
  };

  return { handle };
}
