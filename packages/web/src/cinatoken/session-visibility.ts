/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
type VisibilityDocument = EventTarget & {
	readonly visibilityState: DocumentVisibilityState
	hasFocus: () => boolean
}

/** One refresh per return to the app, whether visibility or focus arrives first. */
export function subscribeSessionActivation(
	windowTarget: EventTarget,
	documentTarget: VisibilityDocument,
	onActivate: () => void
): () => void {
	let active =
		documentTarget.visibilityState === 'visible' && documentTarget.hasFocus()
	const blur = (): void => {
		active = false
	}
	const focus = (): void => {
		if (documentTarget.visibilityState !== 'visible' || active) return
		active = true
		onActivate()
	}
	const visibility = (): void => {
		if (documentTarget.visibilityState !== 'visible') blur()
		else if (documentTarget.hasFocus()) focus()
	}
	windowTarget.addEventListener('focus', focus)
	windowTarget.addEventListener('blur', blur)
	documentTarget.addEventListener('visibilitychange', visibility)
	return () => {
		windowTarget.removeEventListener('focus', focus)
		windowTarget.removeEventListener('blur', blur)
		documentTarget.removeEventListener('visibilitychange', visibility)
	}
}
