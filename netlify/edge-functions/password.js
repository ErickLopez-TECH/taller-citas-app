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

export default async function handler(request) {
  if (request.method !== "POST" && request.method !== "PATCH") {
    return jsonResponse({ error: "Método no permitido" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Faltan variables en el servidor" }, 500);
  }

  const token = getCookieValue(request, COOKIE_NAME);
  if (!token) {
    return jsonResponse({ error: "No autenticado" }, 401);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "JSON inválido" }, 400);
  }

  const currentPassword = String(payload?.currentPassword || "");
  const newPassword = String(payload?.newPassword || "");

  if (!newPassword || newPassword.length < 6) {
    return jsonResponse(
      { error: "La nueva contraseña debe tener al menos 6 caracteres." },
      400,
    );
  }

  // Verificar sesión y obtener correo del usuario actual
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) {
    return jsonResponse({ error: "Sesión inválida" }, 401);
  }
  const user = await userRes.json();

  // Si envían contraseña actual, validarla antes de actualizar
  if (currentPassword) {
    const verifyRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: user.email,
        password: currentPassword,
      }),
    });
    if (!verifyRes.ok) {
      return jsonResponse({ error: "La contraseña actual no es correcta." }, 400);
    }
  }

  const updateRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    method: "PUT",
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ password: newPassword }),
  });

  const updateData = await updateRes.json().catch(() => ({}));
  if (!updateRes.ok) {
    return jsonResponse(
      {
        error:
          updateData?.msg ||
          updateData?.message ||
          updateData?.error_description ||
          "No se pudo actualizar la contraseña.",
      },
      updateRes.status || 400,
    );
  }

  return jsonResponse({ ok: true, message: "Contraseña actualizada correctamente." }, 200);
}

export const config = { path: "/api/auth/password" };