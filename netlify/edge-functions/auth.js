const COOKIE_NAME = "taller_sb_access";

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

function getCookieValue(request, name) {
  const cookieHeader = request.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) {
      return decodeURIComponent(trimmed.slice(name.length + 1));
    }
  }
  return null;
}

function buildCookieHeader(value, maxAge, isHttps) {
  const parts = [
    `${COOKIE_NAME}=${value}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export default async function handler(request) {
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");

  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Faltan variables en el servidor" }, 500);
  }

  if (url.pathname.endsWith("/login") && request.method === "POST") {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    const { email, password } = payload ?? {};
    if (!email || !password) {
      return jsonResponse({ error: "Correo y contraseña requeridos" }, 400);
    }

    const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      return jsonResponse(
        { error: data.msg || data.error_description || "Credenciales inválidas" },
        res.ok ? 401 : res.status,
      );
    }

    const cookie = buildCookieHeader(
      encodeURIComponent(data.access_token),
      data.expires_in || 3600,
      isHttps,
    );
    return jsonResponse({ user: data.user }, 200, { "Set-Cookie": cookie });
  }

  if (url.pathname.endsWith("/me") && request.method === "GET") {
    const token = getCookieValue(request, COOKIE_NAME);
    if (!token) {
      return jsonResponse({ error: "No autenticado" }, 401);
    }

    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
    });

    if (!res.ok) {
      return jsonResponse({ error: "Sesión inválida o expirada" }, 401);
    }

    const user = await res.json();
    return jsonResponse({ user }, 200);
  }

  if (url.pathname.endsWith("/logout") && request.method === "POST") {
    const cookie = buildCookieHeader("", 0, isHttps);
    return jsonResponse({ ok: true }, 200, { "Set-Cookie": cookie });
  }

  return jsonResponse({ error: "Ruta no encontrada" }, 404);
}

export const config = {
  path: "/api/auth/*",
};