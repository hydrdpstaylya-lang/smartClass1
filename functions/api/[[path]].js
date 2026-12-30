// Cloudflare Pages API gateway.
// The Vercel deployment remains the authoritative API and keeps all existing
// Supabase and AI secrets. This function safely forwards same-origin API calls.
const VERCEL_API_ORIGIN = "https://smart-class1.vercel.app";

function errorResponse(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export async function onRequest({ request }) {
  const incomingUrl = new URL(request.url);

  if (!incomingUrl.pathname.startsWith("/api/")) {
    return errorResponse(404, "مسیر API پیدا نشد.");
  }

  // Keep the API same-origin. The Vercel handler checks Origin against its
  // own host, so validate the browser origin here and then remove it upstream.
  const origin = request.headers.get("Origin");
  if (origin && origin !== incomingUrl.origin) {
    return errorResponse(403, "درخواست از مبدأ دیگری مجاز نیست.");
  }
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return errorResponse(403, "درخواست بین‌سایتی پذیرفته نمی‌شود.");
  }

  const targetUrl = new URL(
    incomingUrl.pathname + incomingUrl.search,
    VERCEL_API_ORIGIN
  );

  try {
    const initialRequest = new Request(targetUrl, request);
    const headers = new Headers(initialRequest.headers);
    headers.delete("Origin");
    headers.delete("X-Forwarded-Host");

    // The target URL makes the Host header belong to Vercel. Cookies,
    // authorization headers, method, query string and request body are kept.
    const forwardedRequest = new Request(initialRequest, { headers });
    return await fetch(forwardedRequest);
  } catch {
    return errorResponse(
      502,
      "ارتباط با سرور اصلی SmartClass برقرار نشد؛ کمی بعد دوباره تلاش کن."
    );
  }
}
