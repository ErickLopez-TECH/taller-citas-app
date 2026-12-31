const COOKIE_NAME = "taller_sb_access";
// Cambia la versión cuando cambien los términos para volver a pedir aceptación
const TERMS_VERSION = "2026-12-30";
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

function decodeJwtPayload(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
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

// El client_id es público; el secreto solo vive en las variables de entorno
const DEFAULT_GOOGLE_CLIENT_ID =
  "704426904588-lfgoma4abufmiqb0fj0cjlqc52254j2a.apps.googleusercontent.com";

async function exchangeGoogleCode(code) {
  const clientId = Deno.env.get("VITE_GOOGLE_CLIENT_ID") || DEFAULT_GOOGLE_CLIENT_ID;
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  if (!clientSecret) return { error: "Falta GOOGLE_CLIENT_SECRET en el servidor", status: 500 };

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: "postmessage",
      grant_type: "authorization_code",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id_token) {
    console.error("Intercambio de código con Google falló:", res.status, data.error);
    return { error: "No se pudo validar el acceso con Google", status: 401 };
  }
  return { idToken: data.id_token };
}

async function linkGoogleProfile({
  supabaseUrl,
  serviceRoleKey,
  fallbackKey,
  authUser,
  googleClaims,
}) {
  const email = String(googleClaims?.email || authUser?.email || "")
    .trim()
    .toLowerCase();
  if (!email || googleClaims?.email_verified === false) return null;

  const key = serviceRoleKey || fallbackKey;
  if (!key) return null;

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };

  try {
    const lookupRes = await fetch(
      `${supabaseUrl}/rest/v1/profiles?email=eq.${encodeURIComponent(email)}&select=id,role,auth_providers&limit=1`,
      { headers },
    );
    const existingRows = lookupRes.ok ? await lookupRes.json().catch(() => []) : [];
    const existing = existingRows[0];

    const googleSub = googleClaims?.sub ? String(googleClaims.sub) : null;
    const baseProviders = Array.isArray(existing?.auth_providers)
      ? existing.auth_providers
      : ["password"];
    const mergedProviders = Array.from(new Set([...baseProviders, "google"]));

    // Si existe un perfil previo con otro ID (p. ej. cuenta anterior por correo/OTP),
    // lo actualizamos sin crear un segundo perfil ni bajar su rol.
    if (existing && existing.id !== authUser.id) {
      await fetch(
        `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(existing.id)}`,
        {
          method: "PATCH",
          headers: { ...headers, Prefer: "return=minimal" },
          body: JSON.stringify({
            auth_providers: mergedProviders,
            google_sub: googleSub,
            google_linked_at: new Date().toISOString(),
          }),
        },
      );
      return existing;
    }

    const resolvedRole = existing?.role === "admin" ? "admin" : "cliente";
    await fetch(`${supabaseUrl}/rest/v1/profiles?on_conflict=id`, {
      method: "POST",
      headers: {
        ...headers,
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({
        id: authUser.id,
        email,
        role: resolvedRole,
        auth_providers: mergedProviders,
        google_sub: googleSub,
        google_linked_at: new Date().toISOString(),
      }),
    });

    return { id: authUser.id, role: resolvedRole };
  } catch {
    return null;
  }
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

async function hasAcceptedTerms(supabaseUrl, serviceRoleKey, userId) {
  if (!supabaseUrl || !serviceRoleKey || !userId) return false;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/terms_acceptances?user_id=eq.${encodeURIComponent(userId)}&version=eq.${encodeURIComponent(TERMS_VERSION)}&select=accepted_at&limit=1`,
      {
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      },
    );
    if (!res.ok) return false;
    const rows = await res.json().catch(() => []);
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

export default async function handler(request) {
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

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

    const [role, termsAccepted] = await Promise.all([
      resolveRole(supabaseUrl, supabaseAnonKey, data.access_token, data.user.id),
      hasAcceptedTerms(supabaseUrl, supabaseServiceRoleKey, data.user.id),
    ]);

    const cookie = buildCookieHeader(
      encodeURIComponent(data.access_token),
      data.expires_in || 3600,
      isHttps,
    );

    return jsonResponse(
      { user: { ...data.user, role }, termsAccepted },
      200,
      { "Set-Cookie": cookie },
    );
  }

  if (url.pathname.endsWith("/google") && request.method === "POST") {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    let idToken = String(payload?.credential || payload?.id_token || "").trim();
    const code = String(payload?.code || "").trim();
    if (!idToken && code) {
      // Protección CSRF para el flujo de código en ventana emergente
      if (request.headers.get("x-requested-with") !== "XmlHttpRequest") {
        return jsonResponse({ error: "Solicitud no permitida" }, 403);
      }
      const exchange = await exchangeGoogleCode(code);
      if (exchange.error) return jsonResponse({ error: exchange.error }, exchange.status);
      idToken = exchange.idToken;
    }
    if (!idToken) {
      return jsonResponse({ error: "Token de Google requerido" }, 400);
    }

    const claims = decodeJwtPayload(idToken);
    if (!claims) {
      return jsonResponse({ error: "Token de Google inválido" }, 400);
    }

    // Flujo explícito sin nonce: nunca se envía nonce en la petición a Supabase
    const tokenBody = {
      provider: "google",
      id_token: idToken,
    };

    const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=id_token`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(tokenBody),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token || !data.user?.id) {
      const rawError =
        data.msg ||
        data.error_description ||
        data.message ||
        "No se pudo iniciar sesión con Google";

      const friendlyError =
        typeof rawError === "string" && rawError.toLowerCase().includes("nonce")
          ? "Conflicto de nonce con Google. Revisa la configuración del proveedor Google en Supabase o prueba en incógnito."
          : rawError;

      return jsonResponse(
        { error: friendlyError },
        res.ok ? 401 : res.status,
      );
    }

    const linkedProfile = await linkGoogleProfile({
      supabaseUrl,
      serviceRoleKey: supabaseServiceRoleKey,
      fallbackKey: supabaseAnonKey,
      authUser: data.user,
      googleClaims: claims,
    });

    const [role, termsAccepted] = await Promise.all([
      linkedProfile?.role
        ? Promise.resolve(linkedProfile.role)
        : resolveRole(supabaseUrl, supabaseAnonKey, data.access_token, data.user.id),
      hasAcceptedTerms(supabaseUrl, supabaseServiceRoleKey, data.user.id),
    ]);

    const cookie = buildCookieHeader(
      encodeURIComponent(data.access_token),
      data.expires_in || 3600,
      isHttps,
    );

    return jsonResponse(
      { user: { ...data.user, role }, termsAccepted },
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
    const [role, iaConfig, termsAccepted] = await Promise.all([
      resolveRole(supabaseUrl, supabaseAnonKey, token, user.id),
      resolveIaModuleConfig(supabaseUrl, supabaseAnonKey, token),
      hasAcceptedTerms(supabaseUrl, supabaseServiceRoleKey, user.id),
    ]);

    return jsonResponse(
      {
        user: { ...user, role },
        iaEnabled: iaConfig.iaEnabled,
        iaMessage: iaConfig.iaMessage,
        termsAccepted,
      },
      200,
    );
  }

  if (url.pathname.endsWith("/logout") && request.method === "POST") {
    const cookie = buildCookieHeader("", 0, isHttps);
    return jsonResponse({ ok: true }, 200, { "Set-Cookie": cookie });
  }

  if (url.pathname.endsWith("/terms") && ["GET", "POST"].includes(request.method)) {
    const token = getCookieValue(request, COOKIE_NAME);
    if (!token) return jsonResponse({ error: "No autenticado" }, 401);
    if (!supabaseServiceRoleKey) {
      return jsonResponse({ error: "Falta SUPABASE_SERVICE_ROLE_KEY en el servidor" }, 500);
    }

    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${token}` },
    });
    if (!userRes.ok) return jsonResponse({ error: "Sesión inválida o expirada" }, 401);
    const user = await userRes.json();

    const headers = {
      apikey: supabaseServiceRoleKey,
      Authorization: `Bearer ${supabaseServiceRoleKey}`,
      "Content-Type": "application/json",
    };
    const table = `${supabaseUrl}/rest/v1/terms_acceptances`;

    if (request.method === "POST") {
      const res = await fetch(`${table}?on_conflict=user_id,version`, {
        method: "POST",
        headers: { ...headers, Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify({ user_id: user.id, version: TERMS_VERSION }),
      });
      if (!res.ok) return jsonResponse({ error: "No se pudo guardar la aceptación" }, 500);
      return jsonResponse({ accepted: true });
    }

    const res = await fetch(
      `${table}?user_id=eq.${encodeURIComponent(user.id)}&version=eq.${TERMS_VERSION}&select=accepted_at`,
      { headers },
    );
    if (!res.ok) return jsonResponse({ error: "No se pudo verificar los términos" }, 500);
    const rows = await res.json();
    return jsonResponse({ accepted: rows.length > 0 });
  }

  return jsonResponse({ error: "Ruta no encontrada" }, 404);
}

export const config = {
  path: "/api/auth/*",
};