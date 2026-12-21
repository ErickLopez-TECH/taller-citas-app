const COOKIE_NAME = "taller_sb_access";
const ALLOWED_ESTADOS = new Set(["programada", "en_proceso", "completada", "cancelada"]);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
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
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Faltan variables en el servidor" }, 500);
  }

  const ctx = await getSessionContext(request, supabaseUrl, supabaseAnonKey);
  if (ctx.error) return ctx.error;

  const url = new URL(request.url);

  if (request.method === "GET") {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/citas?select=id,user_id,disponibilidad_id,cliente_nombre,vehiculo,fecha_hora,estado,notas,created_at&order=fecha_hora.asc`,
      { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${ctx.token}` } },
    );
    const data = await res.json().catch(() => []);
    if (!res.ok) {
      return jsonResponse({ error: data.message || "Error al cargar citas" }, res.status);
    }
    return jsonResponse({ citas: data, role: ctx.role }, 200);
  }

  if (request.method === "POST") {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    const disponibilidadId = (payload?.disponibilidad_id || "").trim();
    if (ctx.role !== "admin" && !disponibilidadId) {
      return jsonResponse({ error: "Debes seleccionar un horario disponible" }, 400);
    }

    let fechaHora = payload?.fecha_hora;

    if (disponibilidadId) {
      const dispRes = await fetch(
        `${supabaseUrl}/rest/v1/disponibilidad_citas?id=eq.${encodeURIComponent(disponibilidadId)}&select=id,fecha_hora,cupo_max,estado`,
        { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${ctx.token}` } },
      );
      const dispRows = dispRes.ok ? await dispRes.json().catch(() => []) : [];
      const slot = dispRows[0];
      if (!slot || slot.estado !== "abierto") {
        return jsonResponse({ error: "El horario seleccionado no está disponible" }, 409);
      }

      const ocupRes = await fetch(
        `${supabaseUrl}/rest/v1/citas?disponibilidad_id=eq.${encodeURIComponent(disponibilidadId)}&estado=neq.cancelada&select=id`,
        { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${ctx.token}` } },
      );
      const ocupRows = ocupRes.ok ? await ocupRes.json().catch(() => []) : [];
      if (ocupRows.length >= slot.cupo_max) {
        return jsonResponse({ error: "El horario ya alcanzó su cupo máximo" }, 409);
      }
      fechaHora = slot.fecha_hora;
    }

    let targetUserId = ctx.user.id;

    if (ctx.role === "admin") {
      const clienteEmail = String(payload?.cliente_email || "").trim().toLowerCase();
      if (clienteEmail) {
        const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        if (!serviceRoleKey) {
          return jsonResponse({ error: "Falta SUPABASE_SERVICE_ROLE_KEY en Netlify" }, 500);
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
        const profRows = profRes.ok ? await profRes.json().catch(() => []) : [];
        if (!profRows[0]?.id) {
          return jsonResponse(
            { error: `No existe un cliente registrado con el correo ${clienteEmail}` },
            404,
          );
        }
        targetUserId = profRows[0].id;
      } else if (payload?.user_id) {
        targetUserId = String(payload.user_id).trim();
      }
    }

    if (ctx.role !== "admin") {
      const prevRes = await fetch(
        `${supabaseUrl}/rest/v1/citas?user_id=eq.${encodeURIComponent(ctx.user.id)}&estado=neq.cancelada&select=fecha_hora&order=fecha_hora.desc&limit=1`,
        { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${ctx.token}` } },
      );
      const prevRows = prevRes.ok ? await prevRes.json().catch(() => []) : [];
      if (prevRows[0]?.fecha_hora) {
        const unlockAt = new Date(prevRows[0].fecha_hora).getTime() + 60 * 60 * 1000;
        if (Date.now() < unlockAt) {
          return jsonResponse(
            {
              error: `Solo puedes agendar otra cita 1 hora después de tu última cita (${new Date(unlockAt).toLocaleTimeString()}).`,
            },
            409,
          );
        }
      }
    }

    const clienteNombre =
      (payload?.cliente_nombre || "").trim() ||
      (payload?.cliente_email || "").trim() ||
      ctx.user.email ||
      "Cliente";

    const row = {
      user_id: targetUserId,
      disponibilidad_id: disponibilidadId || null,
      cliente_nombre: clienteNombre,
      vehiculo: (payload?.vehiculo || "").trim(),
      fecha_hora: fechaHora,
      estado: "programada",
      notas: (payload?.notas || "").trim() || null,
    };

    if (!row.cliente_nombre || !row.vehiculo || !row.fecha_hora) {
      return jsonResponse(
        { error: "cliente_nombre, vehiculo y fecha_hora son obligatorios" },
        400,
      );
    }

    const res = await fetch(`${supabaseUrl}/rest/v1/citas`, {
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
      return jsonResponse({ error: data.message || "No se pudo crear la cita" }, res.status);
    }

    return jsonResponse({ cita: Array.isArray(data) ? data[0] : data }, 201);
  }

  if (request.method === "PATCH") {
    if (ctx.role !== "admin") {
      return jsonResponse({ error: "Solo administradores pueden modificar citas" }, 403);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    const id = (payload?.id || "").trim();
    if (!id) return jsonResponse({ error: "id es obligatorio" }, 400);

    const patch = {};
    if (payload?.estado !== undefined) {
      if (!ALLOWED_ESTADOS.has(payload.estado)) {
        return jsonResponse({ error: "Estado no válido" }, 400);
      }
      patch.estado = payload.estado;
    }
    if (payload?.notas !== undefined) {
      patch.notas = String(payload.notas).trim() || null;
    }

    const res = await fetch(
      `${supabaseUrl}/rest/v1/citas?id=eq.${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${ctx.token}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify(patch),
      },
    );

    const data = await res.json().catch(() => []);
    if (!res.ok) {
      return jsonResponse({ error: data.message || "No se pudo actualizar" }, res.status);
    }
    return jsonResponse({ cita: Array.isArray(data) ? data[0] : data }, 200);
  }

  if (request.method === "DELETE") {
    if (ctx.role !== "admin") {
      return jsonResponse({ error: "Solo administradores pueden eliminar citas" }, 403);
    }

    const id = (url.searchParams.get("id") || "").trim();
    if (!id) return jsonResponse({ error: "id es obligatorio" }, 400);

    const res = await fetch(
      `${supabaseUrl}/rest/v1/citas?id=eq.${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${ctx.token}` },
      },
    );

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return jsonResponse({ error: data.message || "No se pudo eliminar" }, res.status);
    }
    return jsonResponse({ ok: true, id }, 200);
  }

  return jsonResponse({ error: "Método no permitido" }, 405);
}

export const config = { path: "/api/citas" };