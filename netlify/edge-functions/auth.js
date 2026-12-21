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

export default async function handler(request, context) {
  const url = new URL(request.url);
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");

  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Faltan variables en el servidor" }, 500);
  }

  if (url.pathname.endsWith("/login") && request.method === "POST") {
    const { email, password } = await request.json();
    const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    });

    const data = await res.json();
    if (!res.ok) {
      return jsonResponse({ error: data.msg || data.error_description || "Credenciales inválidas" }, res.status);
    }

    const cookie = `${COOKIE_NAME}=${data.access_token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${data.expires_in || 3600}`;
    return jsonResponse({ user: data.user }, 200, { "Set-Cookie": cookie });
  }

  if (url.pathname.endsWith("/logout") && request.method === "POST") {
    const cookie = `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
    return jsonResponse({ ok: true }, 200, { "Set-Cookie": cookie });
  }

  return jsonResponse({ error: "Ruta no encontrada" }, 404);
}

export const config = {
  path: "/api/auth/*",
};