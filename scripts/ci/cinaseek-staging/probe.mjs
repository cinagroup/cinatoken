// Post-revocation smoke check. The local client has a single remote binding and no database.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { configs } from './config.mjs';
import { verifyService } from './verify.mjs';

const { check } = configs();

export async function checkRevoked(binding, secret) {
	assert.ok(typeof secret === 'string' && /^[!-~]{32,}$/.test(secret), 'Missing or invalid CINASEEK_CHECK_SECRET');
	const url = check.vars.PUBLIC_BASE_URL + '/check';
	const anonymous = await binding.fetch(url, { method: 'GET', redirect: 'manual' });
	await anonymous.body?.cancel();
	assert.equal(anonymous.status, 404, 'Private probe must reject anonymous requests');
	const response = await binding.fetch(url, {
		method: 'GET',
		redirect: 'manual',
		headers: { authorization: 'Bearer ' + secret },
	});
	assert.equal(response.status, 200);
	assert.equal(response.headers.get('cache-control'), 'no-store');
	const expected = { status: 'unlinked', chat: false, models: 0, published: 1 };
	assert.ok(isDeepStrictEqual(await response.json(), expected), 'Unexpected post-revocation state');
	return expected;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	assert.equal(process.argv.length, 2, 'No arguments accepted');
	const secret = process.env.CINASEEK_CHECK_SECRET;
	delete process.env.CINASEEK_CHECK_SECRET;
	assert.ok(secret, 'Provide CINASEEK_CHECK_SECRET');
	console.log(await verifyService(check));
	const { getPlatformProxy } = await import('wrangler');
	const dir = mkdtempSync(join(tmpdir(), 'cinaseek-probe-'));
	try {
		const configPath = join(dir, 'wrangler.json');
		const client = {
			account_id: check.account_id,
			compatibility_date: check.compatibility_date,
			name: 'cinaseek-probe-client',
			main: 'client.js',
			workers_dev: false,
			preview_urls: false,
			send_metrics: false,
			services: [{ binding: 'CHECK', service: check.name, remote: true }],
		};
		writeFileSync(configPath, JSON.stringify(client));
		writeFileSync(join(dir, client.main), 'export default { fetch() { return new Response(null, {status: 404}) } }');
		const proxy = await getPlatformProxy({ configPath, envFiles: [], persist: false, remoteBindings: true });
		try {
			console.log(await checkRevoked(proxy.env.CHECK, secret));
		} finally {
			await proxy.dispose();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
