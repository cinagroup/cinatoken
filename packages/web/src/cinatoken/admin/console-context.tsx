/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import {
	createContext,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
	type ReactNode,
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { cinatokenApi } from '../api'
import { useCinaTokenSession } from '../session-context'
import {
	consoleIdentityForPortal,
	consoleMatchesPortal,
	consoleScopeKey,
} from './console-identity'
import { bindConsoleToPortal } from './console-portal-binding'
import {
	CinaTokenConsoleSessionController,
	type ConsoleSessionSnapshot,
} from './console-session'

type ConsoleContextValue = ConsoleSessionSnapshot & {
	scopeKey: string | null
	isVerified: boolean
	revalidate: () => Promise<void>
}
const ConsoleContext = createContext<ConsoleContextValue | null>(null)

export function CinaTokenConsoleProvider(props: { children: ReactNode }) {
	const queryClient = useQueryClient()
	const portal = useCinaTokenSession()
	const portalStore = portal.store
	const binding = useRef<ReturnType<typeof bindConsoleToPortal> | null>(null)
	const [controller] = useState(
		() =>
			new CinaTokenConsoleSessionController(cinatokenApi, async () => {
				await queryClient.cancelQueries({ queryKey: ['cinatoken', 'admin'] })
				queryClient.removeQueries({ queryKey: ['cinatoken', 'admin'] })
			})
	)
	const snapshot = useSyncExternalStore(
		controller.subscribe,
		controller.getSnapshot,
		controller.getSnapshot
	)
	const association = consoleIdentityForPortal(portal)
	useEffect(() => {
		const current = bindConsoleToPortal(controller, portalStore)
		binding.current = current
		return () => {
			binding.current = null
			current.detach()
		}
	}, [controller, portalStore])
	const isVerified = consoleMatchesPortal(snapshot, association)
	const value = useMemo<ConsoleContextValue>(
		() => ({
			...snapshot,
			canWrite: isVerified,
			isVerified,
			scopeKey:
				isVerified && snapshot.identity
					? consoleScopeKey(snapshot.identity, snapshot.accessVersion)
					: null,
			revalidate: async () => {
				await binding.current?.revalidate()
			},
		}),
		[isVerified, snapshot]
	)
	return (
		<ConsoleContext.Provider value={value}>
			{props.children}
		</ConsoleContext.Provider>
	)
}

// The provider and hook form one context API.
// eslint-disable-next-line react-refresh/only-export-components
export function useCinaTokenConsole(): ConsoleContextValue {
	const context = useContext(ConsoleContext)
	if (!context) throw new Error('CinaTokenConsoleProvider is missing')
	return context
}
