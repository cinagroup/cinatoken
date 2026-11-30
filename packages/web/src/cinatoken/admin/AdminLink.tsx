/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import type { ComponentPropsWithoutRef } from 'react'
import { Link, useRouter } from '@tanstack/react-router'

type Props = Omit<ComponentPropsWithoutRef<'a'>, 'href'> & { href: string }

/** Domain helpers already supply complete console URLs, including filters. */
export function AdminLink(props: Props) {
	const router = useRouter({ warn: false })
	// Standalone renderers and downloads retain ordinary anchor behavior.
	if (!router || props.download !== undefined) return <a {...props} />
	return (
		<Link {...props} to='.' href={props.href} preload={false}>
			<>{props.children}</>
		</Link>
	)
}
