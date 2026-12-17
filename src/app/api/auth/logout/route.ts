import { clearSessionCookie } from "@/lib/auth";
import { apiJson, rejectUntrustedOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const originError = rejectUntrustedOrigin(request);
  if (originError) return originError;
  const response = apiJson({ ok: true });
  clearSessionCookie(response);
  return response;
}
