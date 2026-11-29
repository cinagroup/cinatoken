const SESSION_EVENT = 'cinatoken:session-changed'
const SESSION_CHANNEL = 'cinatoken:session:v1'
const SESSION_STORAGE_KEY = 'cinatoken:session-event:v1'

export type SessionChange = 'login' | 'logout' | 'workspace'
type SessionMessage = {
	type: typeof SESSION_EVENT
	change: SessionChange
	id: string
}

export function parseSessionMessage(value: unknown): SessionMessage | null {
	if (!value || typeof value !== 'object') return null
	const candidate = value as Record<string, unknown>
	if (
		candidate.type !== SESSION_EVENT ||
		(candidate.change !== 'login' &&
			candidate.change !== 'logout' &&
			candidate.change !== 'workspace') ||
		typeof candidate.id !== 'string' ||
		!candidate.id ||
		candidate.id.length > 128
	)
		return null
	return {
		type: SESSION_EVENT,
		change: candidate.change as SessionChange,
		id: candidate.id,
	}
}

function createSessionMessage(change: SessionChange): SessionMessage {
	return {
		type: SESSION_EVENT,
		change,
		id: crypto.randomUUID(),
	}
}

function rememberMessageId(ids: Set<string>, id: string): void {
	ids.add(id)
	if (ids.size > 32) {
		const oldest = ids.values().next().value
		if (oldest) ids.delete(oldest)
	}
}

/** Only an ephemeral event id and action are stored; identity and credentials remain on the server. */
function publishSessionMessage(message: SessionMessage): void {
	window.dispatchEvent(new CustomEvent(SESSION_EVENT, { detail: message }))
	try {
		const channel = new BroadcastChannel(SESSION_CHANNEL)
		channel.postMessage(message)
		channel.close()
	} catch {
		/* Optional transport. */
	}
	try {
		localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(message))
		localStorage.removeItem(SESSION_STORAGE_KEY)
	} catch {
		/* Browser storage is not required. */
	}
}

function subscribeSessionMessages(
	onMessage: (message: SessionMessage) => void
): () => void {
	const seen = new Set<string>()
	const receive = (value: unknown): void => {
		const message = parseSessionMessage(value)
		if (!message || seen.has(message.id)) return
		rememberMessageId(seen, message.id)
		onMessage(message)
	}
	const local = (event: Event) =>
		receive((event as CustomEvent<unknown>).detail)
	const storage = (event: StorageEvent): void => {
		if (event.key !== SESSION_STORAGE_KEY || !event.newValue) return
		try {
			receive(JSON.parse(event.newValue) as unknown)
		} catch {
			/* Invalid signal. */
		}
	}
	let channel: BroadcastChannel | undefined
	try {
		channel = new BroadcastChannel(SESSION_CHANNEL)
		channel.onmessage = (event: MessageEvent<unknown>) => receive(event.data)
	} catch {
		/* Optional transport. */
	}
	window.addEventListener(SESSION_EVENT, local)
	window.addEventListener('storage', storage)
	return () => {
		window.removeEventListener(SESSION_EVENT, local)
		window.removeEventListener('storage', storage)
		channel?.close()
	}
}

export function notifySessionChanged(change: SessionChange): void {
	publishSessionMessage(createSessionMessage(change))
}

export function subscribeSessionChanges(
	onChange: (change: SessionChange) => void
): () => void {
	return subscribeSessionMessages((message) => onChange(message.change))
}

type SessionChangeClient = {
	notify: (change: SessionChange) => void
	subscribe: (onChange: (change: SessionChange) => void) => () => void
}

/** The publishing session already confirmed its result; all other listeners must still revalidate. */
export function createSessionChangeClient(): SessionChangeClient {
	const sent = new Set<string>()
	return {
		notify(change) {
			const message = createSessionMessage(change)
			// Remember before synchronous local delivery and asynchronous transport echoes.
			rememberMessageId(sent, message.id)
			publishSessionMessage(message)
		},
		subscribe(onChange) {
			return subscribeSessionMessages((message) => {
				if (!sent.has(message.id)) onChange(message.change)
			})
		},
	}
}
