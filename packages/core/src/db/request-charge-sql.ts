/** Read-only charge projection. Pricing snapshots and accounting writers keep their original semantics. */
export function requestChargeSql(
	basis?: 'settled',
	log: 'api_key_request_logs' | 'rl' = 'api_key_request_logs',
): string {
	if (basis !== 'settled') return log === 'rl' ? 'rl.charged_cost' : 'charged_cost';
	// A terminal ordinary reservation is the authoritative final debit, including
	// conservative expiry and late actual reconciliation. Never adopt another
	// user's/key's reservation or treat an in-flight hold as a completed charge.
	// Decimal multiplication keeps six places even with MySQL's default division scale.
	// Round only converted micro-units to normalize SQLite floating-point products;
	// leave the historical pricing fallback unchanged.
	return `COALESCE((
		SELECT ROUND(settlement.settled_micros * 0.000001, 6)
		FROM user_budget_reservations AS settlement
		WHERE settlement.request_id = ${log}.id
			AND settlement.user_id = ${log}.user_id
			AND (settlement.api_key_id = ${log}.api_key_id
				OR (settlement.api_key_id IS NULL AND ${log}.api_key_id IS NULL))
			AND settlement.state IN ('settled', 'expired')
		), ROUND(${log}.budget_charged_micros * 0.000001, 6), ${log}.charged_cost)`;
}
