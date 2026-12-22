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
  if (!userRes.ok) return { error: jsonResponse({ error: "Sesión inválida" }, 401) };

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
  if (request.method !== "GET") {
    return jsonResponse({ error: "Método no permitido" }, 405);
  }

  const supabaseUrl = getEnv("SUPABASE_URL")?.replace(/\/+$/, "");
  const supabaseAnonKey = getEnv("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Faltan variables en el servidor" }, 500);
  }

  const ctx = await getSessionContext(request, supabaseUrl, supabaseAnonKey);
  if (ctx.error) return ctx.error;

  const url = new URL(request.url);
  const now = new Date();
  const defaultDesde = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const desdeRaw = url.searchParams.get("desde") || defaultDesde;
  const hastaRaw = url.searchParams.get("hasta") || now.toISOString();

  const pDesde = Number.isNaN(Date.parse(desdeRaw)) ? defaultDesde : new Date(desdeRaw).toISOString();
  const pHasta = Number.isNaN(Date.parse(hastaRaw)) ? now.toISOString() : new Date(hastaRaw).toISOString();

  const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/reporte_taller_resumen`, {
    method: "POST",
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${ctx.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_desde: pDesde, p_hasta: pHasta }),
  });

  const data = await rpcRes.json().catch(() => ({}));
  if (!rpcRes.ok) {
    return jsonResponse({ error: data.message || "Error al generar reporte" }, rpcRes.status);
  }

  return jsonResponse({ role: ctx.role, desde: pDesde, hasta: pHasta, resumen: data }, 200);
}

export const config = { path: "/api/reportes" };