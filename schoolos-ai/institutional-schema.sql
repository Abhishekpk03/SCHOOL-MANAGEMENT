-- ClassWeave Institutional, HOD, Delegation, Performance, Operations & Policy Schema

CREATE TABLE IF NOT EXISTS inst_roles (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  UNIQUE(school, key)
);

CREATE TABLE IF NOT EXISTS inst_role_permissions (
  role_id TEXT NOT NULL REFERENCES inst_roles(id),
  permission TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'department', -- 'school' | 'department' | 'class' | 'subject' | 'own'
  granted INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(role_id, permission)
);

CREATE TABLE IF NOT EXISTS inst_departments (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE(school, name)
);

CREATE TABLE IF NOT EXISTS inst_department_heads (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  department_id TEXT NOT NULL REFERENCES inst_departments(id),
  member_id TEXT NOT NULL REFERENCES staff_members(id),
  teacher_id TEXT,
  role_type TEXT NOT NULL CHECK(role_type IN ('hod', 'deputy_hod', 'acting_hod')),
  start_date TEXT NOT NULL,
  end_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  appointed_by TEXT NOT NULL REFERENCES staff_members(id),
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inst_dept_heads_scope ON inst_department_heads(school, department_id, active);

CREATE TABLE IF NOT EXISTS inst_department_members (
  school TEXT NOT NULL REFERENCES staff_schools(id),
  department_id TEXT NOT NULL REFERENCES inst_departments(id),
  member_id TEXT NOT NULL REFERENCES staff_members(id),
  teacher_id TEXT,
  subjects TEXT NOT NULL DEFAULT '[]',
  classes TEXT NOT NULL DEFAULT '[]',
  is_primary INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  PRIMARY KEY(department_id, member_id)
);

CREATE TABLE IF NOT EXISTS inst_coordinators (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  member_id TEXT NOT NULL REFERENCES staff_members(id),
  role_key TEXT NOT NULL, -- 'vice_principal', 'academic_coordinator', 'class_coordinator', 'exam_coordinator', 'finance_admin', 'resource_admin'
  scope_type TEXT NOT NULL DEFAULT 'school', -- 'school' | 'department' | 'class'
  scope_value TEXT NOT NULL DEFAULT '',
  reports_to TEXT REFERENCES staff_members(id),
  active INTEGER NOT NULL DEFAULT 1,
  appointed_by TEXT NOT NULL REFERENCES staff_members(id),
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inst_coordinators_member ON inst_coordinators(school, member_id, active);

CREATE TABLE IF NOT EXISTS inst_requests (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  kind TEXT NOT NULL, -- 'duty_reassignment', 'timetable_mod', 'exam_change', 'dept_request', 'resource_request', 'financial_request', 'event_proposal', 'staff_appointment', 'policy_change', 'academic_intervention', 'agent_proposal'
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  requester_member TEXT NOT NULL REFERENCES staff_members(id),
  department_id TEXT REFERENCES inst_departments(id),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'under_review', 'clarification_requested', 'returned', 'hod_recommended', 'approved', 'rejected', 'withdrawn', 'reversed')),
  affected_people TEXT NOT NULL DEFAULT '[]',
  proposed_actions TEXT NOT NULL DEFAULT '[]',
  expected_impact TEXT NOT NULL DEFAULT '',
  supporting_file TEXT REFERENCES ops_files(id),
  metadata TEXT NOT NULL DEFAULT '{}',
  required_authority TEXT NOT NULL DEFAULT 'principal',
  reviewer_member TEXT REFERENCES staff_members(id),
  decision_note TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inst_requests_scope ON inst_requests(school, status, created DESC);

CREATE TABLE IF NOT EXISTS inst_approval_history (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  request_id TEXT NOT NULL,
  request_source TEXT NOT NULL, -- 'inst_requests' | 'ops_leave' | 'ops_proposals'
  actor_member TEXT NOT NULL REFERENCES staff_members(id),
  action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  previous_status TEXT NOT NULL DEFAULT '',
  new_status TEXT NOT NULL,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inst_delegations (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  parent_delegation_id TEXT REFERENCES inst_delegations(id),
  delegator_member TEXT NOT NULL REFERENCES staff_members(id),
  assignee_member TEXT NOT NULL REFERENCES staff_members(id),
  department_id TEXT REFERENCES inst_departments(id),
  title TEXT NOT NULL,
  instructions TEXT NOT NULL,
  related_records TEXT NOT NULL DEFAULT '[]',
  supporting_file TEXT REFERENCES ops_files(id),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low', 'normal', 'high', 'urgent')),
  deadline TEXT,
  expected_outcome TEXT NOT NULL DEFAULT '',
  required_authority TEXT NOT NULL DEFAULT 'department',
  permitted_actions TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'assigned' CHECK(status IN ('assigned', 'acknowledged', 'under_review', 'in_progress', 'awaiting_teacher_response', 'awaiting_approval', 'requires_escalation', 'completed', 'closed')),
  completion_evidence TEXT NOT NULL DEFAULT '',
  final_review_status TEXT NOT NULL DEFAULT 'pending',
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inst_delegations_scope ON inst_delegations(school, assignee_member, status);

CREATE TABLE IF NOT EXISTS inst_delegation_updates (
  id TEXT PRIMARY KEY,
  delegation_id TEXT NOT NULL REFERENCES inst_delegations(id),
  actor_member TEXT NOT NULL REFERENCES staff_members(id),
  action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  evidence_file TEXT REFERENCES ops_files(id),
  status_after TEXT NOT NULL,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inst_escalation_rules (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  name TEXT NOT NULL,
  trigger_type TEXT NOT NULL, -- 'overdue_delegation', 'unresolved_issue', 'insufficient_authority', 'multi_department', 'major_disruption'
  threshold_hours INTEGER NOT NULL DEFAULT 24,
  escalate_to_role TEXT NOT NULL DEFAULT 'principal',
  active INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inst_escalation_history (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  from_member TEXT REFERENCES staff_members(id),
  to_member TEXT REFERENCES staff_members(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'acknowledged', 'resolved')),
  created TEXT NOT NULL,
  resolved TEXT
);

CREATE TABLE IF NOT EXISTS inst_performance_observations (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  teacher_id TEXT NOT NULL,
  department_id TEXT REFERENCES inst_departments(id),
  category TEXT NOT NULL,
  supporting_records TEXT NOT NULL DEFAULT '[]',
  analysis_period TEXT NOT NULL,
  contributing_factors TEXT NOT NULL DEFAULT '',
  evidence_limitations TEXT NOT NULL DEFAULT '',
  proposed_followup TEXT NOT NULL DEFAULT '',
  recommended_authority TEXT NOT NULL DEFAULT 'hod',
  required_approval TEXT NOT NULL DEFAULT 'principal',
  review_status TEXT NOT NULL DEFAULT 'pending_review' CHECK(review_status IN ('pending_review', 'acknowledged', 'support_planned', 'dismissed', 'resolved')),
  source TEXT NOT NULL DEFAULT 'agent',
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inst_support_plans (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  observation_id TEXT REFERENCES inst_performance_observations(id),
  teacher_id TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES staff_members(id),
  responsible_hod TEXT REFERENCES staff_members(id),
  created_by TEXT NOT NULL REFERENCES staff_members(id),
  title TEXT NOT NULL,
  action_plan TEXT NOT NULL,
  teacher_response TEXT NOT NULL DEFAULT '',
  correction_request TEXT NOT NULL DEFAULT '',
  followup_date TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'in_progress', 'review_due', 'completed', 'closed')),
  outcome_review TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inst_events_calendar (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  kind TEXT NOT NULL, -- 'staff_meeting', 'dept_meeting', 'ptm', 'academic_review', 'exam_planning', 'assembly', 'institutional_event', 'training', 'inspection', 'resource_meeting'
  title TEXT NOT NULL,
  agenda TEXT NOT NULL DEFAULT '',
  department_id TEXT REFERENCES inst_departments(id),
  location TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  participants TEXT NOT NULL DEFAULT '[]',
  organizer_member TEXT NOT NULL REFERENCES staff_members(id),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('proposed', 'scheduled', 'completed', 'cancelled')),
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inst_examinations (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  title TEXT NOT NULL,
  term TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  coordinator_member TEXT REFERENCES staff_members(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'pending_approval', 'approved', 'published', 'completed', 'cancelled')),
  results_published INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL REFERENCES staff_members(id),
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inst_exam_schedules (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES inst_examinations(id),
  school TEXT NOT NULL REFERENCES staff_schools(id),
  class_name TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  department_id TEXT REFERENCES inst_departments(id),
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  hall TEXT NOT NULL DEFAULT '',
  invigilator_teacher TEXT,
  paper_setter_teacher TEXT,
  evaluator_teacher TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled'
);

CREATE TABLE IF NOT EXISTS inst_resources (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL, -- 'classroom', 'laboratory', 'library', 'computer_lab', 'equipment', 'projector', 'furniture'
  location TEXT NOT NULL DEFAULT '',
  capacity INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available', 'maintenance', 'unavailable')),
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inst_resource_bookings (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  resource_id TEXT NOT NULL REFERENCES inst_resources(id),
  booked_by TEXT NOT NULL REFERENCES staff_members(id),
  purpose TEXT NOT NULL,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('pending', 'confirmed', 'cancelled')),
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inst_resource_bookings_slot ON inst_resource_bookings(resource_id, date, status);

CREATE TABLE IF NOT EXISTS inst_policies (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  execution_mode TEXT NOT NULL DEFAULT 'principal_approval' CHECK(execution_mode IN ('auto', 'teacher_confirm', 'hod_approval', 'principal_approval', 'prohibited')),
  rules_json TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  effective_date TEXT NOT NULL,
  updated_by TEXT NOT NULL REFERENCES staff_members(id),
  updated TEXT NOT NULL,
  UNIQUE(school, category, name)
);

CREATE TABLE IF NOT EXISTS inst_policy_versions (
  id TEXT PRIMARY KEY,
  policy_id TEXT NOT NULL REFERENCES inst_policies(id),
  version INTEGER NOT NULL,
  execution_mode TEXT NOT NULL,
  rules_json TEXT NOT NULL,
  effective_date TEXT NOT NULL,
  changed_by TEXT NOT NULL REFERENCES staff_members(id),
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inst_parent_events (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  student_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK(delivery_status IN ('pending', 'delivered', 'acknowledged', 'failed')),
  created TEXT NOT NULL,
  delivered TEXT
);

CREATE TABLE IF NOT EXISTS inst_audit_log (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  actor_member TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  previous_value TEXT,
  new_value TEXT,
  authorization_context TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inst_audit_scope ON inst_audit_log(school, created DESC);
