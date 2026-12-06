// Clock check for a trial. The trial's end date comes from Polar and is compared with this computer's clock, so setting the
// clock back would stretch a trial. We remember the latest time the app has seen and refuse to run a trial when the clock
// is behind it. An hour of slack covers small corrections (time sync, daylight saving). Best effort only: nothing offline
// can stop someone who sets the clock back and also edits our file.

export const CLOCK_SLACK_MS = 60 * 60 * 1000

/** True when `now` is more than the slack earlier than the last time we saw. */
export function clockWentBack(lastSeenMs, nowMs, slackMs = CLOCK_SLACK_MS) {
  return typeof lastSeenMs === 'number' && nowMs < lastSeenMs - slackMs
}

/** The value to remember after this launch: never earlier than what we had. */
export function nextLastSeen(lastSeenMs, nowMs) {
  return typeof lastSeenMs === 'number' && lastSeenMs > nowMs ? lastSeenMs : nowMs
}
