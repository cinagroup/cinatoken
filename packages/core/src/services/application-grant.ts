import { hashLookupKey } from '../lib/key-hash';
import { applicationGrants, type GrantConsumer } from '../storage/application-grants';
import type { GatewayRepositories } from '../storage/repositories';
import { findExistingWorkspaceForSubject } from '../storage/workspaces';

/** Revalidate both identities, the exact grant version and live membership on every operation. */
export async function resolveApplicationGrant(repos: GatewayRepositories, consumer: GrantConsumer, id: string) {
	const grants = applicationGrants(repos.client);
	const grant = await grants.current(consumer);
	if (!grant || grant.id !== id || grant.status !== 'active' || !grant.userId || !grant.workspaceId) return null;
	const user = await repos.users.getById(grant.userId);
	if (
		!user ||
		user.status !== 'active' ||
		user.external_system !== 'cinaauth' ||
		!user.external_user_id ||
		(await hashLookupKey(user.external_user_id)) !== grant.subjectHash
	)
		return null;
	const workspace = await findExistingWorkspaceForSubject(repos.client, {
		userId: user.id,
		subject: user.external_user_id,
		workspaceId: grant.workspaceId,
	});
	if (!workspace || workspace.id !== grant.workspaceId || workspace.status !== 'active') return null;
	if ((await grants.current(consumer))?.id !== id) return null;
	return { grant, user, workspace };
}
