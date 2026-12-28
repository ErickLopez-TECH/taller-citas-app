import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/reportes.css";

const TTL_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CR_OFFSET = "-06:00";
const ORDENES_LOCAL_KEY = "tallernexus_ordenes_incremental_v1";
const FIADOS_LEDGER_KEY = "tallernexus_fiados_ledger_v1";
const REPORTES_STORE_PREFIX = "tallernexus_reportes_store_v1__";

const REPORT_SECTIONS_GUIDE = [
  {
    title: "Rango de fechas (Desde — Hasta)",
    detail:
      "Filtra órdenes, abonos y citas dentro del período seleccionado (hora local de Costa Rica, -06:00). Reutiliza caché por sub-rangos y solo consulta al servidor los días faltantes.",
  },
  {
    title: "Facturado en período",
    detail:
      "Suma el monto total de las órdenes del período. Prioriza el ledger/overlay local cuando existe para reflejar totales y abonos reales.",
  },
  {
    title: "Abonado / cobrado acumulado y Recaudo (%)",
    detail:
      "Muestra el dinero efectivamente recibido (abonos y pagos registrados). El porcentaje indica qué proporción del total facturado ya ingresó a caja.",
  },
  {
    title: "Saldo fiados (por cobrar)",
    detail:
      "Saldo pendiente real de las órdenes a crédito o con pago parcial (total menos abonado), sin contar órdenes ya liquidadas.",
  },
  {
    title: "Ticket promedio",
    detail:
      "Divide el total facturado del período entre la cantidad de órdenes contabilizadas.",
  },
  {
    title: "Conversión citas → órdenes",
    detail:
      "Compara el número de órdenes generadas frente al total de citas del período.",
  },
  {
    title: "Mano de obra, repuestos y cartera",
    detail:
      "Desglosa ingresos por mano de obra y repuestos, conteo de órdenes contado vs. fiado y citas completadas vs. canceladas.",
  },
  {
    title: "Órdenes por estado",
    detail:
      "Agrupa las órdenes según su estado operativo actual (por ejemplo: abierta, en proceso, cerrada o cancelada).",
  },
  {
    title: "Top servicios y repuestos",
    detail:
      "Lista los conceptos con mayor monto acumulado en el rango, deduplicados por tipo y descripción.",
  },
];

const money = (n) =>
  Number(n || 0).toLocaleString("es-CR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function toInputDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseIsoDayUtc(isoDay) {
  const [y, m, d] = String(isoDay || "").split("-").map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d);
}

