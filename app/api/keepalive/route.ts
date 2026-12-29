import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

// Keeps the Supabase project awake. Free Supabase projects are paused after a week without activity, and a paused
// project means a site that does not load. Vercel calls this route once a week (see "crons" in vercel.json).
// - With SUPABASE_SERVICE_ROLE_KEY it writes one row (supabase/patch-keepalive.sql) and reads it back; without the
//   patch it still reads a table, which is activity as well.
// - Set CRON_SECRET in Vercel to keep the route private: Vercel then sends it with each call, and any other caller gets 401.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.json({ ok: false, error: "not configured" }, { status: 503 });

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const at = new Date().toISOString();
  let wrote = false;
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const { error } = await db.from("keepalive").upsert({ id: 1, pinged_at: at });
    wrote = !error;
  }
  // A plain read as well (also the fallback before patch-keepalive.sql has been run, or without the service key).
  const { error: readError } = await db.from("clinics").select("id").limit(1);
  if (!wrote && readError) return NextResponse.json({ ok: false, error: "database unreachable" }, { status: 502 });
  return NextResponse.json({ ok: true, wrote, at });
}
