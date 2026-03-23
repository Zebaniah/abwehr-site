import { NextResponse } from "next/server";
import { clearSessionCookie } from "../../../../lib/auth";

export async function GET(request) {
  const response = NextResponse.redirect(new URL("/", request.url));
  response.cookies.set("abwehr_session", "", clearSessionCookie());
  return response;
}
