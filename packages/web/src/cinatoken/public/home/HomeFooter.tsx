/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useTranslation } from 'react-i18next'
import { PublicBrandIdentity } from '../../brand-logo'
import { FrontendLinks } from '../FrontendLinks'
import { PublicAuthAccessLink } from '../auth/PublicAuthAccessLink'
import { usePublicLocation } from '../ssr/public-location'
import {
	publicContentHref,
	publicDocsHref,
	PUBLIC_GITHUB_URL,
} from './home-links'

export function HomeFooter() {
	const { t } = useTranslation()
	const { locale, href } = usePublicLocation()
	return (
		<footer className='text-muted-foreground flex flex-wrap items-start justify-between gap-6 border-t py-8 text-xs leading-6'>
			<div className='flex flex-wrap items-baseline gap-x-4 gap-y-1'>
				<PublicBrandIdentity />
				<p>{t('cinatoken.home.footer.description')}</p>
			</div>
			<div className='space-y-3 sm:text-right'>
				<nav
					aria-label={t('cinatoken.public.publicNavigation')}
					className='[&_a:hover]:text-foreground flex flex-wrap gap-x-5 gap-y-2 sm:justify-end [&_a:hover]:underline'
				>
					<a href={href('/providers')}>
						{t('cinatoken.public.providersTitle')}
					</a>
					<a href={href('/rankings')}>{t('cinatoken.public.rankingsTitle')}</a>
					<a href={href('/benchmarks')}>
						{t('cinatoken.public.benchmarksTitle')}
					</a>
					<a href={href('/chat')}>{t('cinatoken.home.header.chat')}</a>
					<PublicAuthAccessLink
						options={{ intent: 'portal', callbackPath: '/account' }}
						href='/account'
					>
						{t('cinatoken.shell.account')}
					</PublicAuthAccessLink>
					<PublicAuthAccessLink
						options={{ intent: 'admin', callbackPath: '/admin' }}
						href='/admin'
					>
						{t('cinatoken.shell.admin')}
					</PublicAuthAccessLink>
				</nav>
				<nav
					aria-label={t('cinatoken.home.footer.navigation')}
					className='flex flex-wrap gap-x-5 gap-y-2'
				>
					<a
						href={PUBLIC_GITHUB_URL}
						target='_blank'
						rel='noopener noreferrer'
						className='hover:text-foreground focus-visible:outline-ring rounded-sm underline underline-offset-4'
					>
						GitHub
					</a>
					<a
						href={publicDocsHref(locale)}
						className='hover:text-foreground focus-visible:outline-ring rounded-sm underline underline-offset-4'
					>
						{t('cinatoken.home.nav.docs')}
					</a>
					<a
						href={publicContentHref('updates', locale)}
						className='hover:text-foreground rounded-sm underline underline-offset-4'
					>
						{t('cinatoken.home.nav.updates')}
					</a>
					<a
						href={publicContentHref('reference/catalog/models', locale)}
						className='hover:text-foreground rounded-sm underline underline-offset-4'
					>
						{t('cinatoken.home.nav.reference')}
					</a>
					<FrontendLinks />
				</nav>
				<p>© 2026 CinaGroup</p>
			</div>
		</footer>
	)
}
