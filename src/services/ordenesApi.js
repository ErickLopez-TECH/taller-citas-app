const inFlightOrdenes = new Map();
const ordenesCache = new Map();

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

export async function fetchCitasParaOrden({ force = false } = {}) {
  if (!force && citasCache !== null) {
    return citasCache;
  }

  if (inFlightCitas) {
    return inFlightCitas;
  }

  inFlightCitas = (async () => {
    try {
      const res = await fetch("/api/citas", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudieron cargar las citas");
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
  force = false,
} = {}) {
  const params = new URLSearchParams();
  const qClean = String(q || "").trim();
  const estClean = String(estado || "").trim();
  const folioClean = String(folio || "").trim();

  if (qClean) params.set("q", qClean);
  if (estClean) params.set("estado", estClean);
  if (folioClean) params.set("folio", folioClean);
  if (Number.isFinite(Number(limit)) && Number(limit) > 0) {
    params.set("limit", String(Number(limit)));
  }

  const query = params.toString();
  const url = `/api/ordenes${query ? `?${query}` : ""}`;

  if (!force && ordenesCache.has(url)) {
    return ordenesCache.get(url);
  }

  if (inFlightOrdenes.has(url)) {
    return inFlightOrdenes.get(url);
  }

  const requestPromise = (async () => {
    try {
      const res = await fetch(url, { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Error al cargar órdenes");
      ordenesCache.set(url, data);
      return data;
    } finally {
      inFlightOrdenes.delete(url);
    }
  })();

  inFlightOrdenes.set(url, requestPromise);
  return requestPromise;
}

export async function createOrden(payload) {
  const res = await fetch("/api/ordenes", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "No se pudo crear la orden");
  clearOrdenesCache();
  clearCitasCache();
  return data.orden;
}

export async function updateOrden(payload) {
  const res = await fetch("/api/ordenes", {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "No se pudo actualizar la orden");
  clearOrdenesCache();
  return data.orden;
}