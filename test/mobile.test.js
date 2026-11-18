import test from 'node:test';
import assert from 'node:assert/strict';
import {installMobileViewport} from '../src/mobile.js';
import {renderScreens} from './helpers/render-app.js';

test('phone agenda keeps personal and group events separate and exposes navigation', async () => {
  const screens = await renderScreens(
    new URL('../src/app.js', import.meta.url),
  );
  const agenda = markup =>
    markup.match(/<div class="mobile-agenda"[\s\S]*?<\/div>/)[0];
  assert.match(
    agenda(screens.personalCalendar),
    /Software engineering lecture/,
  );
  assert.doesNotMatch(agenda(screens.personalCalendar), /Design review/);
  assert.match(agenda(screens.groupCalendar), /Design review/);
  assert.match(agenda(screens.groupCalendar), /data-detail="e1"/);
  assert.doesNotMatch(
    agenda(screens.groupCalendar),
    /Software engineering lecture/,
  );
  const nav = screens.groupChat.match(
    /<nav class="mobile-navigation"[\s\S]*?<\/nav>/,
  )[0];
  assert.match(
    nav,
    /id="mobile-chats" aria-haspopup="dialog" aria-current="page"/,
  );
  for (const label of ['Today', 'Chats', 'Calendar', 'People', 'More']) {
    assert.match(nav, new RegExp(`>${label}<`));
  }
});

test('visible viewport makes room for keyboard without reflowing pinch zoom or desktop', () => {
  const callbacks = {};
  const properties = {};
  const root = {
    dataset: {},
    style: {
      setProperty: (key, value) => {
        properties[key] = value;
      },
      removeProperty: key => {
        delete properties[key];
      },
    },
  };
  let phone = true;
  const viewport = {
    height: 800,
    scale: 1,
    addEventListener: (event, fn) => {
      callbacks[event] = fn;
    },
  };
  const view = {
    visualViewport: viewport,
    innerHeight: 800,
    innerWidth: 390,
    requestAnimationFrame: fn => {
      callbacks.frame = fn;
      return 1;
    },
    matchMedia: () => ({matches: phone}),
    addEventListener() {},
  };
  const doc = {
    documentElement: root,
    activeElement: {matches: () => true},
    addEventListener() {},
  };
  installMobileViewport(view, doc);
  assert.equal(root.dataset.keyboardOpen, 'false');
  viewport.height = 450;
  callbacks.resize();
  callbacks.frame();
  assert.equal(properties['--mobile-app-height'], '450px');
  assert.equal(root.dataset.keyboardOpen, 'true');
  viewport.offsetTop = 210;
  callbacks.scroll();
  callbacks.frame();
  assert.equal(properties['--mobile-app-top'], '210px');
  // Some browsers resize both viewports, so their height difference is zero.
  view.innerHeight = 450;
  callbacks.resize();
  callbacks.frame();
  assert.equal(root.dataset.keyboardOpen, 'true');
  viewport.height = 800;
  viewport.offsetTop = 0;
  view.innerHeight = 800;
  callbacks.resize();
  callbacks.frame();
  assert.equal(properties['--mobile-app-height'], '800px');
  assert.equal(properties['--mobile-app-top'], '0px');
  assert.equal(root.dataset.keyboardOpen, 'false');
  viewport.scale = 2;
  callbacks.resize();
  callbacks.frame();
  assert.equal(properties['--mobile-app-height'], undefined);
  assert.equal(root.dataset.keyboardOpen, undefined);
  viewport.scale = 1;
  phone = false;
  callbacks.resize();
  callbacks.frame();
  assert.equal(properties['--mobile-app-height'], undefined);
});

test('keyboard opening reveals a lower form field inside its scroller, not the document', () => {
  const events = {};
  let frame;
  const body = {};
  const panel = {
    parentElement: body,
    scrollTop: 0,
    matches: () => false,
    getBoundingClientRect: () => ({top: 100, bottom: 480}),
  };
  const field = {
    parentElement: panel,
    matches: () => true,
    getBoundingClientRect: () => ({
      top: 600 - panel.scrollTop,
      bottom: 644 - panel.scrollTop,
    }),
  };
  const viewport = {
    height: 800,
    scale: 1,
    offsetTop: 0,
    addEventListener: (name, fn) => {
      events[name] = fn;
    },
  };
  const view = {
    visualViewport: viewport,
    innerWidth: 390,
    innerHeight: 800,
    matchMedia: () => ({matches: true}),
    requestAnimationFrame: fn => {
      frame = fn;
      return 1;
    },
    addEventListener() {},
    getComputedStyle: () => ({overflowY: 'auto'}),
  };
  const doc = {
    body,
    activeElement: field,
    addEventListener() {},
    documentElement: {
      dataset: {},
      style: {setProperty() {}, removeProperty() {}},
    },
  };
  installMobileViewport(view, doc);
  viewport.height = 380;
  viewport.offsetTop = 100;
  events.resize();
  frame();
  assert.equal(panel.scrollTop, 180);
  assert.equal(field.getBoundingClientRect().bottom, 464);
  // User scrolling while typing must not be forced back to the input.
  panel.scrollTop = 0;
  events.scroll();
  frame();
  assert.equal(panel.scrollTop, 0);
});
