export function familyPage(data, type, e, headline) {
  const title = headline('SCHOOL OPERATIONS', 'Family inbox', 'Review family requests and send responses through the parent portal.');
  if (!data) return title + '<section class="panel panel-pad" role="status">Loading the family inbox…</section>';
  const option = (value, name = value, selected = false) => `<option value="${e(value)}"${selected ? ' selected' : ''}>${e(name)}</option>`;
  const labels = { leave: 'Student leave', meeting: 'Meeting', counselling: 'Counselling', message: 'Message', feedback: 'Feedback', consent: 'Consent' };
  const format = value => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
  const inbox = data.requests.length ? data.requests.map(row => {
    const details = row.data;
    const reviewable = ['leave', 'meeting', 'counselling'].includes(row.kind) && row.status === 'Pending';
    return `<article class="panel panel-pad support-card"><div class="quick-actions"><h2>${e(labels[row.kind] ?? row.kind)} · ${e(row.studentName)}</h2><span class="pill">${e(row.status)}</span></div>
      <p>${e(row.parentName)} · ${e(format(row.at))}</p>
      ${details.title || details.category ? `<p><strong>${e(details.title ?? details.category)}</strong></p>` : ''}
      ${details.start ? `<p>${e(details.start)} through ${e(details.end)}</p>` : details.date ? `<p>${e(details.date)}</p>` : ''}
      ${details.text ? `<p class="portal-wrap">${e(details.text)}</p>` : ''}
      ${row.responses.map(response => `<blockquote><strong>${e(response.author)}</strong> · ${e(format(response.at))}<p class="portal-wrap">${e(response.text)}</p></blockquote>`).join('')}
      ${row.kind === 'consent' ? '' : `<form data-family-form="review"><input type="hidden" name="id" value="${e(row.id)}">
        ${reviewable ? '<label>Decision<select name="status"><option value="">Reply only</option><option>Approved</option><option>Declined</option></select></label>' : ''}
        <label>Response<textarea name="text" maxlength="2000" ${reviewable ? '' : 'required'}></textarea></label>
        <button class="btn primary">Save response</button></form>`}</article>`;
  }).join('') : '<section class="panel panel-pad">There are no family requests in your inbox.</section>';
  if (!data.catalog) return title + inbox;

  const fields = {
    birthDate: 'Date of birth', emergencyContact: 'Emergency contact', pickupTime: 'Pickup time', dropTime: 'Drop-off time',
    amount: 'Amount (INR)', schoolYear: 'School year (YYYY-YYYY)', end: 'End time', date: type === 'consent' ? 'Response deadline' : type === 'charge' ? 'Due date' : 'Date'
  };
  const field = (name, format, required) => {
    const label = e(fields[name] ?? name[0].toUpperCase() + name.slice(1));
    const attrs = `name="field-${e(name)}"${required ? ' required' : ''}`;
    if (Array.isArray(format)) return `<label>${label}<select ${attrs}>${!required ? option('', 'Optional') : ''}${format.map(item => option(item)).join('')}</select></label>`;
    if (format === 'long') return `<label>${label}<textarea ${attrs} maxlength="2000"></textarea></label>`;
    if (format === 'money') return `<label>${label}<input type="number" min="0.01" max="100000000" step="0.01" ${attrs} data-family-money="true"></label>`;
    if (format === 'school-year') return `<label>${label}<input type="text" ${attrs} pattern="[0-9]{4}-[0-9]{4}" maxlength="9"></label>`;
    const input = ['time', 'date'].includes(format) ? format : 'text';
    return `<label>${label}<input type="${input}" ${attrs} ${input === 'text' ? 'maxlength="120"' : ''}></label>`;
  };
  const schema = data.catalog[type];
  const scope = schema.scopes[0];
  const pupils = data.students.map(pupil => option(pupil.id, `${pupil.name} · Class ${pupil.group} · ${pupil.id}`)).join('');
  const published = data.publications.length ? data.publications.map(row => `<div class="submission"><strong>${e(data.catalog[row.kind]?.label)} · ${e(row.data.title ?? row.data.route ?? row.target)}</strong>
    <p>${e(row.scope)}${row.target ? ' · ' + e(row.target) : ''} · ${e(format(row.at))}</p>
    ${['payment', 'consent'].includes(row.kind) ? '' : `<form data-family-form="withdraw"><input type="hidden" name="id" value="${e(row.id)}"><button class="btn quiet">Withdraw publication</button></form>`}</div>`).join('') : '<p>No records have been published.</p>';

  return title + `<section class="panel panel-pad">
    <h2>Publish a parent portal record</h2>
    <form data-family-form="publish">
      <div class="fields"><label>Record type<select id="family-publish-kind" name="kind">${Object.entries(data.catalog).map(([key, value]) => option(key, value.label, key === type)).join('')}</select></label>
      <label>Audience<select id="family-publish-scope" name="scope">${schema.scopes.map(name => option(name)).join('')}</select></label></div>
      <label data-family-scope="class" ${scope === 'class' ? '' : 'hidden'}>Class<select name="target" ${scope === 'class' ? '' : 'disabled'}>${data.groups.map(name => option(name)).join('')}</select></label>
      <label data-family-scope="student" ${scope === 'student' ? '' : 'hidden'}>Student<select name="target" ${scope === 'student' ? '' : 'disabled'}>${pupils}</select></label>
      <div class="fields">${Object.entries(schema.required).map(([name, format]) => field(name, format, true)).join('')}${Object.entries(schema.optional).map(([name, format]) => field(name, format, false)).join('')}</div>
      <button class="btn primary">Publish record</button>
    </form></section>
    <section class="panel panel-pad support-card"><h2>Parent access</h2><form data-family-form="link">
      <div class="fields"><label>Parent account<select name="account">${data.accounts.map(account => option(account.id, account.name + (account.active ? '' : ' (inactive)'))).join('')}</select></label>
      <label>Student<select name="student">${pupils}</select></label></div>
      <div class="family-access"><label><input type="checkbox" name="profile"> Permit restricted profile details</label>
      <label><input type="checkbox" name="health"> Permit health and well-being records</label></div>
      <div class="quick-actions"><button class="btn primary" name="decision" value="grant">Save link and permissions</button><button class="btn secondary" name="decision" value="remove">Remove link</button></div>
    </form>
    <details><summary>Current child links</summary>${data.accounts.map(account => `<p><strong>${e(account.name)}</strong> · ${e(account.links.map(link => {
      const pupil = data.students.find(row => row.id === link.student);
      return (pupil?.name ?? link.student) + (link.health ? ' (health authorized)' : '') + (link.profile ? ' (profile authorized)' : '');
    }).join(', ') || 'No linked children')}</p>`).join('')}</details></section>
    <details class="panel panel-pad support-card"><summary>Published records</summary>${published}</details>${inbox}`;
}
