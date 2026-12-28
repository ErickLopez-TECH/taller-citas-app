const DELTA_CHAT_URL = "https://deltaia.netlify.app/v1/chat/completions";
const ALLOWED_MODELS = new Set(["delta-mini", "delta-pro"]);
const DEFAULT_MSG = "Este módulo está temporalmente inactivo por mantenimiento.";
const IA_FLAG_CACHE_TTL_MS = 5 * 1000; // 5s para reflejar cambios rápido
const FAIL_CLOSED_ON_ERROR = false; // pon true para  bloquear ante error de DB
const REFRESH_COOLDOWN_MS = 60 * 60 * 1000; // 1 hora entre refrescos manuales
const SUPPORT_EMAIL = "deltatechnogy@gmail.com";
const STAFF_ROLES = new Set(["admin", "staff", "empleado", "taller", "operador"]);
const CLIENT_ALLOWED_TOOLS = new Set([
  "get_disponibilidad",
  "get_citas",
  "get_ordenes",
  "get_orden_folio",
]);

const TALLER_DOMAIN_RE =
  /\b(taller|tallernexus|cita|citas|slot|slots|horario|disponibilidad|orden|ordenes|órdenes|folio|deudor|deudores|cartera|saldo|abono|pago|pagos|factura|repuesto|vehiculo|vehículo|cliente|clientes|usuario|usuarios|reporte|reportes|mecanico|mecánico)\b/i;

