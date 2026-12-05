const loginAccountKey = 'schoolpulse:login-account';
const staffRoles = { coordinator: 'Coordinator', principal: 'Principal', teacher: 'Teacher' };

export function renderSignIn(root, { api, icon, parentDemo, parentEntry = false, demoPasswords = {}, onSignIn }) {
  root.innerHTML = `
    <section class="login${parentEntry ? ' family-entry' : ''}">
      <div class="login-art">
        <div class="brand-icon">${icon('school', 25)}</div>
        <h1>${parentEntry ? 'ClassWeave' : 'SchoolPulse AI'}</h1>
        <p>${parentEntry ? 'Parent workspace' : 'Arbor Valley School · Bengaluru'}</p>
      </div>
      <div class="login-form">
        ${parentEntry ? '<a class="back" href="/">← Choose another workspace</a>' : ''}
        ${parentDemo && !parentEntry ? '<div class="eyebrow">DEMO DATA · SYNTHETIC RECORDS</div>' : ''}
        <h2>${parentEntry ? 'Parent Sign-In' : 'Sign in to your workspace'}</h2>
        <div id="parent-email-auth"></div>
        <form id="login">
          <label ${parentEntry ? 'hidden' : ''}>Account type
            <select name="account" id="login-account">
              <option value="coordinator">Coordinator</option>
              <option value="principal">Principal</option>
              <option value="teacher">Teacher</option>
              <option value="parent">Parent</option>
            </select>
          </label>
          <div id="password-field">
            <label>Password <input name="password" id="login-password" type="password" autocomplete="current-password" required></label>
            <button type="button" id="show-demo-password" class="btn quiet" aria-controls="login-password" aria-pressed="false">Show password</button>
          </div>
          <div id="parent-fields" hidden>
            <section class="parent-login-card" aria-labelledby="parent-sign-in-title">
              <div class="parent-login-heading">
                <span class="parent-login-icon">${icon('people', 20)}</span>
                <div><h3 id="parent-sign-in-title">Parent sign-in</h3>${parentDemo ? '<small>Local development demo</small>' : ''}</div>
              </div>
              <label>Demo parent account <select name="demoParent" disabled></select></label>
              <dl class="parent-login-profile" id="parent-account-details" hidden>
                <div><dt>Parent name</dt><dd id="parent-display-name"></dd></div>
              </dl>
              <label>Registered mobile number
                <input name="mobile" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="10" disabled>
              </label>
              <button class="btn quiet" id="parent-reload" type="button" hidden>Reload accounts</button>
              <div class="parent-login-verify" id="parent-code" hidden>
                <p class="parent-login-demo-code">Development OTP <code id="parent-demo-code"></code></p>
                <label>Verification code <input name="otp" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" disabled></label>
                <div class="parent-login-actions">
                  <button class="btn quiet" id="parent-autofill" type="button">Use demo code</button>
                  <button class="btn quiet" id="parent-resend" type="button">Resend OTP</button>
                </div>
              </div>
            </section>
          </div>
          <p class="login-feedback" id="login-status" role="status" hidden></p>
          <p class="login-feedback" id="login-error" role="alert" hidden></p>
          <button class="btn primary" type="submit">Sign in</button>
        </form>
        ${parentDemo && !parentEntry && Object.keys(demoPasswords).length ? '<details id="demo-passwords" open><summary>Demo passwords</summary><ul id="demo-password-list"></ul></details>' : ''}
        <nav class="login-workspaces" aria-label="School workspaces">
          <a href="/staff/?role=teacher">Teacher</a>
          <a href="/staff/?role=principal">Principal or HOD</a>
          <a href="/student/">Student</a>
          ${parentDemo && !parentEntry ? '<a href="/parent/">Parent</a>' : ''}
          <a href="/">All workspaces</a>
        </nav>
      </div>
    </section>`;

  const form = root.querySelector('#login');
  const { account, password, demoParent, mobile, otp } = form.elements;
  const passwordField = root.querySelector('#password-field');
  const parentFields = root.querySelector('#parent-fields');
  const details = root.querySelector('#parent-account-details');
  const displayName = root.querySelector('#parent-display-name');
  const code = root.querySelector('#parent-demo-code');
  const codeField = root.querySelector('#parent-code');
  const autofill = root.querySelector('#parent-autofill');
  const resend = root.querySelector('#parent-resend');
  const reload = root.querySelector('#parent-reload');
  const submit = form.querySelector('button[type="submit"]');
  const status = root.querySelector('#login-status');
  const error = root.querySelector('#login-error');
  const demoList = root.querySelector('#demo-password-list');
  const demoPanel = root.querySelector('#demo-passwords');
  const showPassword = root.querySelector('#show-demo-password');
  for (const [role, label] of Object.entries(staffRoles)) {
    if (!demoList || typeof demoPasswords[role] !== 'string') continue;
    const doc = root.ownerDocument;
    const row = doc.createElement('li');
    const credential = doc.createElement('code');
    credential.textContent = demoPasswords[role];
    const use = doc.createElement('button');
    use.type = 'button';
    use.className = 'btn quiet';
    use.textContent = 'Use ' + label.toLowerCase() + ' password';
    use.addEventListener('click', () => {
      if (busy) return;
      account.value = role;
      account.dispatchEvent(new Event('change'));
      password.value = demoPasswords[role];
      password.focus();
    });
    row.append(doc.createTextNode(label + ' '), credential, use);
    demoList.append(row);
  }
  showPassword?.addEventListener('click', () => {
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    showPassword.textContent = visible ? 'Hide password' : 'Show password';
    showPassword.setAttribute('aria-pressed', String(visible));
  });
  let accounts = [];
  let demoCode = '';
  let busy = false;
  let loading = false;
  let loadFailed = false;
  let loadVersion = 0;

  function message(node, text = '') {
    node.textContent = text;
    node.hidden = !text;
  }

  const selected = () => accounts.find(row => row.mobile === mobile.value.trim());

  function sync() {
    const isParent = account.value === 'parent';
    const parent = selected();
    const enterCode = Boolean(isParent && parent && demoCode);
    passwordField.hidden = isParent;
    if (demoPanel) demoPanel.hidden = isParent;
    password.disabled = isParent || busy;
    password.required = !isParent;
    parentFields.hidden = !isParent;
    const accountInputDisabled = !isParent || !parentDemo || loading || busy || !accounts.length;
    demoParent.disabled = accountInputDisabled;
    mobile.disabled = accountInputDisabled;
    details.hidden = !parent;
    displayName.textContent = parent?.name ?? '';
    code.textContent = enterCode ? demoCode : '';
    codeField.hidden = !enterCode;
    otp.disabled = !enterCode;
    otp.required = enterCode;
    otp.readOnly = busy;
    account.disabled = busy;
    autofill.disabled = busy;
    resend.disabled = busy;
    reload.hidden = !loadFailed;
    submit.hidden = isParent && !parentDemo;
    submit.disabled = busy || (isParent && accountInputDisabled);
    submit.textContent = isParent ? (enterCode ? 'Verify OTP' : 'Send OTP') : 'Sign in';
    form.setAttribute('aria-busy', String(busy || loading));
  }

  function resetCode() {
    demoCode = '';
    otp.value = '';
    message(error);
    message(status);
  }

  async function loadDemoAccounts() {
    const version = ++loadVersion;
    loading = true;
    loadFailed = false;
    resetCode();
    accounts = [];
    demoParent.replaceChildren();
    mobile.value = '';
    message(status, 'Loading demo parent accounts…');
    sync();
    try {
      const result = await api('parent-demo-accounts');
      if (version !== loadVersion) return;
      accounts = result.accounts;
      const option = (value, label) => {
        const element = root.ownerDocument.createElement('option');
        element.value = value;
        element.textContent = label;
        return element;
      };
      demoParent.replaceChildren(option('', 'Select a demo parent'), ...accounts.map(row => option(row.id, row.name)));
      demoParent.value = accounts[0]?.id ?? '';
      mobile.value = accounts[0]?.mobile ?? '';
      loadFailed = !accounts.length;
      message(status, loadFailed ? 'No active demo parent accounts are available.' : '');
    } catch (failure) {
      if (version !== loadVersion) return;
      loadFailed = true;
      message(status);
      message(error, failure.message);
    } finally {
      if (version === loadVersion) {
        loading = false;
        sync();
      }
    }
  }

  function changeRole() {
    try {
      const storage = root.ownerDocument.defaultView?.sessionStorage;
      if (account.value === 'parent') storage?.setItem(loginAccountKey, 'parent');
      else storage?.removeItem(loginAccountKey);
    } catch {
      // Account selection still works when browser storage is blocked.
    }
    if (account.value === 'parent' && parentDemo) {
      void loadDemoAccounts();
      return;
    }
    loadVersion++;
    loading = false;
    loadFailed = false;
    resetCode();
    if (account.value === 'parent') message(error, 'Parent OTP sign-in is disabled on this server. Start SchoolPulse locally with npm run dev to use the demo.');
    sync();
  }

  async function submitSignIn(reissue = false) {
    if (busy) return;
    const isParent = account.value === 'parent';
    const parent = selected();
    if (isParent) {
      if (!parentDemo || loading || !accounts.length) return;
      if (!parent) {
        const number = mobile.value.trim();
        message(error, /^\d{10}$/.test(number) ?
          'No active demo parent account is registered to this mobile number.' :
          'Enter a 10-digit registered mobile number.');
        mobile.focus();
        return;
      }
    }
    const issue = isParent && (!demoCode || reissue);
    const credentials = isParent ? { account: 'parent', parentId: parent.id, otp: otp.value } :
      { account: account.value, password: password.value };
    message(error);
    busy = true;
    sync();
    try {
      if (issue) {
        const result = await api('parent-otp', { parentId: parent.id });
        demoCode = result.demoCode;
        otp.value = '';
        message(status, `Demo code ready for ${parent.name}. It expires in ${Math.floor(result.expiresIn / 60)} minutes.`);
      } else {
        const identity = await api('login', credentials);
        if (isParent) message(status, 'Verified. Opening the Parent Dashboard…');
        await onSignIn(identity);
      }
    } catch (failure) {
      message(error, failure.message);
      if (issue && !demoCode) message(status);
    } finally {
      busy = false;
      sync();
      if (issue && demoCode) otp.focus();
    }
  }

  account.addEventListener('change', changeRole);
  demoParent.addEventListener('change', () => {
    mobile.value = accounts.find(row => row.id === demoParent.value)?.mobile ?? '';
    resetCode();
    sync();
  });
  mobile.addEventListener('input', () => {
    demoParent.value = selected()?.id ?? '';
    resetCode();
    sync();
  });
  reload.addEventListener('click', () => void loadDemoAccounts());
  autofill.addEventListener('click', () => {
    if (!demoCode || busy) return;
    otp.value = demoCode;
    message(error);
    otp.focus();
  });
  resend.addEventListener('click', () => void submitSignIn(true));
  form.addEventListener('submit', event => {
    event.preventDefault();
    void submitSignIn();
  });
  if(parentEntry)account.value='parent';
  else try {
    const browser = root.ownerDocument.defaultView;
    const query = new URLSearchParams(browser?.location?.search);
    const requested = query.get('account');
    if (requested === 'parent' || Object.hasOwn(staffRoles, requested)) account.value = requested;
    else if (!query.has('signin') && browser?.sessionStorage.getItem(loginAccountKey) === 'parent') account.value = 'parent';
  } catch {
    // Leave the default account selected when browser storage is blocked.
  }
  changeRole();

  const emailMount = root.querySelector('#parent-email-auth');
  if (parentEntry && parentDemo && emailMount) {
    void api('parent-demo-credentials').then(({ accounts: creds }) => {
      if (!Array.isArray(creds) || !creds.length) return;
      const doc = root.ownerDocument;
      emailMount.innerHTML = `
        <div class="demo-box" style="margin:.75rem 0 1rem;padding:.9rem;border:1px solid #c5d4c2;border-radius:.8rem;background:#f4f7f2">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.6rem;font-size:.85rem;color:#2b443a">
            <strong>Demo Credentials (Email &amp; Password)</strong>
            <span style="font-size:.75rem;background:#e1ebde;padding:.15rem .5rem;border-radius:999px;font-weight:600">Synthetic demo</span>
          </div>
          ${creds.map((acc, idx) => `
            <div style="padding:.65rem;border:1px solid #d7e2d5;border-radius:.6rem;background:#fffefa;margin-bottom:.5rem;display:grid;gap:.35rem">
              <div style="display:flex;justify-content:space-between;align-items:baseline"><strong>${acc.label}</strong><small style="color:#54685f">${acc.secondary || ''}</small></div>
              <div style="display:flex;gap:.4rem;align-items:center;font-size:.83rem"><span>Email:</span><code>${acc.email}</code><button type="button" class="btn quiet" data-p-copy="${acc.email}">Copy email</button></div>
              <div style="display:flex;gap:.4rem;align-items:center;font-size:.83rem"><span>Password:</span><code>${acc.password}</code><button type="button" class="btn quiet" data-p-copy="${acc.password}">Copy password</button></div>
              <div style="display:flex;gap:.45rem;margin-top:.2rem">
                <button type="button" class="btn quiet" data-p-use="${idx}">Use Demo Credentials</button>
                <button type="button" class="btn primary" data-p-login="${idx}">Demo Login</button>
              </div>
            </div>
          `).join('')}
        </div>
        <form id="parent-email-form" style="margin-bottom:1.1rem;padding-bottom:1rem;border-bottom:1px solid #d7e2d5;display:grid;gap:.65rem">
          <label>School Email <input name="email" type="email" autocomplete="username" placeholder="parent@classweave.test" required></label>
          <label>Password <input name="password" id="parent-email-password" type="password" autocomplete="current-password" required></label>
          <div style="display:flex;gap:.5rem;align-items:center">
            <button type="button" id="parent-email-toggle" class="btn quiet" aria-pressed="false">Show password</button>
            <button type="submit" class="btn primary">Sign in with Email</button>
          </div>
          <p class="login-feedback" id="parent-email-error" role="alert" hidden></p>
        </form>
        <p style="font-size:.83rem;color:#54685f;margin:0 0 .5rem">Or sign in with registered mobile &amp; OTP:</p>
      `;
      const pForm = emailMount.querySelector('#parent-email-form');
      const pErr = emailMount.querySelector('#parent-email-error');
      const pToggle = emailMount.querySelector('#parent-email-toggle');
      const pPass = emailMount.querySelector('#parent-email-password');
      pToggle?.addEventListener('click', () => {
        const show = pPass.type === 'password';
        pPass.type = show ? 'text' : 'password';
        pToggle.textContent = show ? 'Hide password' : 'Show password';
        pToggle.setAttribute('aria-pressed', String(show));
      });
      emailMount.addEventListener('click', async ev => {
        const btn = ev.target.closest('button');
        if (!btn) return;
        if (btn.dataset.pCopy !== undefined) {
          try { await doc.defaultView?.navigator?.clipboard?.writeText(btn.dataset.pCopy); message(status, 'Copied to clipboard.'); } catch {}
          return;
        }
        if (btn.dataset.pUse !== undefined) {
          const acc = creds[Number(btn.dataset.pUse)];
          if (acc && pForm) {
            pForm.elements.email.value = acc.email;
            pForm.elements.password.value = acc.password;
            if (pErr) pErr.hidden = true;
            message(status, `Demo credentials filled for ${acc.label}.`);
          }
          return;
        }
        if (btn.dataset.pLogin !== undefined) {
          const acc = creds[Number(btn.dataset.pLogin)];
          if (!acc) return;
          try {
            if (pErr) pErr.hidden = true;
            const identity = await api('login', { account: 'parent', email: acc.email, password: acc.password });
            await onSignIn(identity);
          } catch (err) {
            if (pErr) { pErr.textContent = err.message; pErr.hidden = false; }
          }
        }
      });
      pForm?.addEventListener('submit', async ev => {
        ev.preventDefault();
        if (pErr) pErr.hidden = true;
        try {
          const identity = await api('login', { account: 'parent', email: pForm.elements.email.value, password: pForm.elements.password.value });
          await onSignIn(identity);
        } catch (err) {
          if (pErr) { pErr.textContent = err.message; pErr.hidden = false; }
        }
      });
    }).catch(() => {});
  }
}
