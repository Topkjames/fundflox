import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "../../../lib/supabase/server";

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signOut();
  if (error) {
    return NextResponse.json({ error: "Sign-out could not be completed." }, { status: 500 });
  }
  return NextResponse.redirect(new URL("/", request.url), { status: 303 });
}
