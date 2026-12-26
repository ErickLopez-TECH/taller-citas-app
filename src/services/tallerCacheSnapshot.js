const TTL_MS = 3 * 60 * 1000;

const MODULE_KEYS = {
  citas: [
    "taller_cache_citas",
    "tn_citas_cache",
    "citas_cache",
    "taller_citas",
    "tn_citas",
  ],
  ordenes: [
    "taller_cache_ordenes",
    "tn_ordenes_cache",
    "ordenes_cache",
    "taller_ordenes",
    "tn_ordenes",
    "ordenes_data",
  ],
  clientes: [
    "taller_cache_clientes",
    "tn_clientes_cache",
    "clientes_cache",
    "taller_clientes",
    "tn_clientes",
    "clientes_data",
  ],
  reportes: [
    "taller_cache_reportes",
    "tn_reportes_cache",
    "reportes_cache",
    "taller_reportes",
    "tn_reportes",
  ],
};

function safeParse(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getStorageCandidates() {
  const stores = [];
  try {
    if (typeof sessionStorage !== "undefined") stores.push(sessionStorage);
  } catch {
    // ignorar bloqueo de storage
  }
  try {
    if (typeof localStorage !== "undefined") stores.push(localStorage);
  } catch {
    // ignorar bloqueo de storage
  }
  return stores;
}

export function writeTallerCache(baseKey, data, user = null) {
  const userId = user?.id || user?.email || "";
  const payload = JSON.stringify({ savedAt: Date.now(), data });
  const stores = getStorageCandidates();

  for (const store of stores) {
    try {
      store.setItem(baseKey, payload);
      if (userId) store.setItem(`${baseKey}:${userId}`, payload);
    } catch {
      // ignorar cuota o modo privado
    }
  }
}

function readModuleEntry(moduleName, keys, userId) {
  const now = Date.now();
  const stores = getStorageCandidates();
  const candidates = [];

  for (const baseKey of keys) {
    if (userId) candidates.push(`${baseKey}:${userId}`);
    candidates.push(baseKey);
  }

  for (const store of stores) {
    for (const key of candidates) {
      const raw = store.getItem(key);
      if (!raw) continue;

      const parsed = safeParse(raw);
      if (parsed === null) continue;

      const timestamp =
        typeof parsed?.savedAt === "number"
          ? parsed.savedAt
          : typeof parsed?.timestamp === "number"
            ? parsed.timestamp
            : typeof parsed?.updatedAt === "number"
              ? parsed.updatedAt
              : null;

      const payload =
        parsed?.data !== undefined
          ? parsed.data
          : parsed?.payload !== undefined
            ? parsed.payload
            : parsed;

      if (timestamp !== null && now - timestamp > TTL_MS) {
        return { status: "expired", data: payload, key };
      }

      return { status: "fresh", data: payload, key };
    }

    // Respaldo: buscar cualquier key en el storage que contenga el nombre del módulo
    try {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (!key) continue;
        const lower = key.toLowerCase();
        if (!lower.includes(moduleName)) continue;
        if (userId && lower.includes(":") && !lower.endsWith(`:${String(userId).toLowerCase()}`)) {
          continue;
        }

        const parsed = safeParse(store.getItem(key));
        if (parsed === null) continue;

        const timestamp =
          typeof parsed?.savedAt === "number"
            ? parsed.savedAt
            : typeof parsed?.timestamp === "number"
              ? parsed.timestamp
              : null;

        const payload =
          parsed?.data !== undefined
            ? parsed.data
            : parsed?.payload !== undefined
              ? parsed.payload
              : parsed;

        if (timestamp !== null && now - timestamp > TTL_MS) {
          return { status: "expired", data: payload, key };
        }
        return { status: "fresh", data: payload, key };
      }
    } catch {
      // ignorar error de iteración
    }
  }

  return { status: "missing", data: null, key: null };
}

function extractArray(data, nestedField) {
  if (Array.isArray(data)) return data;
  if (nestedField && Array.isArray(data?.[nestedField])) return data[nestedField];
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.rows)) return data.rows;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

export function buildTallerCacheSnapshot(user = null) {
  const role = String(user?.role || user?.rol || "cliente").toLowerCase();
  const isAdmin = role === "admin" || role === "administrador";
  const userId = user?.id || user?.email || "";

  const citasEntry = readModuleEntry("citas", MODULE_KEYS.citas, userId);
  const ordenesEntry = readModuleEntry("ordenes", MODULE_KEYS.ordenes, userId);
  const clientesEntry = isAdmin
    ? readModuleEntry("clientes", MODULE_KEYS.clientes, userId)
    : { status: "restricted", data: null, key: null };
  const reportesEntry = isAdmin
    ? readModuleEntry("reportes", MODULE_KEYS.reportes, userId)
    : { status: "restricted", data: null, key: null };

  const citas = extractArray(citasEntry.data, "citas").slice(0, 30);
  const slots = extractArray(citasEntry.data, "slots").slice(0, 20);
  const ordenes = extractArray(ordenesEntry.data, "ordenes").slice(0, 30);
  const clientes = isAdmin
    ? extractArray(clientesEntry.data, "clientes").slice(0, 30)
    : [];
  const reportes = isAdmin ? (reportesEntry.data ?? null) : null;

  const moduleStatus = {
    citas: citasEntry.status,
    ordenes: ordenesEntry.status,
    clientes: clientesEntry.status,
    reportes: reportesEntry.status,
  };

  const modulesLoaded = {
    citas: citasEntry.status === "fresh",
    ordenes: ordenesEntry.status === "fresh",
    clientes: clientesEntry.status === "fresh",
    reportes: reportesEntry.status === "fresh",
  };

  return {
    role: isAdmin ? "admin" : "cliente",
    ttlSeconds: TTL_MS / 1000,
    generatedAt: new Date().toISOString(),
    moduleStatus,
    modulesLoaded,
    matchedKeys: {
      citas: citasEntry.key,
      ordenes: ordenesEntry.key,
      clientes: clientesEntry.key,
      reportes: reportesEntry.key,
    },
    counts: {
      citas: citas.length,
      ordenes: ordenes.length,
      clientes: clientes.length,
      slots: slots.length,
    },
    citas,
    slots,
    ordenes,
    clientes,
    reportes,
  };
}