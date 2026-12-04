import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { fields, object, RequestError, string } from './auth.ts';
import { groups, students } from './school.ts';

export function date(value: unknown, label = 'date') {
  const day = string(value, label, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
    throw new RequestError(400, `Choose a valid ${label}.`);
  }
  return day;
}

export const categories = ['Attendance', 'Homework', 'Examination', 'Academic performance', 'Fees', 'Transport', 'School events', 'Teacher messages', 'Emergency announcements'] as const;
type Category = typeof categories[number];

type Field = 'text' | 'long' | 'date' | 'time' | 'money' | 'school-year' | readonly string[];
export const catalog = {
  examination: { label: 'Examination', scopes: ['school', 'class'], required: { title: 'text', subject: 'text', date: 'date', time: 'time', format: ['Written', 'Practical'] }, optional: { end: 'time', detail: 'long' } },
  event: { label: 'School event', scopes: ['school', 'class'], required: { title: 'text', date: 'date' }, optional: { time: 'time', detail: 'long' } },
  announcement: { label: 'Announcement', scopes: ['school', 'class'], required: { title: 'text', detail: 'long', priority: ['General', 'Emergency'] }, optional: {} },
  consent: { label: 'Consent form', scopes: ['school', 'class', 'student'], required: { title: 'text', detail: 'long', date: 'date', category: ['Trip', 'Event', 'Activity'] }, optional: {} },
  break: { label: 'Timetable break', scopes: ['school', 'class'], required: { title: 'text', time: 'time', end: 'time' }, optional: { date: 'date' } },
  lesson: { label: 'Timetable period', scopes: ['class'], required: { title: 'text', teacher: 'text', time: 'time', end: 'time', date: 'date' }, optional: { room: 'text' } },
  charge: { label: 'Fee charge', scopes: ['student'], required: { title: 'text', category: ['Tuition', 'Transport', 'Additional'], amount: 'money', date: 'date', schoolYear: 'school-year' }, optional: { detail: 'long' } },
  payment: { label: 'Recorded fee payment', scopes: ['student'], required: { title: 'text', amount: 'money', date: 'date', reference: 'text', schoolYear: 'school-year' }, optional: { detail: 'long' } },
  transport: { label: 'Bus assignment', scopes: ['student'], required: { route: 'text', bus: 'text', pickup: 'text', drop: 'text', pickupTime: 'time', dropTime: 'time', driver: 'text', contact: 'text' }, optional: {} },
  health: { label: 'Health and well-being record', scopes: ['student'], required: { title: 'text', category: ['Medical', 'Check-up', 'Sport', 'Well-being'], date: 'date', detail: 'long' }, optional: {} },
  profile: { label: 'Restricted student profile', scopes: ['student'], required: {}, optional: { birthDate: 'date', emergencyContact: 'text', detail: 'long' } },
  notice: { label: 'Portal notification', scopes: ['school', 'class', 'student'], required: { title: 'text', detail: 'long', category: categories }, optional: {} }
} as const satisfies Record<string, { label: string; scopes: readonly string[]; required: Record<string, Field>; optional: Record<string, Field> }>;

export type Kind = keyof typeof catalog;
type Scope = 'school' | 'class' | 'student';
type Values = Record<string, string | number>;
type Publication = { id: string; kind: Kind; scope: Scope; target: string; data: Values; at: string };
type PublicationRow = Omit<Publication, 'data'> & { data: string };

export function isKind(value: unknown): value is Kind {
  return typeof value === 'string' && Object.hasOwn(catalog, value);
}

function validateField(value: unknown, key: string, format: Field) {
  if (format === 'date') return date(value, key);
  if (format === 'money') {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 100_000_000_00) {
      throw new RequestError(400, 'Enter a positive amount in paise.');
    }
    return value;
  }
  const text = string(value, key, format === 'long' ? 2000 : 120);
  if (format === 'school-year') {
    const match = text.match(/^(\d{4})-(\d{4})$/);
    if (!match || Number(match[1]) + 1 !== Number(match[2])) throw new RequestError(400, 'Use consecutive years in YYYY-YYYY format.');
  }
  if (format === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) throw new RequestError(400, `Enter a valid time for ${key}.`);
  if (Array.isArray(format) && !format.includes(text)) throw new RequestError(400, `Choose a valid ${key}.`);
  return text;
}

export type RequestKind = 'leave' | 'message' | 'meeting' | 'counselling' | 'feedback' | 'consent';
type FamilyRequest = {
  id: string; parent: string; student: string; kind: RequestKind; at: string; status: string;
  data: Record<string, string>; responses: { author: string; text: string; at: string }[];
};
type RequestRow = Omit<FamilyRequest, 'data' | 'responses'> & { data: string; responses: string };
type Attachment = { id: string; name: string; mime: string; bytes: Uint8Array };
type Notice = { id: string; category: Category; title: string; detail: string; at: string; read?: boolean };
type NoticeRow = Notice & { seen: number };
const publication = (row: PublicationRow): Publication => ({ ...row, data: JSON.parse(row.data) });
const familyRequest = (row: RequestRow): FamilyRequest => ({ ...row, data: JSON.parse(row.data), responses: JSON.parse(row.responses) });

