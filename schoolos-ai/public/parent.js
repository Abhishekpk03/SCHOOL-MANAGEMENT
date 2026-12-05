import { initials, menu, parentPages } from './parent-ui.js';

export async function encodeAttachment(file) {
  if (!file?.size) return undefined;
  if (file.size > 5 * 1024 * 1024) throw Error('Choose a file up to 5 MiB.');
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result).split(',')[1]), { once: true });
    reader.addEventListener('error', () => reject(Error('This attachment could not be read.')), { once: true });
    reader.readAsDataURL(file);
  });
  return { name: file.name, data };
}

export function createParentPortal({ api, esc: e, icon, toast, onSignOut, onExpired }) {
  const side = document.querySelector('#sidebar');
  const top = document.querySelector('#top');
  const main = document.querySelector('#main');
  let state;

  const endpoint = (s, tail = '') => 'parent/child/' + encodeURIComponent(s.child) + tail;
  const unread = s => s.data?.notifications.filter(row => !row.read).length ?? 0;
  const failure = error => error.status === 401 ? onExpired() : toast(error.message);

  const navGroups = [menu.slice(0, 7), menu.slice(7, 12), menu.slice(12)];
  const shell = document.querySelector('.shell');

  function frame() {
    const s = state;
    const count = unread(s);
    const page = menu.find(([id]) => id === s.page)?.[2] ?? 'Dashboard';
    const position = side.querySelector('#portal-nav')?.scrollTop ?? 0;
    document.body.classList.toggle('portal-collapsed', s.collapsed);
    side.innerHTML = `<a href="#dashboard" class="portal-brand" data-portal-page="dashboard" aria-label="ClassWeave Parent Dashboard"><span>${icon('school', 22)}</span><div>ClassWeave<small>Parent workspace</small></div></a>
      <button class="portal-menu-toggle" type="button" data-portal-menu aria-controls="portal-nav" aria-expanded="${s.menuOpen}" aria-label="Toggle parent navigation">${icon('menu', 23)}</button>
      <div class="portal-school"><span>A</span><div><strong>Arbor Valley School</strong><small>Bengaluru campus</small></div></div>
      <nav id="portal-nav" class="${s.menuOpen ? 'open' : ''}" aria-label="Parent portal">${navGroups.map(group => `<div class="portal-nav-group">${group.map(([id, symbol, title]) =>
        `<button type="button" data-portal-page="${id}" title="${e(title)}" aria-label="${e(title)}" ${s.page === id ? 'aria-current="page"' : ''}>${icon(symbol, 18)}<span>${e(title)}</span>${id === 'notifications' && count ? `<small>${count}</small>` : ''}</button>`).join('')}</div>`).join('')}</nav>
      <button class="portal-collapse-toggle" type="button" data-portal-collapse aria-controls="portal-nav" aria-expanded="${!s.collapsed}" title="${s.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}" aria-label="${s.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}">${icon('panel', 20)}<span>Collapse sidebar</span></button>`;
    side.querySelector('#portal-nav').scrollTop = position;
    top.innerHTML = `<a class="portal-skip" href="#main">Skip to content</a><div class="portal-breadcrumb"><span>Parent Portal</span>${icon('open', 13)}<strong>${e(page)}</strong></div>
      <div class="portal-top-actions">
        ${s.children.length ? `<label class="portal-child-select"><span class="sr-only">Selected child</span>${icon('people', 17)}<select id="portal-child">${s.children.map(row => `<option value="${e(row.key)}" ${s.child === row.key ? 'selected' : ''}>${e(row.name)}</option>`).join('')}</select></label>` : ''}
        <button type="button" class="portal-bell" data-portal-page="notifications" aria-label="${count ? count + ' unread notifications' : 'Notifications'}">${icon('bell', 20)}${count ? '<i></i>' : ''}</button>
        <div class="portal-profile-menu">
          <button type="button" class="portal-account" data-portal-profile aria-expanded="${s.profileOpen}" aria-controls="portal-account-actions" aria-label="Account menu for ${e(s.name)}"><span>${e(initials(s.name))}</span><span>${e(s.name)}<small>Parent</small></span>${icon('down', 14)}</button>
          <div id="portal-account-actions" class="portal-account-actions" ${s.profileOpen ? '' : 'hidden'}>
            <button type="button" data-portal-page="settings">${icon('gear', 17)} Account settings</button>
            <a class="portal-workspaces" href="/">All workspaces</a>
            <button type="button" data-portal-page="logout">${icon('logout', 17)} Logout</button>
          </div>
        </div>
        <button type="button" class="portal-logout" data-portal-page="logout" title="Logout" aria-label="Logout">${icon('logout', 19)}</button>
      </div>`;
  }

  function profileMenu(open) {
    state.profileOpen = open;
    top.querySelector('[data-portal-profile]').setAttribute('aria-expanded', String(open));
    top.querySelector('#portal-account-actions').hidden = !open;
  }

  function render({ focus = false } = {}) {
    if (!state) return;
    frame();
    const s = state;
    main.setAttribute('aria-busy', String(s.loading || s.saving));
    if (s.loading && !s.data) main.innerHTML = '<section class="portal-card portal-state" role="status"><div class="portal-spinner"></div><p>Loading school records…</p></section>';
    else if (s.error && !s.data) main.innerHTML = `<section class="portal-card portal-state"><h1 tabindex="-1">School records unavailable</h1><p role="alert">${e(s.error)}</p><button type="button" class="btn primary" data-portal-retry>Try again</button></section>`;
    else if (!s.data) main.innerHTML = `<section class="portal-card portal-state"><h1 tabindex="-1">${s.page === 'settings' ? 'Settings' : 'No children linked'}</h1>
      <p>${s.page === 'settings' ? e(s.name) + ' · Parent account' : 'Contact the school to confirm which student records are linked to your account.'}</p><button type="button" class="btn secondary" data-portal-page="logout">Sign out</button></section>`;
    else main.innerHTML = parentPages(s, { esc: e, icon });
    const log = main.querySelector('.portal-chat');
    if (log) log.scrollTop = log.scrollHeight;
    if (focus) main.querySelector('h1')?.focus({ preventScroll: true });
  }

  async function load(s, focus = false) {
    const sequence = ++s.sequence;
    s.loading = true;
    s.error = '';
    render();
    try {
      if (!s.child || s.page === 'dashboard' || s.page === 'children') {
        const result = await api('parent/children');
        if (state !== s || sequence !== s.sequence) return;
        s.children = result.children;
        if (!s.children.some(row => row.key === s.child)) resetChild(s, s.children[0]?.key ?? '');
      }
      if (s.child) {
        const tail = s.scheduleDay ? '?date=' + encodeURIComponent(s.scheduleDay) : '';
        const data = await api(endpoint(s, tail));
        if (state !== s || sequence !== s.sequence) return;
        s.data = data;
        s.month ||= data.date.slice(0, 7);
      }
    } catch (error) {
      if (state !== s || sequence !== s.sequence) return;
      if (error.status === 404 && s.child) return refreshLinks(s, focus);
      s.error = error.message;
      if (error.status === 401) onExpired();
      else if (s.data) toast(error.message);
    } finally {
      if (state === s && sequence === s.sequence) { s.loading = false; render({ focus }); }
    }
  }

  function resetChild(s, key) {
    Object.assign(s, { child: key, data: null, chat: [], asking: false, month: '', examMonth: '', examDay: '',
      feeYear: '', scheduleDay: '', homeworkSubject: '', notificationView: 'all' });
  }

  function refreshLinks(s, focus = false) {
    resetChild(s, '');
    s.children = [];
    return load(s, focus);
  }

  function chooseChild(key) {
    const s = state;
    if (s.child === key || !s.children.some(row => row.key === key) || s.saving) return;
    resetChild(s, key);
    void load(s, true);
  }

  async function ask(question) {
    const s = state;
    if (!s?.data || s.asking || !question.trim()) return;
    const child = s.child;
    const thread = s.chat;
    s.asking = true;
    s.chat.push({ text: question, user: true });
    render();
    try {
      const answer = await api(endpoint(s, '/assistant'), { question });
      if (state === s && s.child === child && s.chat === thread) s.chat.push(answer);
    } catch (error) {
      if (state === s && s.child === child && s.chat === thread) {
        if (error.status === 401) onExpired();
        else if (error.status === 404) return refreshLinks(s);
        else s.chat.push({ text: error.message, mode: 'Unable to answer' });
      }
    } finally {
      if (state === s && s.child === child && s.chat === thread) {
        s.asking = false;
        if (s.page === 'assistant') {
          render();
          main.querySelector('input[name="question"]')?.focus();
        }
      }
    }
  }

  async function save(action, values, form) {
    const s = state;
    if (!s?.data || s.saving || s.loading) return;
    s.saving = true;
    main.setAttribute('aria-busy', 'true');
    const buttons = [...(form?.querySelectorAll('button[type="submit"],button:not([type])') ?? [])];
    buttons.forEach(button => { button.disabled = true; });
    try {
      const payload = await values();
      if (state !== s) return;
      if (action === 'checkout') {
        const next = await api(endpoint(s, '/checkout'), payload);
        if (state === s) window.location.assign(next.checkoutUrl);
        return;
      }
      await api(endpoint(s), { action, ...payload });
      if (state !== s) return;
      s.saving = false;
      await load(s, true);
      if (state === s) toast({
        submit: 'Assignment submitted.', leave: 'Leave request submitted.', counselling: 'Appointment request sent.',
        message: 'Message sent to the school inbox.', meeting: 'Meeting request sent.', consent: 'Consent decision recorded.',
        feedback: 'Feedback submitted.', preferences: 'Notification preferences saved.', 'notify-read': 'Notification history updated.', 'thread-read': 'Conversation marked as read.'
      }[action] ?? 'Saved.');
    } catch (error) {
      if (state === s) failure(error);
    } finally {
      if (state === s) {
        s.saving = false;
        main.setAttribute('aria-busy', 'false');
        buttons.forEach(button => { button.disabled = false; });
      }
    }
  }

  function navigate(page) {
    if (!menu.some(([id]) => id === page) || state.saving) return;
    if (page === 'logout') { void api('logout', {}).then(onSignOut, failure); return; }
    state.page = page;
    state.menuOpen = false;
    state.profileOpen = false;
    window.scrollTo(0, 0);
    if (['dashboard', 'children', 'notifications', 'communication', 'timetable'].includes(page)) void load(state, true);
    else render({ focus: true });
  }

  shell.addEventListener('click', event => {
    if (!state) return;
    if (state.profileOpen && !event.target.closest('.portal-profile-menu')) profileMenu(false);
    const control = event.target.closest('[data-portal-collapse],[data-portal-profile],[data-portal-exam-day],[data-portal-notice-view],[data-portal-page],[data-portal-child],[data-portal-menu],[data-portal-retry],[data-portal-week],[data-portal-read],[data-portal-prompt],[data-portal-thread],[data-portal-checkout]');
    if (!control) return;
    event.preventDefault();
    const data = control.dataset;
    if (data.portalPage) navigate(data.portalPage);
    else if (data.portalChild) chooseChild(data.portalChild);
    else if ('portalMenu' in data) { state.menuOpen = !state.menuOpen; frame(); side.querySelector('[data-portal-menu]')?.focus(); }
    else if ('portalCollapse' in data) { state.collapsed = !state.collapsed; frame(); side.querySelector('[data-portal-collapse]').focus(); }
    else if ('portalProfile' in data) profileMenu(!state.profileOpen);
    else if ('portalExamDay' in data) {
      state.examDay = data.portalExamDay;
      render();
      const control = data.portalExamDay ? main.querySelector(`[data-portal-exam-day="${data.portalExamDay}"]`) : main.querySelector('#portal-exam-month');
      control?.focus();
    }
    else if (data.portalNoticeView) {
      state.notificationView = data.portalNoticeView;
      render();
      main.querySelector(`[data-portal-notice-view="${data.portalNoticeView}"]`)?.focus();
    }
    else if ('portalRetry' in data) void load(state, true);
    else if (data.portalWeek) { state.weekMode = data.portalWeek === 'week'; render(); main.querySelector(`[data-portal-week="${data.portalWeek}"]`)?.focus(); }
    else if ('portalRead' in data) void save('notify-read', () => data.portalRead ? { id: data.portalRead } : {});
    else if (data.portalThread) void save('thread-read', () => ({ id: data.portalThread }));
    else if (data.portalCheckout) void save('checkout', () => ({ schoolYear: data.portalCheckout }));
    else if (data.portalPrompt) void ask(data.portalPrompt);
  });

  shell.addEventListener('change', event => {
    if (!state || state.saving) return;
    const { id, value } = event.target;
    if (id === 'portal-child') chooseChild(value);
    const fields = { 'portal-month': 'month', 'portal-exam-month': 'examMonth', 'portal-fee-year': 'feeYear', 'portal-homework-subject': 'homeworkSubject' };
    if (Object.hasOwn(fields, id)) {
      if (id.endsWith('month') && !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return;
      state[fields[id]] = value;
      if (id === 'portal-exam-month') state.examDay = '';
      render();
      main.querySelector('#' + id)?.focus();
    }
    if (id === 'portal-schedule' && value) { state.scheduleDay = value; void load(state, true); }
  });

  document.addEventListener('keydown', event => {
    if (!state || event.key !== 'Escape') return;
    if (state.profileOpen) {
      profileMenu(false);
      top.querySelector('[data-portal-profile]').focus();
    } else if (state.menuOpen) {
      state.menuOpen = false;
      frame();
      side.querySelector('[data-portal-menu]').focus();
    }
  });

  main.addEventListener('submit', event => {
    const form = event.target;
    const action = form.dataset.portalForm;
    if (!state || !action) return;
    event.preventDefault();
    const data = new FormData(form, event.submitter);
    if (action === 'assistant') return void ask(String(data.get('question')));
    void save(action, async () => {
      if (action === 'submit') return { assignment: form.dataset.assignment, text: data.get('text'), file: await encodeAttachment(data.get('file')) };
      if (action === 'consent') return { form: form.dataset.consent, decision: data.get('decision') };
      if (action === 'preferences') return { categories: data.getAll('category') };
      return Object.fromEntries(data);
    }, form);
  });

  return {
    start(identity) {
      if (state) return;
      document.body.classList.remove('signed-out');
      document.body.classList.add('parent-mode');
      document.title = 'Parent workspace | ClassWeave';
      state = { name: identity.name, page: 'dashboard', children: [], child: '', data: null, sequence: 0,
        month: '', examMonth: '', examDay: '', feeYear: '', scheduleDay: '', homeworkSubject: '', notificationView: 'all',
        profileOpen: false, collapsed: false, weekMode: false, chat: [], error: '', menuOpen: false, loading: false, saving: false, asking: false };
      return load(state, true);
    },
    reset() {
      state = undefined;
      main.removeAttribute('aria-busy');
      if (document.body.classList.contains('parent-mode')) document.title = document.defaultView?.location.pathname==='/parent/'?'Parent sign-in | ClassWeave':'Practice accounts | ClassWeave';
      document.body.classList.remove('parent-mode', 'portal-collapsed');
    }
  };
}
