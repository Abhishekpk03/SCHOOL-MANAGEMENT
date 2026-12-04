import { randomUUID } from 'node:crypto';
import { fields, object, RequestError, string } from './auth.ts';
import { canClass, groups, mutate, publishedSchedule, schoolDate, students, users, view, type Role, type State } from './school.ts';
import { people } from './workflow.ts';
import type { ChildLink } from './parent-store.ts';
import { catalog, categories, date, type Attachment, type Category, type FamilyRequest, type Kind, type Notice, type ParentRecords } from './parent-records.ts';
import { reportPdf } from './parent-report.ts';
import type { PaymentGateway } from './parent-integrations.ts';

type StaffRole = Exclude<Role, 'parent'>;
type SchoolView = ReturnType<typeof view>;
const pupilFor = (link: ChildLink) => students.find(pupil => pupil.id === link.student)!;
const updatedAt = (day: string) => new Date(day + 'T00:00:00+05:30').toISOString();
const submissionDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' });
const orderDate = <T extends { date: string }>(rows: T[]) => rows.sort((a, b) => a.date.localeCompare(b.date));
export const uploadLimit = 5 * 1024 * 1024;

export function weeksOf(date: string) {
  const day = new Date(date + 'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return Array.from({ length: 7 }, (_, index) => {
    const value = new Date(day);
    value.setUTCDate(day.getUTCDate() + index);
    return value.toISOString().slice(0, 10);
  });
}

