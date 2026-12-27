/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { z } from 'zod'

/** Keep only a single valid pairing ID across sign-in, including the header sign-in button. */
export function portalCallbackPath(
	{ pathname, search }: Pick<Location, 'pathname' | 'search'>,
	fallback = pathname
) {
	if (pathname !== '/account') return fallback
	const values = new URLSearchParams(search).getAll('seek')
	const id = z.string().uuid().safeParse(values[0])
	return values.length === 1 && id.success
		? '/account?seek=' + id.data
		: '/account'
}
