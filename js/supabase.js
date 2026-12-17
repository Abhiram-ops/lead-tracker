// The one place that talks to the database. Two interchangeable backends:
//   - Supabase (real, shared, secured by Row Level Security) when js/config.js is filled in
//   - Demo (this browser only, fake data) when it is left empty
// Everything else in the app only uses the small API returned by createBackend().
import { config } from './config.js';
import { createLocalBackend } from './local-backend.js';

const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const PAGE = 1000; // PostgREST returns at most 1000 rows per request

export const isConfigured = () => !!(config.supabaseUrl && config.supabaseAnonKey);

export async function createBackend() {
  return isConfigured() ? createSupabaseBackend() : createLocalBackend();
}

async function createSupabaseBackend() {
  const { createClient } = await import(SUPABASE_CDN);
  const sb = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });

  const check = ({ data, error }) => { if (error) throw error; return data; };

  return {
    mode: 'supabase',

    // ---- auth ----
    /** The signed-in person's allow-list row, or { email, role: null } if not allowed, or null if signed out. */
    async getUser() {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return null;
      const email = session.user.email.toLowerCase();
      const row = check(await sb.from('allowed_users').select('*').eq('email', email).maybeSingle());
      return row || { email, role: null };
    },
    onAuthChange(cb) { sb.auth.onAuthStateChange((event) => cb(event)); },
    /** Email + password. A wrong email and a wrong password give the same message, so the page never reveals who has an account. */
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (error) {
        if (/invalid login|invalid credentials|not confirmed/i.test(error.message)) throw new Error('Wrong email or password.');
        if (/rate limit|too many/i.test(error.message)) throw new Error('Too many attempts. Wait a few minutes and try again.');
        throw error;
      }
      return { instant: true };
    },
    /** Change the signed-in person's own password. */
    async changePassword(password) { check(await sb.auth.updateUser({ password })); },
    async signOut() { await sb.auth.signOut(); },

    // ---- data ----
    async list(table, { order, limit } = {}) {
      if (limit) {
        let q = sb.from(table).select('*').limit(limit);
        if (order) q = q.order(order[0], { ascending: order[1] ?? true });
        return check(await q);
      }
      const rows = [];
      for (let from = 0; ; from += PAGE) {
        let q = sb.from(table).select('*').range(from, from + PAGE - 1);
        if (order) q = q.order(order[0], { ascending: order[1] ?? true });
        const page = check(await q);
        rows.push(...page);
        if (page.length < PAGE) break;
      }
      return rows;
    },
    async insert(table, row) { return check(await sb.from(table).insert(row).select().single()); },
    /** Many rows in one request. All or nothing: if any row is refused, none are saved. */
    async insertMany(table, rows) { return check(await sb.from(table).insert(rows).select()); },
    async update(table, id, patch, key = table === 'settings' ? 'key' : table === 'notes' ? 'slug' : 'id') {
      return check(await sb.from(table).update(patch).eq(key, id).select().maybeSingle());
    },
    async upsert(table, rows, onConflict = 'id') {
      return check(await sb.from(table).upsert(rows, { onConflict }).select());
    },
    async remove(table, id, key = 'id') { check(await sb.from(table).delete().eq(key, id)); },
    async rpc(name, args = {}) { return check(await sb.rpc(name, args)); },

    /** Live changes from the other person. cb({ table, type, row, old }). Returns an unsubscribe fn. */
    subscribe(tables, cb) {
      const ch = sb.channel('db-changes');
      for (const table of tables) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table }, (p) =>
          cb({ table, type: p.eventType, row: p.new && Object.keys(p.new).length ? p.new : null, old: p.old }));
      }
      ch.subscribe();
      return () => sb.removeChannel(ch);
    },

    /** "Who is here and on which tab". Returns { update(state), leave() }. */
    presence(room, state, onSync) {
      const ch = sb.channel(room, { config: { presence: { key: state.email } } });
      ch.on('presence', { event: 'sync' }, () => {
        const everyone = Object.values(ch.presenceState()).flat();
        onSync(everyone.filter((p) => p.email !== state.email));
      });
      ch.subscribe((status) => { if (status === 'SUBSCRIBED') ch.track(state); });
      return { update: (s) => ch.track(s), leave: () => sb.removeChannel(ch) };
    },
  };
}
