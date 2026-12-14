/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useId } from 'react'
import { ArrowRight, KeyRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PublicAuthAccessLink } from './public/auth/PublicAuthAccessLink'
import { API_ORIGIN } from './public/code-examples'
import { HomeCatalog } from './public/home/HomeCatalog'
import { HomeCopyButton } from './public/home/HomeCopyButton'
import { HomeFooter } from './public/home/HomeFooter'
import { HomeOrbit } from './public/home/HomeOrbit'
import { HomeProductSections } from './public/home/HomeProductSections'
import { usePublicLocation } from './public/ssr/public-location'

const baseUrl = API_ORIGIN + '/v1'
export function HomePage() {
	const { t } = useTranslation()
	const { href, locale } = usePublicLocation()
	const title = useId()
	return (
		<div className='ct-home' lang={locale}>
			<section aria-labelledby={title} className='ct-hero'>
				<div className='ct-intro'>
					<h1 id={title}>
						{t('cinatoken.home.hero.title')}
						<br />
						{t('cinatoken.home.hero.secondLine')}
					</h1>
					<p>{t('cinatoken.home.hero.description')}</p>
					<div className='ct-actions'>
						<PublicAuthAccessLink
							options={{ intent: 'portal', callbackPath: '/account/keys' }}
							href='/account/keys'
							className='bg-[#33d8f4] text-[#06090a] hover:bg-[#74e6fa]'
						>
							<KeyRound aria-hidden='true' />
							{t('cinatoken.home.hero.getKey')}
						</PublicAuthAccessLink>
						<a
							href={href('/models')}
							className='hover:bg-muted border border-neutral-500 dark:hover:bg-[#1a1a1a]'
						>
							{t('cinatoken.shell.browseModels')}
							<ArrowRight aria-hidden='true' />
						</a>
					</div>
					<div className='ct-address'>
						<span>{t('cinatoken.home.hero.address')}</span>
						<div className='flex items-center gap-1'>
							<code className='select-all'>{baseUrl}</code>
							<HomeCopyButton
								value={baseUrl}
								label={t('cinatoken.home.hero.copyAddress')}
							/>
						</div>
					</div>
				</div>
				<HomeOrbit />
			</section>
			<HomeCatalog />
			<HomeProductSections />
			<HomeFooter />
		</div>
	)
}
