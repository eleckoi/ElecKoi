import { Peer } from '@deepseek-ai/dsh-client-connection'
import { Context } from '@deepseek-ai/cordis'
/** @type {WeakMap<import('@deepseek-ai/cordis').Context, Peer>} */
const owners = new WeakMap()
/** Explicit owner identity for in-process Remote regression callers.
 * @param {import('@deepseek-ai/cordis').Context} ctx */
export function ownerPeer(ctx) {
  const root = ctx[Context.root]
  let peer = owners.get(root)
  if (!peer) { peer = new Peer(root, { principal: { kind: 'owner' } }); owners.set(root, peer) }
  return peer
}
