import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createCinaTokenApi } from './api'
import { CinaTokenSessionController } from './session'
import {
	createSessionChangeClient,
	notifySessionChanged,
	subscribeSessionChanges,
	type SessionChange,
} from './session-events'
import { testUser, testWorkspaceContext } from './test-fixtures'

function browser(t: TestContext, optionalTransportsUnavailable = false) {
	const window = new EventTarget()
	const cleanup: (() => void)[] = []
	const restore: (() => void)[] = []
	t.after(() => {
		for (const detach of cleanup) detach()
		for (const reset of restore) reset()
	})
	const stored: { key: string; value: string }[] = []
	const channels: Channel[] = []
	const storage = (key: string, newValue: string | null) => {
		const event = new Event('storage')
		Object.assign(event, { key, newValue })
		window.dispatchEvent(event)
	}
	class Channel {
		onmessage: ((event: MessageEvent<unknown>) => void) | null = null
		closed = false
		constructor(readonly name: string) {
			if (optionalTransportsUnavailable) throw new Error('Unavailable')
			channels.push(this)
		}
		postMessage(message: unknown) {
			for (const channel of channels) {
				if (channel !== this && !channel.closed)
					channel.onmessage?.(new MessageEvent('message', { data: message }))
			}
		}
		close() {
			this.closed = true
		}
	}
	const replacements = {
		window,
		BroadcastChannel: Channel,
		localStorage: {
			setItem(key: string, value: string) {
				if (optionalTransportsUnavailable) throw new Error('Unavailable')
				stored.push({ key, value })
				storage(key, value)
			},
			removeItem(key: string) {
				storage(key, null)
			},
		},
	}
	for (const [key, value] of Object.entries(replacements)) {
		const previous = Object.getOwnPropertyDescriptor(globalThis, key)
		Object.defineProperty(globalThis, key, { configurable: true, value })
		restore.push(() => {
			if (previous) Object.defineProperty(globalThis, key, previous)
			else Reflect.deleteProperty(globalThis, key)
		})
	}
	return {
		after: (detach: () => void) => cleanup.push(detach),
		stored,
		channels,
		replay(message: unknown) {
			window.dispatchEvent(
				new CustomEvent('cinatoken:session-changed', { detail: message })
			)
			for (const channel of channels)
				if (!channel.closed)
					channel.onmessage?.(new MessageEvent('message', { data: message }))
			storage('cinatoken:session-event:v1', JSON.stringify(message))
		},
	}
}

test('constructing a session change client performs no browser I/O', () => {
	assert.ok(createSessionChangeClient())
})

for (const change of ['login', 'workspace', 'logout'] as const)
	test(`only the originating session ignores its own ${change} notification and transport echoes`, (t) => {
		const b = browser(t)
		const origin = createSessionChangeClient()
		const other = createSessionChangeClient()
		const own: SessionChange[] = [],
			remote: SessionChange[] = [],
			legacy: SessionChange[] = []
		b.after(origin.subscribe((change) => own.push(change)))
		b.after(other.subscribe((change) => remote.push(change)))
		b.after(subscribeSessionChanges((change) => legacy.push(change)))
		origin.notify(change)
		const payload = JSON.parse(b.stored[0].value) as Record<string, unknown>
		assert.deepEqual(Object.keys(payload).sort(), ['change', 'id', 'type'])
		assert.equal(payload.change, change)
		b.replay(payload)
		assert.deepEqual(own, [])
		assert.deepEqual(remote, [change])
		assert.deepEqual(legacy, [change])
		notifySessionChanged(change)
		assert.deepEqual(
			own,
			[change],
			'independent same-window publishers remain observable'
		)
		assert.deepEqual(remote, [change, change])
		assert.deepEqual(legacy, [change, change])
	})

test('local delivery works when storage and BroadcastChannel are unavailable', (t) => {
	const b = browser(t, true)
	const origin = createSessionChangeClient()
	const other = createSessionChangeClient()
	const own: SessionChange[] = [],
		remote: SessionChange[] = []
	b.after(origin.subscribe((change) => own.push(change)))
	b.after(other.subscribe((change) => remote.push(change)))
	origin.notify('workspace')
	notifySessionChanged('logout')
	assert.deepEqual(own, ['logout'])
	assert.deepEqual(remote, ['workspace', 'logout'])
})

test('a detached client receives nothing and can remount without processing its own delayed echo', (t) => {
	const b = browser(t)
	const client = createSessionChangeClient()
	const received: SessionChange[] = []
	const detach = client.subscribe((change) => received.push(change))
	client.notify('workspace')
	const ownMessage = JSON.parse(b.stored[0].value) as unknown
	detach()
	notifySessionChanged('logout')
	assert.equal(received.length, 0)
	assert.ok(b.channels.every((channel) => channel.closed))
	const detachAgain = client.subscribe((change) => received.push(change))
	b.replay(ownMessage)
	b.replay({
		type: 'cinatoken:session-changed',
		change: 'login',
		id: 'old-tab',
	})
	assert.deepEqual(received, ['login'])
	detachAgain()
	assert.ok(b.channels.every((channel) => channel.closed))
})

test('confirmed workspace changes avoid a second source read while other sessions revalidate, log out and log back in', async (t) => {
	const b = browser(t)
	let selected = 'personal:alice'
	const counts = [0, 1].map(() => ({ identity: 0, workspace: 0, writes: 0 }))
	const clients = [createSessionChangeClient(), createSessionChangeClient()]
	const sessions = counts.map(
		(count) =>
			new CinaTokenSessionController({
				...createCinaTokenApi(),
				me: async () => {
					count.identity++
					return testUser
				},
				workspaces: async () => {
					count.workspace++
					return testWorkspaceContext(selected)
				},
				switchWorkspace: async (id) => {
					count.writes++
					selected = id
					return testWorkspaceContext(id)
				},
				logout: async () => undefined,
			})
	)
	const pending: Promise<void>[] = []
	clients.forEach((client, i) => {
		b.after(
			client.subscribe((change) => {
				if (change === 'logout') sessions[i].clear()
				else pending.push(sessions[i].revalidateScope())
			})
		)
	})
	await Promise.all(sessions.map((session) => session.refresh()))
	await sessions[0].switchWorkspace('workspace:team')
	clients[0].notify('workspace')
	assert.equal(sessions[0].getSnapshot().status, 'authenticated')
	assert.equal(sessions[1].getSnapshot().status, 'loading')
	await Promise.all(pending.splice(0))
	assert.deepEqual(counts, [
		{ identity: 1, workspace: 1, writes: 1 },
		{ identity: 2, workspace: 2, writes: 0 },
	])
	assert.ok(
		sessions.every(
			(session) =>
				session.getSnapshot().workspaceContext?.currentWorkspace.id === selected
		)
	)
	await sessions[0].logout()
	clients[0].notify('logout')
	assert.ok(
		sessions.every(
			(session) => session.getSnapshot().status === 'unauthenticated'
		)
	)
	await sessions[0].refresh()
	const confirmed = { ...counts[0] }
	clients[0].notify('login')
	await Promise.all(pending.splice(0))
	assert.deepEqual(counts[0], confirmed)
	assert.equal(sessions[1].getSnapshot().status, 'authenticated')
	assert.deepEqual(counts[1], { identity: 3, workspace: 3, writes: 0 })
})
