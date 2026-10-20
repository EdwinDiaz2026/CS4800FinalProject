import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source = (await readFile('src/hosted.js', 'utf8')).replace(
  'export async function request',
  'async function request',
);

async function renderAuth(pathname, search = '', status = 401) {
  const app = {innerHTML: ''};
  const form = {};
  const context = vm.createContext({
    document: {
      querySelector: selector => (selector === '#app' ? app : form),
    },
    location: {pathname, search},
    URLSearchParams,
    fetch: async () => ({
      ok: false,
      status,
      json: async () => ({message: 'Sign in required'}),
    }),
  });
  await vm.runInContext(`(async () => {${source}})()`, context);
  return app.innerHTML;
}

test('signup asks for account details without requiring an invitation or code', async () => {
  const html = await renderAuth('/signup', '?invite=test-code');
  assert.match(html, /Create your account/);
  assert.match(html, /name="password"/);
  assert.doesNotMatch(html, /name="invite"|name="code"/);
  assert.match(html, /href="\/login\?invite=test-code"/);
});

test('login with an invitation still renders login and retains invitation', async () => {
  const html = await renderAuth('/login', '?invite=test-code');
  assert.match(html, /Welcome back/);
  assert.doesNotMatch(html, /name="displayName"/);
  assert.match(html, /href="\/signup\?invite=test-code"/);
});

test('local demo offers an honest account availability message', async () => {
  const html = await renderAuth('/signup', '', 404);
  assert.match(
    html,
    /Account creation and sign-in are available when running the hosted server/,
  );
  assert.match(html, /href="\/app"/);
});

test('legacy invitation links redirect to signup with safe encoding', async () => {
  let target;
  vm.runInNewContext(await readFile('src/welcome.js', 'utf8'), {
    URLSearchParams,
    location: {
      search: '?invite=a%26b',
      replace: value => {
        target = value;
      },
    },
  });
  assert.equal(target, '/signup?invite=a%26b');
});

test('connection links survive navigation between signup and login', async () => {
  assert.match(
    await renderAuth('/signup', '?connect=share-token'),
    /href="\/login\?connect=share-token"/,
  );
  assert.match(
    await renderAuth('/login', '?connect=share-token'),
    /href="\/signup\?connect=share-token"/,
  );
});

test('signup submits account details directly and preserves connection links', async () => {
  const app = {innerHTML: ''};
  const nodes = new Map();
  const requests = [];
  const location = {pathname: '/signup', search: '?connect=friend'};
  const node = selector => {
    if (!nodes.has(selector)) {
      nodes.set(selector, {querySelector: () => ({disabled: false})});
    }
    return nodes.get(selector);
  };
  const context = vm.createContext({
    document: {
      querySelector: selector => (selector === '#app' ? app : node(selector)),
    },
    location,
    URLSearchParams,
    FormData: class {
      constructor(form) {
        return Object.entries(form.values);
      }
    },
    fetch: async (url, options) => {
      requests.push({url, body: options?.body && JSON.parse(options.body)});
      if (url.endsWith('bootstrap')) {
        return {
          ok: false,
          status: 401,
          json: async () => ({message: 'Sign in'}),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ok: true}),
      };
    },
  });
  await vm.runInContext(`(async () => {${source}})()`, context);
  const submit = async values => {
    const form = node('#auth-form');
    form.values = values;
    await form.onsubmit({preventDefault() {}, target: form});
  };
  assert.match(app.innerHTML, /name="password"/);
  assert.doesNotMatch(app.innerHTML, /name="code"|name="invite"/);
  await submit({
    email: 'new@example.com',
    displayName: 'New User',
    password: 'long-enough-password',
  });
  assert.equal(requests.at(-1).url, '/api/live/signup');
  assert.equal(requests.at(-1).body.email, 'new@example.com');
  assert.equal(requests.length, 2);
  assert.equal(location.href, '/app?connect=friend');
});
