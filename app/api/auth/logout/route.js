import { NextResponse } from "next/server";
import { clearSessionCookie, SESSION_COOKIE_NAME } from "../../../../lib/auth";

export async function GET(request) {
  const url = request.nextUrl.clone();
  url.pathname = "/";
  url.search = "";
  const response = NextResponse.redirect(url);
  response.cookies.set("abwehr_session", "", clearSessionCookie(request.url));
  response.cookies.set(SESSION_COOKIE_NAME, "", clearSessionCookie(request.url));
  return response;
}
