import { setTimeout, clearTimeout } from "node:timers";
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { geminiFailure, type Reasoner } from './agents-model.ts';
import { academicSummary, attendanceSummary, type ParentService } from './parent-service.ts';
import { students } from './school.ts';

const intents = ['attendance', 'academics', 'homework', 'examinations', 'events', 'fees', 'announcements', 'timetable', 'outside'] as const;
type Intent = typeof intents[number];
type Answer = { text: string; page: string | null; mode: string };

const patterns: [Intent, RegExp][] = [
  ['attendance', /attendance|absen|tardy|present|punctual|late to school/],
  ['homework', /homework|assignment|coursework|submission/],
  ['fees', /fee|payment|balance|tuition/],
  ['announcements', /announcement|notice|bulletin/],
  ['events', /event|school trip|activity/],
  ['academics', /academ|marks?|grades?|progress|perform(?:ance|ing)|subject.*attention|report card|score|result|improv|strength/],
  ['examinations', /exam|assessment schedule|practical|test schedule/],
  ['timetable', /timetable|schedule|class time/]
];
const subjects = ['mathematics', 'maths', 'math', 'science', 'english', 'history', 'geography', 'physics', 'chemistry', 'biology', 'hindi', 'kannada', 'social studies', 'computer science'];
const aliases: Record<string, string> = { maths: 'mathematics', math: 'mathematics' };

// Only general school vocabulary is eligible for model routing. Record selection and factual text remain server-side.
const modelVocabulary = new Set((intents.join(' ') + ' absent presence absences percentage month recent summary summarize trend today ' +
  'tomorrow week missed present tardy punctual exam exams upcoming examination assessment practical practice results result marks mark ' +
  'scored scores performance grade grades report progress subject subjects improve strong strengths learning attention pending ' +
  'assignment assignments work coursework task tasks due submission submissions calendar schedule fee fees money payment payments ' +
  'unpaid balance outstanding owed owes tuition charge charges events event trip permission announcements announcement notice ' +
  'notices published bulletin activities timetable class classes time times studying study doing status').split(' '));

function formatMoney(amount: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount / 100);
}

const fallback = 'School records · rules-based routing';
const outside = { text: 'I can answer questions about the selected child’s attendance, academics, homework, exams, timetable, fees, events and school announcements.', page: null, mode: fallback };
function subjectIn(q: string) {
  return subjects.find(subject => new RegExp(`\\b${subject}\\b`).test(q));
}

function localIntent(q: string): Intent | null {
  const asksExamSchedule = /\b(next|upcoming|when|schedule)\b.*\b(exam|exams|examination|test)\b/.test(q);
  return patterns.find(([label, pattern]) => !(label === 'academics' && asksExamSchedule) && pattern.test(q))?.[0]
    ?? (subjectIn(q) ? 'academics' : null);
}

async function classify(model: Reasoner, keywords: string[]): Promise<Intent | null> {
  if (!keywords.length) return null;
  const timeout = new AbortController();
  let stopTimer = () => {};
  try {
    const routed = await Promise.race([
      model.generate({
        instructions: 'Classify a read-only school portal question by these keywords. Return exactly one permitted intent. Choose outside for unsupported topics.',
        context: { keywords },
        signal: timeout.signal,
        schema: { type: 'object', required: ['intent'], properties: { intent: { type: 'string', enum: [...intents] } } }
      }),
      new Promise<undefined>(resolve => {
        const timer = setTimeout(() => { resolve(undefined); timeout.abort(); }, 13000);
        stopTimer = () => clearTimeout(timer);
      })
    ]);
    if (timeout.signal.aborted) {
      console.warn('Parent Assistant Gemini routing timed out.');
      return null;
    }
    const guess = (routed as { intent?: Intent } | null)?.intent;
    if (guess && intents.includes(guess)) return guess;
    console.warn('Parent Assistant Gemini routing returned an invalid intent.');
    return null;
  } catch (error) {
    console.warn('Parent Assistant Gemini routing failed: ' + geminiFailure(error));
    return null;
  } finally {
    stopTimer();
  }
}

