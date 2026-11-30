/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { z } from 'zod'
import assert from 'node:assert/strict'
import test from 'node:test'
import { CinaTokenApiError } from '../api'
import { createCinaTokenAdminApi } from './api'
import { adminSettlementRead } from './settlement-read'

const aggregate = z.strictObject({
	success: z.literal(true),
	data: z.object({ charged_cost: z.number().finite() }),
})
const log = {
	id: 'gen-test',
	input_tokens: 0,
	output_tokens: 0,
	cache_read_tokens: 0,
	cache_write_tokens: 0,
	metered_cost: 0,
	charged_cost: 0,
	status: 'error',
	created_at: '2026-11-29T12:00:00.000Z',
}

test('all console charge aggregates opt in and reject unconfirmed amounts', () => {
	for (const path of [
		'/api/admin/stats?range=1d',
		'/api/admin/analytics/models',
		'/api/admin/analytics/providers',
		'/api/admin/analytics/users',
		'/api/admin/analytics/keys?user_id=alice',
		'/api/admin/analytics/reliability',
		'/api/admin/request-logs/summary?group_by=status',
	]) {
		const read = adminSettlementRead(path, aggregate)
		assert.equal(
			new URL(read.path, 'https://example.invalid').searchParams.get(
				'charge_basis'
			),
			'settled'
		)
		assert.equal(
			read.schema.parse({
				success: true,
				chargeBasis: 'settled',
				data: { charged_cost: 0.008277 },
			}).data.charged_cost,
			0.008277
		)
		for (const chargeBasis of [undefined, null, 'priced', 'SETTLED'])
			assert.equal(
				read.schema.safeParse({
					success: true,
					chargeBasis,
					data: { charged_cost: 0.00002 },
				}).success,
				false,
				path
			)
		assert.equal(
			read.schema.safeParse({
				success: true,
				chargeBasis: 'settled',
				data: { charged_cost: 'invalid' },
			}).success,
			false
		)
		assert.equal(
			read.schema.safeParse({
				success: true,
				chargeBasis: 'settled',
				data: { charged_cost: 0.008277 },
				unexpected: 'still rejected by the strict domain envelope',
			}).success,
			false
		)
	}
})
test('list and user-detail log projections keep final and usage-priced amounts separate', () => {
	const shape = z.object({
		data: z.array(
			z.object({
				id: z.string(),
				charged_cost: z.number().finite(),
				priced_charged_cost: z.number().finite(),
			})
		),
	})
	for (const path of [
		'/api/admin/request-logs?page=2',
		'/api/admin/users/ext%3Acinaauth%2Fsubject/logs?page=1',
	]) {
		const read = adminSettlementRead(path, shape)
		const original = {
			chargeBasis: 'settled',
			data: [
				{ id: 'unknown', charged_cost: 0, settled_charged_cost: 0.008257 },
				{ id: 'free', charged_cost: 0.3, settled_charged_cost: 0 },
			],
		}
		assert.deepEqual(read.schema.parse(original).data, [
			{ id: 'unknown', charged_cost: 0.008257, priced_charged_cost: 0 },
			{ id: 'free', charged_cost: 0, priced_charged_cost: 0.3 },
		])
		assert.equal(original.data[0]!.charged_cost, 0)
		for (const row of [
			{ id: 'a', charged_cost: 0 },
			{ id: 'a', charged_cost: 0, settled_charged_cost: null },
			{ id: 'a', charged_cost: 0, settled_charged_cost: Infinity },
		])
			assert.equal(
				read.schema.safeParse({ chargeBasis: 'settled', data: [row] }).success,
				false
			)
	}
})
test('other resources, writes and external inputs keep their original transport contract', () => {
	for (const [path, method] of [
		['/api/admin/providers', 'GET'],
		['/api/user/activity', 'GET'],
		['/api/admin/stats', 'POST'],
		['https://other.invalid/api/admin/stats', 'GET'],
		['//other.invalid/api/admin/stats', 'GET'],
	]) {
		const read = adminSettlementRead(path!, aggregate, method)
		assert.equal(read.path, path)
		assert.equal(read.schema, aggregate)
	}
	for (const path of [
		'/api/admin/stats?charge_basis=priced',
		'/api/admin/stats?charge_basis=settled&charge_basis=settled',
	])
		assert.throws(() => adminSettlementRead(path, aggregate))
	assert.equal(
		new URL(
			adminSettlementRead('/api/admin/stats?charge_basis=settled', aggregate)
				.path,
			'https://example.invalid'
		).searchParams.getAll('charge_basis').length,
		1
	)
})
test('production Admin API negotiates exact detail and retains its narrow private projection', async () => {
	const calls: Array<{ path: string; init?: RequestInit }> = []
	const api = createCinaTokenAdminApi(async (input, init) => {
		calls.push({ path: String(input), init })
		return Response.json({
			success: true,
			chargeBasis: 'settled',
			data: {
				...log,
				settled_charged_cost: 0.008257,
				request_body: 'private body',
				provider_key_fingerprint: 'private fingerprint',
			},
		})
	})
	const detail = await api.requestLogById('gen-test')
	assert.equal(detail.charged_cost, 0.008257)
	assert.equal(detail.priced_charged_cost, 0)
	assert.equal('request_body' in detail, false)
	assert.equal('provider_key_fingerprint' in detail, false)
	assert.equal(
		calls[0]!.path,
		'/api/admin/request-logs/gen-test?charge_basis=settled'
	)
	assert.equal(calls[0]!.init?.credentials, 'same-origin')
})
test('production Admin API refuses old detail responses and incomplete final data', async () => {
	for (const payload of [
		{ success: true, data: log },
		{ success: true, chargeBasis: 'settled', data: log },
		{
			success: true,
			chargeBasis: 'settled',
			data: { ...log, settled_charged_cost: null },
		},
	]) {
		const api = createCinaTokenAdminApi(async () => Response.json(payload))
		await assert.rejects(
			() => api.requestLogById('gen-test'),
			(error: unknown) =>
				error instanceof CinaTokenApiError && error.code === 'invalid-response'
		)
	}
})
