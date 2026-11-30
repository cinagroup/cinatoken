import { badRequest } from './errors';

export type AdminChargeBasis = 'settled';

/** An explicit opt-in, never inferred from a legacy response. */
export function readAdminChargeBasisQuery(request: {
	queries(name: string): string[] | undefined;
}): AdminChargeBasis | undefined {
	const values = request.queries('charge_basis');
	if (values === undefined) return undefined;
	if (values.length !== 1 || values[0] !== 'settled') throw badRequest('charge_basis must be settled when supplied');
	return 'settled';
}

/** Omit the property entirely for legacy repository calls and response envelopes. */
export function adminChargeBasisOptions(chargeBasis?: AdminChargeBasis): { chargeBasis?: AdminChargeBasis } {
	return chargeBasis === undefined ? {} : { chargeBasis };
}
