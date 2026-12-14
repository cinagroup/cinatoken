/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronDown, Globe, Menu } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PublicBrandIdentity } from '../../brand-logo'
import { usePublicLocation } from '../ssr/public-location'
import { PublicModelSearch } from './PublicModelSearch'
import { publicDocsHref } from './home-links'

const panel =
	'bg-popover text-popover-foreground absolute top-full z-30 grid rounded-xl border p-1.5 text-[15px] font-normal shadow-xl dark:border-[#353535] dark:bg-[#141414] [&_a]:rounded-[7px] [&_a]:px-3 [&_a]:py-2.5 [&_a:hover]:bg-muted dark:[&_a:hover]:bg-[#242424]'
const toggle =
	'hover:bg-muted flex size-9 cursor-pointer list-none items-center justify-center rounded-[7px] dark:hover:bg-[#222] [&::-webkit-details-marker]:hidden'

function NavigationGroup(props: { title: string; children: ReactNode }) {
	return (
		<details className='group relative' name='public-navigation'>
			<summary className='flex cursor-pointer list-none items-center gap-2 rounded-sm py-2 hover:underline hover:underline-offset-4 [&::-webkit-details-marker]:hidden'>
				{props.title}
				<ChevronDown
					aria-hidden='true'
					className='size-3.5 group-open:rotate-180'
				/>
			</summary>
			<div
				className={
					panel + ' left-1/2 min-w-40 -translate-x-1/2 whitespace-nowrap'
				}
			>
				{props.children}
			</div>
		</details>
	)
}

function useDismissNavigation() {
	const header = useRef<HTMLElement>(null)
	useEffect(() => {
		const dismiss = (event: Event) => {
			const current =
				header.current?.querySelector<HTMLDetailsElement>('details[open]')
			if (!current) return
			if (event instanceof KeyboardEvent) {
				if (event.key !== 'Escape' || event.defaultPrevented) return
				current.querySelector('summary')?.focus()
			} else if (
				event.target instanceof Node &&
				current.contains(event.target)
			) {
				return
			}
			current.open = false
		}
		document.addEventListener('pointerdown', dismiss)
		document.addEventListener('focusin', dismiss)
		document.addEventListener('keydown', dismiss)
		return () => {
			document.removeEventListener('pointerdown', dismiss)
			document.removeEventListener('focusin', dismiss)
			document.removeEventListener('keydown', dismiss)
		}
	}, [])
	return header
}

export function PublicHeader(props: {
	preferences: ReactNode
	session: ReactNode
	access?: ReactNode
}) {
	const { t } = useTranslation()
	const location = usePublicLocation()
	const header = useDismissNavigation()
	const models = (
		<>
			<a href={location.href('/models')}>{t('cinatoken.public.modelsTitle')}</a>
			<a href={location.href('/providers')}>
				{t('cinatoken.public.providersTitle')}
			</a>
			<a href={location.href('/compare')}>
				{t('cinatoken.public.compareTitle')}
			</a>
		</>
	)
	const rankings = (
		<>
			<a href={location.href('/rankings')}>
				{t('cinatoken.public.rankingsTitle')}
			</a>
			<a href={location.href('/benchmarks')}>
				{t('cinatoken.public.benchmarksTitle')}
			</a>
		</>
	)
	const links = (
		<>
			<a href={publicDocsHref(location.locale)}>
				{t('cinatoken.home.nav.docs')}
			</a>
			<a href={location.href('/chat')}>{t('cinatoken.home.header.chat')}</a>
		</>
	)
	return (
		<header
			ref={header}
			className='border-b dark:border-[#252525] [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-cyan-700 dark:[&_:focus-visible]:outline-[#33d8f4]'
		>
			<div className='ct-container relative flex h-[57px] items-center gap-3 max-[380px]:gap-1.5 max-[346px]:gap-1 min-[761px]:h-[60px] min-[761px]:gap-3 min-[971px]:h-[70px] min-[1261px]:gap-6 [@media(min-width:761px)_and_(max-height:790px)]:h-[58px] [@media(min-width:971px)_and_(min-height:791px)_and_(max-height:900px)]:h-16'>
				<a href={location.href('/')} className='flex shrink-0 rounded-sm'>
					<PublicBrandIdentity />
				</a>
				<PublicModelSearch />
				<nav
					aria-label={t('cinatoken.shell.primaryNavigation')}
					className='ml-auto hidden items-center gap-4 font-medium whitespace-nowrap max-[1261px]:text-sm min-[971px]:flex min-[1261px]:gap-[clamp(20px,2.1vw,34px)] dark:text-[#e6e6e6] [&>a:hover]:underline [&>a:hover]:underline-offset-4'
				>
					<NavigationGroup title={t('cinatoken.shell.models')}>
						{models}
					</NavigationGroup>
					<NavigationGroup title={t('cinatoken.home.header.rankings')}>
						{rankings}
					</NavigationGroup>
					{links}
				</nav>
				<span
					aria-hidden='true'
					className='bg-border hidden h-5 w-px min-[971px]:block dark:bg-[#393939]'
				/>
				<details
					name='public-navigation'
					className='order-last -mr-[5px] min-[971px]:order-none min-[971px]:-mx-[7px]'
				>
					<summary className={toggle}>
						<Globe
							aria-hidden='true'
							className='hidden size-[22px] min-[971px]:block'
							strokeWidth={1.7}
						/>
						<Menu
							aria-hidden='true'
							className='size-[22px] min-[971px]:hidden'
							strokeWidth={1.7}
						/>
						<span className='sr-only max-[971px]:hidden'>
							{t('cinatoken.home.header.preferences')}
						</span>
						<span className='sr-only min-[971px]:hidden'>
							{t('cinatoken.home.header.menu')}
						</span>
					</summary>
					<div
						className={
							panel +
							' right-0 max-h-[calc(100dvh-6rem)] w-64 max-w-full overflow-auto overscroll-contain'
						}
					>
						<nav
							aria-label={t('cinatoken.shell.primaryNavigation')}
							className='mb-1 grid border-b pb-1 min-[971px]:hidden'
						>
							{models}
							{rankings}
							{links}
						</nav>
						{props.access ?? (
							<>
								<a href='/account'>{t('cinatoken.shell.account')}</a>
								<a href='/admin'>{t('cinatoken.shell.admin')}</a>
							</>
						)}
						<div className='mt-1 grid gap-3 border-t p-3 [&_select]:w-full [&_select]:max-w-none'>
							{props.preferences}
						</div>
					</div>
				</details>
				<div className='[&>*:hover]:bg-muted [&>*]:inline-flex [&>*]:h-[34px] [&>*]:items-center [&>*]:justify-center [&>*]:rounded-[7px] [&>*]:border [&>*]:border-neutral-400 [&>*]:px-3.5 [&>*]:text-[15px] [&>*]:font-medium [&>*]:whitespace-nowrap max-[380px]:[&>*]:px-1.5 max-[380px]:[&>*]:text-[13px] min-[761px]:[&>*]:h-[37px] min-[761px]:[&>*]:px-[15px] dark:[&>*]:border-[#626262] dark:[&>*:hover]:bg-[#1a1a1a]'>
					{props.session}
				</div>
			</div>
		</header>
	)
}
