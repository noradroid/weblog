// One console line per user action that creates or changes something.
export function logAction(action, details = {}) {
  console.info(`[action] ${action}`, { ...details, at: new Date().toISOString() });
}
