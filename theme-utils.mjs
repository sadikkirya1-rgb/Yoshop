function normalizeSettings(settings, defaults = {}) {
  const base = { ...(defaults || {}) };
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return base;
  }

  const normalized = {
    ...base,
    ...settings,
    theme: settings.theme === 'dark' ? 'dark' : 'light'
  };
  delete normalized.cloudOnlyMode;
  return normalized;
}

function getThemePreference(settings, fallback = 'light') {
  const normalized = normalizeSettings(settings, { theme: fallback });
  return normalized.theme === 'dark' ? 'dark' : 'light';
}

export { normalizeSettings, getThemePreference };
