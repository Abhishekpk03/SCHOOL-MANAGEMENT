-- ClassWeave Dependency Graph, Generalized Responsibilities, Closed-Loop Workflows,
-- Counterfactual Simulations, Communication-to-Action, and Evidence-Linked Interventions

CREATE TABLE IF NOT EXISTS coord_dependencies (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  relation TEXT NOT NULL CHECK(relation IN (
    'TEACHES','BELONGS_TO','SUPERVISES','RESPONSIBLE_FOR','ASSIGNED_TO',
    'DEPENDS_ON','SCHEDULED_AT','USES_RESOURCE','REQUIRES_APPROVAL',
    'AFFECTS','DELEGATED_TO','NOTIFY_IF_CHANGED'
  )),
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  provenance TEXT NOT NULL DEFAULT 'system',
  effective_from TEXT,
  effective_to TEXT,
  access_scope TEXT NOT NULL DEFAULT 'staff',
  metadata TEXT NOT NULL DEFAULT '{}',
  created TEXT NOT NULL,
  UNIQUE(school, source_type, source_id, relation, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS coord_dep_source ON coord_dependencies(school, source_type, source_id);
CREATE INDEX IF NOT EXISTS coord_dep_target ON coord_dependencies(school, target_type, target_id);

CREATE TABLE IF NOT EXISTS coord_responsibilities (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  owner_member TEXT REFERENCES staff_members(id),
  owner_teacher TEXT,
  role_key TEXT NOT NULL DEFAULT 'teacher',
  category TEXT NOT NULL, -- 'teaching' | 'evaluation' | 'admin' | 'department' | 'student_group'
  title TEXT NOT NULL,
  related_type TEXT NOT NULL DEFAULT '',
  related_id TEXT NOT NULL DEFAULT '',
  required_qualifications TEXT NOT NULL DEFAULT '[]',
  required_authority TEXT NOT NULL DEFAULT 'teacher',
  deadline TEXT,
  estimated_minutes INTEGER NOT NULL DEFAULT 30,
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  transferable INTEGER NOT NULL DEFAULT 1,
  exclusive INTEGER NOT NULL DEFAULT 1,
  approval_policy TEXT NOT NULL DEFAULT 'hod_approval',
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN (
    'open','offered','accepted','in_progress','awaiting_verification','verified','completed','escalated','cancelled'
  )),
  completion_evidence TEXT NOT NULL DEFAULT '',
  verified_by TEXT REFERENCES staff_members(id),
  verified_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS coord_resp_scope ON coord_responsibilities(school, status, owner_member);

CREATE TABLE IF NOT EXISTS coord_responsibility_offers (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  responsibility_id TEXT NOT NULL REFERENCES coord_responsibilities(id),
  candidate_member TEXT NOT NULL REFERENCES staff_members(id),
  candidate_teacher TEXT,
  portion_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'offered' CHECK(status IN ('offered','accepted','rejected','expired','withdrawn')),
  reason TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  responded_at TEXT,
  created TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS coord_resp_exclusive_accept
  ON coord_responsibility_offers(responsibility_id) WHERE status = 'accepted';

CREATE TABLE IF NOT EXISTS coord_workflows (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  kind TEXT NOT NULL,
  trigger_event_id TEXT,
  correlation_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN (
    'observed','context_retrieved','impact_analyzed','plan_proposed',
    'awaiting_authorization','executing','awaiting_response',
    'verifying','resolved','replanning','escalated','failed'
  )),
  affected_entities_json TEXT NOT NULL DEFAULT '[]',
  responsible_authority TEXT NOT NULL DEFAULT 'principal',
  current_plan_json TEXT NOT NULL DEFAULT '{}',
  plan_version INTEGER NOT NULL DEFAULT 1,
  approval_status TEXT NOT NULL DEFAULT 'pending',
  executed_actions_json TEXT NOT NULL DEFAULT '[]',
  pending_responses_json TEXT NOT NULL DEFAULT '[]',
  verification_required INTEGER NOT NULL DEFAULT 1,
  verification_status TEXT NOT NULL DEFAULT 'pending',
  outcome_json TEXT NOT NULL DEFAULT '{}',
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  escalation_history_json TEXT NOT NULL DEFAULT '[]',
  idempotency_key TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE(school, idempotency_key)
);
CREATE INDEX IF NOT EXISTS coord_wf_state ON coord_workflows(school, state, updated DESC);

CREATE TABLE IF NOT EXISTS coord_workflow_steps (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL REFERENCES coord_workflows(id),
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  actor TEXT,
  note TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coord_simulations (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  kind TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES staff_members(id),
  plans_json TEXT NOT NULL,
  comparison_json TEXT NOT NULL,
  selected_plan_index INTEGER,
  committed INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coord_comm_proposals (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  conversation_id TEXT NOT NULL REFERENCES staff_conversations(id),
  message_id TEXT NOT NULL REFERENCES staff_messages(id),
  sender_member TEXT NOT NULL REFERENCES staff_members(id),
  extracted_kind TEXT NOT NULL,
  title TEXT NOT NULL,
  structured_payload TEXT NOT NULL DEFAULT '{}',
  confidence REAL NOT NULL DEFAULT 0.0,
  is_question_or_hypothetical INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending_confirmation' CHECK(status IN ('pending_confirmation','confirmed','dismissed','executed')),
  created_entity_type TEXT,
  created_entity_id TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coord_student_interventions (
  id TEXT PRIMARY KEY,
  school TEXT NOT NULL REFERENCES staff_schools(id),
  student_id TEXT NOT NULL,
  trigger_evidence TEXT NOT NULL,
  inferred_factors TEXT NOT NULL DEFAULT '',
  action_kind TEXT NOT NULL CHECK(action_kind IN (
    'study_plan','topic_revision','consultation_request','remedial_session','deadline_extension','missed_class_recovery'
  )),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','accepted','in_progress','completed','reviewed','dismissed')),
  outcome_notes TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coord_local_reviews(
  event TEXT PRIMARY KEY REFERENCES ops_events(id),school TEXT NOT NULL,
  type TEXT NOT NULL,status TEXT NOT NULL,outcome TEXT NOT NULL,updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS coord_agent_reviews(
  event TEXT PRIMARY KEY REFERENCES coord_local_reviews(event),
  status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  due INTEGER NOT NULL DEFAULT 0, lease INTEGER, model TEXT,
  recommendation TEXT, error TEXT, updated TEXT NOT NULL
);
