/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { z } from 'zod'

const aggregatePaths = new Set([
	'/api/admin/stats',
	'/api/admin/analytics/models',
	'/api/admin/analytics/providers',
	'/api/admin/analytics/users',
	'/api/admin/analytics/keys',
	'/api/admin/analytics/reliability',
	'/api/admin/request-logs/summary',
])
function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Console amounts require an explicit final-debit acknowledgement before domain parsing. */
export function adminSettlementRead<T>(
	path: string,
	schema: z.ZodType<T>,
	method = 'GET'
): { path: string; schema: z.ZodType<T> } {
	if (
		method.toUpperCase() !== 'GET' ||
		!path.startsWith('/') ||
		path.startsWith('//')
	)
		return { path, schema }
	const url = new URL(path, 'https://cinatoken.invalid')
	const list =
		url.pathname === '/api/admin/request-logs' ||
		/^\/api\/admin\/users\/[^/]+\/logs$/u.test(url.pathname)
	const detail =
		!aggregatePaths.has(url.pathname) &&
		/^\/api\/admin\/request-logs\/[^/]+$/u.test(url.pathname)
	if (!aggregatePaths.has(url.pathname) && !list && !detail)
		return { path, schema }
	const basis = url.searchParams.getAll('charge_basis')
	if (basis.length > 1 || (basis.length === 1 && basis[0] !== 'settled'))
		throw new TypeError('Invalid console charge basis')
	url.searchParams.set('charge_basis', 'settled')
	const checked = z.unknown().transform((value, context) => {
		function invalid(): never {
			context.addIssue({
				code: 'custom',
				message: 'Final settlement data is unconfirmed',
			})
			return z.NEVER
		}
		if (!record(value) || value.chargeBasis !== 'settled') return invalid()
		// The acknowledgement belongs to this transport, not the domain envelope.
		const envelope = { ...value }
		delete envelope.chargeBasis
		let projected: unknown = envelope
		function projectLog(log: unknown): Record<string, unknown> {
			if (!record(log) || log.settled_charged_cost === undefined)
				return invalid()
			return {
				...log,
				priced_charged_cost: log.charged_cost,
				charged_cost: log.settled_charged_cost,
			}
		}
		if (list) {
			if (!Array.isArray(value.data)) return invalid()
			projected = { ...envelope, data: value.data.map(projectLog) }
		} else if (detail) {
			projected = { ...envelope, data: projectLog(value.data) }
		}
		const result = schema.safeParse(projected)
		if (!result.success) return invalid()
		return result.data
	})
	return { path: url.pathname + url.search, schema: checked }
}
