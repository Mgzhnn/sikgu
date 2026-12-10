const storageKey = 'sikgu-pending-invite';
/** @param {unknown} value @param {number} now */
export function validPendingInvite(value, now) {
  if (!value || typeof value !== 'object') return null;
  const entry = /** @type {{roomId?:unknown,token?:unknown,createdAt?:unknown,signInPrompted?:unknown}} */ (value);
  if (typeof entry.roomId !== 'string' || !/^room_[\w-]{1,100}$/.test(entry.roomId)
    || typeof entry.token !== 'string' || !/^[a-f0-9]{48}$/.test(entry.token)
    || typeof entry.createdAt !== 'number' || !Number.isFinite(entry.createdAt)
    || entry.createdAt > now || now - entry.createdAt >= 60 * 60 * 1000) return null;
  return entry.signInPrompted === true
    ? { roomId: entry.roomId, token: entry.token, createdAt: entry.createdAt, signInPrompted: true }
    : { roomId: entry.roomId, token: entry.token, createdAt: entry.createdAt };
}
/** @param {Storage|null} storage */
export function clearPendingInvite(storage) {
  try { storage?.removeItem(storageKey); } catch { /* Storage can be disabled. */ }
}
/** Record that an unauthenticated redirect to sign-in was already attempted once
 * for this invite so cancelling sign-in does not trap the user in a 60-minute loop.
 * @param {Storage|null} storage
 * @param {{roomId:string,token:string,createdAt:number,signInPrompted?:boolean}} invite
 */
export function markInviteSignInPrompted(storage, invite) {
  try {
    storage?.setItem(storageKey, JSON.stringify({ ...invite, signInPrompted: true }));
  } catch { /* Storage can be disabled. */ }
}
/**
 * Decides what to do with a captured invitation after bootstrap:
 *  - signed in -> show the explicit InviteConfirmation dialog
 *  - signed out, first time -> mark signInPrompted in storage and call signIn()
 *  - signed out, already prompted -> clear the abandoned invite and notify once
 *    so a cancelled sign-in never traps the student in a 60-minute redirect loop.
 * @param {{roomId:string,token:string,createdAt:number,signInPrompted?:boolean}} invite
 * @param {boolean} signedIn
 * @param {Storage|null} storage
 * @param {{signIn:()=>void,clearInvite?:()=>void,notify:(msg:string,tone?:'success'|'error'|'info')=>void,showInvite:(inv:{roomId:string,token:string,createdAt:number,signInPrompted?:boolean})=>void}} actions
 */
export function resolvePendingInvite(invite, signedIn, storage, actions) {
  if (!signedIn) {
    if (invite.signInPrompted) {
      clearPendingInvite(storage);
      actions.clearInvite?.();
      actions.notify("초대 링크로 참여하려면 로그인해 주세요.", "info");
      return "cleared";
    }
    invite.signInPrompted = true;
    markInviteSignInPrompted(storage, invite);
    actions.signIn();
    return "sign_in";
  }
  actions.showInvite(invite);
  return "show";
}
/** Capture and scrub before any network await. Storage is only a continuation,
 * never authorization; the signed-in user must explicitly accept the invitation.
 * @param {Location} location @param {History} history @param {Storage|null} storage @param {number} now
 */
export function capturePendingInvite(location, history, storage, now) {
  const params = new URLSearchParams(location.search);
  if (params.has('invite')) {
    const candidate = validPendingInvite({roomId:params.get('room'),token:params.get('invite'),createdAt:now,signInPrompted:false},now);
    params.delete('invite'); params.delete('room');
    history.replaceState({},'',location.pathname + (params.size ? `?${params}` : '') + location.hash);
    if (candidate) { try { storage?.setItem(storageKey,JSON.stringify(candidate)); } catch { /* Keep in memory. */ } }
    return candidate;
  }
  try {
    const candidate = validPendingInvite(JSON.parse(storage?.getItem(storageKey) || 'null'),now);
    if (!candidate) clearPendingInvite(storage);
    return candidate;
  } catch { return null; }
}
