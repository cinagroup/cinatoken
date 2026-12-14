/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { ArrowUpRight, Boxes } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PriceSummary } from '../CatalogPricing'
import { QueryStatus, ValuesList } from '../PublicPageParts'
import type { CatalogModel } from '../catalog-contracts'
import { modelHref, modelName } from '../catalog-view-model'
import { usePublicLocation } from '../ssr/public-location'
import { publicCatalogApi, usePublicModels } from '../use-public-catalog'
import { HomeGatewayDemo } from './HomeGatewayDemo'
import { formatRate, tokenRates } from './home-pricing'

const contextSize = new Intl.NumberFormat('en', {
	notation: 'compact',
	maximumFractionDigits: 2,
})

function currencyLabel(code: string, locale: string): string {
	if (locale !== 'zh' || !Intl.DisplayNames) return code
	return new Intl.DisplayNames(locale, { type: 'currency' }).of(code) ?? code
}

function ModelCard(props: {
	model: CatalogModel
	currency: string
	perToken: boolean
}) {
	const { t } = useTranslation()
	const { href, locale } = usePublicLocation()
	const model = props.model
	const rates = tokenRates(model)
	const context = model.context_window
	const compact = locale === 'zh' || locale === 'ja'
	return (
		<a
			href={href(modelHref(model))}
			className='ct-model group bg-card relative flex min-w-0 items-start rounded-[10px] border transition-colors hover:border-neutral-400 dark:hover:border-neutral-600 dark:hover:bg-[#151515]'
		>
			{model.vendor.trim().toLowerCase() === 'deepseek' ? (
				<span aria-hidden='true' className='ct-vendor ct-deepseek' />
			) : (
				<Boxes aria-hidden='true' className='ct-vendor' strokeWidth={1.6} />
			)}
			<div className='grid min-w-0 flex-1 content-between gap-y-2 self-stretch wrap-anywhere'>
				<h3 className='pr-4 font-bold tracking-tight text-balance'>
					{modelName(model)}
				</h3>
				<div className='space-y-1.5'>
					<p className='text-muted-foreground dark:text-[#c8c8c8]'>
						<ValuesList
							values={model.input_modalities}
							separator={compact ? '、' : ', '}
						/>
						{!compact && ' '}
						{t('cinatoken.public.inputs')}
						{context !== null && (
							<>
								{' '}
								·{' '}
								{t('cinatoken.home.catalog.context', {
									size: contextSize.format(context),
								})}
							</>
						)}
					</p>
					{rates === 'tiered' && <p>{t('cinatoken.home.catalog.tiers')}</p>}
					{rates && rates !== 'tiered' && props.perToken && (
						<p className='flex flex-wrap gap-x-5 gap-y-1 tabular-nums'>
							<span>
								{t('cinatoken.public.inputs')}{' '}
								{formatRate(rates.input, props.currency, locale)}
							</span>
							<span>
								{t('cinatoken.public.outputs')}{' '}
								{formatRate(rates.output, props.currency, locale)}
							</span>
						</p>
					)}
					{(!rates || (!props.perToken && rates !== 'tiered')) && (
						<PriceSummary
							profile={model.pricing_profile}
							currency={props.currency}
						/>
					)}
				</div>
			</div>
			<ArrowUpRight
				className='absolute top-4.5 right-3 size-[18px] group-hover:text-cyan-700 dark:group-hover:text-cyan-300'
				aria-hidden='true'
			/>
		</a>
	)
}
export function HomeCatalog() {
	const { t } = useTranslation()
	const { href, locale } = usePublicLocation()
	const query = usePublicModels(publicCatalogApi)
	const list = query.data
	const featured = list?.data.slice(0, 3) ?? []
	const perToken =
		featured.length > 0 && featured.every((model) => tokenRates(model) !== null)
	return (
		<>
			<section className='ct-catalog'>
				<div className='flex flex-wrap items-center justify-between gap-2'>
					<h2 className='ct-home-title'>{t('cinatoken.home.catalog.title')}</h2>
					<a
						href={href('/compare')}
						className='flex items-center gap-1 text-sm hover:underline sm:text-base'
					>
						{t('cinatoken.home.catalog.compare')}
						<ArrowUpRight size={18} aria-hidden='true' />
					</a>
				</div>
				{list && featured.length > 0 && (
					<p className='text-muted-foreground mt-1.5 text-sm sm:text-base'>
						{perToken
							? t('cinatoken.home.catalog.rate', {
									currency: currencyLabel(list.billing_currency, locale),
								})
							: t('cinatoken.public.catalogPrices')}
					</p>
				)}
				<div className='mt-4 min-[1150px]:mt-5'>
					{query.isPending && (
						<div role='status' className='ct-list'>
							<span className='sr-only'>{t('cinatoken.public.loading')}</span>
							{[0, 1, 2].map((i) => (
								<span
									key={i}
									className='skeleton-shimmer h-32 rounded-[10px] max-[761px]:not-first:hidden'
								/>
							))}
						</div>
					)}
					{query.isError && (
						<QueryStatus
							pending={false}
							error={query.error}
							fetching={query.isFetching}
							retry={() => void query.refetch()}
						/>
					)}
					{list && !featured.length && (
						<p className='text-muted-foreground'>
							{t('cinatoken.public.empty')}
						</p>
					)}
					{list && featured.length > 0 && (
						<div className='ct-list'>
							{featured.map((model) => (
								<ModelCard
									key={model.id}
									model={model}
									currency={list.billing_currency}
									perToken={perToken}
								/>
							))}
						</div>
					)}
				</div>
			</section>
			<HomeGatewayDemo models={list?.data} currency={list?.billing_currency} />
		</>
	)
}
