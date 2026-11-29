import assert from 'node:assert/strict'
import { test } from 'node:test'
import { subscribeSessionActivation } from './session-visibility'

class VisibilityDocument extends EventTarget {
	visibilityState: DocumentVisibilityState = 'visible'
	focused = true
	hasFocus = (): boolean => this.focused
}

for (const order of ['focus-first', 'visibility-first'] as const)
	test(`one activation for paired browser events: ${order}`, () => {
		const window = new EventTarget()
		const document = new VisibilityDocument()
		let calls = 0
		const detach = subscribeSessionActivation(window, document, () => calls++)
		assert.equal(
			calls,
			0,
			'initial verification belongs to the session provider'
		)
		document.visibilityState = 'hidden'
		document.focused = false
		window.dispatchEvent(new Event('blur'))
		document.dispatchEvent(new Event('visibilitychange'))
		assert.equal(calls, 0)
		document.visibilityState = 'visible'
		document.focused = true
		const focus = () => window.dispatchEvent(new Event('focus'))
		const visibility = () =>
			document.dispatchEvent(new Event('visibilitychange'))
		if (order === 'focus-first') {
			focus()
			visibility()
		} else {
			visibility()
			focus()
		}
		assert.equal(calls, 1)
		focus()
		visibility()
		assert.equal(calls, 1, 'duplicate events do not restart verification')
		window.dispatchEvent(new Event('blur'))
		focus()
		assert.equal(
			calls,
			2,
			'every real return refreshes, without a time-based cache'
		)
		detach()
		window.dispatchEvent(new Event('blur'))
		focus()
		visibility()
		assert.equal(calls, 2)
	})

test('visible but unfocused does not refresh until the window receives focus', () => {
	const window = new EventTarget()
	const document = new VisibilityDocument()
	document.visibilityState = 'hidden'
	document.focused = false
	let calls = 0
	const detach = subscribeSessionActivation(window, document, () => calls++)
	window.dispatchEvent(new Event('focus'))
	assert.equal(calls, 0)
	document.visibilityState = 'visible'
	document.dispatchEvent(new Event('visibilitychange'))
	assert.equal(calls, 0)
	document.focused = true
	window.dispatchEvent(new Event('focus'))
	assert.equal(calls, 1)
	detach()
})
