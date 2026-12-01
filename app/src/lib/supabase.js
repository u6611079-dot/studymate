import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

if (!url || !key) {
  throw new Error(
    "Missing Supabase settings. Copy app/.env.example to app/.env.local, fill in both values, then restart `npm run dev`."
  );
}

// Only the Project URL and the PUBLISHABLE key belong in the app.
// Never put the secret key (sb_secret_…) or any AI key here.
export const supabase = createClient(url, key);
