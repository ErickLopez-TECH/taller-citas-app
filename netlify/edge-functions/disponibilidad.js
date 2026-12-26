const COOKIE_NAME = "taller_sb_access";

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

  if (request.method === "GET") {
    const nowIso = encodeURIComponent(new Date().toISOString());
    const [dispRes, citasRes] = await Promise.all([
      fetch(
        `${supabaseUrl}/rest/v1/disponibilidad_citas?select=id,fecha_hora,duracion_min,cupo_max,estado&fecha_hora=gt.${nowIso}&order=fecha_hora.asc`,
        { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${ctx.token}` } },
      ),
      fetch(
        `${supabaseUrl}/rest/v1/citas?select=disponibilidad_id,estado&disponibilidad_id=not.is.null`,
        { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${ctx.token}` } },
      ),
    ]);

    const bloques = dispRes.ok ? await dispRes.json().catch(() => []) : [];
    const citasActivas = citasRes.ok ? await citasRes.json().catch(() => []) : [];

    const ocupadosPorBloque = new Map();
    for (const c of citasActivas) {
      if (c.estado !== "cancelada" && c.disponibilidad_id) {
        ocupadosPorBloque.set(
          c.disponibilidad_id,
          (ocupadosPorBloque.get(c.disponibilidad_id) || 0) + 1,
        );
      }
    }

    const slots = bloques.map((b) => {
      const ocupados = ocupadosPorBloque.get(b.id) || 0;
      const disponibles = Math.max(0, b.cupo_max - ocupados);
      return { ...b, ocupados, disponibles };
    });

    return jsonResponse({ slots, role: ctx.role }, 200);
  }

  if (request.method === "POST") {
    if (ctx.role !== "admin") {
      return jsonResponse({ error: "Solo administradores pueden crear horarios" }, 403);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    if (!payload?.fecha_hora) {
      return jsonResponse({ error: "fecha_hora es obligatoria" }, 400);
    }

    const fechaBloque = new Date(payload.fecha_hora);
    if (Number.isNaN(fechaBloque.getTime()) || fechaBloque <= new Date()) {
      return jsonResponse({ error: "La fecha y hora deben ser futuras" }, 400);
    }

    const row = {
      creado_por: ctx.user.id,
      fecha_hora: fechaBloque.toISOString(),
      duracion_min: Number(payload.duracion_min) || 60,
      cupo_max: Math.max(1, Number(payload.cupo_max) || 1),
      estado: "abierto",
    };

    const res = await fetch(`${supabaseUrl}/rest/v1/disponibilidad_citas`, {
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
      return jsonResponse({ error: data.message || "No se pudo crear el horario" }, res.status);
    }
    const created = Array.isArray(data) ? data[0] : data;
    return jsonResponse({ slot: { ...created, ocupados: 0, disponibles: created.cupo_max } }, 201);
  }

  return jsonResponse({ error: "Método no permitido" }, 405);
}

export const config = { path: "/api/disponibilidad" };