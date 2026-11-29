type TimeColumn = 'created_at' | 'rl.created_at';
type Comparison = '>=' | '>' | '<' | '<=';

function instantMicros(value: string): string {
	const timezone = `CASE WHEN substr(${value}, -1) IN ('Z', 'z') THEN 'Z'
		WHEN length(${value}) >= 25 AND substr(${value}, -3, 1) = ':'
			AND substr(${value}, -6, 1) IN ('+', '-') THEN substr(${value}, -6)
		ELSE '' END`;
	const whole = `CASE WHEN substr(${value}, 20, 1) = '.'
		THEN substr(${value}, 1, 19) || (${timezone}) ELSE ${value} END`;
	// SQLite date functions round fractional seconds to milliseconds. Read whole
	// seconds separately, then retain the raw fraction at microsecond resolution.
	const fraction = `CASE WHEN substr(${value}, 20, 1) = '.'
		THEN CAST(ROUND(CAST('0.' || substr(${value}, 21, 6) AS REAL) * 1000000) AS INTEGER)
		ELSE 0 END`;
	return `(CASE WHEN substr(${value}, 5, 1) = '-' AND substr(${value}, 8, 1) = '-'
		AND julianday(${value}) IS NOT NULL
		THEN CAST(strftime('%s', ${whole}) AS INTEGER) * 1000000 + (${fraction})
		ELSE NULL END)`;
}

/** One existing bound value, reused with D1's ordered parameters. */
export function sqliteRequestTimeCondition(column: TimeColumn, comparison: Comparison, parameter: number): string {
	if (!Number.isSafeInteger(parameter) || parameter < 1) throw new RangeError('Invalid time parameter index');
	const bound = `?${parameter}`;
	// Keep a bare-column index range before the exact comparison. Legal timezone
	// offsets can move the stored local date to an adjacent UTC calendar day.
	const candidate =
		comparison === '>=' || comparison === '>'
			? `${column} >= date(${bound}, '-1 day')`
			: `${column} < date(${bound}, '+2 days')`;
	return `(${candidate} AND ${instantMicros(column)} ${comparison} ${instantMicros(bound)})`;
}
