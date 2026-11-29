/** Read-only charge projection. Pricing snapshots and accounting writers keep their original semantics. */
export function requestChargeSql(
	basis?: 'settled',
	log: 'api_key_request_logs' | 'rl' = 'api_key_request_logs',
): string {
	if (basis !== 'settled') return 'charged_cost';
	// A terminal ordinary reservation is the authoritative final debit, including
	// conservative expiry and late actual reconciliation. Never adopt another
	// user's/key's reservation or treat an in-flight hold as a completed charge.
	return `COALESCE((
		SELECT settlement.settled_micros / 1000000.0
		FROM user_budget_reservations AS settlement
		WHERE settlement.request_id = ${log}.id
			AND settlement.user_id = ${log}.user_id
			AND (settlement.api_key_id = ${log}.api_key_id
				OR (settlement.api_key_id IS NULL AND ${log}.api_key_id IS NULL))
			AND settlement.state IN ('settled', 'expired')
		), ${log}.budget_charged_micros / 1000000.0, ${log}.charged_cost)`;
}
