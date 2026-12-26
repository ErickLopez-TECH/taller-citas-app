const EMAILJS_ENDPOINT = "https://api.emailjs.com/api/v1.0/email/send";
const ALLOWED_PURPOSES = new Set(["signup", "reset_password"]);
const COOLDOWN_MS = 60_000;
const TTL_MS = 10 * 60_000;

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

function generateOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1_000_000).padStart(6, "0");
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default async function handler(request) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Método no permitido" }, 405);
  }

  const supabaseUrl = getEnv("SUPABASE_URL")?.replace(/\/+$/, "");
  const serviceKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  const pepper = getEnv("OTP_PEPPER");
  const ejsServiceId = getEnv("EMAILJS_SERVICE_ID");
  const ejsTemplateId = getEnv("EMAILJS_TEMPLATE_ID");
  const ejsPublicKey = getEnv("EMAILJS_PUBLIC_KEY");
  const ejsPrivateKey = getEnv("EMAILJS_PRIVATE_KEY");

  if (!supabaseUrl || !serviceKey || !pepper || !ejsServiceId || !ejsTemplateId || !ejsPublicKey) {
    return jsonResponse({ error: "Faltan variables de entorno en el servidor" }, 500);
  }

  const body = await request.json().catch(() => ({}));
  const email = String(body?.email || "").trim().toLowerCase();
  const purpose = String(body?.purpose || "").trim();

  if (!email.includes("@") || !ALLOWED_PURPOSES.has(purpose)) {
    return jsonResponse({ error: "Correo o propósito inválido" }, 400);
  }

  // Cooldown real en servidor contra auth_otps
  const lastQuery = new URLSearchParams({
    email: `eq.${email}`,
    purpose: `eq.${purpose}`,
    order: "created_at.desc",
    limit: "1",
    select: "created_at",
  });

  const lastRes = await fetch(`${supabaseUrl}/rest/v1/auth_otps?${lastQuery}`, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
  });

  const lastRows = lastRes.ok ? await lastRes.json().catch(() => []) : [];
  if (lastRows[0]?.created_at) {
    const elapsed = Date.now() - new Date(lastRows[0].created_at).getTime();
    if (elapsed < COOLDOWN_MS) {
      const retryAfter = Math.ceil((COOLDOWN_MS - elapsed) / 1000);
      return jsonResponse(
        { error: `Espera ${retryAfter}s para solicitar otro código.`, retry_after: retryAfter },
        429,
      );
    }
  }

  const otp = generateOtp();
  const codeHash = await sha256Hex(`${purpose}:${email}:${otp}:${pepper}`);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();

  // Invalida OTPs previos pendientes del mismo correo y propósito
  await fetch(
    `${supabaseUrl}/rest/v1/auth_otps?email=eq.${encodeURIComponent(email)}&purpose=eq.${purpose}&consumed_at=is.null`,
    {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ consumed_at: nowIso }),
    },
  );

  // Guarda solo el hash del OTP en Supabase
  const insertRes = await fetch(`${supabaseUrl}/rest/v1/auth_otps`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      email,
      purpose,
      code_hash: codeHash,
      expires_at: expiresAt,
    }),
  });

  if (!insertRes.ok) {
    return jsonResponse({ error: "No se pudo registrar el código OTP" }, 500);
  }

  // Envía el correo con EmailJS
  const mailRes = await fetch(EMAILJS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      service_id: ejsServiceId,
      template_id: ejsTemplateId,
      user_id: ejsPublicKey,
      ...(ejsPrivateKey ? { accessToken: ejsPrivateKey } : {}),
      template_params: {
        to_email: email,
        otp_code: otp,
        purpose_label: purpose === "signup" ? "crear tu cuenta" : "restablecer tu contraseña",
        expires_minutes: "10",
      },
    }),
  });

  if (!mailRes.ok) {
    const mailText = await mailRes.text().catch(() => "");
    console.error("EmailJS error:", mailRes.status, mailText);

    // Marca el OTP como consumido si EmailJS falló para no dejar códigos huérfanos
    await fetch(
      `${supabaseUrl}/rest/v1/auth_otps?email=eq.${encodeURIComponent(email)}&purpose=eq.${purpose}&consumed_at=is.null`,
      {
        method: "PATCH",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({ consumed_at: new Date().toISOString() }),
      },
    );

    return jsonResponse({ error: "No se pudo enviar el correo con EmailJS" }, 502);
  }

  return jsonResponse({ ok: true, expires_at: expiresAt, cooldown_seconds: 60 }, 200);
}

export const config = { path: "/api/otp/request" };