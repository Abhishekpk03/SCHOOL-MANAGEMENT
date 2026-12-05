
CREATE TABLE IF NOT EXISTS ops_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,school TEXT NOT NULL REFERENCES staff_schools(id),actor TEXT,type TEXT NOT NULL,entity TEXT NOT NULL,workflow TEXT NOT NULL,payload TEXT NOT NULL,created TEXT NOT NULL,acked TEXT,retries INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS ops_event_feed ON ops_events(school,seq);
CREATE TABLE IF NOT EXISTS ops_inbox(id TEXT PRIMARY KEY,school TEXT NOT NULL,member TEXT,student TEXT,kind TEXT NOT NULL,entity TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL,seen TEXT, CHECK((member IS NULL)<>(student IS NULL)),UNIQUE(school,member,kind,entity),UNIQUE(school,student,kind,entity));
CREATE TABLE IF NOT EXISTS ops_files(id TEXT PRIMARY KEY,school TEXT NOT NULL,owner TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,body BLOB,staff_attachment TEXT,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_leave(id TEXT PRIMARY KEY,school TEXT NOT NULL,teacher TEXT NOT NULL,member TEXT NOT NULL,note TEXT NOT NULL,file TEXT REFERENCES ops_files(id),start TEXT,end TEXT,extracted TEXT,status TEXT NOT NULL,reason TEXT,created TEXT NOT NULL,reviewed TEXT,reviewer TEXT,FOREIGN KEY(school,teacher) REFERENCES hub_teachers(school,identifier));
CREATE TABLE IF NOT EXISTS ops_proposals(id TEXT PRIMARY KEY,school TEXT NOT NULL,workflow TEXT NOT NULL,leave_id TEXT NOT NULL REFERENCES ops_leave(id),period TEXT NOT NULL,date TEXT NOT NULL,strategy TEXT NOT NULL,candidates TEXT NOT NULL,changes TEXT NOT NULL,deadline TEXT NOT NULL,status TEXT NOT NULL,origin TEXT NOT NULL,created TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ops_slots ON ops_proposals(school,period,date,status);
CREATE TABLE IF NOT EXISTS ops_offers(id TEXT PRIMARY KEY,proposal TEXT NOT NULL REFERENCES ops_proposals(id),member TEXT NOT NULL,teacher TEXT NOT NULL,rank INTEGER NOT NULL,status TEXT NOT NULL,reason TEXT,responded TEXT,UNIQUE(proposal,teacher));
CREATE TABLE IF NOT EXISTS ops_reservations(school TEXT NOT NULL,period TEXT NOT NULL,date TEXT NOT NULL,proposal TEXT NOT NULL REFERENCES ops_proposals(id),offer TEXT UNIQUE NOT NULL REFERENCES ops_offers(id),teacher TEXT NOT NULL,status TEXT NOT NULL,PRIMARY KEY(school,period,date));
CREATE TABLE IF NOT EXISTS ops_overrides(school TEXT NOT NULL,period TEXT NOT NULL,date TEXT NOT NULL,original TEXT NOT NULL,updated TEXT NOT NULL,proposal TEXT NOT NULL,changed_by TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(school,period,date));
CREATE TABLE IF NOT EXISTS ops_override_history(id TEXT PRIMARY KEY,school TEXT NOT NULL,period TEXT NOT NULL,date TEXT NOT NULL,version TEXT NOT NULL,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_assignments(id TEXT PRIMARY KEY,school TEXT NOT NULL,teacher TEXT NOT NULL,class TEXT NOT NULL,section TEXT NOT NULL,subject TEXT NOT NULL,title TEXT NOT NULL,instructions TEXT NOT NULL,due TEXT NOT NULL,maximum REAL NOT NULL,attachment TEXT REFERENCES ops_files(id),status TEXT NOT NULL,updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_assignment_history(seq INTEGER PRIMARY KEY AUTOINCREMENT,assignment TEXT NOT NULL,actor TEXT NOT NULL,version TEXT NOT NULL,at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_assignment_recipients(assignment TEXT NOT NULL REFERENCES ops_assignments(id),student TEXT NOT NULL,PRIMARY KEY(assignment,student));
CREATE TABLE IF NOT EXISTS ops_submissions(assignment TEXT NOT NULL,student TEXT NOT NULL,body TEXT NOT NULL,score REAL,feedback TEXT,submitted TEXT NOT NULL,PRIMARY KEY(assignment,student),FOREIGN KEY(assignment,student) REFERENCES ops_assignment_recipients(assignment,student));
CREATE TABLE IF NOT EXISTS ops_register(school TEXT NOT NULL,student TEXT NOT NULL,period TEXT NOT NULL,date TEXT NOT NULL,status TEXT NOT NULL,recorder TEXT NOT NULL,reason TEXT,updated TEXT NOT NULL,PRIMARY KEY(school,student,period,date),FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE TABLE IF NOT EXISTS ops_progress(id TEXT PRIMARY KEY,school TEXT NOT NULL,period TEXT NOT NULL,teacher TEXT NOT NULL,student TEXT,date TEXT NOT NULL,kind TEXT NOT NULL,note TEXT NOT NULL,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_student_accounts(school TEXT NOT NULL,student TEXT NOT NULL,invite TEXT UNIQUE,expires INTEGER,password TEXT,PRIMARY KEY(school,student),FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE TABLE IF NOT EXISTS ops_student_sessions(token TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_agent_health(school TEXT PRIMARY KEY,last_seen TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_personal_items(
 id TEXT PRIMARY KEY,
 school TEXT NOT NULL REFERENCES staff_schools(id),
 owner TEXT NOT NULL REFERENCES staff_members(id),
 kind TEXT NOT NULL CHECK(kind IN ('task','note')),
 title TEXT NOT NULL,
 details TEXT NOT NULL,
 due TEXT,
 minutes INTEGER,
 status TEXT NOT NULL CHECK(status IN ('open','complete','archived')),
 updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ops_personal_items_owner ON ops_personal_items(school,owner,status,updated);
CREATE INDEX IF NOT EXISTS ops_assignments_calendar ON ops_assignments(school,class,section,status,due);
CREATE TABLE IF NOT EXISTS ops_workflow_runs(
 id TEXT PRIMARY KEY, school TEXT NOT NULL REFERENCES staff_schools(id),
 kind TEXT NOT NULL, source TEXT NOT NULL, trigger_key TEXT NOT NULL, actor TEXT NOT NULL,
 entity TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL,
 summary TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
 UNIQUE(school,kind,trigger_key)
);
CREATE INDEX IF NOT EXISTS ops_workflow_queue ON ops_workflow_runs(status,created);
CREATE TABLE IF NOT EXISTS ops_workflow_steps(
 seq INTEGER PRIMARY KEY, workflow TEXT NOT NULL REFERENCES ops_workflow_runs(id),
 status TEXT NOT NULL, summary TEXT NOT NULL, created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_workflow_schedules(
 school TEXT NOT NULL, kind TEXT NOT NULL, last_run TEXT NOT NULL, next_run TEXT NOT NULL,
 PRIMARY KEY(school,kind)
);
CREATE TABLE IF NOT EXISTS ops_workflow_cursor(id INTEGER PRIMARY KEY CHECK(id=1), seq INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_study_tasks(id TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT NOT NULL,title TEXT NOT NULL,created TEXT NOT NULL,completed TEXT,FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE TABLE IF NOT EXISTS ops_study_clock(school TEXT NOT NULL,student TEXT NOT NULL,elapsed INTEGER NOT NULL,started INTEGER,status TEXT NOT NULL,PRIMARY KEY(school,student),FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE TABLE IF NOT EXISTS ops_academic_questions(id TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT NOT NULL,teacher TEXT NOT NULL,assignment TEXT REFERENCES ops_assignments(id),question TEXT NOT NULL,created TEXT NOT NULL,reply TEXT,answered TEXT,FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE TRIGGER IF NOT EXISTS ops_hub_import_workflow AFTER INSERT ON hub_events
WHEN new.kind='IMPORT_APPROVED'
BEGIN
 INSERT INTO ops_events(id,school,actor,type,entity,workflow,payload,created)
 VALUES(lower(hex(randomblob(16))),new.school,new.actor,'APPROVED_IMPORT_REVIEW',new.entity,new.entity,'{}',new.created);
END;
CREATE TABLE IF NOT EXISTS ops_student_support(
 id TEXT PRIMARY KEY, school TEXT NOT NULL, owner TEXT NOT NULL, student TEXT NOT NULL,
 evidence TEXT NOT NULL, evidence_hash TEXT NOT NULL, status TEXT NOT NULL,
 review_date TEXT, task TEXT, task_version TEXT, updated TEXT NOT NULL,
 FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier)
);
CREATE INDEX IF NOT EXISTS ops_student_support_owner ON ops_student_support(school,owner,student,updated);
CREATE TABLE IF NOT EXISTS ops_attendance_reviews(
 id TEXT PRIMARY KEY, school TEXT NOT NULL, recipient TEXT NOT NULL, student TEXT NOT NULL,
 class TEXT NOT NULL, section TEXT NOT NULL, subject TEXT NOT NULL, evidence TEXT NOT NULL,
 status TEXT NOT NULL, updated TEXT NOT NULL,
 UNIQUE(school,recipient,student,class,section,subject)
);
CREATE TABLE IF NOT EXISTS ops_department_leads(
 school TEXT NOT NULL, teacher TEXT NOT NULL, department TEXT NOT NULL,
 PRIMARY KEY(school,teacher), FOREIGN KEY(school,teacher) REFERENCES hub_teachers(school,identifier)
);
CREATE TABLE IF NOT EXISTS ops_staff_tasks(
 id TEXT PRIMARY KEY, school TEXT NOT NULL REFERENCES staff_schools(id),
 sender TEXT NOT NULL REFERENCES staff_members(id), recipient TEXT NOT NULL REFERENCES staff_members(id),
 title TEXT NOT NULL, details TEXT NOT NULL, due TEXT, created TEXT NOT NULL, seen TEXT, accepted TEXT
);
CREATE INDEX IF NOT EXISTS ops_staff_tasks_recipient ON ops_staff_tasks(school,recipient,accepted);
CREATE TABLE IF NOT EXISTS ops_assignment_receipts(
 assignment TEXT NOT NULL, student TEXT NOT NULL, accepted TEXT NOT NULL,
 PRIMARY KEY(assignment,student),
 FOREIGN KEY(assignment,student) REFERENCES ops_assignment_recipients(assignment,student)
);
CREATE TABLE IF NOT EXISTS ops_assignment_targets(
 assignment TEXT PRIMARY KEY REFERENCES ops_assignments(id), students TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_teacher_plans(
 id TEXT PRIMARY KEY,
 school TEXT NOT NULL REFERENCES staff_schools(id),
 owner TEXT NOT NULL REFERENCES staff_members(id),
 payload TEXT NOT NULL,
 created INTEGER NOT NULL,
 result TEXT
);
CREATE TRIGGER IF NOT EXISTS ops_staff_feed AFTER INSERT ON staff_events WHEN new.kind IN ('MESSAGE_CREATED','MESSAGE_EDITED','ATTACHMENT_UPLOADED') BEGIN
 INSERT INTO ops_events(id,school,actor,type,entity,workflow,payload,created) VALUES(new.id,new.school,new.actor,new.kind,new.entity,new.id,json_object('conversation',new.conversation,'staffRestricted',1),new.at);
END;
CREATE TRIGGER IF NOT EXISTS ops_hub_feed AFTER INSERT ON hub_events WHEN new.kind='SOURCE_SAVED' BEGIN
 INSERT INTO ops_events(id,school,actor,type,entity,workflow,payload,created) VALUES(lower(hex(randomblob(16))),new.school,new.actor,'DOCUMENT_UPLOADED',new.entity,new.entity,'{}',new.created);
END;
CREATE TABLE IF NOT EXISTS ops_submission_history(
 id INTEGER PRIMARY KEY, assignment TEXT NOT NULL, student TEXT NOT NULL, body TEXT NOT NULL,
 file TEXT REFERENCES ops_files(id), submitted TEXT NOT NULL,
 FOREIGN KEY(assignment,student) REFERENCES ops_assignment_recipients(assignment,student));
CREATE INDEX IF NOT EXISTS ops_submission_versions ON ops_submission_history(assignment,student,id DESC);
CREATE TABLE IF NOT EXISTS ops_submission_drafts(
 assignment TEXT NOT NULL,student TEXT NOT NULL,body TEXT NOT NULL,updated TEXT NOT NULL,
 PRIMARY KEY(assignment,student),FOREIGN KEY(assignment,student) REFERENCES ops_assignment_recipients(assignment,student));
CREATE TABLE IF NOT EXISTS ops_student_plans(
 id TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT NOT NULL,kind TEXT NOT NULL,
 status TEXT NOT NULL,evidence TEXT NOT NULL,summary TEXT,tasks TEXT,created TEXT NOT NULL,updated TEXT NOT NULL,
 FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE TABLE IF NOT EXISTS ops_student_requests(
 id TEXT PRIMARY KEY, school TEXT NOT NULL, student TEXT NOT NULL, kind TEXT NOT NULL,
 reference TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL, reply TEXT, reviewer TEXT, resolved TEXT,
 FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE INDEX IF NOT EXISTS ops_student_requests_scope ON ops_student_requests(school,student,created);
CREATE TABLE IF NOT EXISTS ops_student_commands(
 id TEXT PRIMARY KEY, school TEXT NOT NULL, student TEXT NOT NULL, request TEXT NOT NULL, status TEXT NOT NULL,
 created TEXT NOT NULL, finished TEXT, actions TEXT, result TEXT,
 FOREIGN KEY(school,student) REFERENCES ops_student_accounts(school,student));
CREATE TABLE IF NOT EXISTS ops_consultations(
 id TEXT PRIMARY KEY,school TEXT NOT NULL,teacher TEXT NOT NULL,date TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,
 student TEXT,reason TEXT,status TEXT NOT NULL,
 FOREIGN KEY(school,teacher) REFERENCES hub_teachers(school,identifier),
 FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE INDEX IF NOT EXISTS ops_consultation_calendar ON ops_consultations(school,date,teacher,start,end);
CREATE TABLE IF NOT EXISTS ops_group_tasks(
 id TEXT PRIMARY KEY,assignment TEXT NOT NULL REFERENCES ops_assignments(id),title TEXT NOT NULL,
 owner TEXT NOT NULL,created TEXT NOT NULL,FOREIGN KEY(assignment,owner) REFERENCES ops_assignment_recipients(assignment,student));
CREATE TABLE IF NOT EXISTS ops_group_members(
 task TEXT NOT NULL REFERENCES ops_group_tasks(id),student TEXT NOT NULL,PRIMARY KEY(task,student));
CREATE TABLE IF NOT EXISTS ops_group_offers(
 id TEXT PRIMARY KEY,task TEXT NOT NULL REFERENCES ops_group_tasks(id),sender TEXT NOT NULL,recipient TEXT NOT NULL,
 reason TEXT NOT NULL,status TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS ops_group_pending ON ops_group_offers(task) WHERE status IN ('offered','accepted');
CREATE TABLE IF NOT EXISTS ops_academic_calendar(
 id TEXT PRIMARY KEY,school TEXT NOT NULL,teacher TEXT NOT NULL,class TEXT NOT NULL,section TEXT NOT NULL,
 subject TEXT NOT NULL,kind TEXT NOT NULL,title TEXT NOT NULL,details TEXT NOT NULL,date TEXT NOT NULL,
 start TEXT NOT NULL,end TEXT NOT NULL,room TEXT NOT NULL,status TEXT NOT NULL,updated TEXT NOT NULL,
 FOREIGN KEY(school,teacher) REFERENCES hub_teachers(school,identifier));
CREATE INDEX IF NOT EXISTS ops_academic_calendar_class ON ops_academic_calendar(school,class,section,date);
CREATE TABLE IF NOT EXISTS ops_learning_resources(
 id TEXT PRIMARY KEY,school TEXT NOT NULL,teacher TEXT NOT NULL,class TEXT NOT NULL,section TEXT NOT NULL,subject TEXT NOT NULL,
 title TEXT NOT NULL,description TEXT NOT NULL,kind TEXT NOT NULL,file TEXT REFERENCES ops_files(id),created TEXT NOT NULL,
 FOREIGN KEY(school,teacher) REFERENCES hub_teachers(school,identifier));
CREATE TRIGGER IF NOT EXISTS ops_fee_created AFTER INSERT ON hub_fees WHEN NEW.archived=0 BEGIN
 INSERT INTO ops_inbox(id,school,student,kind,entity,body,created) VALUES(lower(hex(randomblob(16))),NEW.school,NEW.student,'fee-update',lower(hex(randomblob(16))),'A fee record is available in My Records.',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 INSERT INTO ops_events(id,school,type,entity,workflow,payload,created) VALUES(lower(hex(randomblob(16))),NEW.school,'FEE_RECORD_UPDATED',NEW.identifier,NEW.identifier,'{}',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
CREATE TRIGGER IF NOT EXISTS ops_fee_changed AFTER UPDATE ON hub_fees WHEN NEW.archived=0 AND (OLD.amount<>NEW.amount OR OLD.status<>NEW.status OR OLD.currency<>NEW.currency OR OLD.date<>NEW.date OR OLD.archived<>NEW.archived OR OLD.student<>NEW.student) BEGIN
 INSERT INTO ops_inbox(id,school,student,kind,entity,body,created) VALUES(lower(hex(randomblob(16))),NEW.school,NEW.student,'fee-update',lower(hex(randomblob(16))),'A fee record changed. Open My Records to review it.',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 INSERT INTO ops_events(id,school,type,entity,workflow,payload,created) VALUES(lower(hex(randomblob(16))),NEW.school,'FEE_RECORD_UPDATED',NEW.identifier,NEW.identifier,'{}',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
CREATE TABLE IF NOT EXISTS ops_extensions(id TEXT PRIMARY KEY,assignment TEXT NOT NULL,student TEXT NOT NULL,
 proposed TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL,created TEXT NOT NULL,resolved TEXT,
 FOREIGN KEY(assignment,student) REFERENCES ops_assignment_recipients(assignment,student));
CREATE UNIQUE INDEX IF NOT EXISTS ops_extension_pending ON ops_extensions(assignment,student) WHERE status='requested';
CREATE TABLE IF NOT EXISTS ops_focus_sessions(id TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT NOT NULL,
 elapsed INTEGER NOT NULL,finished TEXT NOT NULL,FOREIGN KEY(school,student) REFERENCES ops_student_accounts(school,student));
CREATE TABLE IF NOT EXISTS ops_group_files(id TEXT PRIMARY KEY,task TEXT NOT NULL REFERENCES ops_group_tasks(id),
 file TEXT NOT NULL UNIQUE REFERENCES ops_files(id),sender TEXT NOT NULL,recipient TEXT NOT NULL,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_resubmission_reviews(
 id TEXT PRIMARY KEY,assignment TEXT NOT NULL,student TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL,
 prior_score REAL NOT NULL,prior_feedback TEXT,created TEXT NOT NULL,updated TEXT NOT NULL,
 FOREIGN KEY(assignment,student) REFERENCES ops_submissions(assignment,student));
CREATE UNIQUE INDEX IF NOT EXISTS ops_resubmission_active ON ops_resubmission_reviews(assignment,student) WHERE status IN ('requested','approved');
CREATE TABLE IF NOT EXISTS ops_plan_triggers(
 event TEXT NOT NULL REFERENCES ops_events(id),student TEXT NOT NULL,plan TEXT NOT NULL REFERENCES ops_student_plans(id),
 PRIMARY KEY(event,student));
CREATE TABLE IF NOT EXISTS ops_study_dates(task TEXT PRIMARY KEY REFERENCES ops_study_tasks(id),date TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,updated TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS ops_notification_preferences(
 school TEXT NOT NULL,student TEXT NOT NULL,muted_kinds TEXT NOT NULL DEFAULT '[]',updated TEXT NOT NULL,
 PRIMARY KEY(school,student),FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE TABLE IF NOT EXISTS ops_personal_reminders(
 id TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT NOT NULL,title TEXT NOT NULL,notes TEXT NOT NULL DEFAULT '',
 date TEXT NOT NULL,time TEXT,kind TEXT NOT NULL DEFAULT 'reminder',completed TEXT,created TEXT NOT NULL,
 FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE INDEX IF NOT EXISTS ops_personal_reminders_scope ON ops_personal_reminders(school,student,date);
CREATE TABLE IF NOT EXISTS ops_student_observations(
 id TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT NOT NULL,subject TEXT NOT NULL,assessment TEXT,
 observed_change TEXT NOT NULL,evidence TEXT NOT NULL,contributing_factors TEXT NOT NULL,
 evidence_limitations TEXT NOT NULL,learning_gaps TEXT NOT NULL,suggested_actions TEXT NOT NULL,
 recommended_materials TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new',created TEXT NOT NULL,updated TEXT NOT NULL,
 FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE INDEX IF NOT EXISTS ops_student_observations_scope ON ops_student_observations(school,student,created DESC);
CREATE TABLE IF NOT EXISTS ops_recovery_progress(
 id TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT NOT NULL,date TEXT NOT NULL,period TEXT NOT NULL,
 subject TEXT NOT NULL,student_completed TEXT,teacher_verified TEXT,notes TEXT NOT NULL DEFAULT '',updated TEXT NOT NULL,
 UNIQUE(school,student,date,period),FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
CREATE TABLE IF NOT EXISTS ops_group_reports(
 id TEXT PRIMARY KEY,school TEXT NOT NULL,task TEXT NOT NULL REFERENCES ops_group_tasks(id),reporter TEXT NOT NULL,
 reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',created TEXT NOT NULL,resolved TEXT);
CREATE TABLE IF NOT EXISTS ops_group_notes(
 id TEXT PRIMARY KEY,task TEXT NOT NULL REFERENCES ops_group_tasks(id),author TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_agent_executions(
 id TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT,proposal_id TEXT,operation TEXT NOT NULL,
 payload TEXT NOT NULL,status TEXT NOT NULL,outcome TEXT NOT NULL,created TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ops_agent_executions_scope ON ops_agent_executions(school,created DESC);

CREATE TABLE IF NOT EXISTS ops_local_study_runs(
 plan TEXT PRIMARY KEY REFERENCES ops_student_plans(id), attempts INTEGER NOT NULL,
 next_at TEXT, status TEXT NOT NULL, error TEXT, updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_student_command_retries(
 command TEXT PRIMARY KEY REFERENCES ops_student_commands(id), attempts INTEGER NOT NULL,
 next_at TEXT NOT NULL, error TEXT NOT NULL);
