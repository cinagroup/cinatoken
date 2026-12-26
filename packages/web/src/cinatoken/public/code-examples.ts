import type { CatalogModel } from './catalog-contracts'

export const API_ORIGIN = 'https://api.token.cinaseek.si'

export function exampleProtocols(model: CatalogModel) {
	if (
		!model.input_modalities?.includes('text') ||
		!model.output_modalities?.includes('text')
	)
		return []
	return model.protocols.filter(
		(value) => value !== 'anthropic' || model.max_tokens !== 0
	)
}

const shellQuote = (value: string) => `'${value.replace(/'/g, `'"'"'`)}'`
export function buildCatalogExample(
	model: CatalogModel,
	protocol: string,
	rawOrigin = API_ORIGIN,
	prompt = 'Hello',
	credential: 'placeholder' | 'environment' = 'placeholder'
): string | null {
	if (!exampleProtocols(model).some((value) => value === protocol)) return null
	let origin: URL
	try {
		origin = new URL(rawOrigin)
	} catch {
		return null
	}
	if (
		!['http:', 'https:'].includes(origin.protocol) ||
		origin.username ||
		origin.password
	)
		return null
	let path: string
	let payload: unknown
	const headers = [
		credential === 'environment'
			? '-H "Authorization: Bearer $CINATOKEN_API_KEY"'
			: "-H 'Authorization: Bearer YOUR_API_KEY'",
		"-H 'Content-Type: application/json'",
	]
	if (protocol === 'openai') {
		path = '/v1/chat/completions'
		payload = { model: model.id, messages: [{ role: 'user', content: prompt }] }
	} else if (protocol === 'anthropic') {
		path = '/v1/messages'
		payload = {
			model: model.id,
			max_tokens: Math.min(model.max_tokens ?? 128, 128),
			messages: [{ role: 'user', content: prompt }],
		}
		headers.push("-H 'anthropic-version: 2023-06-01'")
	} else if (protocol === 'gemini') {
		path = `/v1beta/models/${encodeURIComponent(model.id)}:generateContent`
		payload = { contents: [{ role: 'user', parts: [{ text: prompt }] }] }
	} else return null
	return [
		`curl ${shellQuote(`${origin.origin}${path}`)}`,
		...headers,
		`--data ${shellQuote(JSON.stringify(payload, null, 2))}`,
	].join(' \\\n  ')
}
