const COOKIE_NAME = "taller_sb_access";
const EMAIL_REGEX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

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

async function getAdminContext(request, supabaseUrl, supabaseAnonKey) {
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

  if (role !== "admin") {
    return { error: jsonResponse({ error: "Solo administradores" }, 403) };
  }

  return { user };
}

async function findAuthUserByEmail(supabaseUrl, serviceHeaders, email) {
  for (let page = 1; page <= 5; page += 1) {
    const res = await fetch(
      `${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=200`,
      { headers: serviceHeaders },
    );
    if (!res.ok) break;
    const data = await res.json().catch(() => ({}));
    const users = Array.isArray(data?.users) ? data.users : [];
    const found = users.find((u) => String(u.email || "").toLowerCase() === email);
    if (found) return found;
    if (users.length < 200) break;
  }
  return null;
}

export default async function handler(request) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse(
      { error: "Faltan variables de servidor (incluyendo SUPABASE_SERVICE_ROLE_KEY)" },
      500,
    );
  }

  const ctx = await getAdminContext(request, supabaseUrl, supabaseAnonKey);
  if (ctx.error) return ctx.error;

  const serviceHeaders = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
  };

  if (request.method === "GET") {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/profiles?role=eq.cliente&select=id,email,role,created_at&order=created_at.desc`,
      { headers: serviceHeaders },
    );
    const data = await res.json().catch(() => []);
    if (!res.ok) {
      return jsonResponse({ error: data.message || "Error al listar clientes" }, res.status);
    }
    return jsonResponse({ clientes: data }, 200);
  }

  if (request.method === "POST") {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: "JSON inválido" }, 400);
    }

    const email = String(payload?.email || "").trim().toLowerCase();
    const password = String(payload?.password || "");

    if (!email || !EMAIL_REGEX.test(email)) {
      return jsonResponse(
        { error: "Debes ingresar un correo electrónico válido para crear el cliente." },
        400,
      );
    }

    if (password && password.length < 6) {
      return jsonResponse(
        { error: "La contraseña debe tener al menos 6 caracteres." },
        400,
      );
    }

    let authUserId = null;
    let mode = "invited";

    if (password) {
      const createRes = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
        method: "POST",
        headers: serviceHeaders,
        body: JSON.stringify({
          email,
          password,
          email_confirm: true,
          user_metadata: { role: "cliente" },
        }),
      });
      const createData = await createRes.json().catch(() => ({}));
      authUserId = createData?.id || createData?.user?.id || null;

      if (createRes.ok && authUserId) {
        mode = "created";
      } else {
        const existing = await findAuthUserByEmail(supabaseUrl, serviceHeaders, email);
        if (!existing?.id) {
          return jsonResponse(
            {
              error:
                createData.msg ||
                createData.message ||
                createData.error_description ||
                "No se pudo crear la cuenta del cliente",
            },
            createRes.status || 400,
          );
        }
        authUserId = existing.id;

        const updateRes = await fetch(
          `${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(authUserId)}`,
          {
            method: "PUT",
            headers: serviceHeaders,
            body: JSON.stringify({ password, email_confirm: true }),
          },
        );
        mode = updateRes.ok ? "password_updated" : "existing";
      }
    } else {
      const inviteRes = await fetch(`${supabaseUrl}/auth/v1/invite`, {
        method: "POST",
        headers: serviceHeaders,
        body: JSON.stringify({ email }),
      });
      const inviteData = await inviteRes.json().catch(() => ({}));
      authUserId = inviteData?.id || inviteData?.user?.id || null;

      if (!inviteRes.ok && !authUserId) {
        const existing = await findAuthUserByEmail(supabaseUrl, serviceHeaders, email);
        if (!existing?.id) {
          return jsonResponse(
            {
              error:
                inviteData.msg ||
                inviteData.error_description ||
                "No se pudo registrar el correo",
            },
            inviteRes.status || 400,
          );
        }
        authUserId = existing.id;
        mode = "existing";
      }
    }

    const profileRes = await fetch(`${supabaseUrl}/rest/v1/profiles?on_conflict=id`, {
      method: "POST",
      headers: {
        ...serviceHeaders,
        Prefer: "resolution=merge-duplicates,return=representation",
      },
      body: JSON.stringify([{ id: authUserId, email, role: "cliente" }]),
    });

    const profileData = await profileRes.json().catch(() => []);
    if (!profileRes.ok) {
      return jsonResponse(
        { error: profileData.message || "No se pudo guardar el perfil de cliente" },
        profileRes.status,
      );
    }

    const cliente = Array.isArray(profileData) ? profileData[0] : profileData;
    return jsonResponse({ cliente, mode }, 201);
  }

  return jsonResponse({ error: "Método no permitido" }, 405);
}

export const config = { path: "/api/clientes" };