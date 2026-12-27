// Saved settings and progress. Browsers can refuse localStorage (site data blocked, storage full),
// and then every read and write throws. The game still has to start, so what can't be saved is
// remembered until the page closes.
const unsaved = new Map();

export function load(key) {
  if (unsaved.has(key)) return unsaved.get(key);
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(key, value);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
}