export function createParentRecords(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS parent_publications (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, scope TEXT NOT NULL, target TEXT NOT NULL,
      data TEXT NOT NULL, at TEXT NOT NULL, withdrawn INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS parent_publications_scope ON parent_publications(scope, target, kind);
    CREATE TABLE IF NOT EXISTS parent_requests (
      id TEXT PRIMARY KEY, parent TEXT NOT NULL REFERENCES parent_accounts(id), student TEXT NOT NULL,
      kind TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, responses TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS parent_requests_owner ON parent_requests(parent, student, at);
    CREATE TABLE IF NOT EXISTS parent_files (
      id TEXT PRIMARY KEY, assignment TEXT NOT NULL, student TEXT NOT NULL, parent TEXT,
      name TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS parent_files_assignment ON parent_files(assignment, student);
    CREATE TABLE IF NOT EXISTS parent_notices (
      parent TEXT NOT NULL REFERENCES parent_accounts(id), student TEXT NOT NULL,
      id TEXT NOT NULL, category TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL,
      at TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(parent, student, id)
    );
    CREATE TABLE IF NOT EXISTS parent_preferences (
      parent TEXT PRIMARY KEY REFERENCES parent_accounts(id), data TEXT NOT NULL
    );
  `);

  const allPublished = db.prepare('SELECT id, kind, scope, target, data, at FROM parent_publications WHERE withdrawn=0 ORDER BY at DESC, rowid DESC');
  const scoped = db.prepare(`SELECT id, kind, scope, target, data, at FROM parent_publications WHERE withdrawn=0
    AND (scope='school' OR (scope='class' AND target=?) OR (scope='student' AND target=?)) ORDER BY at DESC, rowid DESC`);
  const publish = db.prepare('INSERT INTO parent_publications (id, kind, scope, target, data, at) VALUES (?, ?, ?, ?, ?, ?)');
  const withdraw = db.prepare('UPDATE parent_publications SET withdrawn=1 WHERE id=? AND withdrawn=0 AND kind NOT IN (\'consent\',\'payment\')');
  const byOwner = db.prepare('SELECT * FROM parent_requests WHERE parent=? AND student=? ORDER BY at DESC, rowid DESC');
  const requests = db.prepare(`SELECT r.*, a.name AS parentName FROM parent_requests r JOIN parent_accounts a ON a.id=r.parent
    WHERE EXISTS (SELECT 1 FROM parent_links l WHERE l.parent=r.parent AND l.student=r.student) ORDER BY r.at DESC, r.rowid DESC`);
  const getRequest = db.prepare('SELECT * FROM parent_requests WHERE id=?');
  const saveRequest = db.prepare('INSERT INTO parent_requests (id, parent, student, kind, at, status, data) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const reviewRequest = db.prepare('UPDATE parent_requests SET status=?, responses=? WHERE id=?');
  const saveFile = db.prepare('INSERT INTO parent_files VALUES (?, ?, ?, ?, ?, ?, ?)');
  const materialFiles = db.prepare("SELECT id, name, mime FROM parent_files WHERE assignment=? AND student='' ORDER BY rowid");
  const fileOwner = db.prepare('SELECT parent FROM parent_files WHERE id=?');
  const download = db.prepare('SELECT id, name, mime, bytes, assignment, student, parent FROM parent_files WHERE id=?');
  const clearFiles = db.prepare('DELETE FROM parent_files WHERE assignment=? AND student=?');
  const saveNotice = db.prepare(`INSERT INTO parent_notices (parent, student, id, category, title, detail, at)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(parent, student, id) DO UPDATE SET title=excluded.title, detail=excluded.detail
    WHERE detail<>excluded.detail OR title<>excluded.title`);
  const listNotices = db.prepare('SELECT id, category, title, detail, at, seen FROM parent_notices WHERE parent=? AND student=? ORDER BY at DESC, id');
  const markAll = db.prepare('UPDATE parent_notices SET seen=1 WHERE parent=? AND student=?');
  const markThread = db.prepare("UPDATE parent_notices SET seen=1 WHERE parent=? AND student=? AND id GLOB ?");
  const markOne = db.prepare('UPDATE parent_notices SET seen=1 WHERE parent=? AND student=? AND id=?');
  const getPreferences = db.prepare('SELECT data FROM parent_preferences WHERE parent=?');
  const setPreferences = db.prepare('INSERT INTO parent_preferences VALUES (?, ?) ON CONFLICT(parent) DO UPDATE SET data=excluded.data');

  return {
    publish(input: Record<string, unknown>) {
      fields(input, ['action', 'kind', 'scope', 'target', 'data']);
      const { kind, scope } = input;
      if (!isKind(kind)) throw new RequestError(400, 'Choose a record type.');
      const schema = catalog[kind];
      if (typeof scope !== 'string' || !(schema.scopes as readonly string[]).includes(scope)) throw new RequestError(400, 'Choose an allowed audience.');
      const target = scope === 'school' ? '' : string(input.target, 'audience', 64);
      if ((scope === 'class' && !groups.includes(target)) || (scope === 'student' && !students.some(pupil => pupil.id === target))) {
        throw new RequestError(400, 'Choose an existing class or student.');
      }
      const data = object(input.data);
      const optional: Record<string, Field> = schema.optional;
      const required: Record<string, Field> = schema.required;
      fields(data, [...Object.keys(required), ...Object.keys(optional)]);
      const clean: Values = Object.fromEntries([
        ...Object.entries(required).map(([key, format]) => [key, validateField(data[key], key, format)]),
        ...Object.entries(optional).filter(([key]) => data[key] !== undefined && data[key] !== '').map(([key, format]) => [key, validateField(data[key], key, format)])
      ]);
      if (clean.end && clean.time && clean.end <= clean.time) throw new RequestError(400, 'The end time must follow the start time.');
      const id = randomUUID();
      publish.run(id, kind, scope, target, JSON.stringify(clean), new Date().toISOString());
      return id;
    },
    withdraw(id: string) {
      if (!withdraw.run(id).changes) throw new RequestError(404, 'This record cannot be withdrawn here.');
    },
    published: () => (allPublished.all() as PublicationRow[]).map(publication),
    records: (student: string, group: string) => (scoped.all(group, student) as PublicationRow[]).map(publication),
    history: (parent: string, student: string) => (byOwner.all(parent, student) as RequestRow[]).map(familyRequest),
    requests: () => (requests.all() as (RequestRow & { parentName: string })[]).map(row => ({ ...familyRequest(row), parentName: row.parentName })),
    request: (id: string) => {
      const row = getRequest.get(id) as RequestRow | undefined;
      return row && familyRequest(row);
    },
    addRequest(parent: string, student: string, kind: RequestKind, status: string, data: Record<string, string>) {
      const id = randomUUID();
      saveRequest.run(id, parent, student, kind, new Date().toISOString(), status, JSON.stringify(data));
      return id;
    },
    review(row: FamilyRequest, author: string, status: string, text: string) {
      const messages = text ? [...row.responses, { author, text, at: new Date().toISOString() }] : row.responses;
      reviewRequest.run(status, JSON.stringify(messages), row.id);
    },
    addFile(assignment: string, student: string, parent: string | null, file: Attachment) {
      saveFile.run(file.id, assignment, student, parent, file.name, file.mime, file.bytes);
    },
    clearFiles: (assignment: string, student: string) => clearFiles.run(assignment, student),
    materials: (assignment: string) => materialFiles.all(assignment) as Omit<Attachment, 'bytes'>[],
    fileOwner: (id: string) => fileOwner.get(id)?.parent as string | null | undefined,
    file: (id: string) => download.get(id) as (Attachment & { assignment: string; student: string; parent: string | null }) | undefined,
    notices(parent: string, student: string, entries: Notice[]) {
      // A single statement per source preserves read status across later reads and corrections.
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const item of entries) saveNotice.run(parent, student, item.id, item.category, item.title, item.detail, item.at);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return (listNotices.all(parent, student) as unknown as NoticeRow[]).map(({ seen, ...row }) => ({ ...row, read: Boolean(seen) }));
    },
    readNotice(parent: string, student: string, id?: string) {
      if (!id) markAll.run(parent, student);
      else if (!markOne.run(parent, student, id).changes) throw new RequestError(404, 'Notification unavailable.');
    },
    readThread(parent: string, student: string, thread: string) {
      if (!markThread.run(parent, student, `reply:${thread}:*`).changes) throw new RequestError(404, 'No replies are available for this conversation.');
    },
    preferences: (parent: string): Category[] => {
      const row = getPreferences.get(parent);
      return row ? JSON.parse(String(row.data)) : [...categories];
    },
    setPreferences(parent: string, selected: unknown) {
      if (!Array.isArray(selected) || selected.length > categories.length || selected.some(value => !categories.includes(value))) {
        throw new RequestError(400, 'Choose valid notification categories.');
      }
      setPreferences.run(parent, JSON.stringify([...new Set([...selected, 'Emergency announcements'])]));
    }
  };
}

export type ParentRecords = ReturnType<typeof createParentRecords>;
export type { Category, Notice, Publication, FamilyRequest, Attachment };
