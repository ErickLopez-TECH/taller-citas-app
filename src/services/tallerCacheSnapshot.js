const TTL_MS = 7 * 60 * 60 * 1000;
const REPORTES_TTL_MS = 24 * 60 * 60 * 1000;

const MODULE_KEYS = {
  citas: ["taller_cache_citas", "taller_citas_v3_"],
  ordenes: ["taller_cache_ordenes", "tallernexus_ordenes_incremental_v1__"],
  clientes: ["taller_cache_clientes", "tn_clientes_cache"],
  reportes: ["taller_cache_reportes", "tallernexus_reportes_store_v1__"],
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
  } catch {}
  try {
    if (typeof localStorage !== "undefined") stores.push(localStorage);
  } catch {}
  return stores;
}

function getScope(user) {
  return (
    String(user?.id || user?.email || "anon")
      .trim()
      .toLowerCase() || "anon"
  );
}

export function writeTallerCache(baseKey, data, user = null) {
  const scope = getScope(user);
  const payload = JSON.stringify({ savedAt: Date.now(), data });
  for (const store of getStorageCandidates()) {
    try {
      store.setItem(`${baseKey}:${scope}`, payload);
      store.setItem(baseKey, payload);
    } catch {}
  }
}

function readSystemConfig() {
  for (const store of getStorageCandidates()) {
    const parsed = safeParse(store.getItem("tallernexus_config_24h_v1"));
    if (parsed && typeof parsed === "object") {
      return {
        nombre_taller: parsed.nombre_taller || "Taller Nexus",
        moneda: parsed.moneda || "₡",
        locale: parsed.locale || "es-CR",
      };
    }
  }
  return { nombre_taller: "Taller Nexus", moneda: "₡", locale: "es-CR" };
}

function readFiadosLedger(scope) {
  const keys = [
    `tallernexus_fiados_ledger_v1__${scope}`,
    "tallernexus_fiados_ledger_v1",
  ];
  for (const store of getStorageCandidates()) {
    for (const key of keys) {
      const parsed = safeParse(store.getItem(key));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  }
  return {};
}

function normalizeEntry(raw, ttlMs) {
  const parsed = safeParse(raw);
  if (parsed === null) return null;

  if (parsed?.ranges && typeof parsed.ranges === "object") {
    const entries = Object.values(parsed.ranges).filter((e) => e?.payload);
    if (entries.length === 0) return null;
    entries.sort((a, b) => Number(b.savedAt || 0) - Number(a.savedAt || 0));
    const latest = entries[0];
    const expired = Date.now() - Number(latest.savedAt || 0) > ttlMs;
    return { status: expired ? "expired" : "fresh", data: latest.payload };
  }

  const ts =
    typeof parsed?.savedAt === "number"
      ? parsed.savedAt
      : typeof parsed?.updatedAt === "number"
        ? parsed.updatedAt
        : null;

  const payload =
    parsed?.data !== undefined
      ? parsed.data
      : Array.isArray(parsed?.items)
        ? parsed.items
        : parsed;

  if (ts !== null && Date.now() - ts > ttlMs) {
    return { status: "expired", data: payload };
  }
  return { status: "fresh", data: payload };
}

function readModule(moduleName, scope, ttlMs) {
  const bases = MODULE_KEYS[moduleName] || [];
  const exactKeys = [
    ...bases.map((b) =>
      b.endsWith("__") || b.endsWith("_") ? `${b}${scope}` : `${b}:${scope}`,
    ),
    ...bases.map((b) => b.replace(/[_:]+$/, "")),
  ];

  for (const store of getStorageCandidates()) {
    for (const key of exactKeys) {
      const raw = store.getItem(key);
      if (!raw) continue;
      const entry = normalizeEntry(raw, ttlMs);
      if (entry) return { ...entry, key };
    }
  }
  return { status: "missing", data: null, key: null };
}

function extractArray(data, nestedField) {
  if (Array.isArray(data)) return data;
  if (nestedField && Array.isArray(data?.[nestedField])) return data[nestedField];
  if (Array.isArray(data?.items)) return data.items;
  return [];
}

function computeBalance(orden, ledger) {
  const total = Math.max(0, Number(orden?.total ?? orden?.monto ?? 0) || 0);
  const pago = String(orden?.estado_pago ?? orden?.pago ?? "").toLowerCase();
  const entry = orden?.id ? ledger?.[orden.id] : null;
  const abonadoSrv =
    orden?.monto_abonado !== undefined && orden?.monto_abonado !== null
      ? Number(orden.monto_abonado) || 0
      : null;

  let abonado = 0;
  if (pago === "pagada") {
    abonado = total;
  } else if (abonadoSrv !== null) {
    abonado = Math.min(total, Math.max(0, abonadoSrv));
  } else if (typeof entry?.abonado === "number") {
    abonado = Math.min(total, Math.max(0, entry.abonado));
  }

  const saldo =
    pago === "pagada"
      ? 0
      : Math.max(0, Number((total - abonado).toFixed(2)));

  return { total, abonado, saldo, pago: orden?.estado_pago || "pendiente" };
}

function buildCartera(ordenes, ledger) {
  const seen = new Set();
  const deudores = [];
  let totalOrdenes = 0;
  let totalAbonado = 0;
  let totalPorCobrar = 0;

  for (const o of ordenes || []) {
    const key = o?.id ?? o?.folio;
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);

    const bal = computeBalance(o, ledger);
    if (bal.saldo > 0 && String(bal.pago).toLowerCase() !== "pagada") {
      totalOrdenes = Number((totalOrdenes + bal.total).toFixed(2));
      totalAbonado = Number((totalAbonado + bal.abonado).toFixed(2));
      totalPorCobrar = Number((totalPorCobrar + bal.saldo).toFixed(2));
      deudores.push({
        folio: o?.folio ?? "—",
        cliente: o?.cliente_nombre ?? "—",
        correo: o?.cliente_email ?? "",
        vehiculo: o?.vehiculo ?? "—",
        ...bal,
      });
    }
  }

  return {
    cantidad: deudores.length,
    totalOrdenes,
    totalAbonado,
    totalPorCobrar,
    deudores: deudores.slice(0, 15),
  };
}

