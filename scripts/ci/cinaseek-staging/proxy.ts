// Private integration staging only. No generic egress, no wire credentials, no background consumers.
import type { GatewayBindings } from '../../../packages/proxy/src/app';
import { createWorkerApp } from '../../../packages/proxy/src/runtime/workers';

const app = createWorkerApp();
globalThis.fetch = async (input, init) => {
	const request = new Request(input, init);
	if (
		request.url !== 'https://provider.invalid/v1/chat/completions' ||
		request.method !== 'POST' ||
		request.headers.get('authorization') !== 'Bearer test-upstream'
	)
		return new Response(null, { status: 403 });
	const body = await request.json<{ model: string; stream: boolean; messages: unknown }>();
	if (
		body.model !== 'text' ||
		body.stream !== true ||
		JSON.stringify(body.messages) !== '[{"role":"user","content":"test"}]'
	)
		return new Response(null, { status: 400 });
	const events = [
		{ choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello' }, finish_reason: null }] },
		{ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
		{ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } },
	];
	return new Response(
		events
			.map(
				(event) =>
					'data: ' +
					JSON.stringify({
						id: 'chatcmpl-test',
						object: 'chat.completion.chunk',
						model: 'text',
						...event,
					}) +
					'\n\n',
			)
			.join('') + 'data: [DONE]\n\n',
		{ headers: { 'Content-Type': 'text/event-stream' } },
	);
};

export default {
	fetch(request: Request, env: GatewayBindings, ctx: ExecutionContext) {
		const url = new URL(request.url);
		if (
			!env ||
			env.CINASEEK_ORIGIN !== 'https://seek.example' ||
			!env.DB ||
			url.search ||
			!(
				(request.method === 'GET' && ['/v1/models', '/catalog/models'].includes(url.pathname)) ||
				(request.method === 'POST' &&
					url.pathname === '/v1/chat/completions' &&
					request.headers.get('authorization')?.startsWith('Bearer csk1.'))
			)
		)
			return new Response(null, { status: 404 });
		return app.fetch(request, env, ctx);
	},
};
