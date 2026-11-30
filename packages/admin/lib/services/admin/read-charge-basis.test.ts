import assert from 'node:assert/strict';
import test from 'node:test';
import { adminChargeBasisOptions, readAdminChargeBasisQuery } from './read-charge-basis';
import { AdminServiceError } from './errors';

test('Admin final-charge selection is explicit and legacy calls omit the option', () => {
	assert.equal(readAdminChargeBasisQuery({ queries: () => undefined }), undefined);
	assert.deepEqual(adminChargeBasisOptions(), {});
	assert.equal(readAdminChargeBasisQuery({ queries: () => ['settled'] }), 'settled');
	assert.deepEqual(adminChargeBasisOptions('settled'), { chargeBasis: 'settled' });
	for (const values of [[], [''], ['priced'], ['SETTLED'], ['settled', 'settled'], ['settled', 'priced']])
		assert.throws(
			() => readAdminChargeBasisQuery({ queries: () => values }),
			(e: unknown) => e instanceof AdminServiceError && e.status === 400,
		);
});
