// Diagnostic only. No inference, authentication secrets, row contents or endpoint addresses in the report.
import { pathToFileURL } from "node:url";
import {
	createPostgresStorageContext,
	isTextLlmModel,
	modelKindMatchesFilter,
	resolveModelKind,
} from "@octafuse/core";
import { listCatalogDiscoveryModels } from "../../packages/proxy/src/services/catalog-discovery.ts";
import { parseModelsRouteGroupsQuery } from "../../packages/proxy/src/lib/model-list-parse.ts";

/** Count models at each discovery step without making a paid request or choosing an account. */
export async function inspectCinaSeekCatalog(repositories) {
	const active = await repositories.modelRouting.listModelsWithActiveRoutes();
	const catalog = await listCatalogDiscoveryModels(repositories);
	const groups = parseModelsRouteGroupsQuery(undefined);
	const selected = await listCatalogDiscoveryModels(repositories, {
		routeGroups: groups,
	});
	const textIds = new Set(
		active
			.filter(
				(model) =>
					isTextLlmModel(model) &&
					modelKindMatchesFilter(resolveModelKind(model), "llm"),
			)
			.map((m) => m.id),
	);
	const text = selected.filter(
		(m) =>
			textIds.has(m.id) &&
			m.input_modalities?.includes("text") &&
			m.output_modalities?.includes("text"),
	);
	const chat = text.filter((m) =>
		m.inbound.some((s) => s.protocol === "openai" && s.operation === "chat"),
	);
	const eligible = chat.filter(
		(m) =>
			/^[\w][\w.:~/-]{0,199}$/.test(m.id) &&
			Number.isSafeInteger(m.context_window) &&
			m.context_window >= 8192 &&
			Number.isSafeInteger(m.max_tokens) &&
			m.max_tokens > 0,
	);
	const counts = {
		active_route_models: active.length,
		public_models: catalog.length,
		default_group_models: selected.length,
		text_models: text.length,
		openai_chat_models: chat.length,
		candidate_models: eligible.length,
	};
	return {
		counts,
		first_empty_stage:
			Object.keys(counts).find((stage) => counts[stage] === 0) ?? null,
	};
}

/** Use a dedicated, read-only PostgreSQL connection. Do not accept the ambient production app URL. */
export async function inspectPostgresCatalog(url) {
	if (!url || !/^postgres(ql)?:\/\//.test(url))
		throw new TypeError("Missing read-only PostgreSQL URL");
	const storage = await createPostgresStorageContext(url, {
		max: 1,
		connect_timeout: 8,
		connection: {
			default_transaction_read_only: "on",
			statement_timeout: "15000",
		},
		onnotice: () => {},
	});
	try {
		const [{ transaction_read_only }] = await storage.client.raw.unsafe(
			"SHOW transaction_read_only",
		);
		if (transaction_read_only !== "on")
			throw new Error("Read-only mode required");
		return await inspectCinaSeekCatalog(storage.repositories);
	} finally {
		await storage.client.raw.end({ timeout: 3 });
	}
}

if (
	process.argv[1] &&
	pathToFileURL(process.argv[1]).href === import.meta.url
) {
	try {
		const report = await inspectPostgresCatalog(
			process.env.CINASEEK_CATALOG_READONLY_URL,
		);
		console.log(JSON.stringify(report, null, 2));
		if (report.first_empty_stage) process.exitCode = 2;
	} catch {
		console.error(
			"Could not read the catalog. Check CINASEEK_CATALOG_READONLY_URL, schema and read permissions.",
		);
		process.exitCode = 1;
	}
}
