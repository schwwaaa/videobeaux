import test from 'node:test'
import assert from 'node:assert/strict'
import { clockWentBack, nextLastSeen, CLOCK_SLACK_MS } from '../src/main/license-clock.js'
import { licenseScreen } from '../src/renderer/src/license/gate.js'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const day0 = Date.parse('2026-11-01T12:00:00Z')

test('a clock that moves forward, or stays put, is never flagged', () => {
  assert.equal(clockWentBack(null, day0), false, 'no record yet')
  assert.equal(clockWentBack(day0, day0), false)
  assert.equal(clockWentBack(day0, day0 + 5 * DAY), false)
})

test('a small step back within the slack (time sync, daylight saving) is allowed', () => {
  assert.equal(clockWentBack(day0, day0 - HOUR / 2), false)
  assert.equal(clockWentBack(day0, day0 - CLOCK_SLACK_MS), false, 'exactly the slack is still fine')
})

test('a clock set back by more than the slack is flagged', () => {
  assert.equal(clockWentBack(day0, day0 - CLOCK_SLACK_MS - 1), true)
  assert.equal(clockWentBack(day0, day0 - 3 * DAY), true)
})

test('the remembered time only moves forward', () => {
  assert.equal(nextLastSeen(null, day0), day0, 'first launch records now')
  assert.equal(nextLastSeen(day0, day0 + DAY), day0 + DAY, 'a later launch moves it on')
  assert.equal(nextLastSeen(day0, day0 - HOUR), day0, 'a slightly earlier clock keeps the later value')
})

test('the window shows the loading state, the upgrade screen, or the app', () => {
  assert.equal(licenseScreen(null), 'loading')
  assert.equal(licenseScreen({ locked: true }), 'upgrade')
  assert.equal(licenseScreen({ locked: false }), 'app')
  assert.equal(licenseScreen({ locked: false, trial: true, trialDaysLeft: 12 }), 'app', 'a trial is open, with a banner')
})
