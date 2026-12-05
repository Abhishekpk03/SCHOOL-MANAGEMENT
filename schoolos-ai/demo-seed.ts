import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

type Row = Record<string, unknown>;

export type DemoCredential = {
  role: 'principal' | 'hod' | 'teacher' | 'student' | 'parent';
  label: string;
  email: string;
  password: string;
  name: string;
  secondary?: string;
};

export const DEMO_ACCOUNTS: readonly DemoCredential[] = [
  { role: 'principal', label: 'Principal', email: 'principal@classweave.test', password: 'Principal@2026', name: 'Demo Principal' },
  { role: 'hod', label: 'Head of Department (HOD)', email: 'hod@classweave.test', password: 'Department@2026', name: 'Dr. Meera Kulkarni', secondary: 'Mathematics & Science' },
  { role: 'teacher', label: 'Teacher', email: 'teacher@classweave.test', password: 'Teacher@2026', name: 'Rohan Shah', secondary: 'Mathematics · 9-A, 10-A' },
  { role: 'teacher', label: 'Teacher 2', email: 'teacher2@classweave.test', password: 'Teacher2@2026', name: 'Ananya Nair', secondary: 'Science · 9-A, 10-A' },
  { role: 'student', label: 'Student', email: 'student@classweave.test', password: 'Student@2026', name: 'Aarav Nair', secondary: 'STU-101 · Class 9-A' },
  { role: 'student', label: 'Student 2', email: 'student2@classweave.test', password: 'Student2@2026', name: 'Meera Iyer', secondary: 'STU-102 · Class 9-A' },
  { role: 'parent', label: 'Parent', email: 'parent@classweave.test', password: 'Parent@2026', name: 'Vikram Shah', secondary: 'Linked to Ishaan Kulkarni (s1)' },
  { role: 'parent', label: 'Parent 2', email: 'parent2@classweave.test', password: 'Parent2@2026', name: 'Pooja Reddy', secondary: 'Linked to Tara Menon (s2)' }
];

const DEMO_EMAILS = new Set(DEMO_ACCOUNTS.map(a => a.email));

