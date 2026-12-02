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
  const baseline = snapshot;
  const data = await request('bootstrap');
  if (
    pending ||
    snapshot !== baseline ||
    document.querySelector('dialog[open]')
  ) {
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

function accountDialog(target) {
  const dialog = target || document.querySelector('#dialog');
  dialog.innerHTML = `<div class="dialog-title"><h2>Account & organizations</h2><button id="account-close" class="icon-button" aria-label="Close">×</button></div>
    <p class="muted">Create invitations from Workspace settings. For password recovery, contact the deployment administrator.</p>
    <form id="change-password"><label>Current password<input type="password" name="currentPassword" required autocomplete="current-password"></label><label>New password<input type="password" name="newPassword" minlength="12" maxlength="128" required autocomplete="new-password"></label><button class="secondary">Change password</button></form><p id="account-error" role="alert"></p><button id="logout" class="primary">Sign out</button>`;
  if (target) {
    target.querySelector('.dialog-title').remove();
  } else {
    dialog.showModal();
    document.querySelector('#account-close').onclick = () => dialog.close();
  }
  for (const [id, endpoint] of [['change-password', 'password']]) {
    document.getElementById(id).onsubmit = async event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.target));
      try {
        await request(endpoint, {method: 'POST', body: JSON.stringify(values)});
        location.href = '/app';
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
  document.title = 'Sign in — PlanTogether';
  app.innerHTML = `<main class="auth-shell"><a href="/" class="brand">PlanTogether.</a><h1>Welcome back</h1>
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

function signupForm() {
  document.title = 'Create account — PlanTogether';
  app.innerHTML = `<main class="auth-shell"><a href="/" class="brand">PlanTogether.</a><h1>Create your account</h1><p>Get started with your name, email, and password. No invitation or email verification needed.</p>
    <form id="auth-form"><label>Display name<input name="displayName" required maxlength="60" autocomplete="name"></label>
    <label>Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
    <label>Password<input type="password" name="password" required minlength="12" maxlength="128" autocomplete="new-password"></label>
    <p id="auth-error" role="alert"></p><button class="primary">Create account</button></form>
    <a class="text-button" href="/login${escape(authQuery)}">Already have an account? Sign in</a></main>`;
  document.querySelector('#auth-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    button.disabled = true;
    try {
      await request('signup', {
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

async function connectionDialog() {
  const dialog = document.querySelector('#dialog');
  dialog.innerHTML = `<div class="connection-dialog">
    <div class="dialog-title"><h2>Add connection</h2><button id="connection-close" class="icon-button" aria-label="Close">×</button></div>
    <section class="connection-dialog-section" aria-labelledby="share-details-title">
      <h3 id="share-details-title">Share your details</h3>
      <p class="connection-help">Send your link or code to someone to start a private conversation.</p>
      <label for="connection-link">Your connection link</label>
      <div class="connection-copy-row"><input id="connection-link" readonly><button class="secondary" id="copy-connection" disabled>Copy link</button></div>
      <label for="connection-code">Your connection code</label>
      <div class="connection-copy-row"><input id="connection-code" readonly spellcheck="false"><button class="secondary" id="copy-code" disabled>Copy code</button></div>
      <div class="connection-replace"><button class="text-button" id="rotate-connection">Replace link and code</button><p class="connection-help">Replaces your current sharing details. Existing connections stay intact.</p></div>
      <p id="connection-status" role="status"></p>
    </section>
    <form id="add-by-code" class="connection-dialog-section" aria-labelledby="enter-code-title">
      <h3 id="enter-code-title">Have someone’s code?</h3>
      <label for="other-connection-code">Enter their connection code</label>
      <input id="other-connection-code" name="code" required maxlength="100" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX">
      <p id="code-status" role="alert"></p>
      <button class="primary">Add connection</button>
    </form>
    <p class="connection-privacy">Only you connect with this person. Your other connections and conversations stay private.</p>
    </div>`;
  dialog.showModal();
  document.querySelector('#connection-close').onclick = () => dialog.close();
  const update = async rotate => {
    try {
      const result = await request('connection-link', {
        method: 'POST',
        body: JSON.stringify({rotate}),
      });
      document.querySelector('#connection-link').value = result.link;
      document.querySelector('#connection-code').value = result.code;
      document.querySelector('#copy-code').disabled = false;
      document.querySelector('#copy-connection').disabled = false;
      document.querySelector('#connection-status').textContent = rotate
        ? 'Previous links and codes no longer work. Existing connections are unchanged.'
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
  document.querySelector('#copy-code').onclick = async () => {
    const input = document.querySelector('#connection-code');
    try {
      await navigator.clipboard.writeText(input.value);
      document.querySelector('#connection-status').textContent = 'Code copied.';
    } catch {
      input.select();
      document.querySelector('#connection-status').textContent =
        'Copy the selected code.';
    }
  };
  document.querySelector('#add-by-code').onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    button.disabled = true;
    document.querySelector('#code-status').textContent = '';
    try {
      await queue;
      const result = await request('connect', {
        method: 'POST',
        body: JSON.stringify({code: new FormData(event.target).get('code')}),
      });
      location.href =
        '/app?organization=' + encodeURIComponent(result.organization);
    } catch (error) {
      document.querySelector('#code-status').textContent = error.message;
      button.disabled = false;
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
    async copyGroupEvent(command) {
      await queue;
      pending++;
      try {
        await request('copy-group-event', {
          method: 'POST',
          body: JSON.stringify(command),
        });
        const data = await request('bootstrap');
        snapshot = structuredClone(data);
        window.commonroomServer.data = data;
        return data;
      } finally {
        pending--;
      }
    },
    async removeConnection(account) {
      await queue;
      pending++;
      try {
        await request('remove-connection', {
          method: 'POST',
          body: JSON.stringify({account}),
        });
        const data = await request('bootstrap');
        snapshot = structuredClone(data);
        window.commonroomServer.data = data;
        return data;
      } finally {
        pending--;
      }
    },
    async groupAction(command) {
      await queue;
      pending++;
      try {
        const result = await request('group-action', {
          method: 'POST',
          body: JSON.stringify(command),
        });
        const data = await request('bootstrap');
        snapshot = structuredClone(data);
        window.commonroomServer.data = data;
        return {result, data};
      } finally {
        pending--;
      }
    },
    async plan(organization, command) {
      await queue;
      pending++;
      try {
        await request(
          `planning?organization=${encodeURIComponent(organization)}`,
          {
            method: 'POST',
            body: JSON.stringify(command),
          },
        );
        const data = await request('bootstrap');
        snapshot = structuredClone(data);
        window.commonroomServer.data = data;
        return data;
      } finally {
        pending--;
      }
    },
    saveProfile: profile =>
      request('profile', {method: 'POST', body: JSON.stringify(profile)}),
  };
  await import('./app.js');
  setInterval(() => {
    void refresh().catch(error => {
      const label = document.querySelector('#sync-status');
      if (label) {
        label.classList.remove('visually-hidden');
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
      '<main class="auth-shell"><a class="brand" href="/">PlanTogether.</a><h1>Explore the local demo</h1><p>Account creation and sign-in are available when running the hosted server. This local demo lets you explore the workspace without an account.</p><a class="primary" href="/app">Open demo workspace</a><p><a href="/">Back to welcome</a></p></main>';
  } else {
    app.innerHTML = `<main class="auth-shell"><h1>Could not complete this step</h1><p>${escape(error.message)}</p><a class="primary" href="/app">Continue to your workspace</a><p><a href="/login">Sign in</a></p></main>`;
  }
}
