/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
// Round, variable-radius sweeps fitted to CinaBrand's monochrome mark.
// Little-endian vertex/index counts followed by signed 16-bit XYZ (1/256),
// unit normals and ambient occlusion (SNORM), then unsigned triangle indices.
export function readMark(data: ArrayBuffer) {
	const [vertices, indices] = new Uint32Array(data, 0, 2)
	const end = 8 + vertices * 14
	if (
		!vertices ||
		vertices > 65535 ||
		!indices ||
		indices % 3 ||
		end + indices * 2 !== data.byteLength
	)
		throw new Error('Invalid mark geometry')
	return {
		points: new Int16Array(data, 8, vertices * 7),
		indices: new Uint16Array(data, end, indices),
	}
}

export function sphere() {
	const points: number[] = [],
		indices: number[] = []
	for (let row = 0; row <= 16; row++)
		for (let col = 0; col <= 24; col++) {
			const a = (row / 16 - 0.5) * Math.PI,
				t = (col / 12) * Math.PI
			const p = [
				Math.cos(a) * Math.cos(t),
				Math.sin(a),
				Math.cos(a) * Math.sin(t),
			]
			points.push(...p, ...p, 1)
			if (row && col) {
				const b = row * 25 + col
				indices.push(b, b - 26, b - 1, b, b - 25, b - 26)
			}
		}
	return { points: new Float32Array(points), indices: new Uint16Array(indices) }
}

export function orbit(
	radius: number,
	height: number,
	depth: number,
	tilt: number,
	center: number,
	width: number
) {
	function at(t: number): [number, number, number] {
		const x = radius * Math.cos(t)
		return [x, height * Math.sin(t) + tilt * x + center, depth * Math.sin(t)]
	}
	const points: number[] = [],
		indices: number[] = []
	for (let step = 0; step <= 360; step++) {
		const t = (step * Math.PI) / 180
		const [x, y, z] = at(t)
		const dx = -radius * Math.sin(t),
			dy = height * Math.cos(t) + tilt * dx
		const factor = 1.55 / Math.hypot(dx, dy)
		for (const side of [-1, 1])
			points.push(
				x + side * dy * factor,
				y - side * dx * factor,
				z,
				side,
				t,
				width,
				1
			)
		if (step) {
			const b = step * 2
			indices.push(b - 2, b - 1, b, b - 1, b + 1, b)
		}
	}
	return {
		at,
		points: new Float32Array(points),
		indices: new Uint16Array(indices),
	}
}
