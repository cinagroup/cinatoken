// Private integration staging. Expose only the existing service API, no browser session or admin operations.
import { POST } from '../../../packages/admin/app/api/integrations/cinaseek/v1/route';

export default {
	async fetch(request: Request, env: { DB: D1Database; CINASEEK_ORIGIN: string }) {
		const url = new URL(request.url);
		if (
			env.CINASEEK_ORIGIN !== 'https://seek.example' ||
			!env.DB ||
			request.method !== 'POST' ||
			url.pathname !== '/api/integrations/cinaseek/v1' ||
			url.search
		)
			return new Response(null, { status: 404 });
		return POST(Object.assign(request, { env }));
	},
};
