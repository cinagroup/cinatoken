/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { homeAssets } from '../home-assets'
import { createRenderer } from './render'

export async function startOrbit(
	canvas: HTMLCanvasElement,
	signal: AbortSignal,
	isVisible: () => boolean
): Promise<(() => void) | undefined> {
	if (signal.aborted) return
	const gl = canvas.getContext('webgl2', {
		alpha: true,
		antialias: true,
		powerPreference: 'low-power',
	})
	if (!gl) return
	const response = await fetch(homeAssets.mesh, { signal, credentials: 'omit' })
	if (!response.ok) return
	const data = await response.arrayBuffer()
	if (signal.aborted || gl.isContextLost()) return
	const renderer = createRenderer(gl, data)
	let elapsed = 0,
		last = 0,
		frame = 0
	let yaw = 0,
		pitch = 0
	let drag:
		{ id: number; x: number; y: number; yaw: number; pitch: number } | undefined

	function paint() {
		renderer.draw(elapsed, yaw, pitch)
	}
	function animate(now: number) {
		if (!last) last = now
		if (now - last >= 32) {
			elapsed = (elapsed + Math.min(now - last, 125) / 1000) % 24
			last = now
			paint()
		}
		frame = requestAnimationFrame(animate)
	}
	function sync() {
		cancelAnimationFrame(frame)
		last = 0
		if (
			isVisible() &&
			!document.hidden &&
			!drag &&
			canvas.dataset.paused !== 'true'
		)
			frame = requestAnimationFrame(animate)
	}
	function resize() {
		if (!canvas.clientWidth) return
		const width = Math.min(
			1400,
			Math.round(canvas.clientWidth * Math.max(1.4, window.devicePixelRatio))
		)
		if (canvas.width !== width) {
			canvas.width = width
			canvas.height = Math.round((width * 244) / 350)
		}
		paint()
	}
	const size = new ResizeObserver(resize)
	size.observe(canvas)
	signal.addEventListener(
		'abort',
		() => {
			cancelAnimationFrame(frame)
			size.disconnect()
			renderer.dispose()
		},
		{ once: true }
	)
	document.addEventListener('visibilitychange', sync, { signal })
	canvas.addEventListener(
		'pointerdown',
		(event) => {
			if (!event.isPrimary || event.button !== 0) return
			canvas.setPointerCapture(event.pointerId)
			drag = {
				id: event.pointerId,
				x: event.clientX,
				y: event.clientY,
				yaw,
				pitch,
			}
			sync()
		},
		{ signal }
	)
	canvas.addEventListener(
		'pointermove',
		(event) => {
			if (!drag || drag.id !== event.pointerId) return
			yaw = drag.yaw + ((event.clientX - drag.x) * 4.8) / canvas.clientWidth
			pitch = Math.max(
				-1.2,
				Math.min(
					1.2,
					drag.pitch + ((event.clientY - drag.y) * 3.25) / canvas.clientHeight
				)
			)
			paint()
		},
		{ signal }
	)
	canvas.addEventListener(
		'lostpointercapture',
		() => {
			drag = undefined
			sync()
		},
		{ signal }
	)
	canvas.addEventListener(
		'dblclick',
		() => {
			yaw = pitch = 0
			paint()
		},
		{ signal }
	)
	canvas.addEventListener(
		'keydown',
		(event) => {
			switch (event.key) {
				case 'ArrowLeft':
					yaw -= 0.17
					break
				case 'ArrowRight':
					yaw += 0.17
					break
				case 'ArrowDown':
					pitch = Math.min(1.2, pitch + 0.14)
					break
				case 'ArrowUp':
					pitch = Math.max(-1.2, pitch - 0.14)
					break
				case 'Home':
					yaw = pitch = 0
					break
				default:
					return
			}
			event.preventDefault()
			paint()
		},
		{ signal }
	)
	resize()
	sync()
	return sync
}
