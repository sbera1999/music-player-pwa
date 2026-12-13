import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const SUPABASE_URL = url || ''
export const hasSupabase = Boolean(url && anonKey)
export const supabase = hasSupabase ? createClient(url, anonKey) : null
export const AUDIO_BUCKET = 'audio'

// Tracks stored in our own Supabase bucket allow CORS, so they can be cached for offline use.
export function isStorageUrl(trackUrl) {
  try {
    return Boolean(SUPABASE_URL) && new URL(trackUrl).origin === new URL(SUPABASE_URL).origin
  } catch {
    return false
  }
}
