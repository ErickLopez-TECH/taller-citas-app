import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/ordenes.css";
import {
  clearCitasCache,
  createOrden,
  fetchCitasParaOrden,
  fetchOrdenes,
  registrarAbonoOrden,
  updateOrden,
  upsertOrdenInCache,
} from "../services/ordenesApi";
import { writeTallerCache } from "../services/tallerCacheSnapshot";

const ESTADOS_ORDEN = [
  { value: "abierta", label: "Abierta" },
  { value: "esperando_repuestos", label: "Esperando repuestos" },
  { value: "entregada", label: "Entregada" },
];
const PAGOS = ["pendiente", "parcial", "fiado", "pagada"];
const CONDICIONES = ["contado", "fiado"];

const ORDENES_LIMIT = 10;
const FIADOS_PAGE_SIZE = 5;
const ORDENES_LOCAL_KEY = "tallernexus_ordenes_incremental_v1";
const FIADOS_LEDGER_KEY = "tallernexus_fiados_ledger_v1";

// 2 horas en localStorage para evitar re-fetch automático
const LOCAL_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

// Deduplica promesas de fetchOrdenes en vuelo por clave
const inFlightOrdenesFetch = new Map();

const money = (n) =>
  Number(n || 0).toLocaleString("es-CR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function getEstadoLabel(estado) {
  return (
    ESTADOS_ORDEN.find((s) => s.value === estado)?.label || estado || "—"
  );
}

function getUserScope(user) {
  return (
    String(user?.id || user?.email || "anon")
      .trim()
      .toLowerCase() || "anon"
  );
}

function getScopedKey(baseKey, user) {
  return `${baseKey}__${getUserScope(user)}`;
}

function extractUserRole(user) {
  return (
    user?.role ||
    user?.app_metadata?.role ||
    user?.user_metadata?.role ||
    ""
  );
}

function safeReadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Evitar fallos por cuota de almacenamiento local
  }
}

function readOrdenesLocalMeta(user) {
  const payload = safeReadJson(getScopedKey(ORDENES_LOCAL_KEY, user), null);
  if (Array.isArray(payload)) {
    return { items: payload, updatedAt: 0, expired: true };
  }
  if (payload && typeof payload === "object" && Array.isArray(payload.items)) {
    const updatedAt = Number(payload.updatedAt) || 0;
    const expired = !updatedAt || Date.now() - updatedAt > LOCAL_CACHE_TTL_MS;
    return { items: payload.items, updatedAt, expired };
  }
  return { items: [], updatedAt: 0, expired: true };
}

function readOrdenesLocal(user) {
  return readOrdenesLocalMeta(user).items;
}

function writeOrdenesLocal(list, user, updatedAt = Date.now()) {
  safeWriteJson(getScopedKey(ORDENES_LOCAL_KEY, user), {
    items: Array.isArray(list) ? list : [],
    updatedAt,
  });
}

function readFiadosLedger(user) {
  const map = safeReadJson(getScopedKey(FIADOS_LEDGER_KEY, user), {});
  return map && typeof map === "object" ? map : {};
}

function writeFiadosLedger(map, user) {
  safeWriteJson(
    getScopedKey(FIADOS_LEDGER_KEY, user),
    map && typeof map === "object" ? map : {},
  );
}

function appendOnlyNewOrdenes(existingList, incomingList) {
  const base = Array.isArray(existingList) ? existingList : [];
  const seen = new Set(base.map((o) => o?.id).filter((id) => id != null));
  const nuevas = (incomingList || []).filter(
    (o) => o?.id != null && !seen.has(o.id),
  );
  if (nuevas.length === 0) return base;
  return [...nuevas, ...base];
}

function mergeOrdenesById(existingList, incomingList) {
  const map = new Map();
  for (const o of existingList || []) {
    if (o?.id != null) map.set(o.id, o);
  }
  for (const o of incomingList || []) {
    if (o?.id != null) {
      map.set(o.id, { ...(map.get(o.id) || {}), ...o });
    }
  }
  return Array.from(map.values());
}

function normalizeBackendPagos(orden) {
  const rawPagos = Array.isArray(orden?.pagos)
    ? orden.pagos
    : Array.isArray(orden?.orden_pagos)
      ? orden.orden_pagos
      : [];
  return rawPagos.map((p, idx) => ({
    id: p.id || `srv-${orden?.id}-${idx}`,
    fecha: p.created_at || p.fecha || new Date().toISOString(),
    monto: Number(p.monto) || 0,
    metodo: p.metodo || "efectivo",
    nota: p.nota || "Abono registrado",
  }));
}

function getOrdenBalance(orden, ledger) {
  const total = Math.max(0, Number(orden?.total) || 0);
  const entry = ledger?.[orden?.id];
  const estadoPago = String(orden?.estado_pago || "").toLowerCase();

  const backendPagos = normalizeBackendPagos(orden);
  const localHistorial = Array.isArray(entry?.historial) ? entry.historial : [];
  const historial = backendPagos.length > 0 ? backendPagos : localHistorial;

  const backendAbonado =
    orden?.monto_abonado !== undefined && orden?.monto_abonado !== null
      ? Number(orden.monto_abonado) || 0
      : null;

  if (
    estadoPago === "pagada" &&
    (backendAbonado === null || backendAbonado >= total) &&
    (!entry || Number(entry.saldo) <= 0)
  ) {
    return {
      total,
      abonado: total,
      saldo: 0,
      esFiado: false,
      condicion: entry?.condicion_venta || orden?.condicion_venta || "contado",
      historial,
    };
  }

  const abonadoBase =
    backendAbonado !== null
      ? backendAbonado
      : entry && typeof entry.abonado === "number"
        ? entry.abonado
        : 0;

  const abonado = Math.min(total, Math.max(0, abonadoBase));
  const saldo = Math.max(0, Number((total - abonado).toFixed(2)));
  const condicion =
    orden?.condicion_venta ||
    entry?.condicion_venta ||
    (estadoPago === "fiado" || estadoPago === "parcial" ? "fiado" : "contado");

  const esFiado =
    saldo > 0 &&
    (condicion === "fiado" ||
      estadoPago === "fiado" ||
      estadoPago === "parcial" ||
      estadoPago === "pendiente");

  return { total, abonado, saldo, esFiado, condicion, historial };
}

