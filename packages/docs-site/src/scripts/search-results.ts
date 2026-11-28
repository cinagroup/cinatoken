/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
export type SearchSection = { url: string; title?: string; excerpt?: string };
export type SearchHit = {
	url: string;
	meta: { title?: string };
	excerpt?: string;
	sub_results?: SearchSection[];
};
function contentUrl(value: string, origin: string): URL | null {
	try {
		const url = new URL(value, origin);
		if (
			url.origin === origin &&
			/^\/(en|zh)\/(docs|updates|reference)\//.test(url.pathname)
		)
			return url;
	} catch {
		/* An invalid hit must not hide other search results. */
	}
	return null;
}
export function selectSearchResult(
	hit: SearchHit,
	origin: string,
): { url: string; title: string; excerpt: string } | null {
	const page = contentUrl(hit.url, origin);
	if (!page) return null;
	if (
		/^\/(en|zh)\/(reference\/catalog\/(models|providers)|updates)\/$/.test(
			page.pathname,
		)
	) {
		for (const section of hit.sub_results ?? []) {
			const url = contentUrl(section.url, origin);
			if (
				!url ||
				url.pathname !== page.pathname ||
				!/^#(?:reference-(?:model|provider)-[a-f0-9]{64}|update-(?:cinatoken|octafuse)-[a-z0-9-]+)$/.test(
					url.hash,
				)
			)
				continue;
			return {
				url: url.pathname + url.hash,
				title: section.title
					? `${section.title} · ${hit.meta.title || page.pathname}`
					: hit.meta.title || page.pathname,
				excerpt: section.excerpt ?? hit.excerpt ?? "",
			};
		}
	}
	return {
		url: page.pathname + page.search + page.hash,
		title: hit.meta.title || page.pathname,
		excerpt: hit.excerpt || "",
	};
}
