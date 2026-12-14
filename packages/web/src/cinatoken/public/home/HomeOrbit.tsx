/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { homeAssets } from './home-assets'

export function HomeOrbit() {
	const { t } = useTranslation()
	const canvas = useRef<HTMLCanvasElement>(null)
	const sync = useRef<(() => void) | undefined>(undefined)
	const [active, setActive] = useState(false)
	const [paused, setPaused] = useState(false)
	useEffect(() => {
		const element = canvas.current
		if (!element || !window.IntersectionObserver || !window.ResizeObserver)
			return
		const connection = (
			navigator as Navigator & { connection?: { saveData?: boolean } }
		).connection
		if (connection?.saveData) return
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
		let controller: AbortController | undefined
		let visible = false
		function stop() {
			controller?.abort()
			controller = undefined
			sync.current = undefined
			setActive(false)
		}
		async function start() {
			if (!visible || controller || reduced.matches || !element) return
			controller = new AbortController()
			const signal = controller.signal
			try {
				const motion = await import('./orbit/motion')
				const update = await motion.startOrbit(element, signal, () => visible)
				if (!signal.aborted && update) {
					sync.current = update
					setActive(true)
				}
			} catch {
				// The server-rendered WebP is also the fallback on GPU or network failure.
				if (!signal.aborted) stop()
			}
		}
		const observe = new IntersectionObserver(([entry]) => {
			visible = entry.isIntersecting
			if (sync.current) sync.current()
			else if (visible) void start()
		})
		observe.observe(element)
		const change = () => {
			if (reduced.matches) stop()
			else void start()
		}
		reduced.addEventListener('change', change)
		element.addEventListener('webglcontextlost', stop)
		return () => {
			observe.disconnect()
			reduced.removeEventListener('change', change)
			element.removeEventListener('webglcontextlost', stop)
			controller?.abort()
			sync.current = undefined
		}
	}, [])
	useEffect(() => {
		sync.current?.()
	}, [paused])
	const label = t(
		paused ? 'cinatoken.home.hero.play' : 'cinatoken.home.hero.pause'
	)
	return (
		<div className='ct-orbit'>
			<img
				className={active ? 'invisible' : ''}
				src={homeAssets.poster}
				width='1400'
				height='976'
				fetchPriority='high'
				alt=''
			/>
			<canvas
				ref={canvas}
				data-paused={paused}
				aria-label={t('cinatoken.home.hero.rotate')}
				aria-hidden={!active}
				tabIndex={active ? 0 : -1}
				className={
					active
						? 'cursor-grab touch-pan-y active:cursor-grabbing'
						: 'invisible'
				}
			/>
			{active && (
				<button
					type='button'
					aria-label={label}
					title={label}
					onClick={() => setPaused(!paused)}
					className='text-muted-foreground hover:text-foreground hover:bg-muted absolute right-0 bottom-0 grid size-9 place-items-center rounded-full'
				>
					{paused ? (
						<Play aria-hidden='true' size={15} />
					) : (
						<Pause aria-hidden='true' size={15} />
					)}
				</button>
			)}
		</div>
	)
}
