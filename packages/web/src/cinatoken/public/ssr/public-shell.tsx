/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useEffect } from 'react'
import { Outlet, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { LoginOptions } from '../../auth-popup-contract'
import { FrontendLinks } from '../FrontendLinks'
import { PublicAuthAccessLink } from '../auth/PublicAuthAccessLink'
import { PublicAuthStatus } from '../auth/PublicAuthStatus'
import { PublicHeader } from '../home/PublicHeader'
import { PUBLIC_LOCALES, usePublicLocation } from './public-location'

function PublicThemeControl() {
	const { t } = useTranslation()
	return (
		<label className='text-sm'>
			<span className='sr-only'>{t('cinatoken.shell.theme')}</span>
			<select
				className='bg-background h-9 rounded-[6px] border px-2 text-sm'
				data-cinatoken-public-preference='theme'
				defaultValue='system'
			>
				<option value='system'>{t('cinatoken.shell.systemTheme')}</option>
				<option value='light'>{t('cinatoken.shell.lightTheme')}</option>
				<option value='dark'>{t('cinatoken.shell.darkTheme')}</option>
			</select>
		</label>
	)
}

const names = { en: 'English', zh: '简体中文', ja: '日本語', ko: '한국어' }
const accountAccess: LoginOptions = {
	intent: 'portal',
	callbackPath: '/account',
}
export function PublicShell() {
	const { t } = useTranslation()
	const location = usePublicLocation()
	useEffect(() => {
		const preferences = window.cinatokenPublicPreferences
		if (!preferences) return
		preferences.syncControls()
		document.documentElement.dataset.cinatokenPublicHydration = 'ready'
		return () => {
			delete document.documentElement.dataset.cinatokenPublicHydration
		}
	}, [])
	const isHome = useRouterState({
		select: (state) =>
			state.matches.some(
				(match) => match.routeId === '/' && match.status === 'success'
			),
	})
	return (
		<div className='ct-public min-h-svh'>
			<a
				href='#main-content'
				className='bg-primary text-primary-foreground sr-only rounded-[6px] px-4 py-2 focus:not-sr-only focus:fixed focus:z-50'
			>
				{t('cinatoken.shell.skipToContent')}
			</a>
			<PublicHeader
				preferences={
					<>
						<label className='text-sm'>
							<span className='sr-only'>{t('cinatoken.shell.language')}</span>
							<select
								className='bg-background h-9 rounded-[6px] border px-2 text-sm'
								data-cinatoken-public-preference='locale'
								defaultValue={location.locale}
							>
								{PUBLIC_LOCALES.map((locale) => (
									<option key={locale} value={locale}>
										{names[locale]}
									</option>
								))}
							</select>
						</label>
						<PublicThemeControl />
					</>
				}
				access={
					<>
						<PublicAuthAccessLink options={accountAccess} href='/account'>
							{t('cinatoken.shell.account')}
						</PublicAuthAccessLink>
						<PublicAuthAccessLink
							options={{ intent: 'admin', callbackPath: '/admin' }}
							href='/admin'
						>
							{t('cinatoken.shell.admin')}
						</PublicAuthAccessLink>
					</>
				}
				session={
					<PublicAuthAccessLink options={accountAccess}>
						{t('cinatoken.home.nav.signIn')}
					</PublicAuthAccessLink>
				}
			/>
			<PublicAuthStatus />
			<main
				id='main-content'
				className={
					isHome
						? 'ct-container'
						: 'mx-auto min-h-[70vh] max-w-7xl px-4 py-8 sm:px-6'
				}
			>
				<Outlet />
			</main>
			{!isHome && (
				<footer className='text-muted-foreground border-t px-4 py-5 text-center text-xs leading-6'>
					<span>CinaToken · {t('cinatoken.shell.gateway')}</span>
					<br />
					<FrontendLinks />
				</footer>
			)}
		</div>
	)
}

export function PublicNotFoundPage() {
	const { t } = useTranslation()
	const location = usePublicLocation()
	return (
		<section className='py-20 text-center'>
			<h1 className='text-3xl font-semibold'>404</h1>
			<p className='text-muted-foreground mt-3'>
				{t('cinatoken.shell.notFound')}
			</p>
			<a href={location.href('/')} className='mt-6 inline-block underline'>
				{t('cinatoken.shell.backHome')}
			</a>
		</section>
	)
}
