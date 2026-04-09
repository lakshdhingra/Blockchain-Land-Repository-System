import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

/** Supabase client for authentication only (no app data stored in Supabase). */
export const supabase =
  url && anonKey ? createClient(url, anonKey) : null

export function isSupabaseConfigured() {
  return supabase != null
}
