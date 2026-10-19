const app = document.querySelector('#app');
const navigation = new URLSearchParams(location.search);
const invite = navigation.get('invite');
const connect = navigation.get('connect');
const continuation = new URLSearchParams();
if (invite) {
  continuation.set('invite', invite);
}
if (connect) {
  continuation.set('connect', connect);
}
const authQuery = continuation.size ? `?${continuation}` : '';
let signupDraft = {};
export async function request(path, options = {}) {
  const response = await fetch(`/api/live/${path}`, {
    ...options,
    headers: {
      ...(options.body && typeof options.body === 'string'
        ? {'Content-Type': 'application/json'}
        : {}),
      ...options.headers,
    },
  });
  if (
    response.status === 404 &&
    !response.headers?.get('content-type')?.includes('json')
  ) {
    throw Object.assign(new Error('Accounts require the hosted server.'), {
      status: 404,
      localDemo: true,
    });
  }
  const data = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(data.message), {status: response.status});
  }
  return data;
}
const escape = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    char =>
      ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[
        char
      ],
  );
let snapshot;
let queue = Promise.resolve();
let pending = 0;

async function refresh() {
  if (pending || document.querySelector('dialog[open]')) {
    return;
  }
  const data = await request('bootstrap');
  if (pending) {
    return;
  }
  snapshot = structuredClone(data);
  window.commonroomServer.data = data;
  window.commonroomServer.onRefresh?.(data);
}

function save(data) {
  const previous = snapshot;
  const next = structuredClone(data);
  snapshot = next;
  const changed = next.organizations.filter(
    org =>
      JSON.stringify(org.state) !==
      JSON.stringify(
        previous.organizations.find(item => item.id === org.id)?.state,
      ),
  );
  if (!changed.length) {
    return queue;
  }
  pending++;
  document.querySelector('#sync-status')?.replaceChildren('Saving…');
  queue = queue
    .then(async () => {
      for (const org of changed) {
        await request(`commit?organization=${org.id}`, {
          method: 'POST',
          body: JSON.stringify({
            before: previous.organizations.find(item => item.id === org.id)
              .state,
            after: org.state,
          }),
        });
      }
    })
    .catch(error => {
      window.alert(
        `Changes could not be saved: ${error.message}\nThe workspace will reload to show saved data.`,
      );
      location.reload();
      throw error;
    })
    .finally(() => {
      pending--;
      document
        .querySelector('#sync-status')
        ?.replaceChildren(pending ? 'Saving…' : 'Saved');
      if (!pending) {
        void refresh().catch(() => {});
      }
    });
  void queue.catch(() => {});
  return queue;
}

function accountDialog() {
  const dialog = document.querySelector('#dialog');
  dialog.innerHTML = `<div class="dialog-title"><h2>Account & organizations</h2><button id="account-close" class="icon-button" aria-label="Close">×</button></div>
    <form id="invite-user"><label>Invite to an organization<select name="organization">${window.commonroomServer.data.organizations
      .filter(org => org.role === 'owner')
      .map(org => `<option value="${org.id}">${escape(org.name)}</option>`)
      .join(
        '',
      )}</select></label><label>Email<input type="email" name="email" required></label><button class="primary">Create invitation</button></form>
    <p id="invitation-result" role="status"></p>
    <form id="create-organization"><label>New organization name<input name="name" required maxlength="80"></label><button class="secondary">Create organization</button></form>
    <form id="accept-invitation"><label>Invitation code<input name="invite" required></label><button class="secondary">Join organization</button></form>
    <p class="muted">Share invitation links directly with the intended recipient. For password recovery, contact the deployment administrator.</p>
    <form id="change-password"><label>Current password<input type="password" name="currentPassword" required autocomplete="current-password"></label><label>New password<input type="password" name="newPassword" minlength="12" maxlength="128" required autocomplete="new-password"></label><button class="secondary">Change password</button></form><p id="account-error" role="alert"></p><button id="logout" class="primary">Sign out</button>`;
  dialog.showModal();
  document.querySelector('#account-close').onclick = () => dialog.close();
  for (const [id, endpoint] of [
    ['invite-user', 'invite'],
    ['create-organization', 'organization'],
    ['accept-invitation', 'accept'],
    ['change-password', 'password'],
  ]) {
    document.getElementById(id).onsubmit = async event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.target));
      try {
        const result = await request(
          endpoint +
            (values.organization ? `?organization=${values.organization}` : ''),
          {method: 'POST', body: JSON.stringify(values)},
        );
        if (result.link) {
          const output = document.querySelector('#invitation-result');
          output.textContent = 'Invitation link (expires in 7 days): ';
          const input = document.createElement('input');
          input.readOnly = true;
          input.value = result.link;
          output.append(input);
          input.select();
        } else {
          location.href = '/app';
        }
      } catch (error) {
        document.querySelector('#account-error').textContent = error.message;
      }
    };
  }
  document.querySelector('#logout').onclick = async () => {
    await request('logout', {method: 'POST'});
    location.href = '/';
  };
}

