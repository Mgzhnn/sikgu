import { env } from "cloudflare:workers";
import { token } from "./responses";
import { mutationLockTimeoutMs } from "./shared";

// Records whether a delete lock was taken from an already-deleting tombstone so
// releasing it on a pre-R2 failure never reopens a room whose receipt may have
// already been removed.
const lockOrigin = new Map<string, "open" | "deleting">();

export async function acquireRoomMutation(
  id: string,
  email: string,
  mode: "update" | "delete",
) {
  const mutationToken = token();
  const now = Date.now();
  const staleBefore = now - mutationLockTimeoutMs;
  if (mode === "delete") {
    const fromOpen = await env.DB.prepare(`
      UPDATE rooms
      SET status = 'deleting', mutation_token = ?, mutation_started_at = ?
      WHERE id = ? AND host_email = ?
        AND status = 'open'
        AND (
          mutation_token IS NULL
          OR mutation_started_at IS NULL
          OR mutation_started_at < ?
        )
    `).bind(mutationToken, now, id, email, staleBefore).run();
    if (fromOpen.meta.changes) {
      lockOrigin.set(mutationToken, "open");
      return mutationToken;
    }
    const result = await env.DB.prepare(`
      UPDATE rooms
      SET status = 'deleting', mutation_token = ?, mutation_started_at = ?
      WHERE id = ? AND host_email = ?
        AND status = 'deleting'
        AND (
          mutation_token IS NULL
          OR mutation_started_at IS NULL
          OR mutation_started_at < ?
        )
    `).bind(mutationToken, now, id, email, staleBefore).run();
    if (result.meta.changes) lockOrigin.set(mutationToken, "deleting");
    return result.meta.changes ? mutationToken : null;
  }
  const result = await env.DB.prepare(`
    UPDATE rooms
    SET mutation_token = ?, mutation_started_at = ?
    WHERE id = ? AND host_email = ? AND status = 'open'
      AND (
        mutation_token IS NULL
        OR mutation_started_at IS NULL
        OR mutation_started_at < ?
      )
  `).bind(mutationToken, now, id, email, staleBefore).run();
  return result.meta.changes ? mutationToken : null;
}

export async function releaseRoomMutation(id: string, email: string, mutationToken: string) {
  const restoreStatus = lockOrigin.get(mutationToken) ?? "open";
  lockOrigin.delete(mutationToken);
  await env.DB.prepare(`
    UPDATE rooms
    SET status = ?, mutation_token = NULL, mutation_started_at = NULL
    WHERE id = ? AND host_email = ? AND mutation_token = ?
  `).bind(restoreStatus, id, email, mutationToken).run();
}

export function forgetRoomMutation(mutationToken: string) {
  if (mutationToken) lockOrigin.delete(mutationToken);
}
