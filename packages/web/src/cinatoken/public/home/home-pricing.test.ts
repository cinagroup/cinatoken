/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import assert from 'node:assert/strict'
import test from 'node:test'
import { PUBLIC_HTTP_FIXTURE_MODEL } from '../../public-server/public-http.fixture'
import { catalogModelSchema } from '../catalog-contracts'
import { buildCatalogExample, exampleProtocols } from '../code-examples'
import { estimateCall, formatRate, tokenRates } from './home-pricing'

const tier = {
	...PUBLIC_HTTP_FIXTURE_MODEL.pricing_profile.tiers[0],
	input_price: 0.3,
	output_price: 1.2,
}
const model = catalogModelSchema.parse({
	...PUBLIC_HTTP_FIXTURE_MODEL,
	pricing_profile: { tiers: [tier] },
	protocols: ['openai', 'anthropic', 'gemini'],
})

test('the home estimate uses per-million catalog rates and preserves small charges and zero', () => {
	const example = estimateCall(model)
	assert.ok(example)
	assert.equal(formatRate(example.input, 'USD', 'en'), '$0.003')
	assert.equal(formatRate(example.output, 'USD', 'en'), '$0.0012')
	assert.equal(formatRate(example.total, 'USD', 'en'), '$0.0042')
	assert.equal(formatRate(0.000000001, 'USD', 'en'), '$0.000000001')
	const free = { tiers: [{ ...tier, input_price: 0, output_price: 0 }] }
	assert.equal(estimateCall({ ...model, pricing_profile: free })?.total, 0)
})

test('omit estimates where a single rate or the example token counts do not apply', () => {
	const tiered = { tiers: [{ ...tier, upto: 500 }, tier] }
	assert.equal(tokenRates({ ...model, pricing_profile: tiered }), 'tiered')
	for (const pricing_profile of [
		tiered,
		null,
		{ tiers: [{ ...tier, upto: 1000 }] },
		{ tiers: [{ ...tier, input_price: -1 }] },
		{
			tiers: [],
			image_billing_mode: 'per_image' as const,
			image: { default: 1 },
		},
	])
		assert.equal(estimateCall({ ...model, pricing_profile }), null)
	assert.equal(estimateCall({ ...model, context_window: 10_999 }), null)
	assert.equal(estimateCall({ ...model, max_tokens: 999 }), null)
})

test('the home example uses the published ID and the shell environment only for supported text protocols', () => {
	assert.deepEqual(
		exampleProtocols({ ...model, output_modalities: ['image'] }),
		[]
	)
	assert.deepEqual(exampleProtocols({ ...model, max_tokens: 0 }), [
		'openai',
		'gemini',
	])
	for (const protocol of exampleProtocols(model)) {
		const code = buildCatalogExample(
			model,
			protocol,
			undefined,
			'Hello',
			'environment'
		)
		assert.ok(code)
		assert.match(code, /"Authorization: Bearer \$CINATOKEN_API_KEY"/)
		assert.ok(
			code.includes(
				protocol === 'gemini' ? encodeURIComponent(model.id) : model.id
			)
		)
		assert.doesNotMatch(code, /YOUR_API_KEY/)
	}
})
