const COOKIE_NAME = "taller_sb_access";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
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

function getEnv(key) {
  return (
    globalThis.Deno?.env?.get?.(key) ??
    globalThis.Netlify?.env?.get?.(key) ??
    globalThis.process?.env?.[key]
  );
}

async function getSessionContext(request, supabaseUrl, supabaseAnonKey) {
  const token = getCookieValue(request, COOKIE_NAME);
  if (!token) return { error: jsonResponse({ error: "No autenticado" }, 401) };

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) {
    return { error: jsonResponse({ error: "Sesión inválida" }, 401) };
  }

  const user = await userRes.json();
  const profileRes = await fetch(
    `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`,
    { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${token}` } },
  );
  const rows = profileRes.ok ? await profileRes.json().catch(() => []) : [];
  const role = rows[0]?.role === "admin" ? "admin" : "cliente";
  return { token, user, role };
}

export default async function handler(request) {
  const supabaseUrl = getEnv("SUPABASE_URL")?.replace(/\/+$/, "");
  const supabaseAnonKey = getEnv("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Faltan variables en el servidor" }, 500);
  }

  const ctx = await getSessionContext(request, supabaseUrl, supabaseAnonKey);
  if (ctx.error) return ctx.error;

  if (request.method === "GET") {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/taller_config?id=eq.default&select=id,nombre_taller,updated_at`,
      {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${ctx.token}`,
        },
      },
    );
    const rows = res.ok ? await res.json().catch(() => []) : [];
    const nombre_taller = (rows[0]?.nombre_taller || "TallerNexus").trim();
    return jsonResponse(
      { nombre_taller, updated_at: rows[0]?.updated_at || null },
      200,
    );
  }

  if (request.method === "PUT") {
    if (ctx.role !== "admin") {
      return jsonResponse(
        { error: "Solo administradores pueden editar el nombre" },
        403,
      );
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    const nombre = String(payload?.nombre_taller || "").trim();
    if (nombre.length < 2 || nombre.length > 80) {
      return jsonResponse(
        { error: "El nombre del taller debe tener entre 2 y 80 caracteres" },
        400,
      );
    }

    const res = await fetch(
      `${supabaseUrl}/rest/v1/taller_config?id=eq.default`,
      {
        method: "PATCH",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${ctx.token}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          nombre_taller: nombre,
          updated_at: new Date().toISOString(),
        }),
      },
    );

    const rows = await res.json().catch(() => []);
    if (!res.ok) {
      return jsonResponse(
        { error: rows.message || "No se pudo guardar el nombre" },
        res.status,
      );
    }

    const saved = Array.isArray(rows) ? rows[0] : rows;
    return jsonResponse(
      {
        nombre_taller: saved?.nombre_taller || nombre,
        updated_at: saved?.updated_at || new Date().toISOString(),
      },
      200,
    );
  }

  return jsonResponse({ error: "Método no permitido" }, 405);
}

export const config = { path: "/api/taller-config" };