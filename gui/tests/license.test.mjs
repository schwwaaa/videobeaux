import test from 'node:test'
import assert from 'node:assert/strict'
import { licenseScreen } from '../src/renderer/src/license/gate.js'

test('the window shows the loading state, the lock screen, or the app', () => {
  assert.equal(licenseScreen(null), 'loading')
  assert.equal(licenseScreen({ locked: true }), 'upgrade')
  assert.equal(licenseScreen({ locked: false }), 'app')
  assert.equal(licenseScreen({ locked: false, licensed: true, kind: 'license' }), 'app', 'a licensed build opens')
})
