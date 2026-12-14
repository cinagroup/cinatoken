/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import type { CatalogModel } from '../catalog-contracts'
import { priceOverview } from '../catalog-view-model'

export function tokenRates(model: CatalogModel) {
	const profile = model.pricing_profile
	if (!profile) return null
	const [row] = priceOverview(profile)
	if (row?.unit !== 'token' || row.input === null || row.output === null)
		return null
	if (profile.tiers.length !== 1 || profile.tiers[0].upto !== null)
		return 'tiered'
	return { input: row.input, output: row.output }
}

export const exampleUsage = { input: 10_000, output: 1_000 }
export function estimateCall(model: CatalogModel) {
	const rates = tokenRates(model)
	if (!rates || rates === 'tiered' || rates.input < 0 || rates.output < 0)
		return null
	const max = model.max_tokens,
		context = model.context_window
	if (
		(max !== null && max < exampleUsage.output) ||
		(context !== null && context < exampleUsage.input + exampleUsage.output)
	)
		return null
	const input = rates.input * (exampleUsage.input / 1_000_000)
	const output = rates.output * (exampleUsage.output / 1_000_000)
	return { input, output, total: input + output }
}

export function formatRate(value: number, currency: string, locale: string) {
	const precision =
		value !== 0 && Math.abs(value) < 0.000001
			? { maximumSignificantDigits: 6 }
			: { minimumFractionDigits: 2, maximumFractionDigits: 8 }
	return new Intl.NumberFormat(locale, {
		style: 'currency',
		currency,
		currencyDisplay: 'narrowSymbol',
		...precision,
	}).format(value)
}
