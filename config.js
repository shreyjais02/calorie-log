/*
  Public configuration. Safe to commit: the Supabase "anon" key is designed to be public,
  your data is protected by Row Level Security (see supabase/schema.sql).

  Leave the two Supabase values empty to run in local-only mode (no sync).
*/
window.CL_CONFIG = {
  SUPABASE_URL: 'https://ulnfxoolpnvavtodkkzc.supabase.co',       // e.g. 'https://abcdxyz.supabase.co'
  SUPABASE_ANON_KEY: 'sb_publishable_iGZNjyej7QvU2IyjHT5_jA_HTSiNOg9',  // Project Settings -> API -> "anon public" key

  // Leave empty: the app asks Google which Flash models your key can use and picks the newest.
  // Only fill this in (e.g. ['gemini-flash-latest']) to force specific models.
  GEMINI_MODELS: []
};
