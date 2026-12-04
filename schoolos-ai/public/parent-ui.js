const childrenTitle = 'Children Overview';

export const menu = [
  ['dashboard', 'home', 'Dashboard'], ['children', 'people', childrenTitle], ['attendance', 'check', 'Attendance'],
  ['academics', 'chart', 'Academics'], ['homework', 'book', 'Homework & Assignments'], ['timetable', 'clock', 'Timetable'],
  ['exams', 'calendar', 'Examinations'], ['fees', 'wallet', 'Fee Management'], ['transport', 'bus', 'Transport'],
  ['health', 'heart', 'Health & Well-being'], ['communication', 'message', 'Communication'], ['notifications', 'bell', 'Notifications'],
  ['assistant', 'sparkle', 'AI Parent Assistant'], ['feedback', 'mail', 'Parent Feedback'], ['consent', 'file', 'Digital Consent Forms'],
  ['settings', 'gear', 'Settings'], ['logout', 'logout', 'Logout']
];

const calendarDate = value => new Date(value + 'T12:00:00Z');
export const dayLabel = (value, options = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  new Intl.DateTimeFormat('en-IN', { ...options, timeZone: 'Asia/Kolkata' }).format(calendarDate(value));
export const timestamp = value => new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata'
}).format(new Date(value));
const shortDate = value => dayLabel(value, { day: 'numeric', month: 'short' });
const money = amount => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount / 100);
export const initials = name => name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0].toUpperCase()).join('');
const submissionDay = at => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(new Date(at));
const prompts = [
  ['chart', 'How is my child performing?'],
  ['check', 'Show monthly attendance'],
  ['book', 'What homework is pending?'],
  ['calendar', 'When is the next exam?'],
  ['chart', 'Which subjects need improvement?'],
  ['sparkle', 'Summarize academic progress']
];

