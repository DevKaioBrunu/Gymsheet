import { NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
export async function GET(req: NextRequest) {
  const baseUrl = process.env.APP_URL || req.url;
  const code = req.nextUrl.searchParams.get("code");
  if (code) {
    const sb = await supabaseServer();
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (!error)
      return NextResponse.redirect(
        new URL(
          req.nextUrl.searchParams.get("next") === "/senha" ? "/senha" : "/",
          baseUrl,
        ),
      );
  }
  return NextResponse.redirect(
    new URL("/?erro=Confirme%20o%20e-mail%20e%20entre%20novamente", baseUrl),
  );
}
