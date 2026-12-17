// Your Supabase project settings. Safe to commit: the anon key is PUBLIC by design;
// Row Level Security in the database is what protects the data.
//
// Find both values in Supabase: Project Settings > API Keys (the *publishable* key, or the legacy "anon public" key).
// Leave them empty to run in DEMO MODE (fake data, stored only in your browser).
export const config = {
  supabaseUrl: 'https://vswbvfnfaslmtvnrmgir.supabase.co',
  supabaseAnonKey: 'sb_publishable_gv8y4OFPSAMnQMZvb84pgw_JNaaFCY7',  // the PUBLISHABLE (anon) key. NEVER a secret / service_role key.
};
