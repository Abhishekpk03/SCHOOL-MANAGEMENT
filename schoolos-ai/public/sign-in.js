const loginAccountKey = 'schoolpulse:login-account';

export function renderSignIn(root, { api, icon, parentDemo, onSignIn }) {
  root.innerHTML = `
    <section class="login">
      <div class="login-art">
        <div class="brand-icon">${icon('school', 25)}</div>
        <h1>SchoolPulse AI</h1>
        <p>Arbor Valley School · Bengaluru</p>
      </div>
      <div class="login-form">
        <h2>Sign in to your workspace</h2>
        <form id="login">
          <label>Account type
            <select name="account" id="login-account">
              <option value="coordinator">Coordinator</option>
              <option value="principal">Principal</option>
              <option value="teacher">Teacher</option>
              <option value="parent">Parent</option>
            </select>
          </label>
          <div id="password-field">
            <label>Password <input name="password" id="login-password" type="password" autocomplete="current-password" required></label>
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
  try {
    const browser = root.ownerDocument.defaultView;
    const requested = new URLSearchParams(browser?.location?.search).get('account');
    if (requested === 'parent' || browser?.sessionStorage.getItem(loginAccountKey) === 'parent') account.value = 'parent';
  } catch {
    // Leave the default account selected when browser storage is blocked.
  }
  changeRole();
}
