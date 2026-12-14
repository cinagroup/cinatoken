/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export function HomeCopyButton(props: { value: string; label: string }) {
	const { t } = useTranslation()
	const [result, setResult] = useState<'copied' | 'copyFailed' | null>(null)
	useEffect(() => {
		if (!result) return
		const timeout = setTimeout(() => setResult(null), 2500)
		return () => clearTimeout(timeout)
	}, [result])
	async function copy() {
		try {
			await navigator.clipboard.writeText(props.value)
			setResult('copied')
		} catch {
			setResult('copyFailed')
		}
	}
	return (
		<span className='relative inline-flex'>
			<button
				type='button'
				className='hover:bg-muted grid size-9 place-items-center rounded-md'
				title={props.label}
				aria-label={props.label}
				onClick={() => void copy()}
			>
				{result === 'copied' ? (
					<Check size={17} aria-hidden='true' />
				) : (
					<Copy size={17} aria-hidden='true' />
				)}
			</button>
			<span
				role='status'
				className='bg-popover text-popover-foreground absolute right-0 bottom-full z-10 w-max max-w-[65vw] rounded-md border px-3 py-2 text-sm whitespace-normal shadow-sm empty:hidden'
			>
				{result ? t(`cinatoken.home.hero.${result}`) : null}
			</span>
		</span>
	)
}
