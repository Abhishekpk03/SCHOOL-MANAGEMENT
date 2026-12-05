// ClassWeave Principal & HOD Institutional Workspace
import { reviewDialog } from '/review-dialog.js';

const instApi = async (path, body) => {
  const res = await fetch('/staff/api/inst/' + path, body ? {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Institutional request failed.');
  return data;
};

const coordApi = async (path, body) => {
  const res = await fetch('/staff/api/coord/' + path, body ? {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Coordination request failed.');
  return data;
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

export async function mountInstitutionalWorkspace(root, { initialMode, onSwitchToTeacher, onOpenStaffChat, onOpenHub, onOpenOperations, onOpenHome, onSignOut } = {}) {
  let ctx = await instApi('context');
  let mode = (initialMode === 'hod' && ctx.hodDepartments?.length) ? 'hod' : (ctx.baseRole === 'principal' ? 'principal' : (ctx.hodDepartments?.length ? 'hod' : 'principal'));
  let section = mode === 'principal' ? 'overview' : 'dept-overview';
  let statusMessage = '';

  const principalSections = [
    ['overview', 'Overview'],
    ['approvals', 'Approvals & Decisions'],
    ['departments', 'Departments & Delegation'],
    ['performance', 'People & Performance'],
    ['operations', 'School Operations'],
    ['finance', 'Finance & Records'],
    ['communication', 'Communication'],
    ['settings', 'Institution Settings']
  ];

  const hodSections = [
    ['dept-overview', 'Department Overview'],
    ['dept-teachers', 'My Department Teachers'],
    ['dept-progress', 'Academic Progress'],
    ['dept-schedule', 'Department Schedule'],
    ['dept-workload', 'Workload & Coordination'],
    ['approvals', 'Department requests'],
    ['dept-delegations', 'Delegated work'],
    ['dept-communication', 'Department Communication'],
    ['dept-reports', 'Department Reports']
  ];

  const render = async () => {
    const navItems = mode === 'principal' ? principalSections : hodSections;
    let mainHtml = '<div class="cw-card"><p>Loading institutional view…</p></div>';

    try {
      if (section === 'overview' || section === 'dept-overview') {
        const [approvals, delegations] = await Promise.all([
          instApi('approvals').catch(() => ({ requests: [], leaves: [], proposals: [] })),
          instApi('delegations').catch(() => ({ delegations: [] }))
        ]);
        const pendingReq = (approvals.requests || []).filter(r => ['pending', 'under_review', 'hod_recommended'].includes(r.status));
        const pendingLeaves = (approvals.leaves || []).filter(l => String(l.status).startsWith('awaiting'));
        const activeDelegations = (delegations.delegations || []).filter(d => !['completed', 'closed'].includes(d.status));
        const completedDelegations = (delegations.delegations || []).filter(d => d.status === 'completed' || d.status === 'closed');

        mainHtml = `
          <div class="cw-grid">
            <section class="cw-card">
              <h2>Requires Your Decision</h2>
              <div class="cw-list">
                ${pendingLeaves.map(l => `<div class="cw-item"><div><strong>Leave: ${esc(l.teacher_name || l.teacher)}</strong><div>${esc(l.start || 'Dates pending')} – ${esc(l.end || '')}</div></div><span class="cw-badge warn">${esc(l.status)}</span></div>`).join('')}
                ${pendingReq.map(r => `<div class="cw-item"><div><strong>${esc(r.title)}</strong><div>${esc(r.department_name || 'School-wide')} · ${esc(r.requester_name)}</div></div><span class="cw-badge lavender">${esc(r.priority)}</span></div>`).join('')}
                <button type="button" class="cw-btn secondary" data-cw-sec="approvals">Review requests</button>
                ${!pendingLeaves.length && !pendingReq.length ? '<p>No pending decisions right now.</p>' : ''}
              </div>
            </section>
            <section class="cw-card">
              <h2>Being Handled by Departments</h2>
              <div class="cw-list">
                ${activeDelegations.map(d => `<div class="cw-item"><div><strong>${esc(d.title)}</strong><div>${esc(d.department_name || 'General')} · Assigned to ${esc(d.assignee_name)}</div></div><span class="cw-badge">${esc(d.status)}</span></div>`).join('')}
                ${!activeDelegations.length ? '<p>No active departmental delegations.</p>' : ''}
              </div>
            </section>
            <section class="cw-card">
              <h2>Resolved &amp; Indicators</h2>
              <div class="cw-list">
                <div class="cw-item"><div><strong>Completed Delegations</strong><div>Verified outcomes</div></div><span class="cw-badge">${completedDelegations.length}</span></div>
                <div class="cw-item"><div><strong>Active Departments</strong><div>Configured hierarchy</div></div><span class="cw-badge">${ctx.departments.filter(d => !d.archived).length}</span></div>
              </div>
            </section>
          </div>`;
      } else if (section === 'approvals') {
        const data = await instApi('approvals');
        mainHtml = `
          <section class="cw-card">
            <h2>${mode === 'principal' ? 'Approval inbox' : 'Department requests'}</h2>
            ${mode === 'principal' && onOpenOperations ? `<div class="cw-actions">
              <button class="cw-btn secondary" data-cw-ops="leave">Teacher leave</button>
              <button class="cw-btn secondary" data-cw-ops="offers">Substitutions</button>
            </div>` : ''}
            <div class="cw-list">
              ${(data.requests || []).map(r => `
                <article class="cw-item">
                  <div>
                    <strong>${esc(r.title)}</strong> <span class="cw-badge lavender">${esc(r.kind)}</span>
                    <div>${esc(r.description)}</div>
                    <small>By ${esc(r.requester_name)} · ${esc(r.department_name || 'Institution')} · Status: ${esc(r.status)}</small>
                  </div>
                  <div class="cw-actions-row cw-actions-tight">
                    ${['pending','under_review','hod_recommended','clarification_requested'].includes(r.status) ? (mode === 'principal' ? `<button class="cw-btn" data-inst-approve="${esc(r.id)}">Approve</button>
                    <button class="cw-btn secondary" data-inst-clarify="${esc(r.id)}">Clarify</button>
                    <button class="cw-btn warn" data-inst-reject="${esc(r.id)}">Reject</button>` : (r.status !== 'hod_recommended' ? `<button class="cw-btn" data-inst-recommend="${esc(r.id)}">Recommend for approval</button>` : '')) : ''}
                  </div>
                </article>`).join('') || '<p>No institutional requests in inbox.</p>'}
            </div>
          </section>`;
      } else if (section === 'departments' || section === 'dept-delegations') {
        const delData = await instApi('delegations');
        mainHtml = `
          <div class="cw-grid">
            ${mode === 'principal' ? `
            <section class="cw-card">
              <h2>Departments &amp; HOD Appointments</h2>
              <form class="cw-form" data-inst-form="create-dept">
                <label>New department name<input name="name" required placeholder="e.g. Mathematics"></label>
                <label>Code<input name="code" placeholder="MATH"></label>
                <button class="cw-btn" type="submit">Create department</button>
              </form>
              <hr class="cw-divider">
              <form class="cw-form" data-inst-form="appoint-hod">
                <label>Department<select name="departmentId">${ctx.departments.filter(d => !d.archived).map(d => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select></label>
                <label>Appoint staff member<select name="memberId">${ctx.staffMembers.map(m => `<option value="${esc(m.id)}">${esc(m.name)} (${esc(m.role)})</option>`).join('')}</select></label>
                <label>Role type<select name="roleType"><option value="hod">Head of Department</option><option value="deputy_hod">Deputy HOD</option><option value="acting_hod">Acting HOD</option></select></label>
                <button class="cw-btn" type="submit">Appoint Head</button>
              </form>
            </section>` : ''}
            <section class="cw-card">
              <h2>${mode === 'principal' ? 'Principal-to-HOD Delegation' : 'Department Delegations'}</h2>
              <form class="cw-form" data-inst-form="create-delegation">
                <label>Title<input name="title" required placeholder="e.g. Review delayed assignment evaluations"></label>
                <label>Instructions<textarea name="instructions" required rows="2"></textarea></label>
                <label>Department<select name="departmentId" required>${mode === 'principal' ? ctx.departments.filter(d => !d.archived).map(d => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('') : ctx.hodDepartments.map(d => `<option value="${esc(d.department_id)}">${esc(d.department_name)}</option>`).join('')}</select></label>
                <label>Assign to<select name="assigneeMember">${ctx.staffMembers.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></label>
                <label>Deadline<input type="date" name="deadline"></label>
                <button class="cw-btn" type="submit">Assign responsibility</button>
              </form>
              <div class="cw-list cw-list-mt">
                ${(delData.delegations || []).map(d => `
                  <div class="cw-item">
                    <div>
                      <strong>${esc(d.title)}</strong> <span class="cw-badge">${esc(d.status)}</span>
                      <div>${esc(d.instructions)}</div>
                      <small>Assignee: ${esc(d.assignee_name)} · Due: ${esc(d.deadline || 'Flexible')}</small>
                    </div>
                    <div class="cw-actions-row cw-actions-tight">
                      <button class="cw-btn secondary" data-del-action="acknowledge" data-del-id="${esc(d.id)}">Acknowledge</button>
                      <button class="cw-btn" data-del-action="complete" data-del-id="${esc(d.id)}">Complete</button>
                      <button class="cw-btn warn" data-del-action="escalate" data-del-id="${esc(d.id)}">Escalate</button>
                    </div>
                  </div>`).join('')}
              </div>
            </section>
          </div>`;
      } else if (section === 'performance' || section === 'dept-teachers' || section === 'dept-reports') {
        const perf = await instApi('performance');
        mainHtml = `
          <section class="cw-card">
            <h2>Evidence-Based Teacher Performance &amp; Workload</h2>
            <p class="cw-muted-note">Calculated directly from stored attendance, leave, assignment, evaluation, and substitution records.</p>
            <div class="cw-list">
              ${(perf.teachers || []).map(t => {
                const evalPct = t.submissionsReceived > 0 ? Math.round((t.submissionsEvaluated / t.submissionsReceived) * 100) : 0;
                return `
                  <div class="cw-item cw-item-block">
                    <div class="cw-item-head">
                      <strong>${esc(t.name)} · ${esc(t.department)}</strong>
                      <span class="cw-badge">${esc(t.dataCompleteness === 'no_records_yet' ? 'No records yet' : 'Active records')}</span>
                    </div>
                    <div class="cw-item-meta">
                      Approved Leave: ${t.approvedLeaveCount} · Assignments: ${t.assignmentsPublished} · Evaluated: ${t.submissionsEvaluated}/${t.submissionsReceived} · Substitutions Covered: ${t.substitutionsCovered}
                    </div>
                    <progress class="cw-progress" value="${evalPct}" max="100" title="Evaluation completion: ${evalPct}%"></progress>
                  </div>`;
              }).join('') || '<p>No teacher records available in this scope.</p>'}
            </div>
          </section>`;
      } else if (section === 'operations' || section === 'dept-schedule') {
        const [ops, wfData] = await Promise.all([
          instApi('operations'),
          mode === 'principal' ? coordApi('workflows') : { workflows: [] }
        ]);
        mainHtml = `
          <div class="cw-grid">
            <section class="cw-card">
              <h2>Meetings &amp; Institutional Events</h2>
              <form class="cw-form" data-inst-form="create-event">
                <label>Event title<input name="title" required placeholder="e.g. Department Academic Review"></label>
                <label>Date<input type="date" name="date" required></label>
                ${mode === 'hod' ? `<label>Department<select name="departmentId" required>${ctx.hodDepartments.map(d => `<option value="${esc(d.department_id)}">${esc(d.department_name)}</option>`).join('')}</select></label>` : ''}
                <button class="cw-btn" type="submit">Schedule event</button>
              </form>
              <div class="cw-list cw-list-mt">
                ${(ops.events || []).map(ev => `<div class="cw-item"><div><strong>${esc(ev.title)}</strong><div>${esc(ev.date)} · ${esc(ev.start_time)}–${esc(ev.end_time)}</div></div><span class="cw-badge">${esc(ev.status)}</span></div>`).join('') || '<p>No scheduled events.</p>'}
              </div>
            </section>
            ${mode === 'principal' ? `<section class="cw-card">
              <h2>Impact Analysis &amp; Constraint Solver</h2>
              <form class="cw-form" data-coord-form="impact-check">
                <label>Teacher ID<input name="teacherId" required placeholder="e.g. T01"></label>
                <label>Date<input type="date" name="date" required></label>
                <button class="cw-btn" type="submit">Analyze Downstream Impact</button>
              </form>
              <div id="cw-impact-out" class="cw-coord-out"></div>
            </section>
            <section class="cw-card">
              <h2>Cross-Teacher Deadline &amp; Commitment Check</h2>
              <form class="cw-form" data-coord-form="commitment-check">
                <label>Class<input name="className" required placeholder="8A"></label>
                <label>Section<input name="section" placeholder="A"></label>
                <label>Proposed date<input type="date" name="date" required></label>
                <button class="cw-btn secondary" type="submit">Check Student Commitments</button>
              </form>
              <div id="cw-commit-out" class="cw-coord-out"></div>
            </section>
            <section class="cw-card">
              <h2>Coordination runs</h2>
              ${mode === 'principal' && onOpenOperations ? '<button class="cw-btn secondary" data-cw-ops="workflows">Open workflow activity</button>' : ''}
              <div class="cw-list">
                ${(wfData.workflows || []).map(w => `<div class="cw-item"><div><strong>${esc(w.kind)}</strong><div>Plan v${w.plan_version} · Verification: ${esc(w.verification_status)}</div></div><span class="cw-badge lavender">${esc(w.state)}</span></div>`).join('') || '<p>No active coordination workflows.</p>'}
              </div>
            </section>` : ''}
          </div>`;
      } else if (section === 'settings') {
        const pol = await instApi('policies');
        mainHtml = `
          <section class="cw-card">
            <h2>Institutional Policies &amp; Agent Authority</h2>
            <div class="cw-list">
              ${(pol.policies || []).map(p => `
                <div class="cw-item">
                  <div>
                    <strong>${esc(p.name)}</strong> <span class="cw-badge lavender">${esc(p.category)}</span>
                    <div>Version ${p.version} · Effective ${esc(p.effective_date)}</div>
                  </div>
                  <select data-policy-mode="${esc(p.id)}">
                    ${['auto', 'teacher_confirm', 'hod_approval', 'principal_approval', 'prohibited'].map(m => `<option value="${m}" ${p.execution_mode === m ? 'selected' : ''}>${m}</option>`).join('')}
                  </select>
                </div>`).join('')}
            </div>
          </section>`;
      } else {
        mainHtml = `
          <section class="cw-card">
            <h2>${esc(navItems.find(([k]) => k === section)?.[1] || 'Workspace')}</h2>
            <p>Use the contextual controls to coordinate with staff, review Universal Data Hub records, or manage departmental workflows.</p>
            <div class="cw-actions-row cw-actions-mt">
              ${onOpenStaffChat ? '<button class="cw-btn" data-cw-open-chat>Open Staff Communication</button>' : ''}
              ${onOpenHub ? '<button class="cw-btn secondary" data-cw-open-hub>Open Universal Data Hub</button>' : ''}
            </div>
          </section>`;
      }
    } catch (err) {
      mainHtml = `<div class="cw-card"><p class="cw-warn-text">${esc(err.message)}</p></div>`;
    }

    root.innerHTML = `
      <div class="cw-shell">
        <header class="cw-header">
          <div class="cw-brand">
            <h1>ClassWeave</h1>
            <span class="cw-role">${mode === 'principal' ? 'Principal workspace' : 'Department workspace'} · ${esc(ctx.name)}</span>
          </div>
          <div class="cw-actions-row">
            ${onOpenHome ? '<button class="cw-btn secondary" data-cw-home>School home</button>' : ''}
            ${mode === 'principal' && onOpenOperations ? '<button class="cw-btn secondary" data-cw-ops="workflows">Workflow activity</button>' : ''}
            ${ctx.hodDepartments?.length && onSwitchToTeacher ? '<button class="cw-btn secondary" data-cw-switch-teacher>Switch to Teacher Workspace</button>' : ''}
            ${ctx.baseRole === 'principal' && ctx.hodDepartments?.length ? `<button class="cw-btn secondary" data-cw-toggle-mode>${mode === 'principal' ? 'HOD View' : 'Principal View'}</button>` : ''}
            ${onSignOut ? '<button class="cw-btn quiet" data-cw-signout>Sign out</button>' : ''}
          </div>
        </header>
        <nav class="cw-nav" aria-label="Institutional navigation">
          ${navItems.map(([k, label]) => `<button type="button" data-cw-sec="${k}" ${section === k ? 'aria-current="page"' : ''}>${esc(label)}</button>`).join('')}
        </nav>
        ${statusMessage ? `<div class="cw-status-wrap"><div class="cw-badge">${esc(statusMessage)}</div></div>` : ''}
        <main class="cw-main">${mainHtml}</main>
      </div>`;
  };

  root.addEventListener('click', async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    try {
    if (t.dataset.cwSec) { section = t.dataset.cwSec; statusMessage = ''; await render(); }
    if ('cwHome' in t.dataset && onOpenHome) onOpenHome();
    if (t.dataset.cwOps && onOpenOperations) onOpenOperations(t.dataset.cwOps);
    if ('cwSwitchTeacher' in t.dataset && onSwitchToTeacher) onSwitchToTeacher();
    if ('cwOpenChat' in t.dataset && onOpenStaffChat) onOpenStaffChat();
    if ('cwOpenHub' in t.dataset && onOpenHub) onOpenHub();
    if ('cwSignout' in t.dataset && onSignOut) { await onSignOut(); return; }
    if ('cwToggleMode' in t.dataset) {
      mode = mode === 'principal' ? 'hod' : 'principal';
      section = mode === 'principal' ? 'overview' : 'dept-overview';
      await render();
    }
    if (t.dataset.instRecommend) {
      const choice = await reviewDialog({ title: 'Forward HOD Recommendation', badge: 'Workflow Review', details: ['Send your department recommendation to the Principal for final approval.'], confirm: 'Send recommendation' });
      if (choice !== 'accept') return;
      await instApi('approvals', { action: 'hod_recommend', requestId: t.dataset.instRecommend }); statusMessage = 'Recommendation sent to the principal.'; await render();
    }
    if (t.dataset.instApprove) {
      const choice = await reviewDialog({ title: 'Approve Institutional Request', badge: 'Authorization Required', details: ['Confirming this approval updates the official school record and notifies the requester.'], confirm: 'Approve request' });
      if (choice !== 'accept') return;
      await instApi('approvals', { action: 'approve', requestId: t.dataset.instApprove }); statusMessage = 'Request approved.'; await render();
    }
    if (t.dataset.instClarify) { await instApi('approvals', { action: 'clarify', requestId: t.dataset.instClarify }); statusMessage = 'Clarification requested.'; await render(); }
    if (t.dataset.instReject) {
      const choice = await reviewDialog({ title: 'Reject Institutional Request', badge: 'Authorization Required', details: ['Are you sure you want to reject this request? The requester will be notified.'], confirm: 'Confirm rejection' });
      if (choice !== 'accept') return;
      await instApi('approvals', { action: 'reject', requestId: t.dataset.instReject }); statusMessage = 'Request rejected.'; await render();
    }
    if (t.dataset.delAction && t.dataset.delId) {
      await instApi('delegations', { action: t.dataset.delAction, delegationId: t.dataset.delId });
      statusMessage = 'Delegation updated.';
      await render();
    }
    } catch (error) {
      statusMessage = error.message;
      await render();
    }
  });

  root.addEventListener('change', async (ev) => {
    const sel = ev.target.closest('select[data-policy-mode]');
    if (!sel) return;
    await instApi('policies', { policyId: sel.dataset.policyMode, executionMode: sel.value });
    statusMessage = 'Policy updated.';
    await render();
  });

  root.addEventListener('submit', async (ev) => {
    try {
    const cForm = ev.target.closest('form[data-coord-form]');
    if (cForm) {
      ev.preventDefault();
      const fd = new FormData(cForm);
      if (cForm.dataset.coordForm === 'impact-check') {
        const out = root.querySelector('#cw-impact-out');
        const rep = await coordApi(`impact?type=teacher&id=${encodeURIComponent(fd.get('teacherId'))}&date=${encodeURIComponent(fd.get('date'))}`);
        if (out) out.innerHTML = `<strong>Direct impacts:</strong> ${rep.directImpacts.length} · <strong>Affected students:</strong> ${rep.affectedStudentsCount}<br>${rep.verifiedConstraints.map(esc).join('<br>') || 'No direct conflicts.'}`;
        await reviewDialog({
          title: 'Coordination Agent · Impact Analysis',
          badge: 'AI Agent Result',
          details: [`Direct impacts: ${rep.directImpacts.length} · Affected students: ${rep.affectedStudentsCount}`],
          items: rep.verifiedConstraints.length ? rep.verifiedConstraints : ['No direct scheduling conflicts detected.']
        });
      } else if (cForm.dataset.coordForm === 'commitment-check') {
        const out = root.querySelector('#cw-commit-out');
        const rep = await coordApi(`commitments?class=${encodeURIComponent(fd.get('className'))}&section=${encodeURIComponent(fd.get('section') || '')}&date=${encodeURIComponent(fd.get('date'))}`);
        if (out) out.innerHTML = `<strong>Congestion:</strong> ${esc(rep.congestionLevel)}<br>Recommended alternatives: ${rep.recommendedAlternatives.map(a => `${esc(a.date)} (${a.existingCount})`).join(', ')}`;
        await reviewDialog({
          title: 'Coordination Agent · Workload Check',
          badge: 'AI Agent Result',
          details: [`Congestion level: ${rep.congestionLevel}`],
          items: rep.recommendedAlternatives.map(a => `${a.date} (${a.existingCount} scheduled activities)`)
        });
      }
      return;
    }
    const form = ev.target.closest('form[data-inst-form]');
    if (!form) return;
    ev.preventDefault();
    const fd = new FormData(form);
    const kind = form.dataset.instForm;
    if (kind === 'create-dept') {
      await instApi('departments', { action: 'create', name: fd.get('name'), code: fd.get('code') });
      ctx = await instApi('context');
      statusMessage = 'Department created.';
    } else if (kind === 'appoint-hod') {
      await instApi('departments', { action: 'appoint_head', departmentId: fd.get('departmentId'), memberId: fd.get('memberId'), roleType: fd.get('roleType') });
      ctx = await instApi('context');
      statusMessage = 'Department head appointed.';
    } else if (kind === 'create-delegation') {
      await instApi('delegations', { action: 'create', title: fd.get('title'), instructions: fd.get('instructions'), assigneeMember: fd.get('assigneeMember'), departmentId: fd.get('departmentId'), deadline: fd.get('deadline') });
      statusMessage = 'Responsibility delegated.';
    } else if (kind === 'create-event') {
      await instApi('operations', { kind: 'event', title: fd.get('title'), date: fd.get('date'), departmentId: fd.get('departmentId') });
      statusMessage = 'Event scheduled.';
    }
    await render();
    } catch (error) {
      statusMessage = error.message;
      await render();
    }
  });

  await render();
}