function hashPassword(password: string, salt = randomBytes(32).toString('base64url')): string {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function verifyPasswordHash(password: string, stored: string): boolean {
  if (!stored || !stored.includes(':')) return false;
  const [salt] = stored.split(':');
  const candidate = hashPassword(password, salt);
  return stored.length === candidate.length && timingSafeEqual(Buffer.from(stored), Buffer.from(candidate));
}

function isoDateOffset(days: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const d = new Date(`${parts}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function ensureDemoSchema(db: DatabaseSync) {
  const cols = (table: string) => {
    try {
      return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map(r => String(r.name)));
    } catch {
      return new Set<string>();
    }
  };
  if (cols('ops_student_accounts').size && !cols('ops_student_accounts').has('email')) {
    db.exec('ALTER TABLE ops_student_accounts ADD COLUMN email TEXT');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS parent_credentials (
      parent_id TEXT PRIMARY KEY REFERENCES parent_accounts(id),
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      updated TEXT NOT NULL
    );
  `);
}

export function seedDemoWorkspace(db: DatabaseSync) {
  ensureDemoSchema(db);
  const now = new Date().toISOString();
  const today = isoDateOffset(0);
  const tomorrow = isoDateOffset(1);
  const in3Days = isoDateOffset(3);
  const in7Days = isoDateOffset(7);
  const yesterday = isoDateOffset(-1);

  const get = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).get(...args) as Row | undefined;
  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Ensure a school exists (preserve existing school if already set up)
    let school = get('SELECT id, name FROM staff_schools ORDER BY created LIMIT 1');
    if (!school) {
      const schoolId = randomUUID();
      run('INSERT INTO staff_schools(id, name, created) VALUES (?, ?, ?)', schoolId, 'ClassWeave Demo School', now);
      school = { id: schoolId, name: 'ClassWeave Demo School' };
    }
    const schoolId = String(school.id);

    // 2. Ensure departments exist in both staff_departments and inst_departments
    const deptNames = [
      { name: 'Mathematics', code: 'MATH', desc: 'Mathematics curriculum, problem solving, and assessments.' },
      { name: 'Science', code: 'SCI', desc: 'Physics, Chemistry, Biology, and laboratory sessions.' },
      { name: 'English', code: 'ENG', desc: 'Literature, writing, and communication.' },
      { name: 'Social Studies', code: 'SOC', desc: 'History, civics, and geography.' }
    ];
    const staffDeptIds = new Map<string, string>();
    const instDeptIds = new Map<string, string>();
    for (const d of deptNames) {
      let sd = get('SELECT id FROM staff_departments WHERE school=? AND name=?', schoolId, d.name);
      if (!sd) {
        const sid = randomUUID();
        run('INSERT INTO staff_departments(id, school, name) VALUES (?, ?, ?)', sid, schoolId, d.name);
        sd = { id: sid };
      }
      staffDeptIds.set(d.name, String(sd.id));

      let idp = get('SELECT id FROM inst_departments WHERE school=? AND name=?', schoolId, d.name);
      if (!idp) {
        const iid = randomUUID();
        run('INSERT INTO inst_departments(id, school, name, code, description, archived, created, updated) VALUES (?, ?, ?, ?, ?, 0, ?, ?)', iid, schoolId, d.name, d.code, d.desc, now, now);
        idp = { id: iid };
      }
      instDeptIds.set(d.name, String(idp.id));
    }

    // 3. Helper to ensure demo staff user + membership (never overwrites non-demo accounts)
    const ensureStaffAccount = (email: string, password: string, name: string, role: 'principal' | 'teacher', deptName: string | null) => {
      if (!DEMO_EMAILS.has(email)) return '';
      let user = get('SELECT id, password FROM staff_users WHERE email=?', email);
      if (!user) {
        const uid = randomUUID();
        run('INSERT INTO staff_users(id, email, password, created) VALUES (?, ?, ?, ?)', uid, email, hashPassword(password), now);
        user = { id: uid };
      } else if (!verifyPasswordHash(password, String(user.password))) {
        // Keep demo account password consistent across restarts
        run('UPDATE staff_users SET password=? WHERE id=?', hashPassword(password), String(user.id));
      }
      const userId = String(user.id);
      const deptId = deptName ? (staffDeptIds.get(deptName) ?? null) : null;
      let member = get('SELECT id, role, department, status FROM staff_members WHERE school=? AND user=?', schoolId, userId);
      if (!member) {
        const mid = randomUUID();
        run('INSERT INTO staff_members(id, school, user, name, role, department, status, group_permission) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          mid, schoolId, userId, name, role, deptId, 'active', role === 'principal' ? 1 : 0);
        member = { id: mid };
      } else {
        run('UPDATE staff_members SET status=?, role=?, department=COALESCE(department, ?) WHERE id=?', 'active', role, deptId, String(member.id));
      }
      return String(member.id);
    };

    const principalMemberId = ensureStaffAccount('principal@classweave.test', 'Principal@2026', 'Demo Principal', 'principal', null);
    const hodMemberId = ensureStaffAccount('hod@classweave.test', 'Department@2026', 'Dr. Meera Kulkarni', 'teacher', 'Mathematics');
    const teacher1MemberId = ensureStaffAccount('teacher@classweave.test', 'Teacher@2026', 'Rohan Shah', 'teacher', 'Mathematics');
    const teacher2MemberId = ensureStaffAccount('teacher2@classweave.test', 'Teacher2@2026', 'Ananya Nair', 'teacher', 'Science');

    // 4. Ensure starter staff conversations exist and demo staff are enrolled
    const ensureConvo = (name: string, type: 'announcement' | 'group', desc: string, auto: string | null, dept: string | null) => {
      let row = get('SELECT id FROM staff_conversations WHERE school=? AND name=? AND type=?', schoolId, name, type);
      if (!row) {
        const cid = randomUUID();
        run('INSERT INTO staff_conversations(id, school, type, name, description, owner, department, auto, direct_key, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)',
          cid, schoolId, type, name, desc, principalMemberId, dept, auto, now);
        row = { id: cid };
      }
      return String(row.id);
    };
    ensureConvo('Official announcements', 'announcement', 'School-wide circulars and urgent updates.', 'all', null);
    ensureConvo('All Teaching Staff', 'group', 'Staff-wide discussion.', 'all', null);
    ensureConvo('Academic Planning Committee', 'group', 'Curriculum and examination coordination.', null, null);
    for (const d of deptNames) {
      const deptId = staffDeptIds.get(d.name) ?? null;
      ensureConvo(`${d.name} Department`, 'group', `${d.name} teaching team.`, 'department', deptId);
    }
    for (const mid of [principalMemberId, hodMemberId, teacher1MemberId, teacher2MemberId]) {
      run(`INSERT OR IGNORE INTO staff_conversation_members(conversation, member, admin)
           SELECT id, ?, CASE WHEN owner=? THEN 1 ELSE 0 END FROM staff_conversations
           WHERE school=? AND (auto='all' OR (auto='department' AND department=(SELECT department FROM staff_members WHERE id=?)))`,
        mid, mid, schoolId, mid);
    }

    // 5. Ensure synthetic hub_files anchor exists for demo hub_* foreign keys
    const demoSourceId = 'demo-seed-source-' + schoolId.slice(0, 8);
    if (!get('SELECT 1 FROM hub_files WHERE id=?', demoSourceId)) {
      const checksum = createHash('sha256').update('classweave-demo-seed:' + schoolId).digest('hex');
      run(`INSERT OR IGNORE INTO hub_files(id, school, uploader, name, mime, bytes, checksum, blob, staff_attachment, source, previous, description, folder, state, created, updated, archived)
           VALUES (?, ?, ?, 'demo-synthetic-seed.csv', 'text/csv', 128, ?, NULL, NULL, NULL, NULL, 'Synthetic demo seed dataset (isolated demo environment)', 'Demo Seed', 'approved', ?, ?, 0)`,
        demoSourceId, schoolId, principalMemberId, checksum, now, now);
    }

    // 6. Seed classes & subjects
    for (const [cls, sec] of [['9', 'A'], ['9', 'B'], ['10', 'A']]) {
      run('INSERT OR IGNORE INTO hub_classes(school, class, section) VALUES (?, ?, ?)', schoolId, cls, sec);
    }
    for (const subj of ['Mathematics', 'Science', 'English', 'Social Studies']) {
      run('INSERT OR IGNORE INTO hub_subjects(school, subject) VALUES (?, ?)', schoolId, subj);
    }

    // 7. Seed hub_teachers linked to staff_members
    const teachers = [
      { id: 'TCH-101', name: 'Rohan Shah', dept: 'Mathematics', subj: 'Mathematics', qual: 'M.Sc. Mathematics, B.Ed.', member: teacher1MemberId },
      { id: 'TCH-102', name: 'Ananya Nair', dept: 'Science', subj: 'Science', qual: 'M.Sc. Physics, B.Ed.', member: teacher2MemberId },
      { id: 'TCH-103', name: 'Dr. Meera Kulkarni', dept: 'Mathematics', subj: 'Mathematics', qual: 'Ph.D. Applied Mathematics', member: hodMemberId }
    ];
    for (const t of teachers) {
      run(`INSERT OR IGNORE INTO hub_teachers(school, identifier, name, department, subject, qualification, member, source, updated, archived)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        schoolId, t.id, t.name, t.dept, t.subj, t.qual, t.member, demoSourceId, now);
      run('UPDATE hub_teachers SET member=? WHERE school=? AND identifier=? AND member IS NULL', t.member, schoolId, t.id);
    }

    // 8. Appoint HOD in inst_department_heads, inst_department_members, and ops_department_leads
    for (const deptName of ['Mathematics', 'Science']) {
      const instDeptId = instDeptIds.get(deptName)!;
      if (!get('SELECT 1 FROM inst_department_heads WHERE school=? AND department_id=? AND member_id=? AND active=1', schoolId, instDeptId, hodMemberId)) {
        run(`INSERT INTO inst_department_heads(id, school, department_id, member_id, teacher_id, role_type, start_date, end_date, active, appointed_by, created)
             VALUES (?, ?, ?, ?, 'TCH-103', 'hod', ?, NULL, 1, ?, ?)`,
          randomUUID(), schoolId, instDeptId, hodMemberId, today, principalMemberId, now);
      }
    }
    run(`INSERT OR IGNORE INTO inst_department_members(school, department_id, member_id, teacher_id, subjects, classes, is_primary, created)
         VALUES (?, ?, ?, 'TCH-101', '["Mathematics"]', '["9-A","10-A"]', 1, ?)`,
      schoolId, instDeptIds.get('Mathematics')!, teacher1MemberId, now);
    run(`INSERT OR IGNORE INTO inst_department_members(school, department_id, member_id, teacher_id, subjects, classes, is_primary, created)
         VALUES (?, ?, ?, 'TCH-102', '["Science"]', '["9-A","10-A"]', 1, ?)`,
      schoolId, instDeptIds.get('Science')!, teacher2MemberId, now);
    run(`INSERT OR IGNORE INTO inst_department_members(school, department_id, member_id, teacher_id, subjects, classes, is_primary, created)
         VALUES (?, ?, ?, 'TCH-103', '["Mathematics"]', '["10-A"]', 1, ?)`,
      schoolId, instDeptIds.get('Mathematics')!, hodMemberId, now);
    run('INSERT OR IGNORE INTO ops_department_leads(school, teacher, department) VALUES (?, ?, ?)', schoolId, 'TCH-103', 'Mathematics');

    // 9. Seed hub_students & ops_student_accounts
    const demoStudents = [
      { id: 'STU-101', name: 'Aarav Nair', cls: '9', sec: 'A', guardian: 'Vikram Shah', email: 'student@classweave.test', password: 'Student@2026' },
      { id: 'STU-102', name: 'Meera Iyer', cls: '9', sec: 'A', guardian: 'Pooja Reddy', email: 'student2@classweave.test', password: 'Student2@2026' },
      { id: 'STU-103', name: 'Rohan Verma', cls: '10', sec: 'A', guardian: 'Deepak Verma', email: null, password: null }
    ];
    for (const s of demoStudents) {
      run(`INSERT OR IGNORE INTO hub_students(school, identifier, name, class, section, guardian, enrolled, source, updated, archived)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        schoolId, s.id, s.name, s.cls, s.sec, s.guardian, '2026-04-01', demoSourceId, now);
      if (s.email && s.password) {
        const existingAcc = get('SELECT password, email FROM ops_student_accounts WHERE school=? AND student=?', schoolId, s.id);
        if (!existingAcc) {
          run('INSERT INTO ops_student_accounts(school, student, invite, expires, password, email) VALUES (?, ?, NULL, NULL, ?, ?)',
            schoolId, s.id, hashPassword(s.password), s.email);
        } else {
          const valid = existingAcc.password && verifyPasswordHash(s.password, String(existingAcc.password));
          if (!valid || existingAcc.email !== s.email) {
            run('UPDATE ops_student_accounts SET password=?, email=? WHERE school=? AND student=?',
              valid ? String(existingAcc.password) : hashPassword(s.password), s.email, schoolId, s.id);
          }
        }
      }
    }

    // 10. Seed hub_timetable across weekdays so today & tomorrow always have scheduled classes
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    for (const day of days) {
      const slots = [
        { id: `TT-${day}-1`, teacher: 'TCH-101', cls: '9', sec: 'A', subj: 'Mathematics', start: '09:00', end: '09:50', room: 'Room 201' },
        { id: `TT-${day}-2`, teacher: 'TCH-102', cls: '9', sec: 'A', subj: 'Science', start: '10:00', end: '10:50', room: 'Lab 1' },
        { id: `TT-${day}-3`, teacher: 'TCH-101', cls: '10', sec: 'A', subj: 'Mathematics', start: '11:10', end: '12:00', room: 'Room 304' },
        { id: `TT-${day}-4`, teacher: 'TCH-103', cls: '10', sec: 'A', subj: 'Mathematics', start: '13:30', end: '14:20', room: 'Room 305' }
      ];
      for (const sl of slots) {
        run(`INSERT OR IGNORE INTO hub_timetable(school, identifier, teacher, class, section, subject, day, start, end, room, source, updated, archived)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          schoolId, sl.id, sl.teacher, sl.cls, sl.sec, sl.subj, day, sl.start, sl.end, sl.room, demoSourceId, now);
      }
    }

    // 11. Seed attendance, marks, fees, academics, and resources
    const attRows = [
      ['ATT-DEMO-1', 'STU-101', yesterday, 'P1', 'present'],
      ['ATT-DEMO-2', 'STU-101', yesterday, 'P2', 'present'],
      ['ATT-DEMO-3', 'STU-102', yesterday, 'P1', 'absent'],
      ['ATT-DEMO-4', 'STU-102', yesterday, 'P2', 'present']
    ];
    for (const [aid, stu, dt, per, st] of attRows) {
      run(`INSERT OR IGNORE INTO hub_attendance(school, identifier, student, date, period, status, source, updated, archived)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        schoolId, aid, stu, dt, per, st, demoSourceId, now);
    }

    const markRows = [
      ['MRK-DEMO-1', 'STU-101', 'Mathematics', 'Unit Test 1', 84, 100],
      ['MRK-DEMO-2', 'STU-101', 'Science', 'Lab Quiz 1', 78, 100],
      ['MRK-DEMO-3', 'STU-102', 'Mathematics', 'Unit Test 1', 54, 100],
      ['MRK-DEMO-4', 'STU-102', 'Science', 'Lab Quiz 1', 62, 100]
    ];
    for (const [mid, stu, subj, assess, sc, tot] of markRows) {
      run(`INSERT OR IGNORE INTO hub_marks(school, identifier, student, subject, assessment, score, total, source, updated, archived)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        schoolId, mid, stu, subj, assess, sc, tot, demoSourceId, now);
    }

    // Check before inserting hub_fees to avoid triggering ops_fee_created repeatedly
    if (!get('SELECT 1 FROM hub_fees WHERE school=? AND identifier=?', schoolId, 'FEE-DEMO-1')) {
      run(`INSERT INTO hub_fees(school, identifier, student, amount, currency, date, status, source, updated, archived)
           VALUES (?, 'FEE-DEMO-1', 'STU-101', 12500, 'INR', ?, 'paid', ?, ?, 0)`, schoolId, yesterday, demoSourceId, now);
    }
    if (!get('SELECT 1 FROM hub_fees WHERE school=? AND identifier=?', schoolId, 'FEE-DEMO-2')) {
      run(`INSERT INTO hub_fees(school, identifier, student, amount, currency, date, status, source, updated, archived)
           VALUES (?, 'FEE-DEMO-2', 'STU-102', 12500, 'INR', ?, 'pending', ?, ?, 0)`, schoolId, in7Days, demoSourceId, now);
    }

    run(`INSERT OR IGNORE INTO hub_academics(school, identifier, title, subject, kind, date, notes, source, updated, archived)
         VALUES (?, 'ACAD-DEMO-1', 'Mid-Term Mathematics Examination', 'Mathematics', 'Exam', ?, 'Chapters 1-4 · Room 201', ?, ?, 0)`,
      schoolId, in7Days, demoSourceId, now);
    run(`INSERT OR IGNORE INTO hub_resources(school, identifier, name, category, quantity, location, source, updated, archived)
         VALUES (?, 'RES-DEMO-1', 'Physics Lab Bench Set', 'Laboratory', 12, 'Science Wing', ?, ?, 0)`,
      schoolId, demoSourceId, now);

    // 12. Seed an active assignment, learning resource, consultation slot, and delegation
    const assignId = 'demo-assign-math-1';
    if (!get('SELECT 1 FROM ops_assignments WHERE id=?', assignId)) {
      run(`INSERT INTO ops_assignments(id, school, teacher, class, section, subject, title, instructions, due, maximum, attachment, status, updated, kind)
           VALUES (?, ?, 'TCH-101', '9', 'A', 'Mathematics', 'Quadratic Equations Practice Set', 'Solve problems 1 to 8 and show intermediate factoring steps.', ?, 20, NULL, 'published', ?, 'Assignment')`,
        assignId, schoolId, in3Days, now);
      run('INSERT OR IGNORE INTO ops_assignment_recipients(assignment, student) VALUES (?, ?)', assignId, 'STU-101');
      run('INSERT OR IGNORE INTO ops_assignment_recipients(assignment, student) VALUES (?, ?)', assignId, 'STU-102');
    }

    const resId = 'demo-learn-res-1';
    if (!get('SELECT 1 FROM ops_learning_resources WHERE id=?', resId)) {
      run(`INSERT INTO ops_learning_resources(id, school, teacher, class, section, subject, title, description, kind, file, created)
           VALUES (?, ?, 'TCH-101', '9', 'A', 'Mathematics', 'Quadratic Formula Quick Guide', 'Step-by-step worked examples for discriminant and roots.', 'Notes', NULL, ?)`,
        resId, schoolId, now);
    }

    const consultId = 'demo-consult-1';
    if (!get('SELECT 1 FROM ops_consultations WHERE id=?', consultId)) {
      run(`INSERT INTO ops_consultations(id, school, teacher, date, start, end, student, reason, status)
           VALUES (?, ?, 'TCH-101', ?, '15:00', '15:20', NULL, NULL, 'available')`,
        consultId, schoolId, tomorrow);
    }

    const delegId = 'demo-deleg-1';
    if (!get('SELECT 1 FROM inst_delegations WHERE id=?', delegId)) {
      run(`INSERT INTO inst_delegations(id, school, parent_delegation_id, delegator_member, assignee_member, department_id, title, instructions, related_records, supporting_file, priority, deadline, expected_outcome, required_authority, permitted_actions, status, completion_evidence, final_review_status, created, updated)
           VALUES (?, ?, NULL, ?, ?, ?, 'Review Class 9-A Mathematics readiness', 'Coordinate with Rohan Shah on Unit Test 1 recovery tasks for students scoring below 60%.', '[]', NULL, 'high', ?, 'Submit department readiness summary and intervention plan.', 'department', '["academic_coordination","work_delegation"]', 'assigned', '', 'pending', ?, ?)`,
        delegId, schoolId, principalMemberId, hodMemberId, instDeptIds.get('Mathematics')!, in3Days, now, now);
    }

    // 13. Seed parent_credentials for Parent & Parent 2 email/password login
    const parentCreds = [
      { id: 'PAR001', email: 'parent@classweave.test', password: 'Parent@2026' },
      { id: 'PAR002', email: 'parent2@classweave.test', password: 'Parent2@2026' }
    ];
    for (const pc of parentCreds) {
      if (get('SELECT 1 FROM parent_accounts WHERE id=?', pc.id)) {
        const existing = get('SELECT password FROM parent_credentials WHERE parent_id=?', pc.id);
        if (!existing) {
          run('INSERT INTO parent_credentials(parent_id, email, password, updated) VALUES (?, ?, ?, ?)',
            pc.id, pc.email, hashPassword(pc.password), now);
        } else if (!verifyPasswordHash(pc.password, String(existing.password))) {
          run('UPDATE parent_credentials SET password=?, email=?, updated=? WHERE parent_id=?',
            hashPassword(pc.password), pc.email, now, pc.id);
        }
      }
    }

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
