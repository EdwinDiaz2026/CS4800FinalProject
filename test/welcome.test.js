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

test('signup has invitation fields and navigates to a separate login page', async () => {
  const html = await renderAuth('/signup', '?invite=test-code');
  assert.match(html, /Create your account/);
  assert.match(html, /name="invite" required value="test-code"/);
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