function buildWhatsAppUrl(orden, balance) {
  const phoneDigits = String(orden.cliente_telefono || "").replace(/\D/g, "");
  const itemsText = (orden.items || [])
    .map(
      (it) =>
        `• [${it.tipo === "mano_obra" ? "Mano de obra" : "Repuesto"}] ${it.descripcion} x${it.cantidad} = ₡${money(it.subtotal ?? (Number(it.cantidad) || 1) * (Number(it.precio_unitario) || 0))}`,
    )
    .join("\n");

  const msg = [
    "*TallerNexus — Comprobante de Servicio*",
    `Folio: *${orden.folio}*`,
    `Cliente: ${orden.cliente_nombre}`,
    `Vehículo: ${orden.vehiculo}`,
    `Modalidad: ${balance?.esFiado ? "FIADO" : "CONTADO"}`,
    `Estado: ${getEstadoLabel(orden.estado)} | Pago: ${orden.estado_pago}`,
    itemsText ? `\n*Detalle:*\n${itemsText}` : "",
    `\n*Total de la orden: ₡${money(orden.total)}*`,
    balance
      ? `Abonado: ₡${money(balance.abonado)} | Por pagar: ₡${money(balance.saldo)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const base = phoneDigits ? `https://wa.me/${phoneDigits}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(msg)}`;
}

export default function OrdenesPanel({ user = null, onInvalidateCache }) {
  const userScope = getUserScope(user);
  const userRole = extractUserRole(user);

  const [activeTab, setActiveTab] = useState("ordenes");
  const [ordenes, setOrdenes] = useState(() => readOrdenesLocal(user));
  const [fiadosLedger, setFiadosLedger] = useState(() => readFiadosLedger(user));
  const [role, setRole] = useState(userRole === "admin" ? "admin" : "cliente");
  const [search, setSearch] = useState("");
  const [estadoFiltro, setEstadoFiltro] = useState("");
  const [loading, setLoading] = useState(false);
  const [savingCreate, setSavingCreate] = useState(false);
  const [patchingId, setPatchingId] = useState(null);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [selectedOrden, setSelectedOrden] = useState(null);

  const [fiadosLimit, setFiadosLimit] = useState(FIADOS_PAGE_SIZE);
  const [abonoDrafts, setAbonoDrafts] = useState({});

  const [citas, setCitas] = useState([]);
  const [loadingCitas, setLoadingCitas] = useState(false);
  const [citaFiltro, setCitaFiltro] = useState("");

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isAdmin = role === "admin" || userRole === "admin";

  const [form, setForm] = useState({
    cita_id: "",
    user_id: "",
    cliente_nombre: "",
    cliente_email: "",
    cliente_telefono: "",
    vehiculo: "",
    diagnostico: "",
    impuesto: "0",
    condicion_venta: "contado",
    estado_pago: "pendiente",
    abono_inicial: "0",
    metodo_pago: "efectivo",
  });

  const [items, setItems] = useState([
    {
      tipo: "mano_obra",
      descripcion: "Diagnóstico general",
      cantidad: 1,
      precio_unitario: 0,
    },
  ]);

  useEffect(() => {
    clearCitasCache();
    setCitas([]);
    setSelectedOrden(null);
    setShowCreate(false);
    setError("");
    setRole(userRole === "admin" ? "admin" : "cliente");
    setOrdenes(readOrdenesLocal(user));
    setFiadosLedger(readFiadosLedger(user));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userScope, userRole]);

  const totales = useMemo(() => {
    let manoObra = 0;
    let repuestos = 0;
    for (const it of items) {
      const sub =
        (Number(it.cantidad) || 0) * (Number(it.precio_unitario) || 0);
      if (it.tipo === "mano_obra") manoObra += sub;
      else repuestos += sub;
    }
    const impuesto = Number(form.impuesto) || 0;
    return {
      manoObra,
      repuestos,
      impuesto,
      total: manoObra + repuestos + impuesto,
    };
  }, [items, form.impuesto]);

  const syncLedger = useCallback(
    (updater) => {
      setFiadosLedger((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        writeFiadosLedger(next, user);
        return next;
      });
    },
    [user],
  );

  const hydrateLedgerFromServer = useCallback(
    (lista) => {
      if (!Array.isArray(lista) || lista.length === 0) return;
      syncLedger((prev) => {
        const next = { ...prev };
        for (const o of lista) {
          if (!o?.id) continue;
          const serverPagos = normalizeBackendPagos(o);
          if (serverPagos.length > 0) {
            const total = Number(o.total) || 0;
            const abonado = Number(o.monto_abonado) || 0;
            next[o.id] = {
              condicion_venta:
                o.condicion_venta || next[o.id]?.condicion_venta || "contado",
              total,
              abonado,
              saldo: Math.max(0, Number((total - abonado).toFixed(2))),
              historial: serverPagos,
            };
          }
        }
        return next;
      });
    },
    [syncLedger],
  );

  const loadOrdenes = useCallback(
    async (
      qVal = "",
      estVal = "",
      tabMode = "ordenes",
      { mode = "incremental", offset = 0, force = false } = {},
    ) => {
      const qClean = String(qVal || "").trim();
      const estClean = tabMode === "fiados" ? "" : String(estVal || "").trim();
      const localMeta = readOrdenesLocalMeta(user);
      const localActual = localMeta.items;

      if (
        !force &&
        mode === "incremental" &&
        !qClean &&
        !estClean &&
        localActual.length > 0 &&
        !localMeta.expired
      ) {
        if (mountedRef.current) {
          setOrdenes(localActual);
          setLoading(false);
        }
        return;
      }

      const limit =
        mode === "search"
          ? 20
          : mode === "more_fiados"
            ? FIADOS_PAGE_SIZE
            : estClean
              ? 20
              : ORDENES_LIMIT;

      const soloFiados = mode === "more_fiados" && tabMode === "fiados";
      const fetchKey = `${userScope}|${qClean}|${estClean}|${limit}|${offset}|${soloFiados}`;

      if (mountedRef.current) {
        setLoading(true);
        setError("");
      }

      try {
        let promise = inFlightOrdenesFetch.get(fetchKey);
        if (!promise) {
          promise = fetchOrdenes({
            q: qClean,
            estado: estClean,
            limit,
            offset,
            soloFiados,
            scope: userScope,
            force: Boolean(force),
          }).finally(() => {
            if (inFlightOrdenesFetch.get(fetchKey) === promise) {
              inFlightOrdenesFetch.delete(fetchKey);
            }
          });
          inFlightOrdenesFetch.set(fetchKey, promise);
        }

        const data = await promise;
        if (!mountedRef.current) return;

        const incoming = data?.ordenes || [];
        if (data?.role) {
          setRole(data.role);
        }
        hydrateLedgerFromServer(incoming);

        setOrdenes((prev) => {
          const base = prev.length > 0 ? prev : localActual;
          const next =
            mode === "search"
              ? mergeOrdenesById(base, incoming)
              : mode === "more_fiados"
                ? appendOnlyNewOrdenes(base, incoming)
                : estClean
                  ? mergeOrdenesById(base, incoming)
                  : appendOnlyNewOrdenes(base, incoming);
          writeOrdenesLocal(next, user);
          writeTallerCache("taller_cache_ordenes", next, user);
          return next;
        });

        if (mode === "search" && tabMode === "fiados" && qClean) {
          const qLower = qClean.toLowerCase();
          const matchedCount = incoming.filter((o) =>
            [o.folio, o.cliente_nombre, o.cliente_email, o.vehiculo]
              .filter(Boolean)
              .some((v) => String(v).toLowerCase().includes(qLower)),
          ).length;
          if (matchedCount > FIADOS_PAGE_SIZE) {
            setFiadosLimit((prevLimit) => Math.max(prevLimit, matchedCount));
          }
        }
      } catch (e) {
        if (!mountedRef.current) return;
        setError(e?.message || "Error al cargar órdenes");
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [user, userScope, hydrateLedgerFromServer],
  );

  const ordenesVistaPrincipal = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtradas = ordenes.filter((o) => {
      if (estadoFiltro && o.estado !== estadoFiltro) return false;
      if (!q) return true;
      return [o.folio, o.cliente_nombre, o.cliente_email, o.vehiculo]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
    return q || estadoFiltro ? filtradas : filtradas.slice(0, ORDENES_LIMIT);
  }, [ordenes, search, estadoFiltro]);

  const fiadosPendientes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ordenes
      .map((o) => ({ orden: o, balance: getOrdenBalance(o, fiadosLedger) }))
      .filter(({ orden, balance }) => {
        if (!balance.esFiado || balance.saldo <= 0) return false;
        if (!q) return true;
        return [
          orden.folio,
          orden.cliente_nombre,
          orden.cliente_email,
          orden.vehiculo,
        ]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      });
  }, [ordenes, fiadosLedger, search]);

  const fiadosVisibles = useMemo(
    () => fiadosPendientes.slice(0, fiadosLimit),
    [fiadosPendientes, fiadosLimit],
  );

  async function openCreateForm() {
    const next = !showCreate;
    setShowCreate(next);
    if (next) {
      setLoadingCitas(true);
      try {
        const list = await fetchCitasParaOrden({ force: false, sinOrden: true });
        if (mountedRef.current) setCitas(list);
      } catch (e) {
        if (mountedRef.current) setError(e.message);
      } finally {
        if (mountedRef.current) setLoadingCitas(false);
      }
    }
  }

  function seleccionarCita(cita) {
    setForm((prev) => ({
      ...prev,
      cita_id: cita.id,
      user_id: cita.user_id || "",
      cliente_nombre: cita.cliente_nombre || cita.nombre || "",
      cliente_email: cita.cliente_email || cita.email || "",
      cliente_telefono: cita.telefono || cita.cliente_telefono || "",
      vehiculo: cita.vehiculo || "",
      diagnostico: cita.notas || cita.motivo || "",
    }));
  }

  const citasConOrden = useMemo(() => {
    const ids = new Set();
    const firmas = new Set();

    for (const o of ordenes || []) {
      if (o?.cita_id != null && String(o.cita_id).trim() !== "") {
        ids.add(String(o.cita_id));
      }
      const email = String(o?.cliente_email || "").trim().toLowerCase();
      const vehiculo = String(o?.vehiculo || "").trim().toLowerCase();
      if (email && vehiculo) {
        firmas.add(`${email}::${vehiculo}`);
      }
    }

    return { ids, firmas };
  }, [ordenes]);

  const citasFiltradas = useMemo(() => {
    const q = citaFiltro.trim().toLowerCase();
    return (citas || []).filter((c) => {
      if (c?.estado === "completada" || c?.orden_id || c?.tiene_orden) {
        return false;
      }
      if (c?.id != null && citasConOrden.ids.has(String(c.id))) {
        return false;
      }
      const email = String(c?.cliente_email || c?.email || "")
        .trim()
        .toLowerCase();
      const vehiculo = String(c?.vehiculo || "").trim().toLowerCase();
      if (email && vehiculo && citasConOrden.firmas.has(`${email}::${vehiculo}`)) {
        return false;
      }
      if (!q) return true;
      return [
        c.cliente_nombre,
        c.nombre,
        c.email,
        c.cliente_email,
        c.vehiculo,
        c.fecha_hora,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [citas, citasConOrden, citaFiltro]);

  useEffect(() => {
    loadOrdenes(search, estadoFiltro, activeTab, {
      mode: estadoFiltro ? "filter" : "incremental",
      force: false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estadoFiltro, activeTab, userScope, loadOrdenes]);

  async function handleAbrirPdf(orden) {
    const { abrirComprobanteParaPdf } = await import(
      "../services/imprimirComprobante"
    );
    const balance = getOrdenBalance(orden, fiadosLedger);
    abrirComprobanteParaPdf({ ...orden, ...balance });
  }

  function updateItem(idx, patch) {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
    );
  }

  function addItem() {
    setItems((prev) => [
      ...prev,
      { tipo: "repuesto", descripcion: "", cantidad: 1, precio_unitario: 0 },
    ]);
  }

  function removeItem(idx) {
    setItems((prev) =>
      prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev,
    );
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (savingCreate) return;
    setError("");

    const cleanItems = items
      .filter((it) => it.descripcion.trim())
      .map((it) => ({
        tipo: it.tipo,
        descripcion: it.descripcion.trim(),
        cantidad: Math.max(0.01, Number(it.cantidad) || 1),
        precio_unitario: Math.max(0, Number(it.precio_unitario) || 0),
      }));

    const esFiado =
      form.condicion_venta === "fiado" || form.estado_pago === "fiado";
    const rawAbonoInicial = Number(form.abono_inicial) || 0;

    if (esFiado && rawAbonoInicial > totales.total) {
      setError(
        `El abono inicial (₡${money(rawAbonoInicial)}) no puede superar el total de la orden (₡${money(totales.total)}).`,
      );
      return;
    }

    setSavingCreate(true);

    const abonoInicial = esFiado
      ? Math.min(totales.total, Math.max(0, rawAbonoInicial))
      : form.estado_pago === "pagada"
        ? totales.total
        : 0;

    const estadoPagoFinal = esFiado
      ? abonoInicial >= totales.total && totales.total > 0
        ? "pagada"
        : abonoInicial > 0
          ? "parcial"
          : "fiado"
      : form.estado_pago;

    try {
      const created = await createOrden(
        {
          ...form,
          cita_id: form.cita_id || null,
          user_id: form.user_id || null,
          subtotal_mano_obra: totales.manoObra,
          subtotal_repuestos: totales.repuestos,
          impuesto: totales.impuesto,
          condicion_venta: esFiado ? "fiado" : "contado",
          estado_pago: estadoPagoFinal,
          monto_abonado: abonoInicial,
          metodo_pago: form.metodo_pago || "efectivo",
          items: cleanItems,
        },
        { scope: userScope },
      );

      const totalOrden = Number(created.total ?? totales.total) || 0;
      const saldoOrden = Math.max(
        0,
        Number((totalOrden - abonoInicial).toFixed(2)),
      );
      const pagosSrv = normalizeBackendPagos(created);
      const historialInicial =
        pagosSrv.length > 0
          ? pagosSrv
          : abonoInicial > 0
            ? [
                {
                  fecha: new Date().toISOString(),
                  monto: abonoInicial,
                  metodo: form.metodo_pago || "efectivo",
                  nota: esFiado
                    ? "Abono inicial al facturar (fiado)"
                    : "Pago inicial al facturar",
                },
              ]
            : [];

      const ordenCompleta = {
        ...created,
        total: totalOrden,
        condicion_venta: esFiado ? "fiado" : "contado",
        monto_abonado: abonoInicial,
        estado_pago: estadoPagoFinal,
        items: created.items || cleanItems,
        pagos: historialInicial,
      };

      syncLedger((prev) => ({
        ...prev,
        [ordenCompleta.id]: {
          condicion_venta: esFiado ? "fiado" : "contado",
          total: totalOrden,
          abonado: abonoInicial,
          saldo: saldoOrden,
          historial: historialInicial,
        },
      }));

      upsertOrdenInCache(ordenCompleta, { scope: userScope });

      setOrdenes((prev) => {
        const next = appendOnlyNewOrdenes(prev, [ordenCompleta]);
        writeOrdenesLocal(next, user);
        writeTallerCache("taller_cache_ordenes", next, user);
        return next;
      });

      if (ordenCompleta.cita_id) {
        setCitas((prev) =>
          prev.filter((c) => String(c.id) !== String(ordenCompleta.cita_id)),
        );
      }

      setShowCreate(false);
      onInvalidateCache?.();
      setSelectedOrden(ordenCompleta);

      if (esFiado && saldoOrden > 0) {
        setFiadosLimit(FIADOS_PAGE_SIZE);
        setActiveTab("fiados");
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setSavingCreate(false);
    }
  }

  async function handlePatch(ordenId, patch) {
    if (patchingId) return;
    setError("");
    setPatchingId(ordenId);
    try {
      const updated = await updateOrden(
        { id: ordenId, ...patch },
        { scope: userScope },
      );
      onInvalidateCache?.();

      const pagosRegistrados = Array.isArray(updated?.pagos_registrados)
        ? updated.pagos_registrados
        : [];

      if (pagosRegistrados.length > 0 || patch.estado_pago === "pagada") {
        syncLedger((prev) => {
          const current = prev[ordenId] || {};
          const total = Number(updated?.total ?? current.total ?? 0);
          const abonado =
            updated?.monto_abonado !== undefined
              ? Number(updated.monto_abonado) || 0
              : patch.estado_pago === "pagada"
                ? total
                : Number(current.abonado) || 0;
          const extras = pagosRegistrados.map((p, i) => ({
            id: p.id || `reg-${ordenId}-${i}`,
            fecha: p.created_at || new Date().toISOString(),
            monto: Number(p.monto) || 0,
            metodo: p.metodo || "efectivo",
            nota: p.nota || "Abono registrado",
          }));
          return {
            ...prev,
            [ordenId]: {
              ...current,
              total,
              abonado,
              saldo: Math.max(0, Number((total - abonado).toFixed(2))),
              historial: [...(current.historial || []), ...extras],
            },
          };
        });
      }

      setOrdenes((prev) => {
        const next = prev.map((o) => {
          if (o.id !== ordenId) return o;
          const mergedPagos = [
            ...(Array.isArray(o.pagos) ? o.pagos : []),
            ...pagosRegistrados,
          ];
          const merged = { ...o, ...updated, pagos: mergedPagos };
          upsertOrdenInCache(merged, { scope: userScope });
          return merged;
        });
        writeOrdenesLocal(next, user);
        writeTallerCache("taller_cache_ordenes", next, user);
        return next;
      });

      if (selectedOrden?.id === ordenId) {
        setSelectedOrden((prev) => ({
          ...prev,
          ...updated,
          pagos: [
            ...(Array.isArray(prev?.pagos) ? prev.pagos : []),
            ...pagosRegistrados,
          ],
        }));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setPatchingId(null);
    }
  }

  async function handleRegistrarAbono(orden) {
    const rawMonto = Number(abonoDrafts[orden.id] ?? 0);
    if (!Number.isFinite(rawMonto) || rawMonto <= 0) {
      setError("Ingresa un monto de abono mayor a ₡0.");
      return;
    }

    const balance = getOrdenBalance(orden, fiadosLedger);
    const saldoActual = Math.max(0, Number(balance.saldo) || 0);

    if (saldoActual <= 0) {
      setError("Esta orden ya está saldada al 100%.");
      return;
    }

    if (rawMonto > saldoActual) {
      setError(
        `El abono (₡${money(rawMonto)}) supera el saldo pendiente (₡${money(saldoActual)}).`,
      );
      return;
    }

    const montoAplicado = rawMonto;
    const nuevoAbonado = Number((balance.abonado + montoAplicado).toFixed(2));
    const nuevoSaldo = Math.max(
      0,
      Number((balance.total - nuevoAbonado).toFixed(2)),
    );
    const saldadoTotal = nuevoSaldo <= 0;
    const nuevoPago = saldadoTotal ? "pagada" : "parcial";

    if (patchingId) return;
    setError("");
    setPatchingId(orden.id);

    try {
      const updated = await registrarAbonoOrden({
        id: orden.id,
        estado_pago: nuevoPago,
        abono_monto: montoAplicado,
        metodo_pago: "efectivo",
        nota: saldadoTotal ? "Cancelación total (100%)" : "Abono a fiado",
        scope: userScope,
      });

      const nuevosPagos =
        Array.isArray(updated?.pagos_registrados) &&
        updated.pagos_registrados.length > 0
          ? updated.pagos_registrados
          : [
              {
                fecha: new Date().toISOString(),
                monto: montoAplicado,
                metodo: "efectivo",
                nota: saldadoTotal ? "Cancelación total (100%)" : "Abono a fiado",
              },
            ];

      syncLedger((prev) => ({
        ...prev,
        [orden.id]: {
          condicion_venta: "fiado",
          total: balance.total,
          abonado:
            Number(updated?.monto_abonado ?? nuevoAbonado) || nuevoAbonado,
          saldo: saldadoTotal ? 0 : nuevoSaldo,
          historial: [...balance.historial, ...nuevosPagos],
        },
      }));

      setAbonoDrafts((prev) => ({ ...prev, [orden.id]: "" }));
      onInvalidateCache?.();

      setOrdenes((prev) => {
        const next = prev.map((o) => {
          if (o.id !== orden.id) return o;
          const merged = {
            ...o,
            ...updated,
            estado_pago: updated?.estado_pago || nuevoPago,
            monto_abonado: updated?.monto_abonado ?? nuevoAbonado,
            pagos: [...(Array.isArray(o.pagos) ? o.pagos : []), ...nuevosPagos],
          };
          upsertOrdenInCache(merged, { scope: userScope });
          return merged;
        });
        writeOrdenesLocal(next, user);
        writeTallerCache("taller_cache_ordenes", next, user);
        return next;
      });

      if (selectedOrden?.id === orden.id) {
        setSelectedOrden((prev) => ({
          ...prev,
          ...updated,
          estado_pago: updated?.estado_pago || nuevoPago,
          monto_abonado: updated?.monto_abonado ?? nuevoAbonado,
          pagos: [
            ...(Array.isArray(prev?.pagos) ? prev.pagos : []),
            ...nuevosPagos,
          ],
        }));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setPatchingId(null);
    }
  }

  async function handleVerMasFiados() {
    if (fiadosPendientes.length > fiadosLimit) {
      setFiadosLimit((n) => n + FIADOS_PAGE_SIZE);
      return;
    }
    await loadOrdenes(search, "", "fiados", {
      mode: "more_fiados",
      offset: ordenes.length,
      force: true,
    });
    setFiadosLimit((n) => n + FIADOS_PAGE_SIZE);
  }

  const selectedBalance = selectedOrden
    ? getOrdenBalance(selectedOrden, fiadosLedger)
    : null;

  return (
    <section className="ord-wrap">
      <div className="ord-header">
        <div>
          <h1 className="ui-title">Órdenes de servicio</h1>
          <p className="ui-subtitle">
            Comprobante vinculado a citas, control de fiados, PDF y WhatsApp.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            className="ui-btn ui-btn-primary"
            onClick={openCreateForm}
          >
            {showCreate ? "Cerrar formulario" : "Nueva orden desde cita"}
          </button>
        )}
      </div>

      <div
        className="ord-tabs"
        style={{ display: "flex", gap: 8, marginBottom: 12 }}
      >
        <button
          type="button"
          className={`ui-btn ${activeTab === "ordenes" ? "ui-btn-primary" : ""}`}
          onClick={() => setActiveTab("ordenes")}
        >
          Órdenes (máx. 10)
        </button>
        <button
          type="button"
          className={`ui-btn ${activeTab === "fiados" ? "ui-btn-primary" : ""}`}
          onClick={() => {
            setFiadosLimit(FIADOS_PAGE_SIZE);
            setActiveTab("fiados");
          }}
        >
          Fiados ({fiadosPendientes.length})
        </button>
      </div>

      <div className="ord-toolbar">
        <input
          className="ui-input"
          type="search"
          value={search}
          onChange={(e) => {
            const val = e.target.value;
            setSearch(val);
            if (!val.trim() && activeTab === "fiados") {
              setFiadosLimit(FIADOS_PAGE_SIZE);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              const hasQuery = Boolean(search.trim());
              loadOrdenes(search, estadoFiltro, activeTab, {
                mode: hasQuery ? "search" : "incremental",
                force: true,
              });
            }
          }}
          placeholder={
            activeTab === "fiados"
              ? "Buscar deudor (trae coincidencia y la suma a la lista)..."
              : "Buscar por folio, correo, cliente o vehículo..."
          }
        />
        {activeTab === "ordenes" && (
          <select
            className="ui-input"
            value={estadoFiltro}
            onChange={(e) => setEstadoFiltro(e.target.value)}
          >
            <option value="">Todos los estados</option>
            {ESTADOS_ORDEN.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="ui-btn"
          disabled={loading}
          onClick={() => {
            const hasQuery = Boolean(search.trim());
            loadOrdenes(search, estadoFiltro, activeTab, {
              mode: hasQuery ? "search" : "incremental",
              force: true,
            });
          }}
        >
          {loading ? "Buscando..." : "Buscar"}
        </button>
        <button
          type="button"
          className="ui-btn"
          disabled={loading}
          onClick={() =>
            loadOrdenes(search, estadoFiltro, activeTab, {
              mode: "more_fiados",
              offset: ordenes.length,
              force: true,
            })
          }
        >
          Traer nuevas
        </button>
      </div>

      {error && <div className="ord-error">{error}</div>}

      {showCreate && isAdmin && (
        <form className="ord-form-card" onSubmit={handleCreate}>
          <div className="ord-citas-box">
            <strong>
              1. Selecciona una cita solicitada (autocompleta correo y vehículo)
            </strong>
            <input
              className="ui-input"
              style={{ marginTop: 8 }}
              placeholder="Filtrar citas por nombre, correo o vehículo..."
              value={citaFiltro}
              onChange={(e) => setCitaFiltro(e.target.value)}
            />
            {loadingCitas ? (
              <p className="ui-subtitle">Cargando citas...</p>
            ) : (
              <div className="ord-citas-list">
                {citasFiltradas.map((cita) => (
                  <button
                    type="button"
                    key={cita.id}
                    className={`ord-cita-item ${form.cita_id === cita.id ? "is-selected" : ""}`}
                    onClick={() => seleccionarCita(cita)}
                  >
                    <div>
                      <strong>
                        {cita.cliente_nombre || cita.nombre || "Cliente"}
                      </strong>
                      <div className="ui-subtitle">
                        {cita.vehiculo || "Sin vehículo"} ·{" "}
                        {cita.fecha_hora
                          ? new Date(cita.fecha_hora).toLocaleString()
                          : ""}
                      </div>
                    </div>
                    <span className="ui-badge">
                      {cita.cliente_email || cita.email || "Cita"}
                    </span>
                  </button>
                ))}
                {citasFiltradas.length === 0 && (
                  <p className="ui-subtitle">
                    No hay citas pendientes sin orden para seleccionar.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="ord-grid-3">
            <input
              className="ui-input"
              required
              placeholder="Nombre del cliente"
              value={form.cliente_nombre}
              onChange={(e) =>
                setForm({ ...form, cliente_nombre: e.target.value })
              }
            />
            <input
              className="ui-input"
              placeholder="Correo del cliente"
              value={form.cliente_email}
              onChange={(e) =>
                setForm({ ...form, cliente_email: e.target.value })
              }
            />
            <input
              className="ui-input"
              placeholder="Teléfono WhatsApp (ej. 50688888888)"
              value={form.cliente_telefono}
              onChange={(e) =>
                setForm({ ...form, cliente_telefono: e.target.value })
              }
            />
          </div>

          <div className="ord-grid-3">
            <input
              className="ui-input"
              required
              placeholder="Vehículo (marca, modelo, placa)"
              value={form.vehiculo}
              onChange={(e) => setForm({ ...form, vehiculo: e.target.value })}
            />
            <select
              className="ui-input"
              value={form.condicion_venta}
              onChange={(e) => {
                const cond = e.target.value;
                setForm((prev) => ({
                  ...prev,
                  condicion_venta: cond,
                  estado_pago: cond === "fiado" ? "fiado" : prev.estado_pago,
                }));
              }}
            >
              {CONDICIONES.map((c) => (
                <option key={c} value={c}>
                  Modalidad: {c === "fiado" ? "Fiado (crédito)" : "Contado"}
                </option>
              ))}
            </select>
            <select
              className="ui-input"
              value={form.estado_pago}
              onChange={(e) =>
                setForm({ ...form, estado_pago: e.target.value })
              }
            >
              {PAGOS.map((p) => (
                <option key={p} value={p}>
                  Pago: {p}
                </option>
              ))}
            </select>
          </div>

          <div className="ord-grid-2">
            {form.condicion_venta === "fiado" && (
              <label className="ui-subtitle">
                Abono inicial del fiado (₡)
                <input
                  className="ui-input"
                  type="number"
                  min="0"
                  max={totales.total}
                  step="0.01"
                  value={form.abono_inicial}
                  onChange={(e) =>
                    setForm({ ...form, abono_inicial: e.target.value })
                  }
                />
              </label>
            )}
            <label className="ui-subtitle">
              Método de pago
              <select
                className="ui-input"
                value={form.metodo_pago}
                onChange={(e) =>
                  setForm({ ...form, metodo_pago: e.target.value })
                }
              >
                <option value="efectivo">Efectivo</option>
                <option value="sinpe">SINPE Móvil</option>
                <option value="tarjeta">Tarjeta</option>
                <option value="transferencia">Transferencia</option>
              </select>
            </label>
          </div>

          <textarea
            className="ui-input"
            rows={2}
            placeholder="Diagnóstico o trabajo realizado"
            value={form.diagnostico}
            onChange={(e) => setForm({ ...form, diagnostico: e.target.value })}
          />

          <div>
            <div className="ord-header">
              <strong>2. Detalle de trabajos y repuestos</strong>
              <button type="button" className="ui-btn" onClick={addItem}>
                + Agregar línea
              </button>
            </div>
            <div className="ord-table-wrap" style={{ marginTop: 8 }}>
              <table className="ord-items-table">
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>Descripción</th>
                    <th>Cant.</th>
                    <th>Precio unit.</th>
                    <th>Subtotal</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, idx) => (
                    <tr key={idx}>
                      <td>
                        <select
                          className="ui-input"
                          value={it.tipo}
                          onChange={(e) =>
                            updateItem(idx, { tipo: e.target.value })
                          }
                        >
                          <option value="mano_obra">Mano de obra</option>
                          <option value="repuesto">Repuesto</option>
                        </select>
                      </td>
                      <td>
                        <input
                          className="ui-input"
                          placeholder="Ej. Cambio de pastillas"
                          value={it.descripcion}
                          onChange={(e) =>
                            updateItem(idx, { descripcion: e.target.value })
                          }
                        />
                      </td>
                      <td>
                        <input
                          className="ui-input"
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={it.cantidad}
                          onChange={(e) =>
                            updateItem(idx, { cantidad: e.target.value })
                          }
                        />
                      </td>
                      <td>
                        <input
                          className="ui-input"
                          type="number"
                          min="0"
                          step="0.01"
                          value={it.precio_unitario}
                          onChange={(e) =>
                            updateItem(idx, { precio_unitario: e.target.value })
                          }
                        />
                      </td>
                      <td>
                        ₡
                        {money(
                          (Number(it.cantidad) || 0) *
                            (Number(it.precio_unitario) || 0),
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ui-btn"
                          onClick={() => removeItem(idx)}
                        >
                          Quitar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ord-grid-2">
            <label className="ui-subtitle">
              Impuesto (₡)
              <input
                className="ui-input"
                type="number"
                min="0"
                step="0.01"
                value={form.impuesto}
                onChange={(e) => setForm({ ...form, impuesto: e.target.value })}
              />
            </label>
            <div className="ord-totales">
              <div className="ord-totales-row">
                <span>Mano de obra:</span>
                <span>₡{money(totales.manoObra)}</span>
              </div>
              <div className="ord-totales-row">
                <span>Repuestos:</span>
                <span>₡{money(totales.repuestos)}</span>
              </div>
              <div className="ord-totales-row ord-totales-total">
                <span>Total de la orden:</span>
                <span>₡{money(totales.total)}</span>
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="ui-btn ui-btn-primary"
            disabled={savingCreate}
          >
            {savingCreate ? "Guardando..." : "Guardar comprobante de orden"}
          </button>
        </form>
      )}

      {activeTab === "ordenes" ? (
        <div className="ord-table-wrap">
          <table className="ord-items-table">
            <thead>
              <tr>
                <th>Folio</th>
                <th>Cliente</th>
                <th>Vehículo</th>
                <th>Total</th>
                <th>Estado</th>
                <th>Pago</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7}>Cargando órdenes...</td>
                </tr>
              ) : ordenesVistaPrincipal.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    No hay órdenes que coincidan con la búsqueda.
                  </td>
                </tr>
              ) : (
                ordenesVistaPrincipal.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <code>{o.folio}</code>
                    </td>
                    <td>
                      <div>{o.cliente_nombre}</div>
                      <div className="ui-subtitle">
                        {o.cliente_email || "—"}
                      </div>
                    </td>
                    <td>{o.vehiculo}</td>
                    <td>₡{money(o.total)}</td>
                    <td>
                      {isAdmin ? (
                        <select
                          className="ui-input"
                          value={o.estado}
                          disabled={patchingId === o.id}
                          onChange={(e) =>
                            handlePatch(o.id, { estado: e.target.value })
                          }
                        >
                          {ESTADOS_ORDEN.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        getEstadoLabel(o.estado)
                      )}
                    </td>
                    <td>
                      <span className="ui-badge">{o.estado_pago}</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="ui-btn"
                        onClick={() => setSelectedOrden(o)}
                      >
                        Ver comprobante
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div>
          <div className="ord-table-wrap">
            <table className="ord-items-table">
              <thead>
                <tr>
                  <th>Folio</th>
                  <th>Cliente</th>
                  <th>Total orden</th>
                  <th>Abonado</th>
                  <th>Por pagar</th>
                  <th>Abonar</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7}>Cargando fiados...</td>
                  </tr>
                ) : fiadosVisibles.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      No hay cuentas fiadas pendientes. Todo está al 100%.
                    </td>
                  </tr>
                ) : (
                  fiadosVisibles.map(({ orden: o, balance }) => (
                    <tr key={o.id}>
                      <td>
                        <code>{o.folio}</code>
                      </td>
                      <td>
                        <div>{o.cliente_nombre}</div>
                        <div className="ui-subtitle">{o.vehiculo}</div>
                      </td>
                      <td>₡{money(balance.total)}</td>
                      <td>₡{money(balance.abonado)}</td>
                      <td>
                        <strong>₡{money(balance.saldo)}</strong>
                      </td>
                      <td>
                        {isAdmin ? (
                          <div style={{ display: "flex", gap: 6 }}>
                            <input
                              className="ui-input"
                              type="number"
                              min="0.01"
                              max={balance.saldo}
                              step="0.01"
                              style={{ width: 110 }}
                              placeholder="Monto ₡"
                              value={abonoDrafts[o.id] ?? ""}
                              onChange={(e) =>
                                setAbonoDrafts((prev) => ({
                                  ...prev,
                                  [o.id]: e.target.value,
                                }))
                              }
                            />
                            <button
                              type="button"
                              className="ui-btn ui-btn-primary"
                              disabled={patchingId === o.id}
                              onClick={() => handleRegistrarAbono(o)}
                            >
                              Abonar
                            </button>
                          </div>
                        ) : balance.saldo > 0 ? (
                          "Pendiente"
                        ) : (
                          "Pagado"
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ui-btn"
                          onClick={() => setSelectedOrden(o)}
                        >
                          Historial
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginTop: 12,
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span className="ui-subtitle">
              Mostrando {fiadosVisibles.length} de {fiadosPendientes.length}{" "}
              fiados pendientes
            </span>
            <button
              type="button"
              className="ui-btn"
              disabled={loading}
              onClick={handleVerMasFiados}
            >
              {loading ? "Cargando..." : "Ver otros registros"}
            </button>
          </div>
        </div>
      )}

      {selectedOrden && selectedBalance && (
        <div
          className="ord-modal-backdrop"
          onClick={() => setSelectedOrden(null)}
        >
          <article
            className="ord-factura ord-factura--clean"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="ord-factura__top">
              <div>
                <div className="ord-factura__eyebrow">
                  Comprobante de orden de servicio (no fiscal)
                </div>
                <h2 className="ord-factura__title">
                  TallerNexus · {selectedOrden.folio}
                </h2>
              </div>
              <div className="ord-factura__actions ord-no-print">
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => handleAbrirPdf(selectedOrden)}
                >
                  PDF
                </button>
                <a
                  className="ui-btn ui-btn-primary"
                  href={buildWhatsAppUrl(selectedOrden, selectedBalance)}
                  target="_blank"
                  rel="noreferrer"
                >
                  WhatsApp
                </a>
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => setSelectedOrden(null)}
                >
                  Cerrar
                </button>
              </div>
            </header>

            <div className="ord-factura__meta">
              <div>
                <span>Cliente</span>
                <strong>{selectedOrden.cliente_nombre}</strong>
              </div>
              <div>
                <span>Correo</span>
                <strong>{selectedOrden.cliente_email || "—"}</strong>
              </div>
              <div>
                <span>Vehículo</span>
                <strong>{selectedOrden.vehiculo}</strong>
              </div>
              <div>
                <span>Teléfono</span>
                <strong>{selectedOrden.cliente_telefono || "—"}</strong>
              </div>
            </div>

            <p className="ord-factura__diag">
              <strong>Diagnóstico:</strong>{" "}
              {selectedOrden.diagnostico || "Sin notas."}
            </p>

            {(selectedOrden.items || []).length > 0 && (
              <div className="ord-table-wrap">
                <table className="ord-items-table">
                  <thead>
                    <tr>
                      <th>Tipo</th>
                      <th>Descripción</th>
                      <th>Cant.</th>
                      <th>Unitario</th>
                      <th>Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedOrden.items.map((it, i) => (
                      <tr key={it.id || i}>
                        <td>
                          {it.tipo === "mano_obra"
                            ? "Mano de obra"
                            : "Repuesto"}
                        </td>
                        <td>{it.descripcion}</td>
                        <td>{it.cantidad}</td>
                        <td>₡{money(it.precio_unitario)}</td>
                        <td>
                          ₡
                          {money(
                            it.subtotal ?? it.cantidad * it.precio_unitario,
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="ord-cuenta-grid">
              <section className="ord-cuenta-box">
                <div className="ord-cuenta-box__head">1. Facturación</div>
                <div className="ord-cuenta-row">
                  <span>Mano de obra</span>
                  <span>₡{money(selectedOrden.subtotal_mano_obra)}</span>
                </div>
                <div className="ord-cuenta-row">
                  <span>Repuestos</span>
                  <span>₡{money(selectedOrden.subtotal_repuestos)}</span>
                </div>
                <div className="ord-cuenta-row">
                  <span>Impuesto</span>
                  <span>₡{money(selectedOrden.impuesto)}</span>
                </div>
                <div className="ord-cuenta-row ord-cuenta-row--total">
                  <span>Total de la orden</span>
                  <strong>₡{money(selectedBalance.total)}</strong>
                </div>
              </section>

              <section className="ord-cuenta-box ord-cuenta-box--estado">
                <div className="ord-cuenta-box__head">
                  <span>2. Estado de cuenta</span>
                  <span
                    className={`ord-pill ${selectedBalance.saldo <= 0 ? "is-ok" : "is-debt"}`}
                  >
                    {selectedBalance.saldo <= 0
                      ? "Pagado 100%"
                      : "Saldo pendiente"}
                  </span>
                </div>
                <div className="ord-cuenta-row">
                  <span>Total de la orden</span>
                  <span>₡{money(selectedBalance.total)}</span>
                </div>
                <div className="ord-cuenta-row">
                  <span>Total abonado</span>
                  <span className="is-ok-text">
                    − ₡{money(selectedBalance.abonado)}
                  </span>
                </div>
                <div className="ord-cuenta-row ord-cuenta-row--saldo">
                  <span>Por pagar</span>
                  <strong>₡{money(selectedBalance.saldo)}</strong>
                </div>
              </section>
            </div>

            <section className="ord-abonos-panel">
              <div className="ord-abonos-panel__header">
                <div>
                  <h3>Historial de abonos</h3>
                  <p>Movimientos aplicados al saldo de esta orden</p>
                </div>
                <span className="ord-abonos-panel__badge">
                  {selectedBalance.historial.length}{" "}
                  {selectedBalance.historial.length === 1 ? "abono" : "abonos"}
                </span>
              </div>

              {selectedBalance.historial.length === 0 ? (
                <div className="ord-abonos-empty">
                  Sin abonos registrados todavía.
                </div>
              ) : (
                <div className="ord-table-wrap">
                  <table className="ord-abonos-table">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Detalle</th>
                        <th className="is-right">Monto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedBalance.historial.map((h, i) => (
                        <tr key={h.id || i}>
                          <td>{new Date(h.fecha).toLocaleString("es-CR")}</td>
                          <td>{h.nota || "Abono"}</td>
                          <td className="is-right">
                            <strong>₡{money(h.monto)}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={2}>Total abonado acumulado</td>
                        <td className="is-right">
                          <strong>₡{money(selectedBalance.abonado)}</strong>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>
          </article>
        </div>
      )}
    </section>
  );
}