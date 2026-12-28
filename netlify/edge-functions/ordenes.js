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
const ALLOWED_PAGOS = new Set(["pendiente", "parcial", "fiado", "pagada"]);
const ALLOWED_CONDICIONES = new Set(["contado", "fiado"]);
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

function normalizePagoForDb(pago) {
  if (pago === "fiado") return "parcial";
  return ALLOWED_PAGOS.has(pago) ? pago : "pendiente";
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

async function getSessionContext(request, supabaseUrl, supabaseAnonKey, serviceRoleKey) {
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
  let rows = profileRes.ok ? await profileRes.json().catch(() => []) : [];

  if ((!rows || rows.length === 0) && serviceRoleKey) {
    const adminProfRes = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role,email`,
      { headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` } },
    );
    if (adminProfRes.ok) {
      rows = await adminProfRes.json().catch(() => []);
    }
  }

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
  const serviceRoleKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Faltan variables en el servidor" }, 500);
  }

  const ctx = await getSessionContext(
    request,
    supabaseUrl,
    supabaseAnonKey,
    serviceRoleKey,
  );
  if (ctx.error) return ctx.error;

  const writeKey = serviceRoleKey || ctx.token;
  const writeApiKey = serviceRoleKey || supabaseAnonKey;
  const url = new URL(request.url);

  if (request.method === "GET") {
    const rawQ = (url.searchParams.get("q") || "").trim().toLowerCase();
    const q = escapePostgrestIlike(rawQ);
    const estado = (url.searchParams.get("estado") || "").trim();
    const folioExacto = (url.searchParams.get("folio") || "").trim();
    const afterRaw = (url.searchParams.get("after") || "").trim();
    const soloFiados = url.searchParams.get("solo_fiados") === "1";
    const hasSearch = Boolean(q || estado || folioExacto || soloFiados);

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
      "id,folio,cita_id,user_id,cliente_nombre,cliente_email,cliente_telefono,vehiculo,estado,diagnostico,subtotal_mano_obra,subtotal_repuestos,impuesto,total,condicion_venta,monto_abonado,estado_pago,created_at,cerrada_at,orden_items(id,tipo,descripcion,cantidad,precio_unitario,subtotal),orden_pagos(id,monto,metodo,nota,registrado_por,created_at)",
    );
    params.set("order", "created_at.desc");

    if (ctx.role !== "admin") {
      params.set("user_id", `eq.${ctx.user.id}`);
    }

    if (afterRaw && !Number.isNaN(Date.parse(afterRaw))) {
      params.set("created_at", `gt.${new Date(afterRaw).toISOString()}`);
    }
    if (soloFiados) {
      params.set("estado_pago", "in.(pendiente,parcial)");
    }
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

    const ordenes = sliced.map((o) => {
      const pagos = Array.isArray(o.orden_pagos)
        ? [...o.orden_pagos].sort(
            (a, b) => new Date(a.created_at) - new Date(b.created_at),
          )
        : [];
      const total = Number(o.total) || 0;
      const abonado = Number(o.monto_abonado) || 0;
      return {
        ...o,
        items: Array.isArray(o.orden_items) ? o.orden_items : [],
        pagos,
        saldo_pendiente: Math.max(0, Number((total - abonado).toFixed(2))),
      };
    });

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

    const impuesto = Math.max(0, Number(payload?.impuesto) || 0);
    const totalEstimado = calcManoObra + calcRepuestos + impuesto;
    const condicionVenta = ALLOWED_CONDICIONES.has(payload?.condicion_venta)
      ? payload.condicion_venta
      : "contado";

    const pagoSolicitado = ALLOWED_PAGOS.has(payload?.estado_pago)
      ? payload.estado_pago
      : "pendiente";

    const montoAbonado = Math.min(
      totalEstimado,
      Math.max(
        0,
        Number(
          payload?.monto_abonado ??
            (pagoSolicitado === "pagada" ? totalEstimado : 0),
        ) || 0,
      ),
    );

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
      impuesto,
      condicion_venta: condicionVenta,
      monto_abonado: montoAbonado,
      estado_pago: normalizePagoForDb(pagoSolicitado),
    };

    const res = await fetch(`${supabaseUrl}/rest/v1/ordenes`, {
      method: "POST",
      headers: {
        apikey: writeApiKey,
        Authorization: `Bearer ${writeKey}`,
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
    const pagos = [];

    if (orden?.id && cleanItems.length > 0) {
      const itemRows = cleanItems.map((it) => ({ ...it, orden_id: orden.id }));
      const itemsRes = await fetch(`${supabaseUrl}/rest/v1/orden_items`, {
        method: "POST",
        headers: {
          apikey: writeApiKey,
          Authorization: `Bearer ${writeKey}`,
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

    if (orden?.id && montoAbonado > 0) {
      const pagoRes = await fetch(`${supabaseUrl}/rest/v1/orden_pagos`, {
        method: "POST",
        headers: {
          apikey: writeApiKey,
          Authorization: `Bearer ${writeKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          orden_id: orden.id,
          registrado_por: ctx.user.id,
          monto: montoAbonado,
          metodo: payload?.metodo_pago || "efectivo",
          nota:
            condicionVenta === "fiado"
              ? "Abono inicial al facturar (fiado)"
              : "Pago inicial al facturar",
        }),
      });
      const pagoData = await pagoRes.json().catch(() => []);
      if (pagoRes.ok && Array.isArray(pagoData)) {
        pagos.push(...pagoData);
      }
    }

    if (orden?.id && citaId && UUID_REGEX.test(citaId)) {
      await fetch(`${supabaseUrl}/rest/v1/citas?id=eq.${encodeURIComponent(citaId)}`, {
        method: "PATCH",
        headers: {
          apikey: writeApiKey,
          Authorization: `Bearer ${writeKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ estado: "completada" }),
      }).catch(() => {});
    }

    return jsonResponse(
      { orden: { ...orden, items: insertedItems, pagos } },
      201,
    );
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

    const currentRes = await fetch(
      `${supabaseUrl}/rest/v1/ordenes?id=eq.${encodeURIComponent(id)}&select=id,total,monto_abonado,estado_pago,condicion_venta`,
      { headers: { apikey: writeApiKey, Authorization: `Bearer ${writeKey}` } },
    );
    const currentRows = currentRes.ok ? await currentRes.json().catch(() => []) : [];
    const currentOrden = currentRows[0];
    if (!currentOrden) {
      return jsonResponse({ error: "Orden no encontrada" }, 404);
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
    if (payload?.condicion_venta !== undefined) {
      if (!ALLOWED_CONDICIONES.has(payload.condicion_venta)) {
        return jsonResponse({ error: "Condición de venta no válida" }, 400);
      }
      patch.condicion_venta = payload.condicion_venta;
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

    const totalOrden = Number(currentOrden.total) || 0;
    let abonadoActual = Number(currentOrden.monto_abonado) || 0;
    const pagosNuevos = [];

    const abonoMonto = Number(payload?.abono_monto ?? 0);
    if (abonoMonto > 0) {
      const saldoRestante = Math.max(0, totalOrden - abonadoActual);
      const aplicado = Math.min(saldoRestante || abonoMonto, abonoMonto);
      abonadoActual = Number((abonadoActual + aplicado).toFixed(2));
      patch.monto_abonado = abonadoActual;

      const pagoRes = await fetch(`${supabaseUrl}/rest/v1/orden_pagos`, {
        method: "POST",
        headers: {
          apikey: writeApiKey,
          Authorization: `Bearer ${writeKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          orden_id: id,
          registrado_por: ctx.user.id,
          monto: aplicado,
          metodo: payload?.metodo_pago || "efectivo",
          nota:
            String(payload?.nota_abono || "").trim() ||
            (abonadoActual >= totalOrden && totalOrden > 0
              ? "Cancelación total (100%)"
              : "Abono a fiado"),
        }),
      });
      const pagoData = await pagoRes.json().catch(() => []);
      if (pagoRes.ok && Array.isArray(pagoData)) {
        pagosNuevos.push(...pagoData);
      }
    }

    if (payload?.estado_pago !== undefined) {
      if (!ALLOWED_PAGOS.has(payload.estado_pago)) {
        return jsonResponse({ error: "Estado de pago no válido" }, 400);
      }
      if (payload.estado_pago === "pagada" && totalOrden > abonadoActual) {
        const diferencia = Number((totalOrden - abonadoActual).toFixed(2));
        abonadoActual = totalOrden;
        patch.monto_abonado = totalOrden;
        const pagoRes = await fetch(`${supabaseUrl}/rest/v1/orden_pagos`, {
          method: "POST",
          headers: {
            apikey: writeApiKey,
            Authorization: `Bearer ${writeKey}`,
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          body: JSON.stringify({
            orden_id: id,
            registrado_por: ctx.user.id,
            monto: diferencia,
            metodo: payload?.metodo_pago || "efectivo",
            nota: String(payload?.nota_abono || "").trim() || "Pago completado al 100%",
          }),
        });
        const pagoData = await pagoRes.json().catch(() => []);
        if (pagoRes.ok && Array.isArray(pagoData)) {
          pagosNuevos.push(...pagoData);
        }
      }
      patch.estado_pago = normalizePagoForDb(payload.estado_pago);
    } else if (abonoMonto > 0) {
      patch.estado_pago =
        abonadoActual >= totalOrden && totalOrden > 0 ? "pagada" : "parcial";
    }

    const res = await fetch(`${supabaseUrl}/rest/v1/ordenes?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: {
        apikey: writeApiKey,
        Authorization: `Bearer ${writeKey}`,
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
    return jsonResponse({ orden: { ...orden, pagos_registrados: pagosNuevos } }, 200);
  }

  return jsonResponse({ error: "Método no permitido" }, 405);
}

export const config = { path: "/api/ordenes" };