function attachment(value: unknown): Attachment {
  const input = object(value);
  fields(input, ['name', 'data']);
  const supplied = string(input.name, 'file name', 150);
  const name = supplied.replace(/[^\p{L}\p{N} ._-]/gu, '_').replace(/^\.+/, '') || 'attachment';
  const encoded = input.data;
  const limit = Math.ceil(uploadLimit / 3) * 4;
  if (typeof encoded !== 'string' || encoded.length > limit) throw new RequestError(413, 'Choose a file up to 5 MiB.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) throw new RequestError(400, 'The attachment is invalid.');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > uploadLimit) throw new RequestError(413, 'Choose a file up to 5 MiB.');
  const ext = name.split('.').at(-1)?.toLowerCase();
  const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const jpeg = bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  const pdf = bytes.toString('ascii', 0, 5) === '%PDF-';
  const text = ext === 'txt' && bytes.length > 0 && !bytes.includes(0) && !bytes.toString('utf8').includes('\uFFFD');
  const mime = ext === 'png' && png ? 'image/png' : ['jpg', 'jpeg'].includes(ext ?? '') && jpeg ? 'image/jpeg' :
    ext === 'webp' && webp ? 'image/webp' : ext === 'pdf' && pdf ? 'application/pdf' : text ? 'text/plain' : '';
  if (!mime) throw new RequestError(400, 'Upload a PDF, text file, PNG, JPEG or WebP with a matching file extension.');
  return { id: randomUUID(), name, mime, bytes };
}

export function attendanceStats(rows: SchoolView['attendance']) {
  const present = rows.filter(row => row.status === 'Present').length;
  const late = rows.filter(row => row.status === 'Late').length;
  const absent = rows.filter(row => row.status === 'Absent').length;
  const total = present + late + absent;
  return { present, late, absent, total, percent: total ? Math.round(100 * (present + late) / total) : null };
}

export function attendanceSummary(rows: SchoolView['attendance']) {
  const stats = attendanceStats(rows);
  if (!stats.total) return 'No attendance periods have been recorded for this view.';
  const absentDates = [...new Set(rows.filter(row => row.status === 'Absent').map(row => row.date))].sort();
  const missed = absentDates.length ? `Absences were recorded on ${absentDates.length} separate ${absentDates.length === 1 ? 'date' : 'dates'}, most recently ${absentDates.at(-1)}. Review those dates with the school if any entry needs clarification.` :
    'No absences were recorded in this period.';
  return `Attendance was ${stats.percent}% across ${stats.total} recorded periods, with ${stats.late} late and ${stats.absent} absent. ${missed}`;
}

type FeeEntry = { amount: number; schoolYear?: string };
function ledgerTotals(charges: FeeEntry[], payments: FeeEntry[]) {
  const total = charges.reduce((sum, row) => sum + row.amount, 0);
  const paid = payments.reduce((sum, row) => sum + row.amount, 0);
  return { total, paid, pending: Math.max(0, total - paid) };
}

export function academics(marks: SchoolView['marks']) {
  const ordered = orderDate([...marks]).reverse();
  const subjects = [...new Set(ordered.map(row => row.subject))].map(subject => {
    const scores = ordered.filter(row => row.subject === subject);
    const latest = scores[0];
    const previous = scores.find(row => row.date < latest.date);
    return { subject, latest, previous, change: previous ? Math.round((latest.score - previous.score) * 10) / 10 : null,
      average: Math.round(scores.reduce((sum, row) => sum + row.score, 0) / scores.length) };
  }).sort((a, b) => b.average - a.average);
  const attention = subjects.filter(row => row.average < 60 || (row.change !== null && row.change <= -10));
  return { marks: ordered, subjects, attention };
}

export function academicSummary(marks: SchoolView['marks']) {
  const report = academics(marks);
  if (!report.subjects.length) return 'No assessment scores are available.';
  const strongest = report.subjects[0];
  const changes = report.subjects.filter(row => row.change !== null).map(row => `${row.subject} ${row.change! >= 0 ? '+' : ''}${row.change} percentage points`);
  const topics = report.attention.map(row => row.subject);
  return [
    `Highest recorded subject average: ${strongest.subject} (${strongest.average}%).`,
    changes.length ? 'Change since the previous recorded assessment: ' + changes.join(', ') + '.' : 'There are too few dated results for a comparison.',
    topics.length ? 'Scores suggest reviewing ' + topics.join(', ') + '. Ask the teacher which topics to practise and compare a follow-up assessment.' :
      'Review teacher feedback and revisit questions that lost marks.'
  ].join(' ');
}

export function createParentService(records: ParentRecords, snapshot: () => State, write: <T>(role: Role, work: (state: State) => T) => T, gateway?: PaymentGateway) {
  function source(link: ChildLink, state = snapshot()) {
    const pupil = pupilFor(link);
    const school = view(state.school!, 'parent', pupil.id);
    const publications = records.records(pupil.id, pupil.group);
    const list = (kind: Kind) => publications.filter(row => row.kind === kind).map(row => ({ ...row.data, id: row.id, at: row.at }));
    const data = <T extends Record<string, string | number>>(kind: Kind) => list(kind) as unknown as (T & { id: string; at: string })[];
    const payments = data<{ title: string; amount: number; date: string; reference: string; schoolYear: string }>('payment');
    const charges = data<{ title: string; amount: number; date: string; category: string; schoolYear: string }>('charge');
    const allFees = [...charges, ...payments];
    const years = [...new Set(allFees.map(row => row.schoolYear || 'Unspecified'))].sort((a, b) => b.localeCompare(a));
    const forYear = (year: string) => {
      const yearCharges = charges.filter(row => (row.schoolYear || 'Unspecified') === year);
      const yearPayments = payments.filter(row => (row.schoolYear || 'Unspecified') === year);
      return { year, charges: yearCharges, payments: yearPayments, ...ledgerTotals(yearCharges, yearPayments) };
    };
    const annual = years.map(forYear);
    const current = annual.find(row => row.year !== 'Unspecified') ?? annual[0] ?? forYear('');
    const fees = { ...current, annual, recordedPayments: payments };
    const exams = orderDate(data<{ title: string; subject: string; date: string; format: string; time: string; end: string; detail: string }>('examination'));
    const events = orderDate(data<{ title: string; date: string; time: string; detail: string }>('event'));
    const announcements = data<{ title: string; detail: string; priority: string }>('announcement');
    const forms = data<{ title: string; detail: string; category: string; date: string }>('consent');
    const assignments = school.assignments.map(task => ({
      id: task.id, title: task.title, subject: task.subject, due: task.due, instructions: task.instructions,
      materials: records.materials(task.id),
      submission: task.submissions[pupil.id] ?? null
    }));
    return { pupil, state, school, list, data, fees, exams, events, announcements, forms, assignments };
  }

  function familySchedule(info: ReturnType<typeof source>, day: string) {
    const manual = info.data<{ title: string; teacher: string; date: string; time: string; end: string; room: string }>('lesson').filter(row => row.date === day);
    const candidates = publishedSchedule(info.state.school!, info.state.cases, 'coordinator', day)
      .filter(row => row.group === info.pupil.group);
    // The legacy workspace can include both a baseline class slot and a teacher-specific copy.
    const scheduled = candidates.filter(row => !row.id.startsWith('shah-') || row.published !== row.absent)
      .filter(row => row.id.startsWith('shah-') || !candidates.some(other =>
        other.slot === row.slot && other.id.startsWith('shah-') && other.published !== other.absent && other.published));

    const breaks = info.data<{ title: string; date?: string; time: string; end: string }>('break').filter(row => !row.date || row.date === day);
    const rows = manual.length ? manual.map(row => ({ ...row, kind: 'Class', updated: true })) : scheduled.map(row => ({
      title: row.subject, time: row.time, end: '', room: row.room, kind: 'Class',
      teacher: people.find(person => person.id === row.published)?.name ?? 'Unassigned',
      updated: row.published !== row.absent
    }));
    return [...rows, ...breaks.map(row => ({ ...row, room: '', teacher: '', kind: 'Break', updated: false }))]
      .sort((a, b) => a.time.localeCompare(b.time));
  }

  function teacherNames(info: ReturnType<typeof source>) {
    return [...new Set(familySchedule(info, info.school.date)
      .map(row => row.teacher).filter(name => name && name !== 'Unassigned'))];
  }

  function childSummaries(links: ChildLink[]) {
    const state = snapshot();
    return links.map(link => {
      const info = source(link, state);
      const latest = academics(info.school.marks).marks[0];
      return {
        ...info.pupil, key: link.id, attendance: attendanceStats(info.school.attendance).percent,
        assessment: latest ? { subject: latest.subject, score: latest.score } : null,
        teachers: teacherNames(info)
      };
    });
  }

  function notices(info: ReturnType<typeof source>, history: FamilyRequest[], parent: string) {
    const rows: Notice[] = [];
    const sources = new Set<string>();
    const add = (id: string, category: Category, title: string, detail: string, at: string, publish = false) => {
      if (publish) sources.add(id);
      rows.push({ id, category, title, detail, at });
    };
    const { date: today, attendance, marks } = info.school;
    for (const row of attendance.filter(row => row.status === 'Absent')) {
      add(`absence:${row.date}:${row.period}`, 'Attendance', 'Absence recorded', `${row.date} · Period ${row.period}`, updatedAt(row.date));
    }
    for (const mark of marks) {
      add(`mark:${mark.date}:${mark.subject}:${mark.assessment}`, 'Academic performance', 'Assessment result', `${mark.subject} · ${mark.assessment} · ${mark.score}%`, updatedAt(mark.date));
    }
    const dueSoon = schoolDate(3);
    for (const task of info.assignments) {
      if (!task.submission && task.due < today) add('overdue:' + task.id, 'Homework', 'Assignment overdue', task.title + ' · Due ' + task.due, updatedAt(task.due));
      else if (!task.submission && task.due <= dueSoon) add('homework-due:' + task.id, 'Homework', 'Assignment due soon', task.title + ' · Due ' + task.due, updatedAt(today));
      if (task.submission && task.submission.at && submissionDay.format(new Date(task.submission.at)) > task.due) {
        add('late:' + task.id, 'Homework', 'Assignment submitted late', task.title, task.submission.at);
      }
      if (task.submission?.grade !== undefined) add('grade:' + task.id, 'Homework', 'Assignment graded', task.title + ' · ' + task.submission.grade + '%', task.submission.at);
    }
    for (const row of info.exams) add('published:' + row.id, 'Examination', row.title, row.subject + ' · ' + row.date, row.at, true);
    for (const row of info.events) add('published:' + row.id, 'School events', row.title, row.date, row.at, true);
    for (const row of info.announcements) add('published:' + row.id, row.priority === 'Emergency' ? 'Emergency announcements' : 'School events', row.title, row.detail, row.at, true);
    for (const row of info.fees.annual.filter(year => year.pending > 0).flatMap(year => year.charges)) add('published:' + row.id, 'Fees', row.title, 'Due ' + row.date, row.at, true);
    for (const row of info.data<{ title: string; detail: string; category: Category }>('notice')) add('published:' + row.id, row.category, row.title, row.detail, row.at, true);
    for (const row of history) for (const [index, response] of row.responses.entries()) {
      if (['message', 'meeting', 'leave', 'counselling'].includes(row.kind)) {
        add(`reply:${row.id}:${index}`, row.kind === 'leave' ? 'Attendance' : 'Teacher messages', `Update from ${response.author}`, row.kind, response.at);
      }
    }
    return records.notices(parent, info.pupil.id, rows)
      .filter(row => !row.id.startsWith('published:') || sources.has(row.id));
  }

  function dashboard(parent: string, link: ChildLink, day?: string) {
    const info = source(link);
    const history = records.history(parent, link.student).map(({ parent: _parent, student: _student, ...row }) => row);
    const current = day ?? info.school.date;
    const noticeHistory = notices(info, records.history(parent, link.student), parent);
    const preferences = records.preferences(parent);
    const notifications = noticeHistory.filter(row => preferences.includes(row.category));
    const unreadReplies = history.filter(row => ['message', 'meeting'].includes(row.kind) &&
      noticeHistory.some(notice => !notice.read && notice.id.startsWith('reply:' + row.id + ':'))).map(row => row.id);
    const profiles = info.list('profile');
    return {
      pupil: info.pupil, date: info.school.date,
      attendance: info.school.attendance, attendanceStats: attendanceStats(info.school.attendance), attendanceSummary: attendanceSummary(info.school.attendance),
      academics: academics(info.school.marks), academicSummary: academicSummary(info.school.marks),
      assignments: info.assignments.map(row => {
        if (!row.submission) return row;
        const { submittedBy, text, attachment, ...details } = row.submission;
        const owner = submittedBy === undefined && attachment ? records.fileOwner(attachment.id) : submittedBy;
        // Keep unattributed older upload notes in the staff view when ownership cannot be determined.
        const canReadContent = submittedBy === null || owner === parent;
        return { ...row, submission: canReadContent ? { ...details, text, attachment } : { ...details, text: '' } };
      }),
      schedule: weeksOf(current).map(date => ({ date, periods: familySchedule(info, date) })),
      exams: info.exams, events: info.events, announcements: info.announcements,
      fees: { year: info.fees.year, annual: info.fees.annual }, transport: info.list('transport')[0] ?? null,
      health: link.health ? info.list('health') : [],
      permissions: { profile: Boolean(link.profile), health: Boolean(link.health) },
      profile: link.profile ? profiles[0] ?? null : null,
      teachers: teacherNames(info),
      forms: info.forms, history, notifications, categories,
      unreadMessages: unreadReplies.length, unreadReplies,
      preferences, teacherMessaging: canClass('teacher', info.pupil.group),
      support: info.state.support.filter(row => row.student === link.student && row.status !== 'review')
        .map(({ id, draft, review, status }) => ({ id, draft, review, status })),
      integrations: { payments: gateway ? 'Online payments available' : 'Demo mode · online payments unavailable', checkout: Boolean(gateway), gps: 'Live GPS tracking unavailable' }
    };
  }

  function change(parent: string, link: ChildLink, input: Record<string, unknown>) {
    const { action } = input;
    const student = link.student;
    const pupil = pupilFor(link);
    if (action === 'notify-read') {
      fields(input, ['action', 'id']);
      const id = input.id === undefined ? undefined : string(input.id, 'notification', 350);
      records.readNotice(parent, student, id);
      return;
    }
    if (action === 'thread-read') {
      fields(input, ['action', 'id']);
      const id = string(input.id, 'conversation', 36);
      if (!/^[a-f0-9-]{36}$/.test(id) || !records.history(parent, student).some(row => row.id === id && ['message', 'meeting'].includes(row.kind))) {
        throw new RequestError(404, 'Conversation unavailable.');
      }
      records.readThread(parent, student, id);
      return;
    }
    if (action === 'preferences') {
      fields(input, ['action', 'categories']);
      records.setPreferences(parent, input.categories);
      return;
    }
    if (action === 'submit') {
      fields(input, ['action', 'assignment', 'text', 'file']);
      const id = string(input.assignment, 'assignment', 64);
      const file = input.file === undefined ? undefined : attachment(input.file);
      const text = string(input.text, 'submission notes', 1000, Boolean(file));
      return write('parent', state => {
        try { mutate(state.school!, 'parent', { action: 'submit', id, student, text, attachment: file && { id: file.id, name: file.name } }, student, parent); }
        catch (error) { throw new RequestError(409, (error as Error).message); }
        records.clearFiles(id, student);
        if (file) records.addFile(id, student, parent, file);
      });
    }
    const history = () => records.history(parent, student);
    if (action === 'leave') {
      fields(input, ['action', 'start', 'end', 'text']);
      const start = date(input.start, 'start date'), end = date(input.end, 'end date');
      const text = string(input.text, 'leave reason', 700);
      if (start < schoolDate() || end < start || Date.parse(end) - Date.parse(start) > 30 * 86400000) throw new RequestError(400, 'Choose a current or future leave period of up to 31 days.');
      return write('parent', () => {
        if (history().some(row => row.kind === 'leave' && row.status !== 'Declined' && row.data.start <= end && row.data.end >= start)) {
          throw new RequestError(409, 'An overlapping leave request already exists.');
        }
        return records.addRequest(parent, student, 'leave', 'Pending', { start, end, text });
      });
    }
    if (action === 'message' || action === 'meeting') {
      fields(input, action === 'meeting' ? ['action', 'recipient', 'title', 'text', 'date'] : ['action', 'recipient', 'title', 'text']);
      const recipient = input.recipient;
      if (recipient !== 'coordinator' && (recipient !== 'teacher' || !canClass('teacher', pupil.group))) throw new RequestError(400, 'Choose an available recipient.');
      const data = { recipient, title: string(input.title, 'subject', 100), text: string(input.text, 'message', 2000) };
      if (action === 'meeting') {
        const day = date(input.date);
        if (day < schoolDate()) throw new RequestError(400, 'Choose a current or future meeting date.');
        return records.addRequest(parent, student, action, 'Pending', { ...data, date: day });
      }
      return records.addRequest(parent, student, action, 'Sent', data);
    }
    if (action === 'counselling') {
      fields(input, ['action', 'date', 'text']);
      const day = date(input.date);
      if (day < schoolDate()) throw new RequestError(400, 'Choose a current or future date.');
      return records.addRequest(parent, student, action, 'Pending', { date: day, text: string(input.text, 'request', 700) });
    }
    if (action === 'feedback') {
      fields(input, ['action', 'category', 'text']);
      const category = string(input.category, 'category', 30);
      if (!['School', 'Teacher', 'Facilities', 'Suggestion'].includes(category)) throw new RequestError(400, 'Choose a feedback category.');
      return records.addRequest(parent, student, action, 'Received', { category, text: string(input.text, 'feedback', 2000) });
    }
    if (action === 'consent') {
      fields(input, ['action', 'form', 'decision']);
      const form = string(input.form, 'consent form', 64);
      if (input.decision !== 'Approved' && input.decision !== 'Declined') throw new RequestError(400, 'Choose a consent decision.');
      const decision = input.decision;
      return write('parent', () => {
        const published = records.records(student, pupil.group).find(row => row.id === form && row.kind === 'consent');
        if (!published || String(published.data.date) < schoolDate()) throw new RequestError(404, 'This consent form is unavailable or closed.');
        if (history().some(row => row.kind === 'consent' && row.data.form === form)) throw new RequestError(409, 'Your decision has already been recorded.');
        return records.addRequest(parent, student, action, decision, { form, title: String(published.data.title) });
      });
    }
    throw new RequestError(403, 'This action is unavailable to parent accounts.');
  }

  function download(parent: string, link: ChildLink, kind: string, id: string) {
    const info = source(link);
    const header = [`${info.pupil.name} | Class ${info.pupil.group} | Student ID ${info.pupil.id}`];
    if (kind === 'academic' && !id) return {
      name: 'academic-report.pdf', mime: 'application/pdf', bytes: reportPdf('Academic report', [
        ...header, ...academics(info.school.marks).marks.map(row => `${row.date} | ${row.subject} | ${row.assessment} | ${row.score}%`),
        academicSummary(info.school.marks)
      ])
    };
    if (kind === 'attendance') {
      const month = date(id + '-01', 'month').slice(0, 7);
      const rows = info.school.attendance.filter(row => row.date.startsWith(month));
      const summary = attendanceStats(rows);
      return { name: `attendance-${month}.pdf`, mime: 'application/pdf', bytes: reportPdf('Monthly attendance report', [
        ...header, `Month: ${month}`, summary.total ? `Present: ${summary.present} | Late: ${summary.late} | Absent: ${summary.absent} | Attendance: ${summary.percent}%` : 'No attendance was recorded.',
        ...orderDate(rows).map(row => `${row.date} | Period ${row.period} | ${row.status}`)
      ]) };
    }
    if (kind === 'receipt') {
      const payment = info.fees.recordedPayments.find(row => row.id === id);
      if (payment) return {
        name: 'fee-receipt.pdf', mime: 'application/pdf', bytes: reportPdf('Recorded fee receipt', [
          ...header, payment.title, `School year: ${payment.schoolYear || 'Unspecified'}`, `Payment date: ${payment.date}`, `Reference: ${payment.reference}`,
          `Amount recorded: INR ${(payment.amount / 100).toFixed(2)}`
        ])
      };
    }
    if (kind === 'attachment') {
      const file = records.file(id);
      const task = info.assignments.find(row => row.id === file?.assignment);
      if (file && task && (!file.student || (file.parent === parent && file.student === link.student && task.submission?.attachment?.id === id))) return file;
    }
    throw new RequestError(404, 'This download is unavailable.');
  }

  function canReview(role: StaffRole, row: FamilyRequest) {
    const pupil = students.find(pupil => pupil.id === row.student);
    if (!pupil) return false;
    if (row.data.recipient === 'teacher') return role === 'teacher' && canClass(role, pupil.group);
    return role !== 'teacher';
  }

  function staffView(role: StaffRole) {
    return {
      requests: records.requests().filter(row => canReview(role, row)).map(({ parent: _parent, ...row }) => ({
        ...row, studentName: students.find(pupil => pupil.id === row.student)?.name
      })),
      ...(role === 'teacher' ? {} : { catalog, groups, students, publications: records.published() })
    };
  }

  function staffChange(role: StaffRole, input: Record<string, unknown>) {
    if ((input.action === 'publish' || input.action === 'withdraw') && role !== 'teacher') {
      if (input.action === 'publish') return records.publish(input);
      fields(input, ['action', 'id']);
      return records.withdraw(string(input.id, 'record', 64));
    }
    if (input.action === 'material') {
      fields(input, ['action', 'assignment', 'file']);
      const id = string(input.assignment, 'assignment', 64);
      const file = attachment(input.file);
      return write(role, state => {
        const task = state.school!.assignments.find(row => row.id === id && canClass(role, row.group));
        if (!task) throw new RequestError(404, 'Assignment unavailable.');
        if (records.materials(task.id).length >= 10) throw new RequestError(409, 'This assignment already has ten materials.');
        records.addFile(task.id, '', null, file);
      });
    }
    if (input.action !== 'review') throw new RequestError(403, 'This action is unavailable for your role.');
    fields(input, ['action', 'id', 'text', 'status']);
    const id = string(input.id, 'request', 64);
    const supplied = string(input.status, 'status', 20, true);
    const text = string(input.text, 'response', 2000, Boolean(supplied));
    return write(role, () => {
      const row = records.request(id);
      if (!row || !records.requests().some(item => item.id === id) || !canReview(role, row) || row.kind === 'consent') {
        throw new RequestError(404, 'Request unavailable.');
      }
      if (supplied && (!['leave', 'meeting', 'counselling'].includes(row.kind) || row.status !== 'Pending' || !['Approved', 'Declined'].includes(supplied))) {
        throw new RequestError(409, 'This request cannot change to the selected status.');
      }
      records.review(row, users[role].name, supplied || (row.kind === 'message' ? 'Replied' : row.status),
        text || `Request ${supplied.toLowerCase()}.`);
    });
  }

  function staffFile(role: StaffRole, id: string) {
    const file = records.file(id);
    const task = snapshot().school!.assignments.find(row => row.id === file?.assignment && canClass(role, row.group));
    if (file && task && (!file.student || task.submissions[file.student]?.attachment?.id === id)) return file;
    throw new RequestError(404, 'Attachment unavailable.');
  }

  async function checkout(link: ChildLink, input: Record<string, unknown>) {
    fields(input, ['schoolYear']);
    if (!gateway) throw new RequestError(503, 'Online payments are unavailable in demo mode.');
    const schoolYear = string(input.schoolYear, 'school year', 16);
    const entry = source(link).fees.annual.find(row => row.year === schoolYear);
    if (!entry?.pending) throw new RequestError(409, 'There is no outstanding balance for this school year.');
    const destination = await gateway.createCheckout({ student: link.student, schoolYear, amountPaise: entry.pending, currency: 'INR' });
    const url = new URL(destination);
    if (url.protocol !== 'https:' || url.origin !== gateway.origin || url.username || url.password) {
      throw new RequestError(502, 'The payment provider returned an invalid checkout address.');
    }
    return url.href;
  }

  return { source, childSummaries, dashboard, change, download, checkout, staffView, staffChange, staffFile, familySchedule };
}

export type ParentService = ReturnType<typeof createParentService>;
