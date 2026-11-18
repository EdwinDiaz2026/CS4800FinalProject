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
  assert.equal(properties['--mobile-app-height'], '450px');
  assert.equal(root.dataset.keyboardOpen, 'true');
  viewport.scale = 2;
  callbacks.resize();
  assert.equal(properties['--mobile-app-height'], undefined);
  assert.equal(root.dataset.keyboardOpen, undefined);
  viewport.scale = 1;
  phone = false;
  callbacks.resize();
  assert.equal(properties['--mobile-app-height'], undefined);
});
