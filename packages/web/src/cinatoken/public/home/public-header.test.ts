/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { createElement } from 'react'
import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { buildAuthStartPath } from '../../auth-popup-contract'
import { publicCatalogHttpFixture } from '../../public-server/public-http.fixture'
import { createPublicCatalogApi } from '../catalog-api'
import { PublicApplication } from '../ssr/public-application'
import { createPublicI18n } from '../ssr/public-i18n'
import { PUBLIC_LOCALES } from '../ssr/public-location'
import {
	createPublicRequestApp,
	preparePublicRequest,
} from '../ssr/public-request-app'
import { PublicHeader } from './PublicHeader'
import { publicDocsHref } from './home-links'
import { navigationMessages } from './navigation-messages'

function assertCatalogSearch(html: string, path: string, label: string): void {
	const forms = html.match(/<form\b[^>]*>[\s\S]*?<\/form>/g) ?? []
	assert.ok(forms.length)
	for (const form of forms) {
		assert.ok(form.includes(`action="${path}"`))
		assert.match(form, /method="get"/)
		assert.match(form, /<input\b[^>]*name="q"/)
		assert.ok(form.includes(`aria-label="${label}"`))
	}
}

for (const locale of PUBLIC_LOCALES) {
	test(`public header keeps ${locale} catalog searches and navigation local, with bare private routes`, async () => {
		const app = createPublicRequestApp({
			url: `https://public-header.test/${locale}/models`,
			publicOrigin: 'https://public-header.test',
			locale,
			api: createPublicCatalogApi(async (input) =>
				Response.json(publicCatalogHttpFixture(String(input)))
			),
		})
		try {
			await preparePublicRequest(app)
			const html = renderToStaticMarkup(
				createElement(PublicApplication, { app })
			)
			const header = html.match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0]
			assert.ok(header)
			assertCatalogSearch(
				header,
				`/${locale}/models`,
				navigationMessages[locale].search
			)
			for (const path of [
				'models',
				'providers',
				'compare',
				'rankings',
				'benchmarks',
				'chat',
			]) {
				assert.ok(header.includes(`href="/${locale}/${path}"`), path)
			}
			for (const path of [publicDocsHref(locale), '/account', '/admin']) {
				assert.ok(header.includes(`href="${path}"`), path)
			}
			const login = buildAuthStartPath({
				intent: 'portal',
				callbackPath: '/account',
			})
			assert.ok(header.includes(`href="${login.replaceAll('&', '&amp;')}"`))
			for (const preference of ['theme', 'locale']) {
				assert.equal(
					header.split(`data-cinatoken-public-preference="${preference}"`)
						.length,
					2
				)
			}
			assert.doesNotMatch(
				header,
				/cinatoken\.(home|shell|public)\.|presentation=popup/
			)
		} finally {
			app.dispose()
		}
	})
}

test('local browser shell renders search without public SSR or popup providers', () => {
	const html = renderToStaticMarkup(
		createElement(
			I18nextProvider,
			{ i18n: createPublicI18n('zh') },
			createElement(PublicHeader, {
				preferences: 'localPreferences',
				session: 'localSession',
			})
		)
	)
	assertCatalogSearch(html, '/models', navigationMessages.zh.search)
	assert.match(html, /href="\/models"/)
	assert.match(html, /href="\/zh\/docs\/"/)
	assert.match(html, /localPreferences/)
	assert.match(html, /localSession/)
})
