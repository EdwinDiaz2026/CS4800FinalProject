// Loaded before styles so the saved/system appearance is applied before
// first paint.
(() => {
  const THEME_STORAGE_KEY = 'commonroom-theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const appearances = [
    'system',
    'light',
    'dark',
    'ocean',
    'lavender',
    'sunset',
    'midnight',
  ];
  const valid = value => appearances.includes(value);
  let preference = 'system';
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (valid(saved)) {
      preference = saved;
    }
  } catch {
    // Still allow session-only customization if storage is unavailable.
  }

  function apply() {
    const resolved =
      preference === 'system'
        ? system.matches
          ? 'dark'
          : 'light'
        : ['dark', 'midnight'].includes(preference)
          ? 'dark'
          : 'light';
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.appearance = preference;
    document.documentElement.style.colorScheme = resolved;
    const control = document.getElementById('theme-select');
    if (control) {
      control.value = preference;
    }
  }

  window.commonroomTheme = {
    get preference() {
      return preference;
    },
    set(value) {
      if (!valid(value)) {
        return false;
      }
      preference = value;
      apply();
      try {
        localStorage.setItem(THEME_STORAGE_KEY, preference);
        return true;
      } catch {
        return false;
      }
    },
  };
  system.addEventListener('change', apply);
  window.addEventListener('storage', event => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      preference = valid(event.newValue) ? event.newValue : 'system';
      apply();
    }
  });
  apply();
})();
