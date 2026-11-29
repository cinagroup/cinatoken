import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import {
	CinaTokenApiError,
	createCinaTokenApi,
	type CinaTokenApi,
} from '../api'
import type { AuthCheck, PortalMe } from '../contracts'
import { CinaTokenSessionController } from '../session'
import { deferred, testUser, testWorkspaceContext } from '../test-fixtures'
import { bindConsoleToPortal } from './console-portal-binding'
import { CinaTokenConsoleSessionController } from './console-session'

const verified: AuthCheck = {
	authenticated: true,
	verification: 'verified',
	principalType: 'console',
	subject: testUser.subject,
}

function fixture(t: TestContext, overrides: Partial<CinaTokenApi> = {}) {
	const calls = { me: 0, console: 0 }
	const api: CinaTokenApi = {
		...createCinaTokenApi(async () => assert.fail('No network calls')),
		me: async (options) => {
			calls.me++
			return overrides.me ? overrides.me(options) : testUser
		},
		workspaces: async () => testWorkspaceContext(),
		authCheck: async (options) => {
			calls.console++
			assert.equal(portal.getSnapshot().isRefreshing, false)
			return overrides.authCheck ? overrides.authCheck(options) : verified
		},
	}
	const portal = new CinaTokenSessionController(api)
	const console = new CinaTokenConsoleSessionController(api)
	const binding = bindConsoleToPortal(console, portal)
	t.after(() => {
		binding.detach()
		console.dispose()
		portal.dispose()
	})
	return { portal, console, binding, calls }
}

test('one console check follows each completed portal refresh, with synchronous revocation first', async (t) => {
	const overrides: Partial<CinaTokenApi> = {}
	const f = fixture(t, overrides)
	await f.portal.refresh()
	await setImmediate()
	assert.equal(f.console.getSnapshot().canWrite, true)
	assert.deepEqual(f.calls, { me: 1, console: 1 })
	const identity = deferred<PortalMe>()
	overrides.me = () => identity.promise
	const pending = f.portal.refresh()
	assert.equal(f.console.getSnapshot().canWrite, false)
	assert.equal(f.console.getSnapshot().identity, null)
	await setImmediate()
	assert.equal(
		f.calls.console,
		1,
		'no speculative console check during portal refresh'
	)
	identity.resolve(testUser)
	await pending
	await setImmediate()
	assert.deepEqual(f.calls, { me: 2, console: 2 })
	assert.equal(f.console.getSnapshot().canWrite, true)
})

test('explicit retry awaits the single final console check instead of racing portal verification', async (t) => {
	const overrides: Partial<CinaTokenApi> = {}
	const f = fixture(t, overrides)
	await f.portal.refresh()
	await setImmediate()
	const check = deferred<AuthCheck>()
	const entered = deferred<void>()
	overrides.authCheck = () => {
		entered.resolve()
		return check.promise
	}
	let complete = false
	const retry = f.binding.revalidate().then(() => {
		complete = true
	})
	assert.equal(f.console.getSnapshot().canWrite, false)
	await entered.promise
	assert.equal(complete, false)
	assert.deepEqual(f.calls, { me: 2, console: 2 })
	check.resolve(verified)
	await retry
	assert.equal(f.console.getSnapshot().canWrite, true)
	assert.deepEqual(f.calls, { me: 2, console: 2 })
})

test('logout cancels an in-flight console check and ignores its late grant', async (t) => {
	const overrides: Partial<CinaTokenApi> = {}
	const f = fixture(t, overrides)
	await f.portal.refresh()
	await setImmediate()
	const check = deferred<AuthCheck>()
	const entered = deferred<AbortSignal | undefined>()
	overrides.authCheck = (options) => {
		entered.resolve(options?.signal)
		return check.promise
	}
	const retry = f.binding.revalidate()
	const signal = await entered.promise
	f.portal.clear()
	assert.equal(signal?.aborted, true)
	assert.equal(f.console.getSnapshot().canWrite, false)
	await retry
	check.resolve(verified)
	await setImmediate()
	assert.equal(f.console.getSnapshot().identity, null)
	assert.equal(f.console.getSnapshot().canWrite, false)
})

test('a cookie identity change cannot inherit a previous subject even if its check finishes late', async (t) => {
	const overrides: Partial<CinaTokenApi> = {}
	const f = fixture(t, overrides)
	await f.portal.refresh()
	await setImmediate()
	const old = deferred<AuthCheck>()
	const entered = deferred<void>()
	overrides.authCheck = () => {
		entered.resolve()
		return old.promise
	}
	await f.portal.refresh()
	await entered.promise
	const next = { ...testUser, userId: 'user:bob', subject: 'cinaauth:bob' }
	overrides.me = async () => next
	overrides.authCheck = async () => ({ ...verified, subject: next.subject })
	await f.portal.refresh()
	await setImmediate()
	assert.equal(f.console.getSnapshot().identity?.subject, next.subject)
	assert.equal(f.console.getSnapshot().canWrite, true)
	old.resolve(verified)
	await setImmediate()
	assert.equal(f.console.getSnapshot().identity?.subject, next.subject)
	assert.deepEqual(f.calls, { me: 3, console: 3 })
})

test('console 403 remains forbidden even when the portal session is still authenticated', async (t) => {
	const overrides: Partial<CinaTokenApi> = {}
	const f = fixture(t, overrides)
	await f.portal.refresh()
	await setImmediate()
	overrides.authCheck = async () => {
		throw new CinaTokenApiError('Denied', 403, 'http')
	}
	await f.binding.revalidate()
	assert.equal(f.portal.getSnapshot().status, 'authenticated')
	assert.equal(f.console.getSnapshot().status, 'forbidden')
	assert.equal(f.console.getSnapshot().canWrite, false)
})

test('StrictMode-style detach and reattach reverify without retaining a detached listener', async (t) => {
	const f = fixture(t)
	await f.portal.refresh()
	await setImmediate()
	f.binding.detach()
	assert.equal(f.console.getSnapshot().canWrite, false)
	await f.portal.refresh()
	await setImmediate()
	assert.equal(f.calls.console, 1)
	const again = bindConsoleToPortal(f.console, f.portal)
	try {
		await setImmediate()
		assert.equal(f.calls.console, 2)
		assert.equal(f.console.getSnapshot().canWrite, true)
	} finally {
		again.detach()
	}
})
