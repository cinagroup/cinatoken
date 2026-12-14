/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { orbit, readMark, sphere } from './geometry'
import { fragmentShader, vertexShader } from './shaders'

export function createRenderer(gl: WebGL2RenderingContext, data: ArrayBuffer) {
	const mesh = readMark(data)
	const program = gl.createProgram()
	if (!program) throw new Error('WebGL unavailable')
	const cleanup: Array<() => void> = [() => gl.deleteProgram(program)]
	const dispose = () => {
		gl.useProgram(null)
		for (const free of cleanup) free()
	}
	function geometry(input: {
		points: Int16Array | Float32Array
		indices: Uint16Array
	}) {
		const vao = gl.createVertexArray()
		const vb = gl.createBuffer(),
			ib = gl.createBuffer()
		cleanup.push(() => {
			gl.deleteVertexArray(vao)
			gl.deleteBuffer(vb)
			gl.deleteBuffer(ib)
		})
		if (!vao || !vb || !ib) throw new Error('WebGL allocation failed')
		gl.bindVertexArray(vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, vb)
		gl.bufferData(gl.ARRAY_BUFFER, input.points, gl.STATIC_DRAW)
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, input.indices, gl.STATIC_DRAW)
		const packed = input.points instanceof Int16Array
		const bytes = input.points.BYTES_PER_ELEMENT
		for (let i = 0; i < 3; i++) {
			gl.enableVertexAttribArray(i)
			gl.vertexAttribPointer(
				i,
				i === 2 ? 1 : 3,
				packed ? gl.SHORT : gl.FLOAT,
				packed && i > 0,
				7 * bytes,
				i * 3 * bytes
			)
		}
		return () => {
			gl.bindVertexArray(vao)
			gl.drawElements(gl.TRIANGLES, input.indices.length, gl.UNSIGNED_SHORT, 0)
		}
	}
	try {
		function shader(type: number, source: string) {
			const s = gl.createShader(type)
			if (!s) throw new Error('WebGL shader unavailable')
			gl.shaderSource(s, source)
			gl.compileShader(s)
			gl.attachShader(program, s)
			gl.deleteShader(s)
		}
		shader(gl.VERTEX_SHADER, vertexShader)
		shader(gl.FRAGMENT_SHADER, fragmentShader)
		gl.linkProgram(program)
		if (!gl.getProgramParameter(program, gl.LINK_STATUS))
			throw new Error('WebGL link failed')
		gl.useProgram(program)
		const time = gl.getUniformLocation(program, 'time')
		const angles = gl.getUniformLocation(program, 'angles')
		const placement = gl.getUniformLocation(program, 'placement')
		const lines = gl.getUniformLocation(program, 'orbit')
		const satellite = gl.getUniformLocation(program, 'satellite')
		const outer = orbit(164, -43, 151, 0.13, -16, 0.25)
		const inner = orbit(137, -38, 135, 0.327, -36, 0.158)
		const drawMark = geometry(mesh),
			drawBall = geometry(sphere())
		const drawOuter = geometry(outer),
			drawInner = geometry(inner)
		gl.enable(gl.DEPTH_TEST)
		gl.blendFuncSeparate(
			gl.SRC_ALPHA,
			gl.ONE_MINUS_SRC_ALPHA,
			gl.ONE,
			gl.ONE_MINUS_SRC_ALPHA
		)
		function draw(seconds: number, yaw: number, pitch: number) {
			const rad = (seconds * Math.PI) / 12
			const sway = Math.sin(2 * rad)
			gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
			gl.enable(gl.CULL_FACE)
			gl.uniform1f(time, seconds)
			gl.uniform3f(
				angles,
				-0.095 + 0.043 * sway + pitch,
				-0.29 + 0.14 * sway + yaw,
				0.034 + 0.021 * sway
			)
			gl.uniform4f(placement, 0, 1.65 * Math.cos(2 * rad), 0, 1 / 256)
			drawMark()
			gl.uniform3f(angles, 0, 0, 0)
			gl.uniform1i(satellite, 1)
			gl.uniform4f(placement, ...outer.at(3.78 + rad), 6.1)
			drawBall()
			gl.uniform4f(placement, ...outer.at(0.49 + rad), 5.1)
			drawBall()
			gl.uniform4f(placement, ...inner.at(1.94 - rad), 6.8)
			drawBall()
			gl.uniform1i(satellite, 0)
			gl.disable(gl.CULL_FACE)
			gl.enable(gl.BLEND)
			gl.depthMask(false)
			gl.uniform1i(lines, 1)
			gl.uniform4f(placement, 0, 0, 0, 1)
			drawOuter()
			drawInner()
			gl.uniform1i(lines, 0)
			gl.depthMask(true)
			gl.disable(gl.BLEND)
		}
		return { draw, dispose }
	} catch (error) {
		dispose()
		throw error
	}
}