function formatDayUtc(utcMs) {
  const d = new Date(utcMs);
  return toInputDate(
    new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
}

function getCurrentMonthBounds(refDate = new Date()) {
  const start = new Date(refDate.getFullYear(), refDate.getMonth(), 1);
  const end = new Date(refDate.getFullYear(), refDate.getMonth() + 1, 0);
  return { desde: toInputDate(start), hasta: toInputDate(end) };
}

function dayBoundsMs(desde, hasta) {
  const start = new Date(`${desde}T00:00:00.000${CR_OFFSET}`);
  const end = new Date(`${hasta}T23:59:59.999${CR_OFFSET}`);
  return {
    startMs: Number.isNaN(start.getTime()) ? -Infinity : start.getTime(),
    endMs: Number.isNaN(end.getTime()) ? Infinity : end.getTime(),
    desdeIso: Number.isNaN(start.getTime())
      ? `${desde}T00:00:00.000${CR_OFFSET}`
      : start.toISOString(),
    hastaIso: Number.isNaN(end.getTime())
      ? `${hasta}T23:59:59.999${CR_OFFSET}`
      : end.toISOString(),
  };
}

function getUserScope(user) {
  return (
    String(user?.id || user?.email || "anon")
      .trim()
      .toLowerCase() || "anon"
  );
}

function safeReadJson(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function safeWriteJson(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {}
}

function getOrderDateMs(order, entry) {
  const raw =
    order?.fecha ||
    order?.created_at ||
    order?.updated_at ||
    order?.fecha_orden ||
    entry?.fecha ||
    entry?.updated_at ||
    entry?.historial?.[0]?.fecha;
  if (!raw) return null;
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? null : ts;
}

function isOrderInRange(order, entry, desde, hasta) {
  const ts = getOrderDateMs(order, entry);
  if (ts === null) return true;
  const { startMs, endMs } = dayBoundsMs(desde, hasta);
  return ts >= startMs && ts <= endMs;
}

function computeLocalOverlay(user, desde, hasta) {
  const scope = getUserScope(user);
  const ordenesRaw = safeReadJson(
    localStorage,
    `${ORDENES_LOCAL_KEY}__${scope}`,
    [],
  );
  const ordenesLocal = Array.isArray(ordenesRaw)
    ? ordenesRaw
    : Array.isArray(ordenesRaw?.items)
      ? ordenesRaw.items
      : [];

  const ledger = safeReadJson(
    localStorage,
    `${FIADOS_LEDGER_KEY}__${scope}`,
    {},
  );
  const ledgerEntries =
    ledger && typeof ledger === "object" ? Object.entries(ledger) : [];

  const ordenesById = new Map(
    ordenesLocal
      .filter((o) => o?.id || o?.folio)
      .map((o) => [String(o.id || o.folio), o]),
  );

  const candidateIds = new Set();

  for (const [id, entry] of ledgerEntries) {
    const o = ordenesById.get(String(id));
    if (isOrderInRange(o, entry, desde, hasta)) {
      candidateIds.add(String(id));
    }
  }

  for (const o of ordenesLocal) {
    const keyId = String(o?.id || o?.folio || "");
    if (!keyId) continue;
    const entry = ledger?.[keyId] || ledger?.[o.id] || ledger?.[o.folio];
    if (isOrderInRange(o, entry, desde, hasta)) {
      candidateIds.add(keyId);
    }
  }

  if (candidateIds.size === 0) {
    return {
      hasLocalData: false,
      totalOrdenesLocal: 0,
      totalFacturadoLocal: 0,
      totalAbonadoLocal: 0,
      saldoFiadoLocal: 0,
      ordenesFiadoCount: 0,
      ordenesContadoCount: 0,
      manoObraLocal: 0,
      repuestosLocal: 0,
      porEstadoLocal: {},
      topItemsLocal: [],
    };
  }

  let totalFacturadoLocal = 0;
  let totalAbonadoLocal = 0;
  let saldoFiadoLocal = 0;
  let ordenesFiadoCount = 0;
  let ordenesContadoCount = 0;
  let manoObraLocal = 0;
  let repuestosLocal = 0;
  const porEstadoLocal = {};
  const itemsMap = new Map();

  for (const keyId of candidateIds) {
    const o = ordenesById.get(keyId) || { id: keyId };
    const entry = ledger?.[keyId] || ledger?.[o.id] || ledger?.[o.folio] || {};

    const total = Math.max(0, Number(o.total ?? entry.total ?? 0) || 0);
    const estadoPago = String(o.estado_pago || "").toLowerCase();
    const estadoOrden = String(o.estado || "abierta").trim() || "abierta";
    porEstadoLocal[estadoOrden] = (porEstadoLocal[estadoOrden] || 0) + 1;

    const pagosArr = Array.isArray(o.pagos)
      ? o.pagos
      : Array.isArray(entry?.historial)
        ? entry.historial
        : [];
    const sumaPagos = pagosArr.reduce(
      (acc, p) => acc + (Number(p?.monto) || 0),
      0,
    );

    const abonadoSrv =
      o.monto_abonado !== undefined && o.monto_abonado !== null
        ? Number(o.monto_abonado) || 0
        : null;

    let abonado = 0;
    if (typeof entry?.abonado === "number") {
      abonado = Math.min(total, Math.max(0, entry.abonado));
    } else if (
      estadoPago === "pagada" &&
      (abonadoSrv === null || abonadoSrv >= total)
    ) {
      abonado = total;
    } else if (abonadoSrv !== null) {
      abonado = Math.min(total, Math.max(0, abonadoSrv));
    } else if (sumaPagos > 0) {
      abonado = Math.min(total, sumaPagos);
    }

    const saldo =
      typeof entry?.saldo === "number"
        ? Math.max(0, Number(entry.saldo))
        : Math.max(0, Number((total - abonado).toFixed(2)));

    const condicion =
      entry?.condicion_venta ||
      o.condicion_venta ||
      (estadoPago === "fiado" || estadoPago === "parcial" ? "fiado" : "contado");

    totalFacturadoLocal += total;
    totalAbonadoLocal += abonado;

    if (
      saldo > 0 ||
      condicion === "fiado" ||
      estadoPago === "fiado" ||
      estadoPago === "parcial"
    ) {
      ordenesFiadoCount += 1;
      saldoFiadoLocal += saldo;
    } else {
      ordenesContadoCount += 1;
    }

    const mo = Number(o.subtotal_mano_obra || 0);
    const rep = Number(o.subtotal_repuestos || 0);
    manoObraLocal += mo;
    repuestosLocal += rep;

    for (const it of o.items || []) {
      const tipo = String(it?.tipo || "repuesto");
      const descripcion = String(it?.descripcion || "").trim();
      if (!descripcion) continue;
      const cant = Number(it?.cantidad || 0) || 0;
      const monto =
        Number(it?.subtotal ?? cant * (Number(it?.precio_unitario) || 0)) || 0;
      const key = `${tipo.toLowerCase()}::${descripcion.toLowerCase()}`;
      const prev = itemsMap.get(key) || {
        tipo,
        descripcion,
        cantidad_total: 0,
        monto_total: 0,
      };
      itemsMap.set(key, {
        ...prev,
        cantidad_total: prev.cantidad_total + cant,
        monto_total: prev.monto_total + monto,
      });
    }
  }

  return {
    hasLocalData: true,
    totalOrdenesLocal: candidateIds.size,
    totalFacturadoLocal,
    totalAbonadoLocal,
    saldoFiadoLocal,
    ordenesFiadoCount,
    ordenesContadoCount,
    manoObraLocal,
    repuestosLocal,
    porEstadoLocal,
    topItemsLocal: [...itemsMap.values()].sort(
      (a, b) => b.monto_total - a.monto_total,
    ),
  };
}

function dedupeTopItems(items) {
  const map = new Map();
  for (const it of items || []) {
    const tipo = String(it?.tipo || "repuesto");
    const descripcion = String(it?.descripcion || "").trim();
    if (!descripcion) continue;
    const key = `${tipo.toLowerCase()}::${descripcion.toLowerCase()}`;
    const cant = Number(it?.cantidad_total ?? 0) || 0;
    const monto = Number(it?.monto_total ?? 0) || 0;

    if (!map.has(key)) {
      map.set(key, {
        tipo,
        descripcion,
        cantidad_total: cant,
        monto_total: monto,
      });
    } else {
      const prev = map.get(key);
      map.set(key, {
        ...prev,
        cantidad_total: Math.max(prev.cantidad_total, cant),
        monto_total: Math.max(prev.monto_total, monto),
      });
    }
  }
  return [...map.values()].sort((a, b) => b.monto_total - a.monto_total);
}

function mergeEstadoMaps(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = Math.max(Number(out[k] || 0), Number(v || 0));
  }
  return out;
}

function mergeReportPayloads(base, incoming) {
  if (!base) return incoming;
  if (!incoming) return base;

  const ordA = base?.resumen?.ordenes || {};
  const ordB = incoming?.resumen?.ordenes || {};
  const citA = base?.resumen?.citas || {};
  const citB = incoming?.resumen?.citas || {};

  return {
    ...base,
    ...incoming,
    role: incoming?.role || base?.role,
    resumen: {
      ...(base?.resumen || {}),
      ...(incoming?.resumen || {}),
      ordenes: {
        ...ordA,
        ...ordB,
        total_ordenes: Math.max(
          Number(ordA.total_ordenes || 0),
          Number(ordB.total_ordenes || 0),
        ),
        total_monto: Math.max(
          Number(ordA.total_monto || 0),
          Number(ordB.total_monto || 0),
        ),
        total_abonado: Math.max(
          Number(ordA.total_abonado ?? ordA.cobrado ?? 0),
          Number(ordB.total_abonado ?? ordB.cobrado ?? 0),
        ),
        mano_obra: Math.max(
          Number(ordA.mano_obra || 0),
          Number(ordB.mano_obra || 0),
        ),
        repuestos: Math.max(
          Number(ordA.repuestos || 0),
          Number(ordB.repuestos || 0),
        ),
        por_estado: mergeEstadoMaps(ordA.por_estado, ordB.por_estado),
      },
      citas: {
        ...citA,
        ...citB,
        total_citas: Math.max(
          Number(citA.total_citas || 0),
          Number(citB.total_citas || 0),
        ),
        completadas: Math.max(
          Number(citA.completadas || 0),
          Number(citB.completadas || 0),
        ),
        canceladas: Math.max(
          Number(citA.canceladas || 0),
          Number(citB.canceladas || 0),
        ),
      },
      top_items: dedupeTopItems([
        ...(base?.resumen?.top_items || []),
        ...(incoming?.resumen?.top_items || []),
      ]),
    },
  };
}

function readStore(scope) {
  const key = `${REPORTES_STORE_PREFIX}${scope}`;
  const store = safeReadJson(localStorage, key, { ranges: {} });
  const ranges =
    store?.ranges && typeof store.ranges === "object" ? store.ranges : {};
  return { key, ranges };
}

function getFreshEntries(ranges) {
  const now = Date.now();
  return Object.values(ranges).filter(
    (entry) =>
      entry &&
      entry.payload &&
      entry.desde &&
      entry.hasta &&
      now - Number(entry.savedAt || 0) <= TTL_MS,
  );
}

function subtractRangeFromIntervals(targetStart, targetEnd, intervals) {
  let remaining = [{ start: targetStart, end: targetEnd }];

  for (const iv of intervals) {
    const next = [];
    for (const seg of remaining) {
      if (iv.end < seg.start || iv.start > seg.end) {
        next.push(seg);
        continue;
      }
      if (iv.start > seg.start) {
        next.push({ start: seg.start, end: iv.start - DAY_MS });
      }
      if (iv.end < seg.end) {
        next.push({ start: iv.end + DAY_MS, end: seg.end });
      }
    }
    remaining = next;
    if (remaining.length === 0) break;
  }

  return remaining;
}

function resolveCachedAndGaps(scope, desde, hasta) {
  const { ranges } = readStore(scope);
  const fresh = getFreshEntries(ranges);

  const targetStart = parseIsoDayUtc(desde);
  const targetEnd = parseIsoDayUtc(hasta);
  if (targetStart === null || targetEnd === null) {
    return { mergedPayload: null, gaps: [{ desde, hasta }] };
  }

  const overlapping = fresh
    .map((e) => ({
      start: parseIsoDayUtc(e.desde),
      end: parseIsoDayUtc(e.hasta),
      payload: e.payload,
    }))
    .filter(
      (iv) =>
        iv.start !== null &&
        iv.end !== null &&
        iv.end >= targetStart &&
        iv.start <= targetEnd,
    );

  let mergedPayload = null;
  for (const iv of overlapping) {
    mergedPayload = mergeReportPayloads(mergedPayload, iv.payload);
  }

  const gapIntervals = subtractRangeFromIntervals(
    targetStart,
    targetEnd,
    overlapping,
  );

  return {
    mergedPayload,
    gaps: gapIntervals.map((g) => ({
      desde: formatDayUtc(g.start),
      hasta: formatDayUtc(g.end),
    })),
  };
}

function upsertCachedRange(scope, desde, hasta, payload) {
  const { key, ranges } = readStore(scope);
  const rangeKey = `${desde}__${hasta}`;
  const prev = ranges[rangeKey]?.payload || null;
  const merged = mergeReportPayloads(prev, payload);

  ranges[rangeKey] = {
    desde,
    hasta,
    savedAt: Date.now(),
    payload: merged,
  };

  safeWriteJson(localStorage, key, { ranges });
  safeWriteJson(sessionStorage, `taller_reportes_v3_${scope}_${rangeKey}`, {
    savedAt: Date.now(),
    payload: merged,
  });

  return merged;
}

function downloadReportCsv(topItems, desde, hasta, financiero) {
  const rows = [
    ["tipo", "descripcion", "cantidad_total", "monto_total"],
    ...(topItems || []).map((it) => [
      it.tipo || "",
      String(it.descripcion || "").replaceAll('"', '""'),
      it.cantidad_total ?? 0,
      it.monto_total ?? 0,
    ]),
    [],
    ["resumen_financiero", "valor_crc"],
    ["facturado_total", financiero.totalFacturado],
    ["abonado_cobrado_total", financiero.totalCobrado],
    ["saldo_fiados_por_cobrar", financiero.saldoFiado],
    ["recaudo_pct", financiero.recaudoPct.toFixed(2)],
  ];
  const csv = rows
    .map((r) => r.map((v) => `"${String(v)}"`).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `reporte-tallernexus-${desde}_${hasta}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export default function ReportesPanel({ user, onNavigateFiados, onNavigate }) {
  const initialBounds = useMemo(() => getCurrentMonthBounds(new Date()), []);
  const [desde, setDesde] = useState(initialBounds.desde);
  const [hasta, setHasta] = useState(initialBounds.hasta);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const abortRef = useRef(null);
  const firstMountRef = useRef(true);

  const scope = getUserScope(user);

  const handleGoToFiados = useCallback(() => {
    try {
      sessionStorage.setItem("tallernexus_ordenes_tab", "fiados");
    } catch {}

    if (typeof onNavigateFiados === "function") {
      onNavigateFiados();
      return;
    }

    if (typeof onNavigate === "function") {
      onNavigate("ordenes", { tab: "fiados" });
      return;
    }

    window.dispatchEvent(
      new CustomEvent("tallernexus:navigate", {
        detail: { section: "ordenes", tab: "fiados" },
      }),
    );

    const navButtons = Array.from(
      document.querySelectorAll("nav button, aside button, a"),
    );
    const ordenesBtn = navButtons.find((el) =>
      String(el.textContent || "")
        .trim()
        .toLowerCase()
        .startsWith("órdenes"),
    );
    if (ordenesBtn && typeof ordenesBtn.click === "function") {
      ordenesBtn.click();
    }
  }, [onNavigate, onNavigateFiados]);

  useEffect(() => {
    if (!guideOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") setGuideOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [guideOpen]);

  const fetchRange = useCallback(async (segDesde, segHasta, signal) => {
    const { desdeIso, hastaIso } = dayBoundsMs(segDesde, segHasta);
    const params = new URLSearchParams({
      desde: segDesde,
      hasta: segHasta,
      desde_iso: desdeIso,
      hasta_iso: hastaIso,
    });
    const res = await fetch(`/api/reportes?${params.toString()}`, {
      credentials: "include",
      signal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || "No se pudo cargar el reporte");
    }
    return json;
  }, []);

  const loadReport = useCallback(
    async ({ force = false } = {}) => {
      if (!desde || !hasta || desde > hasta) {
        setError(
          "El rango de fechas no es válido (Desde debe ser menor o igual a Hasta).",
        );
        return;
      }

      setError("");

      const { mergedPayload, gaps } = resolveCachedAndGaps(scope, desde, hasta);
      if (mergedPayload) {
        setData(mergedPayload);
      }

      if (!force && gaps.length === 0 && mergedPayload) {
        setLoading(false);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(!mergedPayload);
      try {
        const segmentsToFetch = force ? [{ desde, hasta }] : gaps;
        let combined = mergedPayload;

        for (const seg of segmentsToFetch) {
          const json = await fetchRange(seg.desde, seg.hasta, controller.signal);
          upsertCachedRange(scope, seg.desde, seg.hasta, json);
          combined = mergeReportPayloads(combined, json);
        }

        if (combined) {
          upsertCachedRange(scope, desde, hasta, combined);
          setData(combined);
        }
      } catch (err) {
        if (err?.name !== "AbortError") {
          setError(err?.message || "Error de red al cargar el reporte");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [scope, desde, hasta, fetchRange],
  );

  useEffect(() => {
    if (firstMountRef.current) {
      firstMountRef.current = false;
      loadReport({ force: false });
      return () => abortRef.current?.abort();
    }

    if (!desde || !hasta || desde > hasta) return;
    const timer = setTimeout(() => {
      loadReport({ force: false });
    }, 180);
    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [desde, hasta, loadReport]);

  const ordenes = data?.resumen?.ordenes || {};
  const citas = data?.resumen?.citas || {};
  const localOverlay = useMemo(
    () => computeLocalOverlay(user, desde, hasta),
    [user, desde, hasta],
  );

  const topItems = useMemo(() => {
    const srvItems = dedupeTopItems(data?.resumen?.top_items);
    return srvItems.length > 0 ? srvItems : localOverlay.topItemsLocal;
  }, [data?.resumen?.top_items, localOverlay.topItemsLocal]);

  const porEstado = useMemo(() => {
    const srv = ordenes.por_estado || {};
    return Object.keys(srv).length > 0 ? srv : localOverlay.porEstadoLocal;
  }, [ordenes.por_estado, localOverlay.porEstadoLocal]);

  const financiero = useMemo(() => {
    const srvTotalOrdenes = Number(ordenes.total_ordenes || 0);
    const srvFacturado = Number(ordenes.total_monto || 0);
    const srvCobrado = Number(ordenes.total_abonado ?? ordenes.cobrado ?? 0);
    const srvSaldoFiados =
      ordenes.saldo_pendiente_fiados !== undefined &&
      ordenes.saldo_pendiente_fiados !== null
        ? Number(ordenes.saldo_pendiente_fiados) || 0
        : null;

    const totalFacturado = localOverlay.hasLocalData
      ? Math.max(srvFacturado, localOverlay.totalFacturadoLocal)
      : srvFacturado;

    const totalCobrado = localOverlay.hasLocalData
      ? Math.min(totalFacturado, localOverlay.totalAbonadoLocal)
      : srvCobrado;

    const saldoFiado = localOverlay.hasLocalData
      ? localOverlay.saldoFiadoLocal
      : srvSaldoFiados !== null
        ? srvSaldoFiados
        : Math.max(0, Number((totalFacturado - totalCobrado).toFixed(2)));

    const totalOrdenes =
      localOverlay.hasLocalData && localOverlay.totalOrdenesLocal > 0
        ? Math.max(srvTotalOrdenes, localOverlay.totalOrdenesLocal)
        : srvTotalOrdenes;

    const ticketPromedio = totalOrdenes > 0 ? totalFacturado / totalOrdenes : 0;
    const recaudoPct =
      totalFacturado > 0
        ? Math.min(100, (totalCobrado / totalFacturado) * 100)
        : 0;

    return {
      totalOrdenes,
      totalFacturado,
      totalCobrado,
      saldoFiado,
      ticketPromedio,
      recaudoPct,
      manoObra:
        Number(ordenes.mano_obra || 0) > 0
          ? Number(ordenes.mano_obra)
          : localOverlay.manoObraLocal,
      repuestos:
        Number(ordenes.repuestos || 0) > 0
          ? Number(ordenes.repuestos)
          : localOverlay.repuestosLocal,
      ordenesFiado: Number(
        ordenes.ordenes_fiado ?? localOverlay.ordenesFiadoCount ?? 0,
      ),
      ordenesContado: Number(
        ordenes.ordenes_contado ?? localOverlay.ordenesContadoCount ?? 0,
      ),
    };
  }, [ordenes, localOverlay]);

  const totalCitas = Number(citas.total_citas || 0);
  const conversionPct =
    totalCitas > 0
      ? Math.min(100, (financiero.totalOrdenes / totalCitas) * 100)
      : 0;

  return (
    <section className="rep-wrap">
      <div className="rep-header">
        <div>
          <h1 className="ui-title">Reportes</h1>
          <p className="ui-subtitle">
            {data?.role === "admin"
              ? `Período ${desde} a ${hasta} · Resumen global (incluye abonos y cartera fiada).`
              : `Período ${desde} a ${hasta} · Resumen de tus órdenes, abonos y citas.`}
          </p>
        </div>

        <div
          className="rep-filters"
          style={{ display: "grid", gap: 8, justifyItems: "end" }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span
              className="ui-subtitle"
              style={{
                margin: 0,
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: "0.03em",
                textTransform: "uppercase",
              }}
            >
              Rango de fechas
            </span>
            <button
              type="button"
              aria-label="Explicación de las secciones de reportes"
              title="Qué significa cada parte de reportes"
              onClick={() => setGuideOpen(true)}
              style={{
                width: 22,
                height: 22,
                borderRadius: "50%",
                border: "1px solid rgba(15, 118, 110, 0.35)",
                background: "rgba(15, 118, 110, 0.1)",
                color: "#0f766e",
                fontSize: 12,
                fontWeight: 700,
                lineHeight: 1,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              ?
            </button>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
              justifyContent: "flex-end",
            }}
          >
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 13,
              }}
            >
              <span className="ui-subtitle" style={{ margin: 0 }}>
                Desde
              </span>
              <input
                className="ui-input"
                type="date"
                value={desde}
                max={hasta || undefined}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) setDesde(val);
                }}
              />
            </label>

            <span className="ui-subtitle" style={{ margin: 0 }}>
              —
            </span>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 13,
              }}
            >
              <span className="ui-subtitle" style={{ margin: 0 }}>
                Hasta
              </span>
              <input
                className="ui-input"
                type="date"
                value={hasta}
                min={desde || undefined}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) setHasta(val);
                }}
              />
            </label>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="ui-btn ui-btn-ghost"
              onClick={() => loadReport({ force: true })}
            >
              Actualizar
            </button>
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              disabled={topItems.length === 0 && financiero.totalFacturado <= 0}
              onClick={() =>
                downloadReportCsv(topItems, desde, hasta, financiero)
              }
            >
              Exportar CSV
            </button>
          </div>
        </div>
      </div>

      {guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rep-guide-title"
          onClick={() => setGuideOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 90,
            background: "rgba(15, 23, 42, 0.55)",
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(620px, 100%)",
              maxHeight: "82dvh",
              overflowY: "auto",
              background: "#ffffff",
              color: "#0f172a",
              borderRadius: 16,
              padding: 20,
              boxShadow: "0 24px 60px rgba(15, 23, 42, 0.35)",
              display: "grid",
              gap: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                borderBottom: "1px solid rgba(15, 23, 42, 0.1)",
                paddingBottom: 10,
              }}
            >
              <h2 id="rep-guide-title" style={{ margin: 0, fontSize: 18 }}>
                Guía de campos de Reportes
              </h2>
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                onClick={() => setGuideOpen(false)}
                aria-label="Cerrar guía"
              >
                ✕
              </button>
            </div>

            <div style={{ display: "grid", gap: 10 }}>
              {REPORT_SECTIONS_GUIDE.map((item) => (
                <div
                  key={item.title}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(15, 118, 110, 0.05)",
                    border: "1px solid rgba(15, 118, 110, 0.14)",
                  }}
                >
                  <strong style={{ display: "block", fontSize: 13.5 }}>
                    {item.title}
                  </strong>
                  <p
                    style={{
                      margin: "4px 0 0",
                      fontSize: 13,
                      lineHeight: 1.45,
                      color: "#334155",
                    }}
                  >
                    {item.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {error && <div className="rep-error">{error}</div>}

      {loading && !data ? (
        <p className="ui-subtitle">Cargando reporte...</p>
      ) : (
        <>
          <div className="rep-kpis">
            <div className="rep-card">
              <div className="rep-kpi-label">Facturado en período</div>
              <div className="rep-kpi-value">
                ₡{money(financiero.totalFacturado)}
              </div>
            </div>
            <div className="rep-card">
              <div className="rep-kpi-label">Abonado / cobrado acumulado</div>
              <div className="rep-kpi-value">
                ₡{money(financiero.totalCobrado)}
              </div>
              <div className="ui-subtitle" style={{ marginTop: 4 }}>
                Recaudo: {financiero.recaudoPct.toFixed(1)}%
              </div>
            </div>
            <div className="rep-card">
              <div className="rep-kpi-label">Saldo fiados (por cobrar)</div>
              <div className="rep-kpi-value">
                ₡{money(financiero.saldoFiado)}
              </div>
              <button
                type="button"
                onClick={handleGoToFiados}
                style={{
                  marginTop: 6,
                  padding: 0,
                  border: "none",
                  background: "transparent",
                  color: "#0f766e",
                  fontSize: 12.5,
                  fontWeight: 600,
                  textDecoration: "underline",
                  cursor: "pointer",
                }}
              >
                Ver deudores →
              </button>
            </div>
            <div className="rep-card">
              <div className="rep-kpi-label">Ticket promedio</div>
              <div className="rep-kpi-value">
                ₡{money(financiero.ticketPromedio)}
              </div>
            </div>
            <div className="rep-card">
              <div className="rep-kpi-label">Conversión citas → órdenes</div>
              <div className="rep-kpi-value">
                {conversionPct.toFixed(0)}% ({financiero.totalOrdenes}/
                {totalCitas})
              </div>
            </div>
          </div>

          <div className="rep-grid-2">
            <div className="rep-card">
              <h2 style={{ marginTop: 0, fontSize: 16 }}>
                Mano de obra, repuestos y cartera
              </h2>
              <table className="rep-table">
                <tbody>
                  <tr>
                    <td>Mano de obra</td>
                    <td className="rep-num">₡{money(financiero.manoObra)}</td>
                  </tr>
                  <tr>
                    <td>Repuestos</td>
                    <td className="rep-num">₡{money(financiero.repuestos)}</td>
                  </tr>
                  <tr>
                    <td>Órdenes contado / fiado</td>
                    <td className="rep-num">
                      {financiero.ordenesContado} / {financiero.ordenesFiado}
                    </td>
                  </tr>
                  <tr>
                    <td>Citas completadas / canceladas</td>
                    <td className="rep-num">
                      {citas.completadas || 0} / {citas.canceladas || 0}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="rep-card">
              <h2 style={{ marginTop: 0, fontSize: 16 }}>Órdenes por estado</h2>
              <table className="rep-table">
                <tbody>
                  {Object.entries(porEstado).length === 0 ? (
                    <tr>
                      <td>Sin órdenes en el rango.</td>
                    </tr>
                  ) : (
                    Object.entries(porEstado).map(([estado, cnt]) => (
                      <tr key={estado}>
                        <td>{estado}</td>
                        <td className="rep-num">{cnt}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rep-card">
            <h2 style={{ marginTop: 0, fontSize: 16 }}>
              Top servicios y repuestos
            </h2>
            <table className="rep-table">
              <thead>
                <tr>
                  <th>Tipo</th>
                  <th>Descripción</th>
                  <th className="rep-num">Cant.</th>
                  <th className="rep-num">Monto</th>
                </tr>
              </thead>
              <tbody>
                {topItems.length === 0 ? (
                  <tr>
                    <td colSpan={4}>Sin movimientos en el período.</td>
                  </tr>
                ) : (
                  topItems.map((it, i) => (
                    <tr key={`${it.tipo}-${it.descripcion}-${i}`}>
                      <td>
                        {it.tipo === "mano_obra" ? "Mano de obra" : "Repuesto"}
                      </td>
                      <td>{it.descripcion}</td>
                      <td className="rep-num">{it.cantidad_total}</td>
                      <td className="rep-num">₡{money(it.monto_total)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}