export function parentPages(state, { esc: e, icon }) {
  const { data: d, page, month, weekMode, scheduleDay, chat, asking, child } = state;
  const examMonth = state.examMonth || d.date.slice(0, 7);
  const c = d.pupil;
  const opt = (value, label = value, selected = false) => `<option value="${e(value)}"${selected ? ' selected' : ''}>${e(label)}</option>`;
  const tag = (value, color = '') => `<span class="portal-tag ${color}">${e(value)}</span>`;
  const status = value => tag(value, ['Present', 'Approved', 'Graded', 'Replied', 'Submitted'].includes(value) ? 'good' :
    ['Absent', 'Declined', 'Emergency', 'Overdue'].includes(value) ? 'bad' : ['Late', 'Pending', 'Submitted late'].includes(value) ? 'warm' : '');
  const empty = text => `<p class="portal-empty">${e(text)}</p>`;
  const go = (value, label) => `<button type="button" class="portal-link" data-portal-page="${value}">${e(label)} ${icon('open', 14)}</button>`;
  const title = (name, desc, action = '') => `<div class="portal-heading"><div><h1 tabindex="-1">${e(name)}</h1>${desc ? `<p>${e(desc)}</p>` : ''}</div>${action}</div>`;
  const section = (name, body, action = '', extra = '') => `<section class="portal-card ${extra}"><header><h2>${e(name)}</h2>${action}</header><div class="portal-card-body">${body}</div></section>`;
  const link = (kind, label, id = '') => `<a class="btn secondary" href="/api/parent/child/${e(child)}/download?kind=${kind}${id ? '&amp;id=' + encodeURIComponent(id) : ''}">${icon('download', 16)} ${e(label)}</a>`;
  const form = (action, body, label, extra = '') => `<form data-portal-form="${action}" ${extra}>${body}<button class="btn primary" type="submit">${e(label)}</button></form>`;
  const input = (name, label, type = 'text', attrs = 'required maxlength="100"') => `<label>${e(label)}<input type="${type}" name="${name}" ${attrs}></label>`;
  const area = (label, max = 2000, required = true) => `<label>${e(label)}<textarea name="text" maxlength="${max}" ${required ? 'required' : ''}></textarea></label>`;
  const select = (name, label, options) => `<label>${e(label)}<select name="${name}">${options}</select></label>`;
  const dateInput = (name, label) => input(name, label, 'date', `required min="${d.date}"`);
  const list = (rows, render, message) => rows.length ? `<ul class="portal-list">${rows.map(render).join('')}</ul>` : empty(message);
  const item = (symbol, name, caption, trail = '', detail = '') => `<li><span class="portal-row-icon">${icon(symbol, 19)}</span><div class="portal-row-copy"><strong>${e(name)}</strong>${caption ? `<small>${e(caption)}</small>` : ''}${detail ? `<p>${e(detail)}</p>` : ''}</div>${trail}</li>`;
  const table = (head, rows, message) => rows.length ? `<div class="portal-table" tabindex="0" role="region" aria-label="${e(head.join(', '))}"><table><thead><tr>${head.map(cell => `<th scope="col">${e(cell)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : empty(message);
  const metric = ({ symbol, label, value, destination, color, caption }) => `<button type="button" class="portal-metric" data-portal-page="${destination}">
    <span class="portal-metric-icon ${color}">${icon(symbol, 20)}</span><span class="portal-metric-arrow">${icon('arrow-up-right', 15)}</span>
    <span class="portal-metric-label">${e(label)}</span><strong${String(value).length > 10 ? ' class="portal-metric-long"' : ''}>${e(value)}</strong><small>${e(caption)}</small>
  </button>`;
  const history = kind => d.history.filter(row => row.kind === kind);
  const profile = (student = c) => `<div class="portal-profile"><span class="portal-child-avatar">${e(initials(student.name))}</span><div><strong>${e(student.name)}</strong><span>Class ${e(student.group)} · Student ID ${e(student.id)}</span></div></div>`;
  const upcoming = rows => rows.filter(row => row.date >= d.date);
  const course = row => item('calendar', row.title, [row.subject, shortDate(row.date), row.time, row.end && 'to ' + row.end].filter(Boolean).join(' · '), row.format ? tag(row.format) : '', row.detail);
  const announcement = row => item(row.priority === 'Emergency' ? 'bell' : 'mail', row.title, timestamp(row.at), status(row.priority), row.detail);
  const noticeLinks = { Attendance: 'attendance', Homework: 'homework', Examination: 'exams', 'Academic performance': 'academics',
    Fees: 'fees', Transport: 'transport', 'School events': 'dashboard', 'Teacher messages': 'communication', 'Emergency announcements': 'communication' };
  const notification = (row, controls = true) => item('bell', row.title, row.category + ' · ' + timestamp(row.at),
    controls ? `<div class="portal-row-actions">${go(noticeLinks[row.category], 'Open')}${!row.read ? `<button class="btn quiet" data-portal-read="${e(row.id)}">Mark as read</button>` : tag('Read')}</div>` : '', row.detail);
  const thread = row => `<article class="portal-thread"><header><div><h3>${e(row.data.title ?? row.data.category ?? ({ leave: 'Leave request', counselling: 'Counselling appointment' })[row.kind] ?? row.kind)}</h3><small>${e(timestamp(row.at))}${row.data.recipient ? ' · ' + e(row.data.recipient === 'teacher' ? 'Teacher' : 'Coordinator') : ''}</small></div>${status(row.status)}</header>
    ${row.data.date ? `<p><strong>Requested date</strong> ${e(dayLabel(row.data.date))}</p>` : ''}
    ${row.data.start ? `<p><strong>Leave dates</strong> ${e(dayLabel(row.data.start))} to ${e(dayLabel(row.data.end))}</p>` : ''}
    ${row.data.text ? `<p class="portal-wrap">${e(row.data.text)}</p>` : ''}
    ${d.unreadReplies.includes(row.id) ? `<button type="button" class="btn quiet" data-portal-thread="${e(row.id)}">Mark replies as read</button>` : ''}
    ${row.responses.map(response => `<div class="portal-reply"><strong>${e(response.author)}</strong> <small>${e(timestamp(response.at))}</small><p class="portal-wrap">${e(response.text)}</p></div>`).join('')}</article>`;
  const threads = (rows, message) => rows.length ? `<div class="portal-stack">${rows.map(thread).join('')}</div>` : empty(message);
  const counts = rows => {
    const count = { Present: 0, Late: 0, Absent: 0 };
    rows.forEach(row => { if (Object.hasOwn(count, row.status)) count[row.status]++; });
    const total = Object.values(count).reduce((sum, value) => sum + value, 0);
    return { ...count, total, percent: total ? Math.round((count.Present + count.Late) * 100 / total) : null };
  };
  const groupByDate = rows => {
    const dates = new Map();
    rows.forEach(row => { if (!dates.has(row.date)) dates.set(row.date, []); dates.get(row.date).push(row); });
    return dates;
  };
  const attendanceStatus = rows => {
    if (!rows?.length) return 'Unrecorded';
    const recorded = [...new Set(rows.map(row => row.status))];
    return recorded.length > 1 ? 'Mixed' : recorded[0];
  };
  function chart(values, description, color = 'teal') {
    return `<figure class="portal-trend portal-trend-${color}"><div class="portal-chart-axis" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>
      <div class="portal-bars" style="--columns:${values.length}">${values.map(({ date, value, label }) => `<div class="portal-bar" aria-label="${e(label)}" title="${e(label)}" role="img">
        <div class="portal-bar-track"><i class="${value === 0 ? 'zero' : ''}" style="--value:${value}%"></i></div>
        <time datetime="${e(date)}">${e(shortDate(date))}</time></div>`).join('')}</div>
      <figcaption class="portal-chart-caption">${e(description)}</figcaption></figure>`;
  }
  function trend(rows) {
    const dates = [...groupByDate(rows).entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-7);
    if (!dates.length) return empty('No attendance periods recorded for this view.');
    return chart(dates.map(([date, records]) => {
      const value = counts(records).percent ?? 0;
      return { date, value, label: `${dayLabel(date)} · ${value}% attendance` };
    }), 'Last seven recorded days. Present and late periods count toward attendance.');
  }

  function monthGrid(month, renderDay) {
    const firstDay = calendarDate(month + '-01');
    const blanks = (firstDay.getUTCDay() + 6) % 7;
    const lastDay = new Date(firstDay);
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
    const days = lastDay.getUTCDate();
    return `<div class="portal-calendar"><div class="portal-calendar-key">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => `<span>${day}</span>`).join('')}</div>
      <div class="portal-calendar-grid">${'<span aria-hidden="true"></span>'.repeat(blanks)}${Array.from({ length: days }, (_, index) => {
        const day = month + '-' + String(index + 1).padStart(2, '0');
        return renderDay(day, index + 1);
      }).join('')}</div></div>`;
  }
  const assess = rows => list(rows, row => item('book', row.assessment, row.subject + ' · ' + shortDate(row.date), tag(row.score + '%', 'good')), 'No assessments have been published.');
  const preferences = () => form('preferences', `<fieldset class="portal-options"><legend>Show these categories in the portal</legend>
    ${d.categories.map(category => `<label><input type="checkbox" name="category" value="${e(category)}" ${d.preferences.includes(category) ? 'checked' : ''} ${category === 'Emergency announcements' ? 'disabled' : ''}> ${e(category)}</label>`).join('')}</fieldset>`, 'Save preferences');

  function childCards() {
    return `<div class="portal-child-list">${state.children.map(row => `<button type="button" class="portal-child-choice" data-portal-child="${e(row.key)}" aria-pressed="${child === row.key}">
      <span class="portal-child-avatar">${e(initials(row.name))}</span><span class="portal-child-info"><strong>${e(row.name)}</strong><small>Class ${e(row.group)} · Student ID ${e(row.id)}</small></span>
      <span class="portal-child-arrow">${icon(child === row.key ? 'check' : 'open', 18)}</span>
      <span class="portal-child-summary"><span><small>Attendance</small><strong>${row.attendance == null ? '—' : e(row.attendance) + '%'}</strong></span>
        <span><small>Latest assessment</small><strong>${row.assessment ? e(row.assessment.subject + ' · ' + row.assessment.score + '%') : '—'}</strong></span></span>
      <small class="portal-child-teachers">${e(row.teachers?.join(', ') || 'Teacher information unavailable')}</small>
    </button>`).join('')}</div>`;
  }

  function dashboard() {
    const today = attendanceStatus(groupByDate(d.attendance).get(d.date));
    const pending = d.assignments.filter(row => !row.submission).sort((a, b) => a.due.localeCompare(b.due));
    const upcomingExams = upcoming(d.exams);
    const pendingConsent = upcoming(d.forms).filter(row => !history('consent').some(decision => decision.data.form === row.id));
    const currentFees = d.fees.annual.find(row => row.year === d.fees.year);
    const alert = d.announcements.find(row => row.priority === 'Emergency');
    const metrics = [
      { symbol: 'people', label: 'Total Children', value: state.children.length, destination: 'children', color: 'teal', caption: 'Linked to your account' },
      { symbol: 'check', label: 'Today’s Attendance', value: today === 'Unrecorded' ? 'Not recorded' : today, destination: 'attendance', color: 'teal', caption: 'Daily register' },
      { symbol: 'chart', label: 'Attendance Percentage', value: d.attendanceStats.percent === null ? '—' : d.attendanceStats.percent + '%', destination: 'attendance', color: 'blue', caption: 'All recorded periods' },
      { symbol: 'book', label: 'Pending Homework', value: pending.length, destination: 'homework', color: 'amber', caption: 'Awaiting submission' },
      { symbol: 'calendar', label: 'Upcoming Examinations', value: upcomingExams.length, destination: 'exams', color: 'violet', caption: 'Published exam schedule' },
      { symbol: 'wallet', label: 'Pending Fees', value: currentFees?.charges.length ? money(currentFees.pending) : '—', destination: 'fees', color: 'blue', caption: currentFees?.charges.length ? 'School year ' + currentFees.year : 'No charges published' }
    ];
    const tasks = [
      ...pending.map(row => ({ symbol: 'book', name: row.title, caption: row.subject + ' · Due ' + shortDate(row.due), page: 'homework', date: row.due })),
      ...pendingConsent.map(row => ({ symbol: 'file', name: row.title, caption: 'Consent due ' + shortDate(row.date), page: 'consent', date: row.date }))
    ].sort((a, b) => a.date.localeCompare(b.date));

    return `<section class="portal-hero"><div class="portal-hero-copy"><span>${icon('calendar', 15)} ${e(dayLabel(d.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</span>
      <h1 tabindex="-1">Welcome, ${e(state.name)}</h1><p>Here’s what’s happening with ${e(c.name.split(' ')[0])} at school.</p>
      <button type="button" class="btn portal-hero-button" data-portal-page="assistant">${icon('sparkle', 17)} Ask Parent Assistant ${icon('open', 14)}</button></div>
      <div class="portal-hero-child">${profile()}${go('children', 'View student profile')}</div></section>
      ${alert ? `<div class="portal-emergency" role="status">${icon('bell', 20)}<div><strong>${e(alert.title)}</strong><p>${e(alert.detail)}</p></div>${go('communication', 'View notice')}</div>` : ''}
      <div class="portal-metrics">${metrics.map(metric).join('')}</div>
      <div class="portal-grid portal-dashboard-grid">
        ${section('Attendance overview', trend(d.attendance), go('attendance', 'View attendance'))}
        ${section('Pending tasks', list(tasks.slice(0, 4), row => item(row.symbol, row.name, row.caption, go(row.page, 'Open')), 'You have no pending submissions or consent forms.'))}
        ${section('Recent academic performance', assess(d.academics.marks.slice(0, 3)), go('academics', 'View academics'))}
        ${section('Upcoming examinations', list(upcomingExams.slice(0, 3), course, 'No upcoming examinations have been published.'), go('exams', 'Exam schedule'))}
        ${section('Upcoming school events', list(upcoming(d.events).slice(0, 3), course, 'No upcoming school events have been published.'))}
        ${section('Recent announcements', list(d.announcements.slice(0, 3), announcement, 'No school announcements have been published.'), go('communication', 'All announcements'))}
      </div>
      <div class="portal-grid portal-dashboard-grid">${section(childrenTitle, childCards(), go('children', 'View profiles'))}
        ${section('Important notifications', list(d.notifications.filter(row => !row.read).slice(0, 3), row => notification(row, false),
          'You’re all caught up.'), go('notifications', 'View notifications'))}</div>`;
  }

  function children() {
    const info = d.profile ?? {};
    return title(childrenTitle, 'Select a child to view their school records.') + childCards() +
      `<div class="portal-grid">${section('Student profile', profile() + `<dl class="portal-details"><div><dt>Class and section</dt><dd>${e(c.group)}</dd></div><div><dt>Student ID</dt><dd>${e(c.id)}</dd></div>
      ${info.birthDate ? `<div><dt>Date of birth</dt><dd>${e(dayLabel(info.birthDate))}</dd></div>` : ''}
      ${info.emergencyContact ? `<div><dt>Emergency contact</dt><dd>${e(info.emergencyContact)}</dd></div>` : ''}</dl>${info.detail ? `<p class="portal-wrap">${e(info.detail)}</p>` : ''}${!d.permissions.profile ? empty('Additional profile details require school authorization.') : ''}`)}
      ${section('Teacher information', list(d.teachers, name => item('people', name, 'Published class timetable'), 'No class teacher information is available.'), go('timetable', 'Timetable'))}
      ${section('Academic information', assess(d.academics.marks.slice(0, 3)), go('academics', 'View results'))}
      ${section('Attendance overview', trend(d.attendance), go('attendance', 'Attendance'))}</div>`;
  }

  function attendance() {
    const rows = d.attendance.filter(row => row.date.startsWith(month));
    const summary = counts(rows);
    const grouped = groupByDate(rows);
    const calendar = monthGrid(month, (day, number) => {
      const state = attendanceStatus(grouped.get(day));
      return `<div class="portal-day ${state.toLowerCase()}" aria-label="${e(shortDate(day) + ': ' + state)}" title="${e(shortDate(day) + ': ' + state)}"><span>${number}</span><small>${state === 'Unrecorded' ? '—' : e(state)}</small></div>`;
    }) + '<p class="portal-chart-caption">Dash = no record. Mixed = more than one status recorded that day.</p>';
    const chart = trend(rows);
    const summaryText = summary.total ? `Across ${summary.total} recorded periods, attendance was ${summary.percent}% with ${summary.Absent} absent and ${summary.Late} late.` :
      'There are no recorded periods for this month.';
    return title('Attendance', c.name + ' · Class ' + c.group, link('attendance', 'Download monthly report', month)) +
      `<div class="portal-filter"><label>Reporting month <input type="month" placeholder="YYYY-MM" pattern="[0-9]{4}-(0[1-9]|1[0-2])" id="portal-month" value="${e(month)}"></label>${tag('Overall attendance ' + (d.attendanceStats.percent === null ? 'unavailable' : d.attendanceStats.percent + '%'), 'good')}</div>
      <div class="portal-grid">${section('Monthly attendance calendar', calendar)}${section('Attendance trend', chart + `<p class="portal-insight">${e(summaryText)}</p><p class="portal-chart-caption">Across all records: ${e(d.attendanceSummary)}</p>`, go('assistant', 'Ask about attendance'))}</div>
      ${section('Attendance history', table(['Date', 'Period', 'Status'], [...rows].sort((a, b) => b.date.localeCompare(a.date) || a.period - b.period).map(row => [e(dayLabel(row.date)), e(row.period), status(row.status)]), 'No attendance rows for this month.'))}
      <div class="portal-grid">${section('Request student leave', form('leave', `<div class="fields">${dateInput('start', 'From')}${dateInput('end', 'Through')}</div>${area('Reason', 700)}`, 'Submit leave request'))}
      ${section('Leave request history', threads(history('leave'), 'No leave requests have been submitted.'))}</div>`;
  }

  function academics() {
    const subjects = d.academics.subjects;
    const recent = d.academics.marks.slice(0, 7).reverse().map(row => ({
      date: row.date, value: row.score, label: `${row.subject} · ${row.assessment} · ${row.score}% on ${dayLabel(row.date)}`
    }));
    return title('Academics', 'Recorded assessments, subject progress and report cards.', link('academic', 'Download report card')) +
      `<div class="portal-grid">${section('Subject performance', subjects.length ? `<div class="portal-progress-list">${subjects.map(row => `<div><div><strong>${e(row.subject)}</strong><span>${row.average}% average</span></div><meter min="0" max="100" value="${row.average}" aria-label="${e(row.subject)} average"></meter></div>`).join('')}</div>` : empty('No subject marks have been recorded.'))}
      ${section('Academic summary', `<p class="portal-insight">${e(d.academicSummary)}</p>`, go('assistant', 'Ask about progress'))}</div>
      ${section('Recent assessment scores', recent.length ? chart(recent, 'Most recent recorded assessment scores.', 'blue') : empty('No assessment scores are available.'))}
      ${section('Assessment comparison', table(['Subject', 'Latest', 'Previous', 'Change'], subjects.map(row => [
        e(row.subject), e(row.latest.score + '% · ' + row.latest.assessment), row.previous ? e(row.previous.score + '% · ' + row.previous.assessment) : 'Unavailable',
        row.change === null ? 'Unavailable' : e((row.change > 0 ? '+' : '') + row.change + ' pp')
      ]), 'No comparable assessments have been published.'))}
      ${section('Academic history', table(['Date', 'Subject', 'Assessment', 'Score'], d.academics.marks.map(row => [e(dayLabel(row.date)), e(row.subject), e(row.assessment), tag(row.score + '%', 'good')]), 'No internal assessments or exam marks have been published.'))}`;
  }

  function homework() {
    const subjects = [...new Set(d.assignments.map(row => row.subject))].sort();
    const subject = state.homeworkSubject || '';
    const rows = d.assignments.filter(row => !subject || row.subject === subject).sort((a, b) => a.due.localeCompare(b.due));
    return title('Homework & Assignments', 'Review instructions, materials, deadlines and teacher feedback.') +
      (subjects.length ? `<div class="portal-filter"><label>Subject <select id="portal-homework-subject">${opt('', 'All subjects', !subject)}${subjects.map(name => opt(name, name, name === subject)).join('')}</select></label></div>` : '') +
      (rows.length ? `<div class="portal-grid portal-homework-grid">` + rows.map(row => {
        const submission = row.submission;
        const late = submission && submissionDay(submission.at) > row.due;
        const label = submission?.grade !== undefined ? 'Graded' : submission ? (late ? 'Submitted late' : 'Submitted') : row.due < d.date ? 'Overdue' : 'Pending';
        return section(row.title, `<p class="portal-muted">${e(row.subject)} · Due ${e(dayLabel(row.due))}</p><p class="portal-wrap">${e(row.instructions)}</p>
        ${row.materials.length ? `<div class="portal-downloads">${row.materials.map(file => link('attachment', file.name, file.id)).join('')}</div>` : ''}
        ${submission ? `<div class="portal-reply"><strong>Submitted ${e(timestamp(submission.at))}</strong>${submission.text ? `<p class="portal-wrap">${e(submission.text)}</p>` : ''}
          ${submission.attachment ? link('attachment', submission.attachment.name, submission.attachment.id) : ''}
          ${submission.grade !== undefined ? `<p>Grade ${e(submission.grade)}%</p>` : ''}${submission.feedback ? `<p class="portal-wrap"><strong>Teacher feedback</strong> ${e(submission.feedback)}</p>` : ''}</div>` : ''}
        ${submission?.grade === undefined ? `<details class="portal-upload"><summary>${submission ? 'Replace submission' : 'Submit homework'}</summary>${form('submit', `${area('Submission notes', 1000, false)}<label>Attachment <small>PDF, TXT, PNG, JPEG or WebP · up to 5 MiB</small><input type="file" name="file" accept=".pdf,.txt,.png,.jpg,.jpeg,.webp"></label>`,
          submission ? 'Replace submission' : 'Submit assignment', `data-assignment="${e(row.id)}"`)}</details>` : ''}`, status(label));
      }).join('') + '</div>' : section('Assignments', empty(subject ? 'There are no assignments for this subject.' : 'No class assignments have been published.')));
  }

  function timetable() {
    const selected = scheduleDay || d.date;
    const schedule = weekMode ? d.schedule : d.schedule.filter(row => row.date === selected);
    return title('Timetable', 'See published periods and updates. Dates without a school-published schedule use the default class timetable.') +
      `<div class="portal-filter"><label>${weekMode ? 'Week containing' : 'Choose a day'} <input type="date" id="portal-schedule" value="${e(selected)}"></label>
      <div class="portal-segment" aria-label="Timetable view"><button type="button" data-portal-week="day" aria-pressed="${!weekMode}">Daily</button><button type="button" data-portal-week="week" aria-pressed="${weekMode}">Weekly</button></div></div>` +
      schedule.map(row => section(dayLabel(row.date, { weekday: 'long', day: 'numeric', month: 'long' }),
        table(['Time', 'Period', 'Teacher', 'Room'], row.periods.map(period => [e(period.time + (period.end ? ' – ' + period.end : '')),
          e(period.title) + (period.updated ? ' ' + tag('Updated') : '') + (period.kind === 'Break' ? ' ' + tag('Break') : ''), e(period.teacher || '—'), e(period.room || '—')]),
        'No periods have been published for this date.'))).join('');
  }

  function exams() {
    const results = d.academics.marks.filter(mark => d.exams.some(exam =>
      mark.date === exam.date && mark.subject.toLowerCase() === exam.subject.toLowerCase() && mark.assessment.toLowerCase() === exam.title.toLowerCase()));
    const dates = groupByDate(d.exams.filter(row => row.date.startsWith(examMonth)));
    const day = state.examDay;
    const calendar = monthGrid(examMonth, (date, number) => {
      const count = dates.get(date)?.length ?? 0;
      return count ? `<button type="button" class="portal-day portal-exam-day" data-portal-exam-day="${e(date)}" aria-pressed="${day === date}"
        aria-label="${e(dayLabel(date) + ' · ' + count + (count === 1 ? ' exam' : ' exams'))}"><span>${number}</span><small>${count} ${count === 1 ? 'exam' : 'exams'}</small></button>` :
        `<span class="portal-day"><span>${number}</span></span>`;
    });
    const selected = day ? (dates.get(day) ?? []) : [...dates.values()].flat();
    return title('Examinations', 'Published written and practical exams and matching results.') +
      `<div class="portal-filter"><label>Calendar month <input type="month" placeholder="YYYY-MM" pattern="[0-9]{4}-(0[1-9]|1[0-2])" id="portal-exam-month" value="${e(examMonth)}"></label>
      ${day ? '<button class="btn secondary" data-portal-exam-day="">Show entire month</button>' : ''}</div>` +
      `<div class="portal-grid">${section('Examination calendar', calendar)}${section(day ? dayLabel(day) : 'This month’s schedule', list(selected, course, 'No exams are published for this month.'))}</div>` +
      section('Upcoming examinations', list(upcoming(d.exams), course, 'No upcoming exams have been published.')) +
      section('Examination results', assess(results), go('academics', 'All recorded assessments'));
  }

  function fees() {
    const year = d.fees.annual.find(row => row.year === state.feeYear) ?? d.fees.annual.find(row => row.year === d.fees.year);
    const { charges, payments, total, paid, pending } = year ?? { charges: [], payments: [] };
    const choices = year ? `<div class="portal-filter"><label>School year <select id="portal-fee-year">${d.fees.annual.map(row => opt(row.year, row.year, row.year === year.year)).join('')}</select></label>
      ${d.integrations.checkout && pending ? `<button class="btn primary" data-portal-checkout="${e(year.year)}">Pay outstanding fees</button>` : ''}</div>` : '';
    return title('Fee Management', 'Review school charges, payment records and receipts.') +
      `<div class="portal-callout">${icon('wallet', 20)} <strong>${e(d.integrations.payments)}</strong></div>${choices}<div class="portal-mini-metrics">
      ${[['Annual fee charges', charges.length ? money(total) : '—'], ['Paid', payments.length ? money(paid) : '—'], ['Outstanding', charges.length ? money(pending) : '—']].map(([name, value]) => `<div><span>${name}</span><strong>${e(value)}</strong></div>`).join('')}</div>` +
      section('Fee breakdown', table(['Charge', 'Category', 'Due date', 'Amount'], charges.map(row => [e(row.title), e(row.category), e(dayLabel(row.date)), e(money(row.amount))]), 'No fee charges are available.')) +
      section('Payment history', table(['Date', 'Reference', 'Recorded amount', 'Receipt'], payments.map(row => [e(dayLabel(row.date)), e(row.reference), e(money(row.amount)), link('receipt', 'Download receipt', row.id)]), 'No payments have been recorded.'));
  }

  function transport() {
    const route = d.transport;
    const labels = [['Bus number', 'bus'], ['Route', 'route'], ['Pickup location', 'pickup'], ['Pickup time', 'pickupTime'],
      ['Drop location', 'drop'], ['Drop time', 'dropTime'], ['Driver', 'driver'], ['Transport contact', 'contact']];
    return title('Transport', 'Bus assignment, pickup and drop-off information.') +
      `<div class="portal-callout">${icon('bus', 20)} <strong>${e(d.integrations.gps)}</strong></div>` +
      section('Bus route', route ? `<dl class="portal-details">${labels.map(([name, key]) => `<div><dt>${name}</dt><dd>${e(route[key])}</dd></div>`).join('')}</dl>` : empty('No bus assignment has been published for this child.')) +
      section('Bus arrival and transport updates', list(d.notifications.filter(row => row.category === 'Transport'), row => notification(row, false), 'No transport updates have been published.'));
  }

  function health() {
    return title('Health & Well-being', 'School-shared health information and counselling requests.') +
      section('Health records and well-being updates', d.permissions.health ? list(d.health, row =>
        item('heart', row.title, row.category + ' · ' + dayLabel(row.date), '', row.detail), 'No health records have been shared.') : empty('Health records require explicit school authorization.')) +
      section('Emergency contact', d.profile?.emergencyContact ? `<p class="portal-wrap">${e(d.profile.emergencyContact)}</p>` : empty('No authorized emergency contact is available.')) +
      `<div class="portal-grid">${section('Request a counselling appointment', form('counselling', dateInput('date', 'Preferred date') + area('How can the school help?', 700), 'Request appointment'))}
      ${section('Appointment requests', threads(history('counselling'), 'No counselling appointments have been requested.'))}</div>`;
  }

  function communication() {
    const recipient = () => select('recipient', 'Send to', (d.teacherMessaging ? opt('teacher', 'Teacher · Rohan Shah') : '') + opt('coordinator', 'School coordinator'));
    return title('Communication', 'Contact the school and review responses.', d.unreadMessages ? tag(d.unreadMessages + ' unread updates', 'warm') : '') +
      `<div class="portal-grid">${section('New message', form('message', recipient() + input('title', 'Subject') + area('Message'), 'Send message'))}
      ${section('Request a meeting', form('meeting', recipient() + input('title', 'Subject') + dateInput('date', 'Preferred date') + area('Message'), 'Request meeting'))}</div>
      ${section('Message and meeting history', threads(d.history.filter(row => ['message', 'meeting'].includes(row.kind)), 'No conversations or meeting requests yet.'))}
      ${section('School announcements and emergency notices', list(d.announcements, announcement, 'No announcements have been published.'))}
      ${section('Student support updates', list(d.support, row => item('heart', 'School support update', 'Review date · ' + dayLabel(row.review), tag(row.status), row.draft), 'No student support updates are available.'))}`;
  }

  function notifications() {
    const unreadOnly = state.notificationView === 'unread';
    const rows = unreadOnly ? d.notifications.filter(row => !row.read) : d.notifications;
    return title('Notifications', 'Child-specific alerts, school notices and recent activity.',
      d.notifications.some(row => !row.read) ? '<button class="btn secondary" data-portal-read="">Mark all as read</button>' : '') +
      `<div class="portal-segment portal-notice-filter" aria-label="Show notifications">
        <button type="button" data-portal-notice-view="all" aria-pressed="${!unreadOnly}">All</button>
        <button type="button" data-portal-notice-view="unread" aria-pressed="${unreadOnly}">Unread</button></div>` +
      section('Notification history', list(rows, row => notification(row), unreadOnly ? 'You’re all caught up.' : 'No notifications match your preferences.')) +
      section('Notification preferences', preferences());
  }

  function assistant() {
    return title('AI Parent Assistant', 'Ask about ' + c.name + '’s school records.') +
      `<section class="portal-card portal-assistant">
        <header><div class="portal-assistant-avatar">${icon('sparkle', 22)}</div><div><h2>SchoolPulse Assistant</h2><p>${e(c.name)} · Class ${e(c.group)}</p></div></header>
        <div class="portal-assistant-body">
          ${chat.length ? `<div class="portal-chat" role="log" aria-label="Assistant conversation" tabindex="0">${chat.map(row => `<div class="portal-chat-row ${row.user ? 'mine' : ''}">
            ${row.user ? '' : `<span class="portal-assistant-avatar">${icon('sparkle', 17)}</span>`}
            <div class="portal-chat-bubble"><strong>${row.user ? 'You' : 'SchoolPulse'}</strong><p class="portal-wrap">${e(row.text)}</p>
            ${row.mode ? `<small>${e(row.mode)}</small>` : ''}${row.page ? go(row.page, 'Open ' + (menu.find(([key]) => key === row.page)?.[2] ?? 'page')) : ''}</div></div>`).join('')}
            ${asking ? '<p class="portal-chat-loading" role="status">Checking school records…</p>' : ''}</div>` :
            `<div class="portal-chat-welcome"><h3>What would you like to know?</h3><div class="portal-prompts">${prompts.map(([symbol, question]) =>
              `<button type="button" class="portal-prompt" data-portal-prompt="${e(question)}"><span>${icon(symbol, 17)}</span>${e(question)}${icon('open', 13)}</button>`).join('')}</div></div>`}
        </div>
        <form data-portal-form="assistant" class="portal-composer"><label class="sr-only" for="portal-question">Question</label><input id="portal-question" name="question" required maxlength="500" placeholder="Ask about attendance, grades, homework…"><button class="btn primary" ${asking ? 'disabled' : ''}>Send ${icon('send', 17)}</button></form>
      </section>`;
  }

  function feedback() {
    return title('Parent Feedback', 'Share feedback or suggestions with school operations.') +
      `<div class="portal-grid">${section('Share feedback', form('feedback', select('category', 'Category', ['School', 'Teacher', 'Facilities', 'Suggestion'].map(name => opt(name)).join('')) + area('Your feedback'), 'Submit feedback'))}
      ${section('Feedback history', threads(history('feedback'), 'No feedback has been submitted.'))}</div>`;
  }

  function consent() {
    return title('Digital Consent Forms', 'Review permissions for school trips, events and activities.') +
      (d.forms.length ? d.forms.map(row => {
        const decision = history('consent').find(record => record.data.form === row.id);
        return section(row.title, `<p class="portal-muted">${e(row.category)} · Respond by ${e(dayLabel(row.date))}</p><p class="portal-wrap">${e(row.detail)}</p>` +
          (!decision && row.date >= d.date ? `<form data-portal-form="consent" data-consent="${e(row.id)}"><div class="portal-row-actions"><button class="btn primary" name="decision" value="Approved">Approve</button><button class="btn secondary" name="decision" value="Declined">Decline</button></div></form>` : ''),
        status(decision?.status ?? (row.date < d.date ? 'Closed' : 'Awaiting response')));
      }).join('') : section('Available forms', empty('No forms have been published for this child.'))) +
      section('Consent history', list(history('consent'), row => item('file', row.data.title, `Recorded by ${state.name} · ${timestamp(row.at)}`, status(row.status)), 'No consent decisions have been recorded.'));
  }

  function settings() {
    return title('Settings', 'Manage your parent account session and notifications.') +
      section('Your account', `<p><strong>${e(state.name)}</strong></p><p class="portal-muted">Parent account · Arbor Valley School</p><button class="btn secondary" data-portal-page="logout">Sign out</button>`) +
      section('Notification preferences', preferences());
  }

  return ({ dashboard, children, attendance, academics, homework, timetable, exams, fees, transport, health, communication,
    notifications, assistant, feedback, consent, settings })[page]();
}
