/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */
import { useState } from 'react'
import { z } from 'zod'
import { useQuery, useMutation } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createCinaTokenCookieTransport } from '../api'
import type { PortalMe, Workspace } from '../contracts'
import { keyStatus } from './key-display'
import { useAccountClock } from './use-account-clock'
import { useGatewayKeys } from './use-gateway-keys'

const originSchema = z
	.string()
	.url()
	.refine(
		(value) => value.startsWith('https://') && new URL(value).origin === value
	)
const id = z.string().uuid()
const grant = z.object({
	id,
	origin: originSchema,
	chat: z.boolean(),
	expiresAt: z.number().int(),
	status: z.enum(['active', 'approved']),
})
const overview = z.discriminatedUnion('enabled', [
	z.object({ enabled: z.literal(false) }),
	z.object({
		enabled: z.literal(true),
		origin: originSchema,
		workspaceId: z.string(),
		canChat: z.boolean(),
		pending: z.object({ id }).nullable(),
		grants: z.array(grant),
	}),
])
const path = '/api/user/cinaseek'
const transport = createCinaTokenCookieTransport()

export function ConnectedApplications(props: {
	user: PortalMe
	workspace: Workspace
	scopeVersion: number
}) {
	const { t } = useTranslation()
	const seek = useRouterState({
		select: (s) => new URLSearchParams(s.location.searchStr).get('seek'),
	})
	const transaction = id.safeParse(seek).data
	const [chat, setChat] = useState(false)
	const [keyId, setKeyId] = useState('')
	const now = useAccountClock()
	const keys = useGatewayKeys(
		props.user.userId,
		props.workspace.id,
		!!transaction && props.user.capabilities.includes('gateway_keys.manage')
	)
	const active =
		keys.data?.keys.filter(
			(k) => keyStatus(k, now) === 'active' && id.safeParse(k.id).success
		) ?? []
	const options = {
		expectedUserId: props.user.userId,
		expectedWorkspaceId: props.workspace.id,
	}
	const query = useQuery({
		queryKey: [
			'cinatoken',
			'cinaseek',
			options,
			props.scopeVersion,
			transaction,
		],
		gcTime: 0,
		retry: false,
		queryFn: ({ signal }) =>
			transport.send(
				path + (transaction ? '?transaction=' + transaction : ''),
				overview,
				{},
				{ ...options, signal }
			),
	})
	const data = query.data
	const action = useMutation({
		gcTime: 0,
		retry: false,
		mutationFn: async (
			body:
				| { action: 'approve'; id: string; chat: boolean; keyId?: string }
				| { action: 'revoke'; id: string }
		) => {
			const init = {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body),
			}
			if (body.action === 'revoke') {
				await transport.send(
					path,
					z.object({ revoked: z.literal(true) }),
					init,
					options
				)
				await query.refetch()
				return
			}
			if (
				!data?.enabled ||
				data.pending?.id !== body.id ||
				window.top !== window.self
			)
				throw new Error('Invalid consent')
			const result = await transport.send(
				path,
				z.object({ confirmation: id, origin: z.literal(data.origin) }),
				init,
				options
			)
			window.location.replace(
				result.origin +
					'/token/account#cinatoken=' +
					body.id +
					'.' +
					result.confirmation
			)
		},
	})
	if (query.isError && !seek) return null
	if (
		query.isError ||
		(data?.enabled && data.workspaceId !== props.workspace.id)
	)
		return <p role='alert'>{t('cinatoken.account.seek.error')}</p>
	if (!data?.enabled || (!seek && data.grants.length === 0)) return null
	return (
		<Card>
			<CardHeader>
				<CardTitle>{t('cinatoken.account.seek.title')}</CardTitle>
			</CardHeader>
			<CardContent className='space-y-4 text-sm'>
				{transaction && data.pending?.id === transaction ? (
					<>
						<strong className='break-all'>{props.user.email}</strong>
						<p className='break-words'>
							{t('cinatoken.account.seek.scope', {
								origin: data.origin,
								workspace: props.workspace.name,
							})}
						</p>
						<p>{t('cinatoken.account.seek.notice')}</p>
						{data.canChat && (
							<label className='flex items-start gap-2'>
								<input
									type='checkbox'
									className='mt-1'
									checked={chat}
									onChange={(e) => setChat(e.currentTarget.checked)}
								/>
								{t('cinatoken.account.seek.chat')}
							</label>
						)}
						{data.canChat && chat && (
							<label className='block space-y-2'>
								<span>{t('cinatoken.account.seek.key')}</span>
								<select
									value={keyId}
									onChange={(e) => setKeyId(e.currentTarget.value)}
									className='bg-background block w-full rounded-md border p-2'
								>
									<option value=''>—</option>
									{active.map((k) => (
										<option key={k.id} value={k.id}>
											{k.name} · {k.key}
										</option>
									))}
								</select>
								<a
									href='/account/keys'
									target='_blank'
									rel='noopener noreferrer'
									className='text-primary inline-block underline'
								>
									{t('cinatoken.account.overview.manageKeys')}
								</a>
							</label>
						)}
						<Button
							disabled={
								action.isPending ||
								(chat && !active.some((k) => k.id === keyId))
							}
							onClick={() =>
								action.mutate({
									action: 'approve',
									id: transaction,
									chat: data.canChat && chat,
									...(data.canChat && chat && { keyId }),
								})
							}
						>
							{t('cinatoken.account.seek.approve')}
						</Button>
					</>
				) : (
					seek && <p role='status'>{t('cinatoken.account.seek.expired')}</p>
				)}
				{data.grants.map((g) => (
					<div
						key={g.id}
						className='flex flex-wrap items-center justify-between gap-3 border-t pt-3'
					>
						<div className='min-w-0 space-y-1 break-all'>
							<p>
								{g.origin} ·{' '}
								{g.status === 'active'
									? t('cinatoken.account.seek.active')
									: t('cinatoken.account.seek.pending')}
							</p>
							<p className='text-muted-foreground'>
								{g.chat
									? t('cinatoken.account.seek.paid')
									: t('cinatoken.account.seek.read')}{' '}
								·{' '}
								{t('cinatoken.account.seek.until', {
									date: new Date(g.expiresAt).toLocaleString(),
								})}
							</p>
						</div>
						<Button
							variant='outline'
							disabled={action.isPending}
							onClick={() => action.mutate({ action: 'revoke', id: g.id })}
						>
							{t('cinatoken.account.seek.revoke')}
						</Button>
					</div>
				))}
				{action.isError && (
					<p role='alert'>{t('cinatoken.account.seek.error')}</p>
				)}
			</CardContent>
		</Card>
	)
}