const OFF_TOPIC_TECH_RE =
  /\b(c[óo]digo|programar|programaci[óo]n|algoritmo|funci[óo]n|clase|componente|react|node|express|python|java|c#|csharp|\.net|sql|api|edge function|css|html|regex|git|docker|bug|error|framework|crear una app|hacer una ia|desarrollo de software)\b/i;

const OFF_TOPIC_REPLY =
  `No puedo ayudarte con programación ni temas externos a TallerNexus. Si necesitas orientación tecnológica o de desarrollo, puedes escribir a ${SUPPORT_EMAIL} y nuestro equipo con gusto te ofrece ayuda.`;

const AGENT_SYSTEM_PROMPT = [
  "Eres Delta IA de TallerNexus. Responde en español y SOLO sobre el taller.",
  `Si piden código, programación, C#, desarrollo o temas externos: responde exactamente: "${OFF_TOPIC_REPLY}" y NO llames a tools.`,
  "Deudas/cartera: llama a get_deudores; solo saldo > 0 y pago != 'pagada' en tabla Markdown (| Folio | Cliente | Total | Abonado | Por pagar |).",
].join(" ");

const DELTA_TOOLS = [
  {
    type: "function",
    function: {
      name: "get_deudores",
      description:
        "Lista clientes con saldo pendiente > 0 y estado_pago distinto de 'pagada'.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_orden_folio",
      description: "Obtiene el detalle de una orden por su folio.",
      parameters: {
        type: "object",
        properties: { folio: { type: "string" } },
        required: ["folio"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_cliente_detalle",
      description:
        "Busca órdenes, citas y deudas registradas para un cliente (nombre o correo).",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_usuarios",
      description: "Lista usuarios/clientes registrados.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_disponibilidad",
      description: "Lista bloques horarios abiertos con cupos libres.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_citas",
      description: "Lista citas agendadas.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_ordenes",
      description: "Lista órdenes de servicio.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_reportes",
      description: "Resumen y KPIs de reportes.",
      parameters: { type: "object", properties: {} },
    },
  },
];

const TOOL_AGENT = {
  get_deudores: "cartera",
  get_orden_folio: "cartera",
  get_cliente_detalle: "cartera",
  get_usuarios: "usuarios",
  get_disponibilidad: "agenda",
  get_citas: "agenda",
  get_ordenes: "finanzas",
  get_reportes: "finanzas",
};

let iaFlagCache = {
  checkedAt: 0,
  enabled: true,
  mensaje: DEFAULT_MSG,
  source: "initial",
  error: null,
};

// Mapa en memoria por instancia para limitar refrescos manuales (1/hora)
const refreshLocksByActor = new Map();

function jsonRes(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function formatHourMinuteCr(ms) {
  return new Date(ms).toLocaleTimeString("es-CR", {
    timeZone: "America/Costa_Rica",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getActorKey(request) {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0].trim() || "local";
  const cookie = request.headers.get("cookie") || "";
  const ua = (request.headers.get("user-agent") || "").slice(0, 48);
  const cookieHint = cookie ? cookie.slice(0, 32) : "nocookie";
  return `${ip}|${cookieHint}|${ua}`;
}

function checkAndConsumeRefreshLock(actorKey, now = Date.now()) {
  // Limpieza oportunista de entradas expiradas
  for (const [key, entry] of refreshLocksByActor.entries()) {
    if (!entry || entry.untilMs <= now) refreshLocksByActor.delete(key);
  }

  const existing = refreshLocksByActor.get(actorKey);
  if (existing && existing.untilMs > now) {
    return {
      allowed: false,
      fromMs: existing.fromMs,
      untilMs: existing.untilMs,
      from: formatHourMinuteCr(existing.fromMs),
      until: formatHourMinuteCr(existing.untilMs),
      retryAfterSec: Math.max(1, Math.ceil((existing.untilMs - now) / 1000)),
    };
  }

  const fromMs = now;
  const untilMs = now + REFRESH_COOLDOWN_MS;
  refreshLocksByActor.set(actorKey, { fromMs, untilMs });

  return {
    allowed: true,
    fromMs,
    untilMs,
    from: formatHourMinuteCr(fromMs),
    until: formatHourMinuteCr(untilMs),
    retryAfterSec: Math.ceil(REFRESH_COOLDOWN_MS / 1000),
  };
}

function isOffTopicTechQuestion(question) {
  const q = String(question || "").trim();
  if (!q) return false;
  if (TALLER_DOMAIN_RE.test(q)) return false;
  return OFF_TOPIC_TECH_RE.test(q);
}

async function getIaModuleConfig({ bypassCache = false } = {}) {
  const now = Date.now();
  if (
    !bypassCache &&
    IA_FLAG_CACHE_TTL_MS > 0 &&
    iaFlagCache.checkedAt > 0 &&
    now - iaFlagCache.checkedAt < IA_FLAG_CACHE_TTL_MS
  ) {
    return { ...iaFlagCache, source: "cache", configured: true };
  }

  const url = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    return {
      ...iaFlagCache,
      enabled: FAIL_CLOSED_ON_ERROR ? false : iaFlagCache.enabled,
      source: "missing_env",
      configured: false,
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
        enabled: FAIL_CLOSED_ON_ERROR ? false : iaFlagCache.enabled,
        source: "db_error",
        configured: true,
        error: `HTTP ${res.status}`,
      };
    }
    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) {
      return {
        ...iaFlagCache,
        enabled: FAIL_CLOSED_ON_ERROR ? false : iaFlagCache.enabled,
        source: "not_found",
        configured: true,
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
      enabled: FAIL_CLOSED_ON_ERROR ? false : iaFlagCache.enabled,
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
          estado: s?.estado ?? "abierto",
        }))
    : [];

  const ordenes = Array.isArray(snapshot?.ordenes)
    ? snapshot.ordenes.slice(0, 15).map((o) => {
        const total = Number(o?.total ?? o?.monto ?? 0) || 0;
        const abonado = Number(o?.monto_abonado ?? 0) || 0;
        const saldo =
          o?.saldo_pendiente !== undefined && o?.saldo_pendiente !== null
            ? Number(o.saldo_pendiente) || 0
            : Math.max(0, Number((total - abonado).toFixed(2)));
        return {
          folio: o?.folio ?? null,
          cliente: o?.cliente_nombre ?? null,
          correo: o?.cliente_email ?? null,
          vehiculo: o?.vehiculo ?? null,
          estado: o?.estado ?? null,
          pago: o?.estado_pago ?? null,
          total,
          abonado,
          saldo,
        };
      })
    : [];

  const cartera = {
    cantidad: Number(snapshot?.cartera?.cantidad ?? 0),
    totalPorCobrar: Number(snapshot?.cartera?.totalPorCobrar ?? 0),
    deudores: Array.isArray(snapshot?.cartera?.deudores)
      ? snapshot.cartera.deudores
          .filter(
            (d) =>
              Number(d?.saldo ?? 0) > 0 &&
              String(d?.pago ?? "").toLowerCase() !== "pagada",
          )
          .slice(0, 10)
      : [],
  };

  const clientes =
    isAdmin && Array.isArray(snapshot?.clientes)
      ? snapshot.clientes.slice(0, 30).map((c) => ({
          email: c?.email ?? null,
          nombre: c?.nombre ?? c?.full_name ?? null,
          role: c?.role ?? c?.rol ?? "cliente",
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
            cobrado: rep?.ordenes?.total_abonado ?? rep?.ordenes?.cobrado ?? 0,
            pendiente_cobro: rep?.ordenes?.pendiente_cobro ?? 0,
            mano_obra: rep?.ordenes?.mano_obra ?? 0,
            repuestos: rep?.ordenes?.repuestos ?? 0,
          },
        }
      : null;

  return {
    config: snapshot?.config ?? { moneda: "₡", locale: "es-CR" },
    role: snapshot?.role ?? "cliente",
    cartera,
    slots,
    citas,
    ordenes,
    clientes,
    reportes,
  };
}

function runServerTool(name, snap, args = {}) {
  switch (name) {
    case "get_deudores": {
      const rows = (snap.cartera?.deudores || []).filter(
        (d) =>
          Number(d?.saldo ?? 0) > 0 &&
          String(d?.pago ?? "").toLowerCase() !== "pagada",
      );
      return {
        text: `Deudores (${rows.length})`,
        table: rows.length
          ? {
              columns: ["Folio", "Cliente", "Total", "Abonado", "Por pagar"],
              rows: rows.map((d) => [
                d.folio,
                d.cliente,
                d.total,
                d.abonado,
                d.saldo,
              ]),
            }
          : null,
        raw: rows,
      };
    }
    case "get_orden_folio": {
      const f = String(args?.folio || "").toUpperCase();
      const o = (snap.ordenes || []).find(
        (x) => String(x?.folio || "").toUpperCase() === f,
      );
      return {
        text: o ? `Orden ${o.folio}` : `Sin folio ${f}`,
        table: o
          ? {
              columns: ["Campo", "Valor"],
              rows: [
                ["Cliente", o.cliente],
                ["Total", o.total],
                ["Abonado", o.abonado],
                ["Saldo", o.saldo],
                ["Pago", o.pago],
              ],
            }
          : null,
        raw: o || null,
      };
    }
    case "get_cliente_detalle": {
      const q = String(args?.query || "")
        .trim()
        .toLowerCase();
      const ordenes = (snap.ordenes || []).filter((o) =>
        `${o.cliente || ""} ${o.correo || ""}`.toLowerCase().includes(q),
      );
      const citas = (snap.citas || []).filter((c) =>
        `${c.cliente || ""}`.toLowerCase().includes(q),
      );
      const deudas = (snap.cartera?.deudores || []).filter((d) =>
        `${d.cliente || ""} ${d.correo || ""}`.toLowerCase().includes(q),
      );
      return {
        text: `Detalle de ${args?.query || ""}`,
        table:
          ordenes.length || citas.length
            ? {
                columns: ["Tipo", "Ref", "Vehículo", "Estado", "Saldo"],
                rows: [
                  ...ordenes.map((o) => [
                    "Orden",
                    o.folio,
                    o.vehiculo,
                    `${o.estado}/${o.pago}`,
                    o.saldo,
                  ]),
                  ...citas.map((c) => [
                    "Cita",
                    c.fechaHora,
                    c.vehiculo,
                    c.estado,
                    "—",
                  ]),
                ],
              }
            : null,
        raw: { ordenes, citas, deudas },
      };
    }
    case "get_usuarios": {
      const rows = (snap.clientes || []).map((c) => [
        c.nombre || "—",
        c.email || "—",
        c.role || "cliente",
      ]);
      return {
        text: `Usuarios (${rows.length})`,
        table: rows.length
          ? { columns: ["Cliente", "Correo", "Rol"], rows }
          : null,
        raw: rows,
      };
    }
    case "get_disponibilidad": {
      const rows = (snap.slots || []).map((s) => [
        s.fechaHora || "—",
        String(s.disponibles ?? 0),
      ]);
      return {
        text: `Disponibilidad (${rows.length})`,
        table: rows.length
          ? { columns: ["Fecha/Hora", "Cupos"], rows }
          : null,
        raw: rows,
      };
    }
    case "get_citas": {
      const rows = (snap.citas || []).map((c) => [
        c.cliente || "—",
        c.vehiculo || "—",
        c.fechaHora || "—",
        c.estado || "—",
      ]);
      return {
        text: `Citas (${rows.length})`,
        table: rows.length
          ? { columns: ["Cliente", "Vehículo", "Fecha/Hora", "Estado"], rows }
          : null,
        raw: rows,
      };
    }
    case "get_ordenes": {
      const rows = (snap.ordenes || []).map((o) => [
        o.folio || "—",
        o.cliente || "—",
        o.total,
        o.abonado,
        o.saldo,
        o.pago || "—",
      ]);
      return {
        text: `Órdenes (${rows.length})`,
        table: rows.length
          ? {
              columns: ["Folio", "Cliente", "Total", "Abonado", "Saldo", "Pago"],
              rows,
            }
          : null,
        raw: rows,
      };
    }
    case "get_reportes": {
      const o = snap.reportes?.ordenes;
      return {
        text: "Reportes",
        table: o
          ? {
              columns: ["Indicador", "Valor"],
              rows: [
                ["Órdenes", o.total_ordenes],
                ["Facturado", o.total_monto],
                ["Cobrado", o.cobrado],
                ["Pendiente", o.pendiente_cobro],
              ],
            }
          : null,
        raw: o || null,
      };
    }
    default:
      return { text: "Tool no soportada", table: null, raw: null };
  }
}

async function callDelta(apiKey, model, messages, useTools = true) {
  const body = { model, temperature: 0.2, max_tokens: 650, messages };
  if (useTools) {
    body.tools = DELTA_TOOLS;
    body.tool_choice = "auto";
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(DELTA_CHAT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return data?.choices?.[0]?.message || null;
  } finally {
    clearTimeout(timeout);
  }
}

export default async function handler(request) {
  if (request.method === "GET") {
    const url = new URL(request.url);
    const forceRefresh =
      url.searchParams.get("refresh") === "1" ||
      url.searchParams.get("nocache") === "1";

    let refreshLock = null;
    if (forceRefresh) {
      const actorKey = getActorKey(request);
      const lockCheck = checkAndConsumeRefreshLock(actorKey);
      refreshLock = {
        fromMs: lockCheck.fromMs,
        untilMs: lockCheck.untilMs,
        from: lockCheck.from,
        until: lockCheck.until,
        retryAfterSec: lockCheck.retryAfterSec,
      };

      if (!lockCheck.allowed) {
        return jsonRes(429, {
          error: `Refresco bloqueado de ${lockCheck.from} a ${lockCheck.until}.`,
          locked: true,
          lockedFrom: lockCheck.from,
          lockedUntil: lockCheck.until,
          fromMs: lockCheck.fromMs,
          untilMs: lockCheck.untilMs,
          retryAfterSec: lockCheck.retryAfterSec,
          enabled: iaFlagCache.enabled,
          mensaje: iaFlagCache.mensaje,
          source: "rate_limited",
        });
      }

      iaFlagCache = {
        checkedAt: 0,
        enabled: iaFlagCache.enabled,
        mensaje: iaFlagCache.mensaje,
        source: "cleared",
        error: null,
      };
    }

    const iaConfig = await getIaModuleConfig({ bypassCache: forceRefresh });
    return jsonRes(200, {
      enabled: iaConfig.enabled,
      mensaje: iaConfig.mensaje,
      source: iaConfig.source,
      configured: iaConfig.configured,
      refreshedAt: new Date().toISOString(),
      refreshLock,
    });
  }

  if (request.method !== "POST") {
    return jsonRes(405, { error: "Método no permitido" });
  }

  const apiKey = Deno.env.get("DELTA_API_KEY");
  if (!apiKey) {
    return jsonRes(500, { error: "Falta DELTA_API_KEY en el servidor" });
  }

  const iaConfig = await getIaModuleConfig();
  if (!iaConfig.enabled) {
    return jsonRes(503, {
      error: iaConfig.mensaje,
      maintenance: true,
      source: iaConfig.source,
    });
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
  const snap = sanitizeSnapshotForPrompt(
    body?.snapshot && typeof body.snapshot === "object" ? body.snapshot : {},
  );

  if (isOffTopicTechQuestion(question)) {
    return jsonRes(200, {
      answer: OFF_TOPIC_REPLY,
      requestedModel,
      usedModel: requestedModel,
      fallbackUsed: false,
      usedAgent: "guardia-alcance",
      usedTool: null,
      toolResult: null,
    });
  }

  const isStaff = STAFF_ROLES.has(String(snap.role || "").toLowerCase());
  const rawToolContext =
    body?.toolContext && typeof body.toolContext === "object"
      ? body.toolContext
      : null;
  const safeToolContext =
    rawToolContext &&
    rawToolContext.tool &&
    (isStaff || CLIENT_ALLOWED_TOOLS.has(String(rawToolContext.tool)))
      ? {
          tool: String(rawToolContext.tool).slice(0, 40),
          text: String(rawToolContext.text || "").slice(0, 400),
          tableText: String(rawToolContext.tableText || "").slice(0, 600),
        }
      : null;

  const history = Array.isArray(body?.history)
    ? body.history.slice(-4).map((m) => ({
        role: m?.role === "assistant" ? "assistant" : "user",
        content: String(m?.content || "").slice(0, 500),
      }))
    : [];

  const resumenLigero = {
    config: snap.config,
    role: snap.role,
    conteos: {
      deudores: snap.cartera?.deudores?.length || 0,
      ordenes: snap.ordenes?.length || 0,
      citas: snap.citas?.length || 0,
      slots: snap.slots?.length || 0,
      clientes: snap.clientes?.length || 0,
    },
  };

  const messages = [
    { role: "system", content: AGENT_SYSTEM_PROMPT },
    { role: "user", content: `RESUMEN_CACHÉ:\n${JSON.stringify(resumenLigero)}` },
    ...(safeToolContext
      ? [
          {
            role: "assistant",
            content: `[CONTEXTO_TOOL:${safeToolContext.tool}] ${safeToolContext.text}${
              safeToolContext.tableText ? `\n${safeToolContext.tableText}` : ""
            }`,
          },
        ]
      : []),
    ...history,
    { role: "user", content: question },
  ];

  const toolsUsed = [];
  let lastTable = null;
  let usedModel = requestedModel;
  let fallbackUsed = false;

  try {
    let msg;
    try {
      msg = await callDelta(apiKey, requestedModel, messages, true);
    } catch {
      usedModel = fallbackModel;
      fallbackUsed = true;
      msg = await callDelta(apiKey, fallbackModel, messages, true);
    }

    for (let step = 0; step < 3 && msg?.tool_calls?.length; step++) {
      messages.push(msg);
      for (const tc of msg.tool_calls) {
        const name = tc?.function?.name;
        let args = {};
        try {
          args = JSON.parse(tc?.function?.arguments || "{}");
        } catch {}
        const result = runServerTool(name, snap, args);
        toolsUsed.push(name);
        if (result.table) lastTable = result.table;
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(result.raw ?? result.text),
        });
      }
      msg = await callDelta(apiKey, usedModel, messages, true);
    }

    if (
      !toolsUsed.length &&
      /deud|debe|deben|debia|debía|fiad|cartera|cobrar|saldo/i.test(question)
    ) {
      const result = runServerTool("get_deudores", snap, {});
      toolsUsed.push("get_deudores");
      lastTable = result.table;
      const text = result.raw?.length
        ? `Deudores con saldo pendiente (${result.raw.length}):`
        : "No hay clientes con saldo pendiente.";
      return jsonRes(200, {
        answer: text,
        requestedModel,
        usedModel,
        fallbackUsed,
        usedAgent: "cartera",
        usedTool: "get_deudores",
        toolResult: result.table ? { text, table: result.table } : null,
      });
    }

    const answer = String(msg?.content || "").trim();
    const agents = [
      ...new Set(toolsUsed.map((t) => TOOL_AGENT[t]).filter(Boolean)),
    ];

    return jsonRes(200, {
      answer,
      requestedModel,
      usedModel,
      fallbackUsed,
      usedAgent:
        agents.length === 1
          ? agents[0]
          : agents.length > 1
            ? "multi-agent"
            : "ia-actor",
      usedTool: toolsUsed.join(", ") || null,
      toolResult: lastTable ? { text: answer, table: lastTable } : null,
    });
  } catch (err) {
    return jsonRes(502, {
      error: err?.message || "No se pudo consultar Delta IA.",
    });
  }
}