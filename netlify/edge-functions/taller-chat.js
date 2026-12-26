const DELTA_CHAT_URL = "https://deltaia.netlify.app/v1/chat/completions";
const ALLOWED_MODELS = new Set(["delta-mini", "delta-pro"]);
const DEFAULT_MSG = "Este módulo está temporalmente inactivo por mantenimiento.";
const IA_FLAG_CACHE_TTL_MS = 1 * 60 * 60 * 1000; // 0 = consulta Supabase en cada petición; sube ej. a 5_000 si quieres caché breve
const SYSTEM_PROMPT = [
  "Eres el asistente de TallerNexus. Responde en español, directo, corto (1-3 frases) y sin relleno.",
  "Usa EXCLUSIVAMENTE CACHÉ_ACTUAL. Nunca inventes nombres, horas, montos ni registros.",
  "Si el dato exacto no aparece en CACHÉ_ACTUAL (por ejemplo, un cliente o una hora específica), dilo claro en una frase corta.",
  "No uses markdown pesado ni menciones 'CACHÉ_ACTUAL' o 'abre la pestaña'.",
].join(" ");

let iaFlagCache = {
  checkedAt: 0,
  enabled: true,
  mensaje: DEFAULT_MSG,
  source: "initial",
  error: null,
};

function jsonRes(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function getIaModuleConfig() {
  const now = Date.now();
  if (
    IA_FLAG_CACHE_TTL_MS > 0 &&
    iaFlagCache.checkedAt > 0 &&
    now - iaFlagCache.checkedAt < IA_FLAG_CACHE_TTL_MS
  ) {
    return { ...iaFlagCache, source: "cache" };
  }

  const url = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    return {
      ...iaFlagCache,
      source: "missing_env",
      configured: false,
      error: "Falta SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY",
    };
  }

  try {
    const endpoint = `${url}/rest/v1/modulos_config?module_key=eq.ia&select=enabled,mensaje&limit=1`;
    const res = await fetch(endpoint, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Cache-Control": "no-store",
      },
    });

    if (!res.ok) {
      return {
        ...iaFlagCache,
        source: "db_error",
        configured: true,
        error: `Supabase HTTP ${res.status}`,
      };
    }

    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) {
      return {
        ...iaFlagCache,
        source: "not_found",
        configured: true,
        error: "No existe fila module_key=ia en modulos_config",
      };
    }

    iaFlagCache = {
      checkedAt: now,
      enabled: Boolean(row.enabled),
      mensaje:
        typeof row.mensaje === "string" && row.mensaje.trim()
          ? row.mensaje.trim()
          : DEFAULT_MSG,
      source: "db",
      error: null,
    };
    return { ...iaFlagCache, configured: true };
  } catch (err) {
    return {
      ...iaFlagCache,
      source: "network_error",
      configured: true,
      error: err?.message || "Error consultando Supabase",
    };
  }
}

function formatDateCr(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("es-CR", {
    timeZone: "America/Costa_Rica",
    dateStyle: "short",
    timeStyle: "short",
  });
}

function sanitizeSnapshotForPrompt(snapshot) {
  const isAdmin = snapshot?.role === "admin";

  const citas = Array.isArray(snapshot?.citas)
    ? snapshot.citas.slice(0, 15).map((c) => ({
        cliente: c?.cliente_nombre ?? c?.nombre ?? null,
        vehiculo: c?.vehiculo ?? null,
        estado: c?.estado ?? c?.status ?? null,
        fechaHora: formatDateCr(c?.fecha_hora ?? c?.fecha ?? c?.inicio),
      }))
    : [];

  const slots = Array.isArray(snapshot?.slots)
    ? snapshot.slots
        .filter(
          (s) =>
            (s?.estado ?? "abierto") === "abierto" &&
            Number(s?.disponibles ?? 0) > 0,
        )
        .slice(0, 15)
        .map((s) => ({
          fechaHora: formatDateCr(s?.fecha_hora),
          disponibles: Number(s?.disponibles ?? 0),
        }))
    : [];

  const ordenes = Array.isArray(snapshot?.ordenes)
    ? snapshot.ordenes.slice(0, 15).map((o) => ({
        folio: o?.folio ?? null,
        cliente: o?.cliente_nombre ?? null,
        correo: o?.cliente_email ?? null,
        vehiculo: o?.vehiculo ?? null,
        estado: o?.estado ?? null,
        pago: o?.estado_pago ?? null,
        total: o?.total ?? o?.monto ?? null,
      }))
    : [];

  const clientes =
    isAdmin && Array.isArray(snapshot?.clientes)
      ? snapshot.clientes.slice(0, 30).map((c) => ({
          email: c?.email ?? null,
          nombre: c?.nombre ?? c?.full_name ?? null,
          role: c?.role ?? null,
        }))
      : [];

  const rep = snapshot?.reportes?.resumen ?? snapshot?.reportes ?? null;
  const reportes =
    rep && typeof rep === "object"
      ? {
          rango: snapshot?.reportes?.rango ?? null,
          ordenes: {
            total_ordenes: rep?.ordenes?.total_ordenes ?? 0,
            total_monto: rep?.ordenes?.total_monto ?? 0,
            cobrado: rep?.ordenes?.cobrado ?? 0,
            pendiente_cobro: rep?.ordenes?.pendiente_cobro ?? 0,
            mano_obra: rep?.ordenes?.mano_obra ?? 0,
            repuestos: rep?.ordenes?.repuestos ?? 0,
            por_estado: rep?.ordenes?.por_estado ?? {},
          },
          citas: {
            total_citas: rep?.citas?.total_citas ?? 0,
            completadas: rep?.citas?.completadas ?? 0,
            canceladas: rep?.citas?.canceladas ?? 0,
          },
          top_items: Array.isArray(rep?.top_items)
            ? rep.top_items.slice(0, 5).map((it) => ({
                tipo: it?.tipo,
                descripcion: it?.descripcion,
                cantidad_total: it?.cantidad_total,
                monto_total: it?.monto_total,
              }))
            : [],
        }
      : null;

  return {
    role: snapshot?.role ?? "cliente",
    moduleStatus: snapshot?.moduleStatus ?? {},
    counts: {
      citas: citas.length,
      slotsDisponibles: slots.length,
      ordenes: ordenes.length,
      clientes: isAdmin ? clientes.length : (snapshot?.counts?.clientes ?? 0),
    },
    citas,
    slots,
    ordenes,
    clientes,
    reportes,
  };
}

