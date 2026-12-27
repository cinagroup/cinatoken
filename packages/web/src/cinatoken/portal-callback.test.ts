/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import assert from 'node:assert/strict'
import test from 'node:test'
import { portalCallbackPath } from './portal-callback'

test('portal login preserves a single pairing ID only on the account overview', () => {
	const id = crypto.randomUUID()
	const search = '?outside=ignored&seek=' + id
	const pathname = '/account'
	assert.equal(
		portalCallbackPath({ pathname, search }),
		pathname + '?seek=' + id
	)
	assert.equal(
		portalCallbackPath({ pathname, search: search + '&seek=' + id }),
		pathname
	)
	assert.equal(
		portalCallbackPath({ pathname, search: '?seek=invalid' }),
		pathname
	)
	const other = { pathname: '/account/keys', search }
	assert.equal(portalCallbackPath(other), other.pathname)
	assert.equal(portalCallbackPath(other, pathname), pathname)
})
