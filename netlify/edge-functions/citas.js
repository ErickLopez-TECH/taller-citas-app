const COOKIE_NAME = "taller_sb_access";
const ALLOWED_ESTADOS = new Set(["programada", "en_proceso", "completada"]);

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
  if (!token) {
    return { error: jsonResponse({ error: "No autenticado" }, 401) };
  }

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${token}`,
    },
  });
  if (!userRes.ok) {
    return { error: jsonResponse({ error: "Sesión inválida o expirada" }, 401) };
  }

  const user = await userRes.json();
  const profileRes = await fetch(
    `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`,
    {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
    },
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
      `${supabaseUrl}/rest/v1/citas?select=id,user_id,cliente_nombre,vehiculo,fecha_hora,estado,notas,created_at&order=fecha_hora.asc`,
      {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${ctx.token}`,
        },
      },
    );
    const data = await res.json().catch(() => []);
    if (!res.ok) {
      return jsonResponse({ error: data.message || "Error al cargar citas" }, res.status);
    }
    return jsonResponse({ citas: data, role: ctx.role }, 200);
  }

  if (request.method === "POST") {
    if (ctx.role !== "admin") {
      return jsonResponse({ error: "Solo administradores pueden crear citas" }, 403);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    const estado = ALLOWED_ESTADOS.has(payload?.estado) ? payload.estado : "programada";
    const row = {
      user_id: (payload?.user_id || ctx.user.id).trim(),
      cliente_nombre: (payload?.cliente_nombre || "").trim(),
      vehiculo: (payload?.vehiculo || "").trim(),
      fecha_hora: payload?.fecha_hora,
      estado,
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
      return jsonResponse({ error: "Solo administradores pueden editar citas" }, 403);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    const id = (payload?.id || "").trim();
    if (!id) {
      return jsonResponse({ error: "id es obligatorio" }, 400);
    }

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

    if (Object.keys(patch).length === 0) {
      return jsonResponse({ error: "Nada que actualizar" }, 400);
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
      return jsonResponse({ error: data.message || "No se pudo actualizar la cita" }, res.status);
    }

    return jsonResponse({ cita: Array.isArray(data) ? data[0] : data }, 200);
  }

  if (request.method === "DELETE") {
    if (ctx.role !== "admin") {
      return jsonResponse({ error: "Solo administradores pueden eliminar citas" }, 403);
    }

    const id = (url.searchParams.get("id") || "").trim();
    if (!id) {
      return jsonResponse({ error: "id es obligatorio" }, 400);
    }

    const res = await fetch(
      `${supabaseUrl}/rest/v1/citas?id=eq.${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${ctx.token}`,
        },
      },
    );

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return jsonResponse({ error: data.message || "No se pudo eliminar la cita" }, res.status);
    }

    return jsonResponse({ ok: true, id }, 200);
  }

  return jsonResponse({ error: "Método no permitido" }, 405);
}

export const config = {
  path: "/api/citas",
};