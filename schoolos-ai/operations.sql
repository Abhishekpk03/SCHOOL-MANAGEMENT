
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
CREATE TRIGGER IF NOT EXISTS ops_staff_feed AFTER INSERT ON staff_events WHEN new.kind IN ('MESSAGE_CREATED','MESSAGE_EDITED','ATTACHMENT_UPLOADED') BEGIN
 INSERT INTO ops_events(id,school,actor,type,entity,workflow,payload,created) VALUES(new.id,new.school,new.actor,new.kind,new.entity,new.id,json_object('conversation',new.conversation,'staffRestricted',1),new.at);
END;
CREATE TRIGGER IF NOT EXISTS ops_hub_feed AFTER INSERT ON hub_events WHEN new.kind='SOURCE_SAVED' BEGIN
 INSERT INTO ops_events(id,school,actor,type,entity,workflow,payload,created) VALUES(lower(hex(randomblob(16))),new.school,new.actor,'DOCUMENT_UPLOADED',new.entity,new.entity,'{}',new.created);
END;