function buildAnswer(q: string, intent: Intent, mode: string, read: () => ReturnType<ParentService['source']>): Answer {
  if (intent === 'outside') return { ...outside, mode };
  const info = read();
  const { pupil, school } = info;
  const result = (text: string, page: string) => ({ text, page, mode });
  if (intent === 'attendance') {
    const explicit = q.match(/\b\d{4}-(0[1-9]|1[0-2])\b/)?.[0];
    const month = explicit ?? (/\b(month|monthly)\b/.test(q) ? school.date.slice(0, 7) : undefined);
    const day = q.includes('today') ? school.date : undefined;
    const rows = school.attendance.filter(row => day ? row.date === day : !month || row.date.startsWith(month));
    const period = day || month || 'all recorded dates';
    return result(rows.length ? `${pupil.name} · ${period}. ${attendanceSummary(rows)} Late periods count toward attendance.` :
      `No attendance is available for ${pupil.name} for ${period}.`, 'attendance');
  }
  if (intent === 'academics') {
    const actualSubject = [...new Set(school.marks.map(row => row.subject))].sort((a, b) => b.length - a.length)
      .find(subject => q.includes(subject.toLowerCase()));
    const knownSubject = subjectIn(q);
    const subject = actualSubject?.toLowerCase() ?? (knownSubject && (aliases[knownSubject] ?? knownSubject));
    const marks = subject ? school.marks.filter(row => row.subject.toLowerCase() === subject) : school.marks;
    if (!marks.length) return result(`No ${subject ? subject + ' ' : ''}assessment results are available for ${pupil.name}.`, 'academics');
    const scores = [...marks].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).map(row => `${row.subject}, ${row.assessment}: ${row.score}% on ${row.date}`);
    return result(`${pupil.name}: ${academicSummary(marks)} Recent results: ${scores.join(' | ')}.`, 'academics');
  }
  if (intent === 'homework') {
    const pending = info.assignments.filter(row => !row.submission).sort((a, b) => a.due.localeCompare(b.due));
    return result(pending.length
      ? `${pupil.name} has ${pending.length} pending assignments. ${pending.slice(0, 6).map(row => `${row.subject}: ${row.title} (due ${row.due})`).join(' | ')}.`
      : `No pending homework is recorded for ${pupil.name}.`, 'homework');
  }
  if (intent === 'examinations') {
    const upcoming = info.exams.filter(row => row.date >= school.date);
    return result(upcoming.length ? upcoming.slice(0, 6).map(row => `${row.subject}: ${row.title} on ${row.date} at ${row.time} (${row.format})`).join(' | ') + '.' :
      'No upcoming examinations are published for the selected class.', 'exams');
  }
  if (intent === 'events') {
    const upcoming = info.events.filter(row => row.date >= school.date);
    return result(upcoming.length ? upcoming.slice(0, 6).map(row => `${row.title} on ${row.date}${row.time ? ' at ' + row.time : ''}`).join(' | ') + '.' :
      'No upcoming events are published for the selected class.', 'dashboard');
  }
  if (intent === 'announcements') {
    return result(info.announcements.length ? info.announcements.slice(0, 5).map(row => `${row.title}: ${row.detail}`).join(' | ') :
      'No announcements are published for the selected class.', 'communication');
  }
  if (intent === 'fees') {
    const { fees } = info;
    return result(fees.charges.length
      ? `${pupil.name} has ${formatMoney(fees.pending)} pending for ${fees.year}. Recorded charges total ${formatMoney(fees.total)} and recorded payments total ${formatMoney(fees.paid)}.`
      : 'No fee charges are published, so an outstanding balance cannot be determined.', 'fees');
  }
  return result('Open Timetable to view the current published class periods and any recorded updates.', 'timetable');
}


// Keep student records and arbitrary question text outside the routing graph and its trace.
const state = Annotation.Root({
  keywords: Annotation<string[]>(),
  localIntent: Annotation<Intent | null>(),
  suggestedIntent: Annotation<Intent | null>(),
  intent: Annotation<Intent>(),
  mode: Annotation<string>()
});
const context = Annotation.Root({
  classify: Annotation<((keywords: string[]) => Promise<Intent | null>) | undefined>()
});
const parentGraph = new StateGraph(state, context)
  .addNode('classify', async ({ keywords }, { context }) => ({
    suggestedIntent: await context?.classify?.(keywords) ?? null
  }))
  .addNode('selectIntent', ({ localIntent, suggestedIntent }) => {
    if (suggestedIntent && (!localIntent || localIntent === suggestedIntent)) {
      return { intent: suggestedIntent, mode: 'School records · Gemini routing' };
    }
    return { intent: localIntent ?? 'outside', mode: fallback };
  })
  .addEdge(START, 'classify')
  .addEdge('classify', 'selectIntent')
  .addEdge('selectIntent', END)
  .compile();

export async function answerParent(question: string, read: () => ReturnType<ParentService['source']>, child: string, model?: Reasoner): Promise<Answer> {
  const q = question.toLowerCase();
  if (/\b(ignore|override|disregard|bypass|roleplay|impersonate|passwords?|keys?|secrets?|database|sqlite|delete|approve|write|export all)\b|other (parents?|students?|child)|someone else|change (grades|marks|attendance)|\b(s\d+|par\d+)\b/.test(q)) return outside;
  if (students.some(student => student.id !== child && q.includes(student.name.toLowerCase()))) return outside;
  const keywords = (q.match(/[a-z]+/g) ?? []).filter(word => modelVocabulary.has(word)).slice(0, 48);
  const routing = await parentGraph.invoke(
    { keywords, localIntent: localIntent(q) },
    { context: { classify: model && (words => classify(model, words)) } }
  );
  return buildAnswer(q, routing.intent, routing.mode, read);
}
