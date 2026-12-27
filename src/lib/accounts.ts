// Whether this copy of Snowball has sign-in set up. Without it nobody can have an account, so the
// site offers only the landing page, About, and the public demo.
export const accountsAvailable = () => !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
