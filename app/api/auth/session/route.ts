import { NextResponse } from "next/server";
import { getAuthConfig, isAuthenticated } from "@/src/lib/auth";
import { NO_STORE } from "@/src/lib/security";

export async function GET(request: Request) {
  const config = getAuthConfig();
  return NextResponse.json(
    { authenticated: await isAuthenticated(request, config), authConfigured: config !== null },
    { headers: NO_STORE }
  );
}
