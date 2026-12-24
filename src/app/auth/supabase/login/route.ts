import { beginSupabaseLogin } from "@/lib/supabase-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = beginSupabaseLogin;
