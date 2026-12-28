const inFlightOrdenes = new Map();
const ordenesCache = new Map();

// 2 horas de vigencia para evitar peticiones repetidas en Network
const ORDENES_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

let inFlightCitas = null;
let citasCache = null;

export function clearOrdenesCache() {
  inFlightOrdenes.clear();
  ordenesCache.clear();
}

export function clearCitasCache() {
  inFlightCitas = null;
  citasCache = null;
}

export function resetSessionApiCaches() {
  clearOrdenesCache();
  clearCitasCache();
}

function getOrdenId(orden) {
  return orden?.id ?? orden?.folio ?? null;
}

function matchesOrdenEntry(orden, entryKey, data) {
  if (!orden) return false;
  const parts = String(entryKey || "").split("::");
  const queryPart = parts[1] || "";
  const qIndex = queryPart.indexOf("?");
  if (qIndex === -1) return true;

  const params = new URLSearchParams(queryPart.slice(qIndex + 1));
  const estado = (params.get("estado") || "").trim();
  const soloFiados = params.get("solo_fiados") === "1";
  const q = (params.get("q") || "").trim().toLowerCase();

  if (estado && orden.estado !== estado) return false;

  if (soloFiados) {
    const pago = String(orden.estado_pago || "").toLowerCase();
    const total = Number(orden.total) || 0;
    const abonado = Number(orden.monto_abonado) || 0;
    const saldo = Math.max(0, total - abonado);
    const esFiado =
      saldo > 0 &&
      (orden.condicion_venta === "fiado" ||
        pago === "fiado" ||
        pago === "parcial" ||
        pago === "pendiente");
    if (!esFiado) return false;
  }

  if (q) {
    const haystack = [
      orden.folio,
      orden.cliente_nombre,
      orden.cliente_email,
      orden.vehiculo,
    ]
      .filter(Boolean)
      .map((v) => String(v).toLowerCase());
    if (!haystack.some((v) => v.includes(q))) return false;
  }

  // Si la caché ya tiene límite y no es búsqueda vacía, solo inyecta si ya estaba o si no supera el límite
  const limit = Number(params.get("limit")) || 0;
  const existing = Array.isArray(data?.ordenes) ? data.ordenes : [];
  const exists = existing.some((o) => getOrdenId(o) === getOrdenId(orden));
  if (!exists && limit > 0 && existing.length >= limit && !q && !estado && !soloFiados) {
    return true;
  }

  return true;
}

export function upsertOrdenInCache(orden, { scope = "" } = {}) {
  if (!orden) return;
  const id = getOrdenId(orden);
  if (id == null) return;

  const normalizedScope = String(scope || "").trim().toLowerCase();
  const now = Date.now();

  for (const [key, entry] of ordenesCache.entries()) {
    if (!entry || entry.expiresAt <= now) {
      ordenesCache.delete(key);
      continue;
    }
    if (normalizedScope && !key.startsWith(`${normalizedScope}::`)) {
      continue;
    }

    const currentList = Array.isArray(entry.data?.ordenes) ? entry.data.ordenes : [];
    const idx = currentList.findIndex((o) => getOrdenId(o) === id);

    let nextList = currentList;
    if (idx >= 0) {
      nextList = currentList.map((o, i) => (i === idx ? { ...o, ...orden } : o));
    } else if (matchesOrdenEntry(orden, key, entry.data)) {
      nextList = [orden, ...currentList];
    }

    ordenesCache.set(key, {
      data: { ...entry.data, ordenes: nextList },
      expiresAt: entry.expiresAt,
    });
  }
}

export async function fetchCitasParaOrden({ force = false, sinOrden = true } = {}) {
  if (!force && citasCache !== null) {
    return citasCache;
  }

  if (inFlightCitas) {
    return inFlightCitas;
  }

  inFlightCitas = (async () => {
    try {
      const qs = sinOrden ? "?sin_orden=1" : "";
      const res = await fetch(`/api/citas${qs}`, { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "No se pudieron cargar las citas");
      }
      const list = Array.isArray(data.citas)
        ? data.citas
        : Array.isArray(data)
          ? data
          : [];
      citasCache = list;
      return list;
    } finally {
      inFlightCitas = null;
    }
  })();

  return inFlightCitas;
}

export async function fetchOrdenes({
  q = "",
  estado = "",
  folio = "",
  limit,
  offset = 0,
  after = "",
  soloFiados = false,
  scope = "",
  force = false,
} = {}) {
  const params = new URLSearchParams();
  const qClean = String(q || "").trim();
  const estClean = String(estado || "").trim();
  const folioClean = String(folio || "").trim();
  const afterClean = String(after || "").trim();
  const offsetNum = Math.max(0, Number(offset) || 0);

  if (qClean) params.set("q", qClean);
  if (estClean) params.set("estado", estClean);
  if (folioClean) params.set("folio", folioClean);
  if (afterClean) params.set("after", afterClean);
  if (soloFiados) params.set("solo_fiados", "1");
  if (Number.isFinite(Number(limit)) && Number(limit) > 0) {
    params.set("limit", String(Number(limit)));
  }
  if (offsetNum > 0) {
    params.set("offset", String(offsetNum));
  }

  const query = params.toString();
  const url = `/api/ordenes${query ? `?${query}` : ""}`;
  const cacheKey = `${String(scope || "anon").toLowerCase()}::${url}`;
  const now = Date.now();

  if (!force && ordenesCache.has(cacheKey)) {
    const entry = ordenesCache.get(cacheKey);
    if (entry && entry.expiresAt > now) {
      return entry.data;
    }
    ordenesCache.delete(cacheKey);
  }

  if (inFlightOrdenes.has(cacheKey)) {
    return inFlightOrdenes.get(cacheKey);
  }

  const requestPromise = (async () => {
    try {
      const res = await fetch(url, { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Error al cargar órdenes");
      }
      const normalized = {
        ...data,
        ordenes: Array.isArray(data.ordenes) ? data.ordenes : [],
      };
      ordenesCache.set(cacheKey, {
        data: normalized,
        expiresAt: Date.now() + ORDENES_CACHE_TTL_MS,
      });
      return normalized;
    } finally {
      inFlightOrdenes.delete(cacheKey);
    }
  })();

  inFlightOrdenes.set(cacheKey, requestPromise);
  return requestPromise;
}

export async function createOrden(payload, { scope = "" } = {}) {
  const res = await fetch("/api/ordenes", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || "No se pudo crear la orden");
  }
  if (data.orden) {
    upsertOrdenInCache(data.orden, { scope });
  }
  clearCitasCache();
  return data.orden;
}

export async function updateOrden(payload, { scope = "" } = {}) {
  const res = await fetch("/api/ordenes", {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || "No se pudo actualizar la orden");
  }
  if (data.orden) {
    upsertOrdenInCache(data.orden, { scope });
  }
  return data.orden;
}

export async function registrarAbonoOrden({
  id,
  estado_pago,
  monto_abonado,
  abono_monto,
  nota = "",
  scope = "",
}) {
  return updateOrden(
    {
      id,
      estado_pago,
      monto_abonado,
      abono_monto,
      nota_abono: nota,
    },
    { scope },
  );
}