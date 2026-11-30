/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { createElement } from 'react'
import { createInstance } from 'i18next'
import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { formatAnalyticsMoney } from './analytics/models/model-analytics-domain'
import { formatMoney } from './dashboard/dashboard-format'
import { AdminSettlementHint, AdminUsagePrice } from './settlement-information'
import { adminSettlementMessages } from './settlement-messages'

test('settlement guidance and distinct usage-price snapshot render in all four languages', async () => {
	const keys = Object.keys(adminSettlementMessages.en).sort()
	for (const locale of ['en', 'zh', 'ja', 'ko'] as const) {
		assert.deepEqual(Object.keys(adminSettlementMessages[locale]).sort(), keys)
		assert.ok(formatMoney(0.000001, 'USD', locale).includes('0.000001'))
		assert.ok(
			formatAnalyticsMoney(0.008277, 'USD', locale)?.includes('0.008277')
		)
		const i18n = createInstance()
		await i18n.init({
			lng: locale,
			resources: {
				[locale]: {
					translation: {
						cinatoken: { adminSettlement: adminSettlementMessages[locale] },
					},
				},
			},
			interpolation: { escapeValue: false },
		})
		const render = (element: ReturnType<typeof createElement>) =>
			renderToStaticMarkup(createElement(I18nextProvider, { i18n }, element))
		const hint = render(createElement(AdminSettlementHint))
		assert.ok(hint.includes(adminSettlementMessages[locale].hint))
		assert.ok(!hint.includes('cinatoken.adminSettlement'))
		const snapshot = render(
			createElement(AdminUsagePrice, { value: 0.000001, currency: 'USD' })
		)
		assert.ok(snapshot.includes(adminSettlementMessages[locale].priceSnapshot))
		assert.ok(snapshot.includes('0.000001'))
		assert.equal(
			render(createElement(AdminUsagePrice, { currency: 'USD' })),
			''
		)
		assert.ok(
			render(
				createElement(AdminUsagePrice, { value: 1, currency: null })
			).includes('—')
		)
	}
})
