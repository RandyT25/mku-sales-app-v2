import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.121.0'; // pinned: the offline copy must match

const SUPABASE_URL = 'https://hwgrswtahduyqxfokbwj.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh3Z3Jzd3RhaGR1eXF4Zm9rYndqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM5MjU5MjcsImV4cCI6MjA5OTUwMTkyN30.dYGi4p6sugrbGsxWMFFu6_tKp80k-W_370horkfdTpM';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storageKey: 'mkuv2-auth',
  },
  // On a dead connection these used to hang for minutes. Uploads and other writes are left alone.
  global: {
    fetch: (url, init = {}) => {
      const u = String(url?.url || url);
      const limited = u.includes('/auth/v1/') || (u.includes('/rest/v1/') && (init.method || 'GET') === 'GET');
      if (!limited || init.signal) return fetch(url, init);
      // Not AbortSignal.timeout(): supabase-js retries its TimeoutError, but not an AbortError.
      const abort = new AbortController();
      setTimeout(() => abort.abort(), 20_000);
      return fetch(url, { ...init, signal: abort.signal });
    },
  },
});

// Only a real sign-out. INITIAL_SESSION with no session also happens offline.
supabase.auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT') window.SavedData.clear(); });
