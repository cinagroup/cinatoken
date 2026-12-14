/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { modelHref, modelName, suggestModels } from '../catalog-view-model'
import { usePublicLocation } from '../ssr/public-location'
import { publicCatalogApi, usePublicModels } from '../use-public-catalog'

const subscribe = () => () => {}
const shortcut = () =>
	/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'

// Mount only after typing. The catalog and homepage already share this query.
function SearchResults(props: { id: string; query: string }) {
	const { t } = useTranslation()
	const { href } = usePublicLocation()
	const { data, isPending, isError } = usePublicModels(publicCatalogApi)
	const results = suggestModels(data?.data ?? [], props.query)
	let status = 'cinatoken.public.noMatches'
	if (isPending) status = 'cinatoken.public.loading'
	else if (isError) status = 'cinatoken.public.unavailable'
	return (
		<div
			id={props.id}
			className='bg-popover text-popover-foreground [&_a:hover]:bg-muted absolute top-full left-0 z-40 mt-2 grid max-h-[min(420px,55dvh)] w-full overflow-auto overscroll-contain rounded-xl border p-1.5 text-sm shadow-xl min-[761px]:min-w-80 dark:bg-[#141414] [&_a]:rounded-md [&_a]:px-3 [&_a]:py-2.5'
		>
			{!results.length && (
				<p role='status' className='text-muted-foreground px-3 py-2'>
					{t(status)}
				</p>
			)}
			{results.map((model) => (
				<a
					key={model.id}
					href={href(modelHref(model))}
					className='grid gap-1 wrap-anywhere'
				>
					<span className='font-medium'>{modelName(model)}</span>
					{modelName(model) !== model.id && (
						<code className='text-muted-foreground text-xs'>{model.id}</code>
					)}
				</a>
			))}
			<a
				href={href('/models')}
				className='font-medium text-cyan-800 dark:text-[#33d8f4]'
			>
				{t('cinatoken.shell.browseModels')}
			</a>
		</div>
	)
}

function SearchForm() {
	const { t } = useTranslation()
	const location = usePublicLocation()
	const label = t('cinatoken.home.header.search')
	const keys = useSyncExternalStore(subscribe, shortcut, () => 'Ctrl K')
	const id = useId()
	const [query, setQuery] = useState('')
	const [open, setOpen] = useState(false)
	const showResults = open && Boolean(query.trim())
	return (
		<form
			action={location.href('/models')}
			method='get'
			role='search'
			aria-label={label}
			className='bg-background relative flex h-[39px] items-center gap-2.5 rounded-lg border border-neutral-300 pr-[11px] pl-3.5 text-[15px] hover:border-neutral-400 dark:border-[#323232] dark:bg-[#111] dark:hover:border-[#666]'
			onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
			}}
			onKeyDown={(event) => {
				if (!showResults || event.nativeEvent.isComposing) return
				const input = event.currentTarget.querySelector('input')
				if (event.key === 'Escape') {
					event.preventDefault()
					input?.focus()
					setOpen(false)
				}
				if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
				const items = Array.from(
					event.currentTarget.querySelectorAll<HTMLElement>('input, a')
				)
				const current = items.indexOf(event.target as HTMLElement)
				if (current < 0) return
				event.preventDefault()
				const next = current + (event.key === 'ArrowDown' ? 1 : -1)
				items[(next + items.length) % items.length]?.focus()
			}}
		>
			<button
				type='submit'
				aria-label={label}
				className='text-muted-foreground -mx-2 p-2 dark:text-[#bdbdbd]'
			>
				<Search aria-hidden='true' className='size-[18px]' strokeWidth={1.7} />
			</button>
			<input
				type='search'
				name='q'
				maxLength={500}
				aria-label={label}
				aria-keyshortcuts='Control+K Meta+K'
				aria-controls={showResults ? id : undefined}
				autoComplete='off'
				value={query}
				onChange={(event) => {
					setQuery(event.target.value)
					setOpen(true)
				}}
				onFocus={() => setOpen(true)}
				onClick={() => setOpen(true)}
				placeholder={label}
				className='h-7 min-w-0 flex-1 bg-transparent placeholder:text-neutral-600 dark:placeholder:text-[#bdbdbd]'
			/>
			<kbd
				aria-hidden='true'
				className='bg-muted hidden rounded px-1.5 font-sans text-xs leading-[21px] whitespace-nowrap min-[761px]:block min-[971px]:max-[1261px]:hidden dark:bg-[#242424] dark:text-[#dadada]'
			>
				{keys}
			</kbd>
			{showResults && <SearchResults id={id} query={query} />}
		</form>
	)
}

export function PublicModelSearch() {
	const { t } = useTranslation()
	const container = useRef<HTMLDivElement>(null)
	useEffect(() => {
		function focusSearch(event: KeyboardEvent): void {
			if (
				event.defaultPrevented ||
				event.isComposing ||
				(!event.ctrlKey && !event.metaKey) ||
				event.altKey ||
				event.shiftKey ||
				event.key.toLowerCase() !== 'k'
			)
				return
			const mobile = container.current?.querySelector('details')
			if (!mobile) return
			event.preventDefault()
			if (mobile.getClientRects().length) {
				mobile.open = true
				mobile.querySelector('input')?.focus()
			} else {
				container.current?.querySelector('input')?.focus()
			}
		}
		document.addEventListener('keydown', focusSearch)
		return () => document.removeEventListener('keydown', focusSearch)
	}, [])
	return (
		<div
			ref={container}
			className='ml-auto min-[761px]:w-[clamp(214px,26vw,355px)] min-[761px]:min-w-0 min-[971px]:ml-0 min-[1261px]:ml-[clamp(0px,2vw,38px)]'
		>
			<div className='hidden min-[761px]:block'>
				<SearchForm />
			</div>
			<details
				name='public-navigation'
				className='min-[761px]:hidden'
				onToggle={(event) => {
					const menu = event.currentTarget
					if (menu.open) menu.querySelector('input')?.focus()
				}}
			>
				<summary className='hover:bg-muted flex h-9 w-[34px] cursor-pointer list-none items-center justify-center rounded-[7px] dark:hover:bg-[#222] [&::-webkit-details-marker]:hidden'>
					<Search
						aria-hidden='true'
						className='size-[22px]'
						strokeWidth={1.7}
					/>
					<span className='sr-only'>{t('cinatoken.home.header.search')}</span>
				</summary>
				<div className='bg-popover absolute inset-x-0 top-full z-30 rounded-xl border p-2 shadow-xl dark:bg-[#141414]'>
					<SearchForm />
				</div>
			</details>
		</div>
	)
}