function buildDisponibilidadResumen(slots) {
  const now = Date.now();
  const abiertos = (slots || []).filter((s) => {
    const estado = String(s?.estado ?? "abierto").toLowerCase();
    const disp = Number(s?.disponibles ?? 0);
    const ts = s?.fecha_hora ? new Date(s.fecha_hora).getTime() : NaN;
    const vigente = Number.isNaN(ts) || ts >= now - 15 * 60 * 1000;
    return estado === "abierto" && disp > 0 && vigente;
  });

  const cuposLibres = abiertos.reduce(
    (acc, s) => acc + (Number(s?.disponibles ?? 0) || 0),
    0,
  );

  return {
    totalSlots: abiertos.length,
    cuposLibres,
    proximosSlots: abiertos.slice(0, 15).map((s) => ({
      id: s?.id ?? null,
      fecha_hora: s?.fecha_hora ?? null,
      disponibles: Number(s?.disponibles ?? 0),
      cupo_max: Number(s?.cupo_max ?? s?.disponibles ?? 0),
      estado: s?.estado ?? "abierto",
    })),
  };
}

export function buildTallerCacheSnapshot(user = null) {
  const role = String(user?.role || user?.rol || "cliente").toLowerCase();
  const isAdmin = role === "admin" || role === "administrador";
  const scope = getScope(user);

  const config = readSystemConfig();
  const ledger = readFiadosLedger(scope);

  const citasMod = readModule("citas", scope, TTL_MS);
  const ordenesMod = readModule("ordenes", scope, TTL_MS);
  const clientesMod = isAdmin
    ? readModule("clientes", scope, TTL_MS)
    : { status: "restricted", data: null, key: null };
  const reportesMod = isAdmin
    ? readModule("reportes", scope, REPORTES_TTL_MS)
    : { status: "restricted", data: null, key: null };

  const citas = extractArray(citasMod.data, "citas").slice(0, 30);
  const rawSlots =
    Array.isArray(citasMod.data?.slotsDisponibles) &&
    citasMod.data.slotsDisponibles.length > 0
      ? citasMod.data.slotsDisponibles
      : extractArray(citasMod.data, "slots");
  const slots = rawSlots.slice(0, 20);

  const ordenes = extractArray(ordenesMod.data, "ordenes")
    .slice(0, 30)
    .map((o) => {
      const bal = computeBalance(o, ledger);
      return { ...o, monto_abonado: bal.abonado, saldo_pendiente: bal.saldo };
    });

  const clientes = isAdmin
    ? extractArray(clientesMod.data, "clientes").slice(0, 30)
    : [];
  const reportes = isAdmin ? (reportesMod.data ?? null) : null;
  const cartera = buildCartera(ordenes, ledger);
  const disponibilidad = buildDisponibilidadResumen(slots);

  const moduleStatus = {
    citas: citasMod.status,
    ordenes: ordenesMod.status,
    clientes: clientesMod.status,
    reportes: reportesMod.status,
  };

  return {
    config,
    role: isAdmin ? "admin" : "cliente",
    generatedAt: new Date().toISOString(),
    moduleStatus,
    modulesLoaded: {
      citas: citasMod.status === "fresh",
      ordenes: ordenesMod.status === "fresh",
      clientes: clientesMod.status === "fresh",
      reportes: reportesMod.status === "fresh",
    },
    counts: {
      citas: citas.length,
      slots: disponibilidad.totalSlots,
      cuposLibres: disponibilidad.cuposLibres,
      ordenes: ordenes.length,
      clientes: clientes.length,
      deudores: cartera.cantidad,
    },
    cartera,
    disponibilidad,
    citas,
    slots: disponibilidad.proximosSlots,
    ordenes,
    clientes,
    reportes,
  };
}