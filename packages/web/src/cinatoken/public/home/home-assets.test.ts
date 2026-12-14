/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { homeAssets } from './home-assets'
import { readMark } from './orbit/geometry'

test('home images and geometry use their content digest in release URLs', () => {
	for (const path of Object.values(homeAssets)) {
		const file = new URL(
			path.replace('/web-assets/', '../../../../public/'),
			import.meta.url
		)
		const data = readFileSync(file)
		const digest = createHash('sha256').update(data).digest('hex').slice(0, 12)
		assert.ok(path.includes('.' + digest + '.'))
		if (path !== homeAssets.mesh) continue
		const bytes = Uint8Array.from(data).buffer
		const { points, indices } = readMark(bytes)
		assert.ok(indices.every((index) => index < points.length / 7))
		assert.throws(() => readMark(bytes.slice(0, -2)), /Invalid mark geometry/)
	}
})