async function completeEntry() {
  if (invite) {
    await request('accept', {method: 'POST', body: JSON.stringify({invite})});
  }
  if (connect) {
    const added = await request('connect', {
      method: 'POST',
      body: JSON.stringify({token: connect}),
    });
    location.href = `/app?organization=${added.organization}`;
  } else {
    location.href = '/app';
  }
}

function authForm(
  signup = location.pathname !== '/login' &&
    (location.pathname === '/signup' || Boolean(invite)),
) {
  if (signup) {
    signupForm();
    return;
  }
  document.title = 'Sign in — Commonroom';
  app.innerHTML = `<main class="auth-shell"><a href="/" class="brand">commonroom.</a><h1>Welcome back</h1>
    <form id="auth-form"><label>Email<input type="email" name="email" required autocomplete="username"></label>
    <label>Password<input type="password" name="password" required maxlength="128" autocomplete="current-password"></label>
    <p id="auth-error" role="alert"></p><button class="primary">Sign in</button></form>
    <a href="/signup${escape(authQuery)}" class="text-button">New here? Create an account</a>
    <p class="muted">For password recovery, contact your administrator.</p></main>`;
  document.querySelector('#auth-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    button.disabled = true;
    try {
      await request('login', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(new FormData(event.target))),
      });
      location.href = `/app${authQuery}`;
    } catch (error) {
      document.querySelector('#auth-error').textContent = error.message;
      button.disabled = false;
    }
  };
}

function signupForm(step = 'email') {
  document.title = 'Create account — Commonroom';
  const titles = {
    email: 'Create your account',
    code: 'Check your email',
    profile: 'Finish your account',
  };
  const fields =
    step === 'email'
      ? `<p>First, verify your email. No invitation needed.</p><label>Email<input name="email" type="email" required autocomplete="email" value="${escape(signupDraft.email || '')}"></label>`
      : step === 'code'
        ? `<p>Enter the six-digit code sent to ${escape(signupDraft.email)}. It expires in 10 minutes.</p><label>Verification code<input name="code" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"></label>`
        : `<p>Email verified: ${escape(signupDraft.email)}</p><label>Display name<input name="displayName" required maxlength="60" autocomplete="name"></label><label>Password<input type="password" name="password" required minlength="12" maxlength="128" autocomplete="new-password"></label>`;
  app.innerHTML = `<main class="auth-shell"><a href="/" class="brand">commonroom.</a><h1>${titles[step]}</h1><form id="auth-form">${fields}<p id="auth-error" role="alert"></p><button class="primary">${step === 'email' ? 'Send verification code' : step === 'code' ? 'Verify email' : 'Create account'}</button></form>
    ${step === 'code' ? '<button class="text-button" id="resend-code">Send a new code</button><p class="muted">Wait 60 seconds between requests. Check your spam folder too.</p>' : ''}
    ${step !== 'email' ? '<button class="text-button" id="change-email">Start over / change email</button>' : ''}
    <a class="text-button" href="/login${escape(authQuery)}">Already have an account? Sign in</a></main>`;
  if (step !== 'email') {
    document.querySelector('#change-email').onclick = () => signupForm();
  }
  if (step === 'code') {
    document.querySelector('#resend-code').onclick = async event => {
      event.target.disabled = true;
      try {
        const sent = await request('signup-start', {
          method: 'POST',
          body: JSON.stringify({email: signupDraft.email}),
        });
        signupDraft.challenge = sent.challenge;
        signupForm('code');
      } catch (error) {
        document.querySelector('#auth-error').textContent = error.message;
      } finally {
        event.target.disabled = false;
      }
    };
  }
  document.querySelector('#auth-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    button.disabled = true;
    const values = Object.fromEntries(new FormData(event.target));
    try {
      if (step === 'email') {
        const result = await request('signup-start', {
          method: 'POST',
          body: JSON.stringify(values),
        });
        signupDraft = {email: values.email, challenge: result.challenge};
        signupForm('code');
      } else if (step === 'code') {
        const verified = await request('signup-verify', {
          method: 'POST',
          body: JSON.stringify({
            challenge: signupDraft.challenge,
            code: values.code,
          }),
        });
        signupDraft = {...signupDraft, ...verified};
        signupForm('profile');
      } else {
        await request('signup', {
          method: 'POST',
          body: JSON.stringify({
            ...values,
            email: signupDraft.email,
            ticket: signupDraft.ticket,
          }),
        });
        signupDraft = {};
        location.href = `/app${authQuery}`;
      }
    } catch (error) {
      document.querySelector('#auth-error').textContent = error.message;
      button.disabled = false;
    }
  };
}

