import { supabase } from './supabase-client.js';
import { deriveLoginAlias } from './rep-alias.js';

const REP_SELECT = 'id, name, is_manager, is_nestle, active, auth_user_id, must_change_pin, phone, photo_url, bisdev_category, is_nestle_coordinator, is_super_admin';

export async function login(repName, pin) {
  await _leaving;
  const email = deriveLoginAlias(repName);
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: pin });
  if (error) throw { code: error.name === 'AuthRetryableFetchError' ? 'offline' : 'bad_pin', raw: error };

  const { data: repRow, error: repErr, status } = await supabase
    .from('reps')
    .select(REP_SELECT)
    .eq('name', repName)
    .single();

  if (repErr || !repRow || !repRow.active || repRow.auth_user_id !== data.user.id) {
    await logout();
    throw { code: repErr && !status ? 'offline' : 'no_rep_row', raw: repErr }; // status 0 = never reached the server
  }
  await window.SavedData.clear(); // whoever used this phone before
  await window.SavedData.put('rep', repRow);
  return repRow;
}

export async function changePin(newPin) {
  const { error } = await supabase.auth.updateUser({ password: newPin });
  // Supabase refuses the current PIN here, and so do we: accepting it would let
  // a rep keep a starter or temporary PIN after a forced change.
  if (error) throw { code: 'change_pin_failed', raw: error };
  const { error: rpcError } = await supabase.rpc('mark_pin_changed');
  if (rpcError) throw { code: 'mark_pin_changed_failed', raw: rpcError };
}

// Works offline: this phone forgets the rep and their data even if the server
// can't be told. Scope 'local' leaves the rep's other devices signed in.
let _leaving = null; // login() waits for a sign-out still running
export function logout() {
  return _leaving ||= (async () => {
    await window.SavedData.clear();
    const told = await Promise.race([
      supabase.auth.signOut({ scope: 'local' }).catch(e => console.warn('signOut failed', e)).then(() => true),
      new Promise(r => setTimeout(r, 4000)),
    ]);
    localStorage.removeItem('mkuv2-auth');
    await window.SavedData.clear(); // anything saved while signing out
    // Still trying: it would finish later and sign out whoever logs in next. A reload ends it.
    if (!told) location.reload();
  })().finally(() => { _leaving = null; });
}

// Super Admin "view as" — reads any rep's row under the Super Admin's own
// session (reps has team-wide authenticated read, 0001_create_reps.sql).
// Does not touch Supabase Auth at all: no sign-in, no session change, so
// writes made while viewing as someone else still attribute to Super Admin.
export async function fetchRepForViewAs(repName) {
  const { data, error } = await supabase
    .from('reps')
    .select(REP_SELECT)
    .eq('name', repName)
    .single();
  if (error || !data) throw { code: 'not_found', raw: error };
  return data;
}

// Super Admin editing another rep's profile fields (phone/active/role) —
// RLS-gated to is_super_admin (0013_super_admin_permissions.sql).
export async function updateRepAdmin(repId, patch) {
  const { error } = await supabase.from('reps').update(patch).eq('id', repId);
  if (error) throw error;
}

// Asks the server whether this phone's session still belongs to an active rep.
// 'ok' (with the rep row), 'invalid' (signed out here), or 'unreachable' (no
// answer, which proves nothing, so the session is kept).
export async function checkSession() {
  const unreachable = { status: 'unreachable', rep: null }, invalid = { status: 'invalid', rep: null };
  const stored = () => !!localStorage.getItem('mkuv2-auth');
  if (!stored()) return invalid;
  if (navigator.onLine === false) return unreachable; // skips up to 30s of retries
  const gen = window.SavedData.gen();
  // supabase-js repeats a failed refresh's answer for 60s without asking again,
  // which kept the app "Offline" after signal returned. Private field: harmless if it goes.
  supabase.auth.lastRefreshFailure = null;
  const { data: { session } } = await supabase.auth.getSession();
  // supabase-js removes the stored session only when the server rejects it.
  if (!session) return stored() ? unreachable : invalid;

  const { data: repRow, error } = await supabase
    .from('reps')
    .select(REP_SELECT)
    .eq('auth_user_id', session.user.id)
    .single();

  // Only sign out when we have a definitive answer that this session doesn't
  // belong to an active rep. A transient error (network blip, timeout —
  // likely right after the phone wakes from lock) is not proof of that, and
  // signing out on one destroys an otherwise-good session for no reason.
  // A pending forced PIN change also ends the session: only login() leads to
  // the choose-a-new-PIN screen, so a reload must not skip it.
  const repDefinitelyInvalid = (!error && (!repRow || !repRow.active || repRow.must_change_pin)) || error?.code === 'PGRST116';
  if (repDefinitelyInvalid) {
    await logout();
    return invalid;
  }
  if (error) {
    console.error('checkSession: transient error, keeping session', error);
    return unreachable;
  }
  await window.SavedData.put('rep', repRow, gen);
  return { status: 'ok', rep: repRow };
}

export async function restoreSession() {
  return (await checkSession()).rep;
}

window.AppAuth = { login, logout, checkSession, restoreSession, changePin, fetchRepForViewAs, updateRepAdmin, deriveLoginAlias };
