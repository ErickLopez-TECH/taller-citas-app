const ALLOWED_PURPOSES = new Set(["signup", "reset_password"]);
const MAX_ATTEMPTS = 3;
const LOCK_COOLDOWN_SECONDS = 60;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function getEnv(key) {
  return (
    globalThis.Deno?.env?.get?.(key) ??
    globalThis.Netlify?.env?.get?.(key) ??
    process.env?.[key]
  );
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function findAuthUserByEmail(supabaseUrl, serviceKey, email) {
  const url = new URL(`${supabaseUrl}/auth/v1/admin/users`);
  url.searchParams.set("page", "1");
  url.searchParams.set("per_page", "200");

  const res = await fetch(url.toString(), {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
  });

  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  const users = Array.isArray(data?.users) ? data.users : [];
  return users.find((u) => String(u?.email || "").toLowerCase() === email) || null;
}

export default async function handler(request) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Método no permitido" }, 405);
  }

  const supabaseUrl = getEnv("SUPABASE_URL")?.replace(/\/+$/, "");
  const serviceKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  const pepper = getEnv("OTP_PEPPER");

  if (!supabaseUrl || !serviceKey || !pepper) {
    return jsonResponse({ error: "Faltan variables de entorno en el servidor" }, 500);
  }

  const body = await request.json().catch(() => ({}));
  const email = String(body?.email || "").trim().toLowerCase();
  const purpose = String(body?.purpose || "").trim();
  const code = String(body?.code || "").trim();
  const password = String(body?.password || "");

  if (!email.includes("@") || !ALLOWED_PURPOSES.has(purpose)) {
    return jsonResponse({ error: "Correo o propósito inválido" }, 400);
  }

  if (!/^\d{6}$/.test(code)) {
    return jsonResponse({ error: "El código OTP debe tener 6 dígitos" }, 400);
  }

  if (password.length < 8) {
    return jsonResponse({ error: "La contraseña debe tener al menos 8 caracteres" }, 400);
  }

  // Buscar el último OTP pendiente del correo y propósito
  const query = new URLSearchParams({
    email: `eq.${email}`,
    purpose: `eq.${purpose}`,
    consumed_at: "is.null",
    order: "created_at.desc",
    limit: "1",
    select: "id,code_hash,attempts,expires_at",
  });

  const otpRes = await fetch(`${supabaseUrl}/rest/v1/auth_otps?${query}`, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
  });

  const rows = otpRes.ok ? await otpRes.json().catch(() => []) : [];
  const record = rows[0];

  if (!record) {
    return jsonResponse({ error: "No hay un código activo. Solicita uno nuevo." }, 400);
  }

  const nowMs = Date.now();
  const expiresMs = new Date(record.expires_at).getTime();

  if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
    await fetch(`${supabaseUrl}/rest/v1/auth_otps?id=eq.${record.id}`, {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ consumed_at: new Date().toISOString() }),
    });
    return jsonResponse({ error: "El código ha vencido. Solicita uno nuevo." }, 400);
  }

  const currentAttempts = Number(record.attempts ?? 0);

  if (currentAttempts >= MAX_ATTEMPTS) {
    return jsonResponse(
      {
        error: `Demasiados intentos fallidos. Espera ${LOCK_COOLDOWN_SECONDS}s para volver a intentar.`,
        retry_after: LOCK_COOLDOWN_SECONDS,
      },
      429,
    );
  }

  const expectedHash = await sha256Hex(`${purpose}:${email}:${code}:${pepper}`);
  const isValid = timingSafeEqualHex(expectedHash, String(record.code_hash || ""));

  if (!isValid) {
    const nextAttempts = currentAttempts + 1;
    const locked = nextAttempts >= MAX_ATTEMPTS;
    const patchPayload = locked
      ? { attempts: nextAttempts, consumed_at: new Date().toISOString() }
      : { attempts: nextAttempts };

    await fetch(`${supabaseUrl}/rest/v1/auth_otps?id=eq.${record.id}`, {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(patchPayload),
    });

    if (locked) {
      return jsonResponse(
        {
          error: `Fallaste 3 intentos. Espera ${LOCK_COOLDOWN_SECONDS}s para solicitar otro código.`,
          retry_after: LOCK_COOLDOWN_SECONDS,
        },
        429,
      );
    }

    const remaining = MAX_ATTEMPTS - nextAttempts;
    return jsonResponse(
      {
        error: `Código incorrecto. Te quedan ${remaining} intento(s).`,
        attempts_remaining: remaining,
      },
      400,
    );
  }

  // Consumir el OTP antes de aplicar el cambio en Auth (evita reuso)
  const consumeRes = await fetch(
    `${supabaseUrl}/rest/v1/auth_otps?id=eq.${record.id}&consumed_at=is.null`,
    {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({ consumed_at: new Date().toISOString() }),
    },
  );

  const consumedRows = consumeRes.ok ? await consumeRes.json().catch(() => []) : [];
  if (!consumedRows.length) {
    return jsonResponse({ error: "Este código ya fue utilizado." }, 409);
  }

  // Crear usuario con rol "cliente" fijo en servidor
  if (purpose === "signup") {
    const existing = await findAuthUserByEmail(supabaseUrl, serviceKey, email);
    if (existing) {
      return jsonResponse({ error: "Ese correo ya tiene una cuenta registrada." }, 409);
    }

    const createRes = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: { role: "cliente" },
      }),
    });

    if (!createRes.ok) {
      const errData = await createRes.json().catch(() => ({}));
      return jsonResponse(
        { error: errData?.msg || errData?.error_description || "No se pudo crear la cuenta" },
        400,
      );
    }

    return jsonResponse({ ok: true, action: "signup" }, 200);
  }

  // Restablecer contraseña
  const user = await findAuthUserByEmail(supabaseUrl, serviceKey, email);
  if (!user?.id) {
    return jsonResponse({ error: "No existe una cuenta con ese correo." }, 404);
  }

  const updateRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${user.id}`, {
    method: "PUT",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ password }),
  });

  if (!updateRes.ok) {
    const errData = await updateRes.json().catch(() => ({}));
    return jsonResponse(
      { error: errData?.msg || errData?.error_description || "No se pudo actualizar la contraseña" },
      400,
    );
  }

  return jsonResponse({ ok: true, action: "reset_password" }, 200);
}

export const config = { path: "/api/otp/verify" };