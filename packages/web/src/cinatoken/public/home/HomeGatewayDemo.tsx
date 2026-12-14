/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useMemo, useState } from 'react'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PublicAuthAccessLink } from '../auth/PublicAuthAccessLink'
import type { CatalogModel } from '../catalog-contracts'
import { modelName } from '../catalog-view-model'
import { buildCatalogExample, exampleProtocols } from '../code-examples'
import { usePublicLocation } from '../ssr/public-location'
import { HomeCopyButton } from './HomeCopyButton'
import { publicDocsHref } from './home-links'
import { estimateCall, exampleUsage, formatRate } from './home-pricing'

const names = { openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Gemini' }
const selectClass =
	'min-w-0 max-w-full rounded-lg border bg-card px-3 py-2 text-sm'

function CostExample(props: {
	model: CatalogModel
	currency: string
	amounts: NonNullable<ReturnType<typeof estimateCall>>
}) {
	const { t } = useTranslation()
	const { locale } = usePublicLocation()
	const { amounts } = props
	const format = (amount: number) => formatRate(amount, props.currency, locale)
	return (
		<div className='ct-estimate bg-card grid min-w-0 gap-4 rounded-xl border p-5 text-sm tabular-nums sm:p-7 sm:text-base'>
			<h3 className='font-semibold wrap-anywhere'>
				{modelName(props.model)} · {props.currency}
			</h3>
			<dl className='grid gap-3'>
				{(['input', 'output'] as const).map((side) => (
					<div key={side} className='flex flex-wrap justify-between gap-x-2'>
						<dt className='text-muted-foreground'>
							{t(
								side === 'input'
									? 'cinatoken.public.inputs'
									: 'cinatoken.public.outputs'
							)}{' '}
							·{' '}
							{t('cinatoken.home.catalog.tokens', {
								value: exampleUsage[side].toLocaleString(locale),
							})}
						</dt>
						<dd>{format(amounts[side])}</dd>
					</div>
				))}
				<div className='mt-1 flex flex-wrap justify-between gap-2 border-t pt-4 font-semibold'>
					<dt>{t('cinatoken.home.catalog.estimate')}</dt>
					<dd>{format(amounts.total)}</dd>
				</div>
			</dl>
			<p className='text-muted-foreground text-xs leading-relaxed'>
				{t('cinatoken.home.catalog.note')}
			</p>
		</div>
	)
}

export function HomeGatewayDemo(props: {
	models?: CatalogModel[]
	currency?: string
}) {
	const { t } = useTranslation()
	const { locale } = usePublicLocation()
	const [id, setId] = useState('')
	const [selected, setSelected] = useState('')
	const models = useMemo(
		() => props.models?.filter((m) => exampleProtocols(m).length) ?? [],
		[props.models]
	)
	const model = models.find((m) => m.id === id) ?? models[0]
	const protocols = model ? exampleProtocols(model) : []
	const protocol =
		protocols.find((p) => p === selected) ??
		protocols.find((p) => p === model?.recommended_protocol) ??
		protocols[0]
	const code =
		model && protocol
			? buildCatalogExample(
					model,
					protocol,
					undefined,
					t('cinatoken.public.examplePrompt'),
					'environment'
				)
			: null
	const estimate = model && props.currency && estimateCall(model)
	return (
		<>
			{code && (
				<section className='ct-home-row'>
					<div className='space-y-5'>
						<h2 className='ct-home-title'>
							{t('cinatoken.home.catalog.example')}
						</h2>
						<p className='text-muted-foreground leading-relaxed wrap-anywhere'>
							{t('cinatoken.home.catalog.intro')}
						</p>
						<div className='flex flex-wrap gap-3'>
							<select
								className={selectClass}
								aria-label={t('cinatoken.public.selectModel')}
								value={model.id}
								onChange={(e) => {
									setId(e.target.value)
									setSelected('')
								}}
							>
								{models.map((m) => (
									<option key={m.id} value={m.id}>
										{modelName(m)}
									</option>
								))}
							</select>
							<select
								className={selectClass}
								aria-label={t('cinatoken.home.catalog.protocol')}
								value={protocol}
								onChange={(e) => setSelected(e.target.value)}
							>
								{protocols.map((p) => (
									<option key={p} value={p}>
										{names[p]}
									</option>
								))}
							</select>
						</div>
						<a
							href={publicDocsHref(locale)}
							className='inline-flex items-center gap-1 hover:underline'
						>
							{t('cinatoken.home.nav.docs')}
							<ArrowUpRight size={18} aria-hidden='true' />
						</a>
					</div>
					<div className='bg-card min-w-0 rounded-xl border'>
						<div className='flex items-center justify-between gap-3 border-b py-1.5 pr-2 pl-5 font-mono text-sm'>
							<span>cURL</span>
							<HomeCopyButton
								key={code}
								value={code}
								label={t('cinatoken.public.copy')}
							/>
						</div>
						<pre
							tabIndex={0}
							className='max-w-full overflow-x-auto px-5 py-4 text-[13px] leading-relaxed'
						>
							<code>{code}</code>
						</pre>
					</div>
				</section>
			)}
			<section className='ct-home-row'>
				<div
					className={
						estimate
							? 'space-y-4 min-[761px]:order-last'
							: 'space-y-4 min-[761px]:col-span-2'
					}
				>
					<h2 className='ct-home-title'>{t('cinatoken.home.catalog.usage')}</h2>
					<p className='text-muted-foreground max-w-prose leading-relaxed'>
						{t('cinatoken.home.catalog.costs')}
					</p>
					<PublicAuthAccessLink
						options={{ intent: 'portal', callbackPath: '/account/activity' }}
						href='/account/activity'
						className='inline-flex items-center gap-2 font-medium hover:underline'
					>
						{t('cinatoken.home.catalog.activity')}
						<ArrowRight size={18} aria-hidden='true' />
					</PublicAuthAccessLink>
				</div>
				{estimate && props.currency && (
					<CostExample
						model={model}
						currency={props.currency}
						amounts={estimate}
					/>
				)}
			</section>
		</>
	)
}
