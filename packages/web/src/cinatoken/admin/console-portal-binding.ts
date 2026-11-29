/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import type { CinaTokenSessionController } from '../session'
import {
	consoleIdentityForPortal,
	consoleMatchesPortal,
} from './console-identity'
import type { CinaTokenConsoleSessionController } from './console-session'

type PortalStore = Pick<
	CinaTokenSessionController,
	'getSnapshot' | 'subscribe' | 'revalidateScope'
>

/** Observe every portal transition synchronously, including React-batched refreshes. */
export function bindConsoleToPortal(
	console: CinaTokenConsoleSessionController,
	portal: PortalStore
): { revalidate: () => Promise<void>; detach: () => void } {
	let detached = false
	let pendingCheck = Promise.resolve()
	const synchronize = (): void => {
		if (detached) return
		const identity = consoleIdentityForPortal(portal.getSnapshot())
		if (!identity) {
			console.clear()
			return
		}
		const previous = console.getSnapshot()
		console.setIdentity(identity)
		if (!consoleMatchesPortal(previous, identity))
			pendingCheck = console.refresh()
	}
	const unsubscribe = portal.subscribe(synchronize)
	synchronize()
	return {
		revalidate: async () => {
			if (detached) return
			console.clear()
			// The portal's completed check starts exactly one subject-bound console check.
			await portal.revalidateScope()
			if (!detached) await pendingCheck
		},
		detach: () => {
			detached = true
			unsubscribe()
			console.clear()
		},
	}
}