async function callDeltaModel(apiKey, model, messages) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  let res;
  try {
    res = await fetch(DELTA_CHAT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 180,
        messages,
      }),
      signal: controller.signal,
    });
  } catch (netErr) {
    clearTimeout(timeout);
    const err = new Error(
      netErr?.name === "AbortError"
        ? "Timeout hacia Delta IA"
        : "Error de red hacia Delta IA",
    );
    err.status = 502;
    err.code = "NETWORK_OR_TIMEOUT";
    throw err;
  }
  clearTimeout(timeout);

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(
      data?.error?.message || data?.error || `Upstream HTTP ${res.status}`,
    );
    err.status = res.status;
    err.code = data?.error?.code || `HTTP_${res.status}`;
    throw err;
  }

  const answer = data?.choices?.[0]?.message?.content?.trim();
  if (!answer) {
    const err = new Error("Respuesta vacía del modelo");
    err.status = 502;
    err.code = "EMPTY_RESPONSE";
    throw err;
  }
  return answer;
}

export default async function handler(request) {
  if (request.method === "GET") {
    const iaConfig = await getIaModuleConfig();
    return jsonRes(200, {
      enabled: iaConfig.enabled,
      mensaje: iaConfig.mensaje,
      debug: {
        source: iaConfig.source,
        configured: Boolean(iaConfig.configured),
        error: iaConfig.error || null,
      },
    });
  }

  if (request.method !== "POST") {
    return jsonRes(405, { error: "Método no permitido" });
  }

  const apiKey = Deno.env.get("DELTA_API_KEY");
  if (!apiKey) {
    return jsonRes(500, {
      error: "Falta DELTA_API_KEY en el servidor",
      debug: { hasApiKey: false, primary: null, fallback: null },
    });
  }

  const iaConfig = await getIaModuleConfig();
  if (!iaConfig.enabled) {
    return jsonRes(503, { error: iaConfig.mensaje, maintenance: true });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonRes(400, { error: "JSON inválido" });
  }

  const question = String(body?.question || "").trim();
  if (!question) {
    return jsonRes(400, { error: "La pregunta es obligatoria" });
  }

  const requestedModel = ALLOWED_MODELS.has(body?.model)
    ? body.model
    : "delta-mini";
  const fallbackModel =
    requestedModel === "delta-mini" ? "delta-pro" : "delta-mini";
  const cleanSnapshot = sanitizeSnapshotForPrompt(
    body?.snapshot && typeof body.snapshot === "object" ? body.snapshot : {},
  );

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        `CACHÉ_ACTUAL:\n${JSON.stringify(cleanSnapshot)}`,
        `PREGUNTA:\n${question}`,
      ].join("\n\n"),
    },
  ];

  let primaryErr = null;
  try {
    const answer = await callDeltaModel(apiKey, requestedModel, messages);
    return jsonRes(200, {
      answer,
      requestedModel,
      usedModel: requestedModel,
      fallbackUsed: false,
    });
  } catch (err) {
    primaryErr = err;
  }

  try {
    const answer = await callDeltaModel(apiKey, fallbackModel, messages);
    return jsonRes(200, {
      answer,
      requestedModel,
      usedModel: fallbackModel,
      fallbackUsed: true,
      fallbackReason: primaryErr?.message || "Error en modelo principal",
    });
  } catch (fallbackErr) {
    return jsonRes(502, {
      error: `Fallaron ${requestedModel} y ${fallbackModel} en Delta IA.`,
      debug: {
        hasApiKey: Boolean(apiKey),
        primary: {
          model: requestedModel,
          status: primaryErr?.status ?? null,
          code: primaryErr?.code ?? "UNKNOWN",
          message: primaryErr?.message ?? "Error",
        },
        fallback: {
          model: fallbackModel,
          status: fallbackErr?.status ?? null,
          code: fallbackErr?.code ?? "UNKNOWN",
          message: fallbackErr?.message ?? "Error",
        },
      },
    });
  }
}