const COOKIE_NAME = "taller_sb_access";
const SESSION_CACHE_TTL_MS = 60_000;
const sessionCache = new Map();

const DEFAULT_LIMIT = 10;
const MAX_SEARCH_LIMIT = 20;

const ALLOWED_ESTADOS = new Set([
  "abierta",
  "en_diagnostico",
  "esperando_repuestos",
  "en_proceso",
  "listo_entrega",
  "entregada",
  "cancelada",
]);
const ALLOWED_PAGOS = new Set(["pendiente", "parcial", "pagada"]);
const ALLOWED_ITEM_TIPOS = new Set(["mano_obra", "repuesto"]);
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
    process.env?.[key]
  );
}

// Normaliza y escapa caracteres especiales para ILIKE en PostgREST
function escapePostgrestIlike(value) {
  return value
    .replace(/[%_*\\(),.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildFolio() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `ORD-${y}${m}${d}-${suffix}`;
}

function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .filter((it) => it && String(it.descripcion || "").trim())
    .map((it) => ({
      tipo: ALLOWED_ITEM_TIPOS.has(it.tipo) ? it.tipo : "repuesto",
      descripcion: String(it.descripcion).trim(),
      cantidad: Math.max(0.01, Number(it.cantidad) || 1),
      precio_unitario: Math.max(0, Number(it.precio_unitario) || 0),
    }));
}

function decodeJwtPayload(token) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

async function getSessionContext(request, supabaseUrl, supabaseAnonKey) {
  const token = getCookieValue(request, COOKIE_NAME);
  if (!token) return { error: jsonResponse({ error: "No autenticado" }, 401) };

  const now = Date.now();
  const cached = sessionCache.get(token);
  if (cached && cached.expiresAt > now) {
    return cached.ctx;
  }

  const jwtPayload = decodeJwtPayload(token);
  const expMs = jwtPayload?.exp ? jwtPayload.exp * 1000 : 0;
  if (expMs && expMs <= now) {
    sessionCache.delete(token);
    return { error: jsonResponse({ error: "Sesión expirada" }, 401) };
  }

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) {
    sessionCache.delete(token);
    return { error: jsonResponse({ error: "Sesión inválida" }, 401) };
  }

  const user = await userRes.json();
  const profileRes = await fetch(
    `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role,email`,
    { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${token}` } },
  );
  const rows = profileRes.ok ? await profileRes.json().catch(() => []) : [];
  const role = rows[0]?.role === "admin" ? "admin" : "cliente";

  const ctx = {
    token,
    user,
    role,
    profileEmail: rows[0]?.email || user.email || null,
  };

  if (sessionCache.size > 200) {
    for (const [k, v] of sessionCache.entries()) {
      if (v.expiresAt <= now) sessionCache.delete(k);
    }
  }

  sessionCache.set(token, {
    ctx,
    expiresAt: Math.min(now + SESSION_CACHE_TTL_MS, expMs || now + SESSION_CACHE_TTL_MS),
  });
  return ctx;
}

export default async function handler(request) {
  const supabaseUrl = getEnv("SUPABASE_URL")?.replace(/\/+$/, "");
  const supabaseAnonKey = getEnv("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Faltan variables en el servidor" }, 500);
  }

  const ctx = await getSessionContext(request, supabaseUrl, supabaseAnonKey);
  if (ctx.error) return ctx.error;

  const url = new URL(request.url);

  if (request.method === "GET") {
    const rawQ = (url.searchParams.get("q") || "").trim().toLowerCase();
    const q = escapePostgrestIlike(rawQ);
    const estado = (url.searchParams.get("estado") || "").trim();
    const folioExacto = (url.searchParams.get("folio") || "").trim();
    const hasSearch = Boolean(q || estado || folioExacto);

    const rawLimit = Number(url.searchParams.get("limit"));
    const maxAllowed = hasSearch ? MAX_SEARCH_LIMIT : DEFAULT_LIMIT;
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), maxAllowed)
        : maxAllowed;

    const rawOffset = Number(url.searchParams.get("offset"));
    const offset =
      Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const params = new URLSearchParams();
    params.set(
      "select",
      "id,folio,cita_id,user_id,cliente_nombre,cliente_email,cliente_telefono,vehiculo,estado,diagnostico,subtotal_mano_obra,subtotal_repuestos,impuesto,total,estado_pago,created_at,cerrada_at,orden_items(id,tipo,descripcion,cantidad,precio_unitario,subtotal)",
    );
    params.set("order", "created_at.desc");

    if (estado && ALLOWED_ESTADOS.has(estado)) {
      params.set("estado", `eq.${estado}`);
    }
    if (folioExacto) {
      const safeFolio = escapePostgrestIlike(folioExacto);
      if (safeFolio) params.set("folio", `ilike.*${safeFolio}*`);
    }

    if (q) {
      const tokens = q.split(" ").filter(Boolean).slice(0, 4);
      const filters = [];

      for (const token of tokens) {
        filters.push(
          `folio.ilike.*${token}*`,
          `cliente_nombre.ilike.*${token}*`,
          `vehiculo.ilike.*${token}*`,
        );
        if (ctx.role === "admin" && (token.includes("@") || rawQ.includes("@"))) {
          filters.push(`cliente_email.ilike.*${token}*`);
        }
      }

      if (filters.length > 0) {
        params.set("or", `(${filters.join(",")})`);
      }
    }

    params.set("limit", String(limit + 1));
    if (offset > 0) {
      params.set("offset", String(offset));
    }

    const res = await fetch(`${supabaseUrl}/rest/v1/ordenes?${params.toString()}`, {
      headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${ctx.token}` },
    });
    const data = await res.json().catch(() => []);
    if (!res.ok) {
      return jsonResponse({ error: data.message || "Error al buscar órdenes" }, res.status);
    }

    const rows = Array.isArray(data) ? data : [];
    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;

    const ordenes = sliced.map((o) => ({
      ...o,
      items: Array.isArray(o.orden_items) ? o.orden_items : [],
    }));

    return jsonResponse(
      {
        ordenes,
        role: ctx.role,
        mode: hasSearch ? "search" : "recent",
        limit,
        offset,
        hasMore,
      },
      200,
    );
  }

  if (request.method === "POST") {
    if (ctx.role !== "admin") {
      return jsonResponse({ error: "Solo administradores pueden crear órdenes" }, 403);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    let targetUserId = (payload?.user_id || "").trim() || null;
    let clienteEmail = String(payload?.cliente_email || "").trim().toLowerCase() || null;
    const clienteTelefono = String(payload?.cliente_telefono || "").trim() || null;
    let clienteNombre = (payload?.cliente_nombre || "").trim();
    let vehiculo = (payload?.vehiculo || "").trim();
    let diagnostico = (payload?.diagnostico || "").trim() || null;
    const citaId = (payload?.cita_id || "").trim() || null;

    if (citaId && (!targetUserId || !clienteNombre || !vehiculo)) {
      const citaRes = await fetch(
        `${supabaseUrl}/rest/v1/citas?id=eq.${encodeURIComponent(citaId)}&select=id,user_id,cliente_nombre,vehiculo,notas`,
        { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${ctx.token}` } },
      );
      const citas = citaRes.ok ? await citaRes.json().catch(() => []) : [];
      const cita = citas[0];
      if (!cita) {
        return jsonResponse({ error: "La cita indicada no existe" }, 404);
      }
      targetUserId = targetUserId || cita.user_id;
      clienteNombre = clienteNombre || cita.cliente_nombre;
      vehiculo = vehiculo || cita.vehiculo;
      diagnostico = diagnostico || cita.notas || null;
    }

    const serviceRoleKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");

    if (!targetUserId && clienteEmail) {
      if (!serviceRoleKey) {
        return jsonResponse({ error: "Falta SUPABASE_SERVICE_ROLE_KEY en el servidor" }, 500);
      }
      const profRes = await fetch(
        `${supabaseUrl}/rest/v1/profiles?email=eq.${encodeURIComponent(clienteEmail)}&select=id,email`,
        {
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
          },
        },
      );
      const profs = profRes.ok ? await profRes.json().catch(() => []) : [];
      if (!profs[0]?.id) {
        return jsonResponse(
          { error: `No existe un usuario registrado con el correo ${clienteEmail}` },
          404,
        );
      }
      targetUserId = profs[0].id;
      clienteEmail = profs[0].email?.toLowerCase() || clienteEmail;
    }

    if (targetUserId && !clienteEmail && serviceRoleKey) {
      const profRes = await fetch(
        `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(targetUserId)}&select=email`,
        {
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
          },
        },
      );
      const profs = profRes.ok ? await profRes.json().catch(() => []) : [];
      if (profs[0]?.email) clienteEmail = profs[0].email.toLowerCase();
    }

    if (!targetUserId || !clienteNombre || !vehiculo) {
      return jsonResponse(
        { error: "Se requiere cliente (user_id o cliente_email), cliente_nombre y vehiculo" },
        400,
      );
    }

    const cleanItems = normalizeItems(payload?.items);
    let calcManoObra = Math.max(0, Number(payload?.subtotal_mano_obra) || 0);
    let calcRepuestos = Math.max(0, Number(payload?.subtotal_repuestos) || 0);

    if (cleanItems.length > 0) {
      calcManoObra = 0;
      calcRepuestos = 0;
      for (const it of cleanItems) {
        const sub = it.cantidad * it.precio_unitario;
        if (it.tipo === "mano_obra") calcManoObra += sub;
        else calcRepuestos += sub;
      }
    }

    const row = {
      folio: (payload?.folio || "").trim() || buildFolio(),
      cita_id: citaId,
      user_id: targetUserId,
      cliente_nombre: clienteNombre,
      cliente_email: clienteEmail,
      cliente_telefono: clienteTelefono,
      vehiculo,
      estado: ALLOWED_ESTADOS.has(payload?.estado) ? payload.estado : "abierta",
      diagnostico,
      subtotal_mano_obra: calcManoObra,
      subtotal_repuestos: calcRepuestos,
      impuesto: Math.max(0, Number(payload?.impuesto) || 0),
      estado_pago: ALLOWED_PAGOS.has(payload?.estado_pago) ? payload.estado_pago : "pendiente",
    };

    const res = await fetch(`${supabaseUrl}/rest/v1/ordenes`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(row),
    });

    const data = await res.json().catch(() => []);
    if (!res.ok) {
      return jsonResponse({ error: data.message || "No se pudo crear la orden" }, res.status);
    }

    const orden = Array.isArray(data) ? data[0] : data;
    let insertedItems = [];

    if (orden?.id && cleanItems.length > 0) {
      const itemRows = cleanItems.map((it) => ({ ...it, orden_id: orden.id }));
      const itemsRes = await fetch(`${supabaseUrl}/rest/v1/orden_items`, {
        method: "POST",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${ctx.token}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify(itemRows),
      });
      const itemsData = await itemsRes.json().catch(() => []);
      if (itemsRes.ok && Array.isArray(itemsData)) {
        insertedItems = itemsData;
      }
    }

    return jsonResponse({ orden: { ...orden, items: insertedItems } }, 201);
  }

  if (request.method === "PATCH") {
    if (ctx.role !== "admin") {
      return jsonResponse({ error: "Solo administradores pueden actualizar órdenes" }, 403);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    const id = (payload?.id || "").trim();
    if (!id || !UUID_REGEX.test(id)) {
      return jsonResponse({ error: "id válido es obligatorio" }, 400);
    }

    const patch = {};
    if (payload?.estado !== undefined) {
      if (!ALLOWED_ESTADOS.has(payload.estado)) {
        return jsonResponse({ error: "Estado no válido" }, 400);
      }
      patch.estado = payload.estado;
      if (payload.estado === "entregada") {
        patch.cerrada_at = new Date().toISOString();
      }
    }
    if (payload?.estado_pago !== undefined) {
      if (!ALLOWED_PAGOS.has(payload.estado_pago)) {
        return jsonResponse({ error: "Estado de pago no válido" }, 400);
      }
      patch.estado_pago = payload.estado_pago;
    }
    if (payload?.diagnostico !== undefined) {
      patch.diagnostico = String(payload.diagnostico).trim() || null;
    }
    if (payload?.cliente_telefono !== undefined) {
      patch.cliente_telefono = String(payload.cliente_telefono).trim() || null;
    }
    if (payload?.subtotal_mano_obra !== undefined) {
      patch.subtotal_mano_obra = Math.max(0, Number(payload.subtotal_mano_obra) || 0);
    }
    if (payload?.subtotal_repuestos !== undefined) {
      patch.subtotal_repuestos = Math.max(0, Number(payload.subtotal_repuestos) || 0);
    }
    if (payload?.impuesto !== undefined) {
      patch.impuesto = Math.max(0, Number(payload.impuesto) || 0);
    }

    const res = await fetch(`${supabaseUrl}/rest/v1/ordenes?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(patch),
    });

    const data = await res.json().catch(() => []);
    if (!res.ok) {
      return jsonResponse({ error: data.message || "No se pudo actualizar la orden" }, res.status);
    }

    const orden = Array.isArray(data) ? data[0] : data;
    return jsonResponse({ orden }, 200);
  }

  return jsonResponse({ error: "Método no permitido" }, 405);
}

export const config = { path: "/api/ordenes" };