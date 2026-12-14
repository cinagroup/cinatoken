/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
// Rsbuild serves public/ at the root in development. Both release targets mount it at /web-assets/.
const base = import.meta.env?.DEV ? '/static/home/' : '/web-assets/static/home/'
export const homeAssets = {
	mark: base + 'mark.e8f6aeeaaf46.png',
	poster: base + 'orbit.ffc87ab16599.webp',
	mesh: base + 'titanium.2531378e6b19.bin',
}
