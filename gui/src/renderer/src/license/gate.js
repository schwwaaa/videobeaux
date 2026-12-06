// Which screen the window shows, from the licence status (gui/src/main/license.js). Kept free of React so it can be tested.
export function licenseScreen(status) {
  if (!status) return 'loading'
  return status.locked ? 'upgrade' : 'app'
}
