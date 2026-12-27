export const grantId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export function seekConfig(env: {
	CINASEEK_ORIGIN?: string;
	CINASEEK_SERVICE_SECRET?: string;
	CINASEEK_CHAT_ENABLED?: string;
}) {
	const origin = env.CINASEEK_ORIGIN;
	const secret = env.CINASEEK_SERVICE_SECRET;
	if (!origin?.startsWith('https://') || !secret || secret.length < 32 || !/^[!-~]+$/.test(secret)) return null;
	try {
		if (new URL(origin).origin !== origin || origin.length > 255) return null;
	} catch {
		return null;
	}
	return { origin, secret, chat: env.CINASEEK_CHAT_ENABLED === 'true' };
}
