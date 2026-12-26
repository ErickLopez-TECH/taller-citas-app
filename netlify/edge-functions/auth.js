const COOKIE_NAME = "taller_sb_access";
const DEFAULT_IA_MESSAGE =
  "Este módulo está temporalmente inactivo por mantenimiento.";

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

async function resolveRole(supabaseUrl, supabaseAnonKey, token, userId) {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=role`,
    {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
    },
  );
  if (!res.ok) return "cliente";
  const rows = await res.json().catch(() => []);
  return rows[0]?.role === "admin" ? "admin" : "cliente";
}

async function resolveIaModuleConfig(supabaseUrl, supabaseAnonKey, token) {
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/modulos_config?module_key=eq.ia&select=enabled,mensaje&limit=1`,
      {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${token}`,
        },
      },
    );
    if (!res.ok) {
      return { iaEnabled: true, iaMessage: DEFAULT_IA_MESSAGE };
    }
    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) {
      return { iaEnabled: true, iaMessage: DEFAULT_IA_MESSAGE };
    }
    return {
      iaEnabled: Boolean(row.enabled),
      iaMessage:
        typeof row.mensaje === "string" && row.mensaje.trim()
          ? row.mensaje.trim()
          : DEFAULT_IA_MESSAGE,
    };
  } catch {
    return { iaEnabled: true, iaMessage: DEFAULT_IA_MESSAGE };
  }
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
    if (!res.ok || !data.access_token || !data.user?.id) {
      return jsonResponse(
        { error: data.msg || data.error_description || "Credenciales inválidas" },
        res.ok ? 401 : res.status,
      );
    }

    const role = await resolveRole(
      supabaseUrl,
      supabaseAnonKey,
      data.access_token,
      data.user.id,
    );

    const cookie = buildCookieHeader(
      encodeURIComponent(data.access_token),
      data.expires_in || 3600,
      isHttps,
    );

    return jsonResponse(
      { user: { ...data.user, role } },
      200,
      { "Set-Cookie": cookie },
    );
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
    const [role, iaConfig] = await Promise.all([
      resolveRole(supabaseUrl, supabaseAnonKey, token, user.id),
      resolveIaModuleConfig(supabaseUrl, supabaseAnonKey, token),
    ]);

    return jsonResponse(
      {
        user: { ...user, role },
        iaEnabled: iaConfig.iaEnabled,
        iaMessage: iaConfig.iaMessage,
      },
      200,
    );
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