async function connectionDialog() {
  const dialog = document.querySelector('#dialog');
  dialog.innerHTML =
    '<div class="dialog-title"><h2>Your connection link</h2><button id="connection-close" class="icon-button" aria-label="Close">×</button></div><p>Anyone you share this link with can add you as a connection and start a private conversation. Your organizations stay private.</p><label>Shareable link<input id="connection-link" readonly></label><div class="event-popup-actions"><button class="primary" id="copy-connection" disabled>Copy link</button><button class="secondary" id="rotate-connection">Replace link</button></div><p id="connection-status" role="status"></p>';
  dialog.showModal();
  document.querySelector('#connection-close').onclick = () => dialog.close();
  const update = async rotate => {
    try {
      const result = await request('connection-link', {
        method: 'POST',
        body: JSON.stringify({rotate}),
      });
      document.querySelector('#connection-link').value = result.link;
      document.querySelector('#copy-connection').disabled = false;
      document.querySelector('#connection-status').textContent = rotate
        ? 'Previous links no longer work. Existing connections are unchanged.'
        : '';
    } catch (error) {
      document.querySelector('#connection-status').textContent = error.message;
    }
  };
  document.querySelector('#rotate-connection').onclick = () => update(true);
  document.querySelector('#copy-connection').onclick = async () => {
    const input = document.querySelector('#connection-link');
    try {
      await navigator.clipboard.writeText(input.value);
      document.querySelector('#connection-status').textContent = 'Link copied.';
    } catch {
      input.select();
      document.querySelector('#connection-status').textContent =
        'Copy the selected link.';
    }
  };
  await update(false);
}

try {
  const data = await request('bootstrap');
  if (invite || connect) {
    await completeEntry();
  }
  const requestedOrg = navigation.get('organization');
  if (data.organizations.some(org => org.id === requestedOrg)) {
    data.activeId = requestedOrg;
  }
  snapshot = structuredClone(data);
  window.commonroomServer = {
    data,
    save,
    request,
    accountDialog,
    connectionDialog,
    openConversation: Boolean(requestedOrg),
    flush: () => queue,
    saveProfile: profile =>
      request('profile', {method: 'POST', body: JSON.stringify(profile)}),
  };
  await import('./app.js');
  setInterval(() => {
    void refresh().catch(error => {
      const label = document.querySelector('#sync-status');
      if (label) {
        label.textContent =
          error.status === 401
            ? 'Session expired — reload to sign in'
            : 'Offline — reconnect to sync';
      }
    });
  }, 5000);
} catch (error) {
  if (error.status === 401) {
    authForm();
  } else if (error.localDemo) {
    app.innerHTML =
      '<main class="auth-shell"><a class="brand" href="/">commonroom.</a><h1>Explore the local demo</h1><p>Account creation and sign-in are available when running the hosted server. This local demo lets you explore the workspace without an account.</p><a class="primary" href="/app">Open demo workspace</a><p><a href="/">Back to welcome</a></p></main>';
  } else {
    app.innerHTML = `<main class="auth-shell"><h1>Could not complete this step</h1><p>${escape(error.message)}</p><a class="primary" href="/app">Continue to your workspace</a><p><a href="/login">Sign in</a></p></main>`;
  }
}
