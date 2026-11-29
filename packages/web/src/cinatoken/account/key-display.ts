import type { GatewayKey } from '../contracts'

export function keyStatus(
	key: Pick<GatewayKey, 'status' | 'expiresAt'>,
	now: number
): string {
	if (
		key.status === 'active' &&
		key.expiresAt &&
		parseAccountTimestamp(key.expiresAt) <= now
	)
		return 'expired'
	return key.status
}

function parseAccountTimestamp(value: string): number {
	let normalized = value.trim().replace(' ', 'T')
	// PostgreSQL emits hour-only offsets; legacy drivers may omit the colon.
	if (/T.*[+-]\d{2}$/u.test(normalized)) normalized += ':00'
	else if (/T.*[+-]\d{4}$/u.test(normalized))
		normalized = normalized.slice(0, -2) + ':' + normalized.slice(-2)
	// Timezone-less database values retain the existing UTC convention.
	if (!/(?:Z|[+-]\d\d:\d\d)$/i.test(normalized)) normalized += 'Z'
	return Date.parse(normalized)
}

export function formatAccountDate(value: string, locale: string): string {
	const date = new Date(parseAccountTimestamp(value))
	if (!Number.isFinite(date.getTime())) return '—'
	return new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
	}).format(date)
}

export function formatKeyLimit(
	value: number,
	locale: string,
	currency: string
): string {
	return new Intl.NumberFormat(locale, {
		style: 'currency',
		currency,
		currencyDisplay: 'code',
		maximumFractionDigits: 6,
	}).format(value)
}
