/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { createElement, Fragment } from 'react'
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from '@tanstack/react-router'
import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { AdminLink } from './AdminLink'

test('standalone console links remain usable without a router context', () => {
	const html = renderToStaticMarkup(
		createElement(
			AdminLink,
			{ href: '/admin/users?email=a%2Bb', className: 'link' },
			'User'
		)
	)
	assert.match(html, /href="\/admin\/users\?email=a%2Bb"/)
	assert.match(html, /class="link"/)
})

test('router-backed domain URLs retain encoded identities, repeated filters, hashes and anchor attributes', async () => {
	const userHref = '/admin/users/ext%3Acinaauth%2Fsubject%3Fpart'
	const logsHref =
		'/admin/request-logs?user_email=a%2Bb%40example.test&status=error&tag=first&tag=second#request%2Fdetail'
	const root = createRootRoute()
	const index = createRoute({
		getParentRoute: () => root,
		path: '/admin',
		component: () =>
			createElement(
				Fragment,
				null,
				createElement(AdminLink, { href: userHref }, 'User'),
				createElement(
					AdminLink,
					{ href: logsHref, target: '_blank', rel: 'noopener' },
					'Logs'
				),
				createElement(
					AdminLink,
					{ href: '/admin/request-logs?format=csv', download: 'logs.csv' },
					'Download'
				)
			),
	})
	const users = createRoute({
		getParentRoute: () => root,
		path: '/admin/users/$userId',
	})
	const logs = createRoute({
		getParentRoute: () => root,
		path: '/admin/request-logs',
	})
	const router = createRouter({
		routeTree: root.addChildren([index, users, logs]),
		history: createMemoryHistory({ initialEntries: ['/admin'] }),
		isServer: true,
	})
	await router.load()
	const html = renderToStaticMarkup(createElement(RouterProvider, { router }))
	const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((match) =>
		match[1].replaceAll('&amp;', '&')
	)
	assert.equal(hrefs[0], userHref)
	const url = new URL(hrefs[1], 'https://console.example.test')
	assert.equal(url.pathname, '/admin/request-logs')
	assert.equal(url.searchParams.get('user_email'), 'a+b@example.test')
	assert.equal(url.searchParams.get('status'), 'error')
	assert.deepEqual(router.options.parseSearch(url.search).tag, [
		'first',
		'second',
	])
	assert.equal(url.hash, '#request%2Fdetail')
	assert.match(html, /target="_blank"/)
	assert.match(html, /rel="noopener"/)
	assert.match(html, /download="logs.csv"/)
})
