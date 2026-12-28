
const COOKIE_NAME = "taller_sb_access";
const CR_OFFSET = "-06:00";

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

function parseRangeBound(raw, fallbackIso, isEndOfDay = false) {
  if (!raw) return fallbackIso;
  const trimmed = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = isEndOfDay
      ? `T23:59:59.999${CR_OFFSET}`
      : `T00:00:00.000${CR_OFFSET}`;
    const d = new Date(`${trimmed}${suffix}`);
    return Number.isNaN(d.getTime()) ? fallbackIso : d.toISOString();
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? fallbackIso : new Date(parsed).toISOString();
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

function normalizeResumen(data) {
  const rawOrdenes = data?.ordenes || {};
  const totalMonto = Number(rawOrdenes.total_monto || 0);

  const totalAbonado = Number(
    rawOrdenes.total_abonado ?? rawOrdenes.cobrado ?? 0,
  );

  const derivadoPendiente = Math.max(0, totalMonto - totalAbonado);
  const rawSaldo =
    rawOrdenes.saldo_pendiente_fiados ?? rawOrdenes.pendiente_cobro;
  const saldoPendienteFiados =
    rawSaldo !== undefined && rawSaldo !== null
      ? Number(rawSaldo) || 0
      : derivadoPendiente;

  return {
    ...data,
    ordenes: {
      ...rawOrdenes,
      total_monto: totalMonto,
      cobrado: Number(rawOrdenes.cobrado ?? totalAbonado),
      pendiente_cobro: Number(rawOrdenes.pendiente_cobro ?? saldoPendienteFiados),
      total_abonado: totalAbonado,
      saldo_pendiente_fiados: saldoPendienteFiados,
      ordenes_fiado: Number(rawOrdenes.ordenes_fiado || 0),
      ordenes_contado: Number(rawOrdenes.ordenes_contado || 0),
    },
  };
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
  const defaultDesde = new Date(
    now.getFullYear(),
    now.getMonth(),
    1,
    0,
    0,
    0,
    0,
  ).toISOString();
  const defaultHasta = new Date(
    now.getFullYear(),
    now.getMonth() + 1,
    0,
    23,
    59,
    59,
    999,
  ).toISOString();

  const pDesde = parseRangeBound(
    url.searchParams.get("desde"),
    defaultDesde,
    false,
  );
  const pHasta = parseRangeBound(
    url.searchParams.get("hasta"),
    defaultHasta,
    true,
  );

  if (Date.parse(pDesde) > Date.parse(pHasta)) {
    return jsonResponse(
      { error: "La fecha 'desde' no puede ser mayor que 'hasta'" },
      400,
    );
  }

  const rpcRes = await fetch(
    `${supabaseUrl}/rest/v1/rpc/reporte_taller_resumen`,
    {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_desde: pDesde, p_hasta: pHasta }),
    },
  );

  const data = await rpcRes.json().catch(() => ({}));
  if (!rpcRes.ok) {
    return jsonResponse(
      { error: data.message || "Error al generar reporte" },
      rpcRes.status,
    );
  }

  const resumen = normalizeResumen(data);

  return new Response(
    JSON.stringify({ role: ctx.role, desde: pDesde, hasta: pHasta, resumen }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
      },
    },
  );
}

export const config = { path: "/api/reportes" };
