/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useTranslation } from 'react-i18next'
import { adminSettlementMessages } from './settlement-messages'

export function AdminSettlementHint() {
	const { t } = useTranslation()
	return (
		<p className='text-muted-foreground mt-2 max-w-5xl text-xs leading-6'>
			{t('cinatoken.adminSettlement.hint', {
				defaultValue: adminSettlementMessages.en.hint,
			})}
		</p>
	)
}

export function AdminUsagePrice(props: {
	value?: number
	currency: string | null
}) {
	const { t, i18n } = useTranslation()
	if (props.value === undefined) return null
	const amount =
		props.currency &&
		/^[A-Z]{3}$/u.test(props.currency) &&
		Number.isFinite(props.value)
			? new Intl.NumberFormat(i18n.resolvedLanguage || 'en', {
					style: 'currency',
					currency: props.currency,
					minimumFractionDigits: 2,
					maximumFractionDigits: 6,
				}).format(props.value)
			: '—'
	return (
		<section className='bg-muted/20 min-w-0 space-y-2 rounded-lg border p-3'>
			<dl>
				<dt className='text-muted-foreground text-xs'>
					{t('cinatoken.adminSettlement.priceSnapshot', {
						defaultValue: adminSettlementMessages.en.priceSnapshot,
					})}
				</dt>
				<dd className='mt-1 font-mono text-xs tabular-nums'>{amount}</dd>
			</dl>
			<p className='text-muted-foreground text-xs'>
				{t('cinatoken.adminSettlement.priceSnapshotHint', {
					defaultValue: adminSettlementMessages.en.priceSnapshotHint,
				})}
			</p>
		</section>
	)
}
