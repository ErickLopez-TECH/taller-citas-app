import { buildTallerCacheSnapshot } from "./tallerCacheSnapshot";

export function formatMoney(n, moneda = "₡", locale = "es-CR") {
  const val = Number(n || 0).toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${moneda} ${val}`;
}

export const TALLER_TOOLS_CATALOG = {
  get_deudores: { agent: "cartera", label: "Deudores" },
  get_orden_folio: { agent: "cartera", label: "Folio" },
  get_cliente_detalle: { agent: "cartera", label: "Cliente" },
  get_usuarios: { agent: "usuarios", label: "Usuarios" },
  get_disponibilidad: { agent: "agenda", label: "Disponibilidad" },
  get_citas: { agent: "agenda", label: "Citas" },
  get_ordenes: { agent: "finanzas", label: "Órdenes" },
  get_reportes: { agent: "finanzas", label: "Reportes" },
};

export const TOOL_DEFINITIONS = [
  {
    name: "get_deudores",
    agent: "cartera",
    description:
      "Lista clientes con saldo pendiente > 0 y estado_pago distinto de 'pagada', con folio, total, abonado y por pagar en ₡.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_orden_folio",
    agent: "cartera",
    description:
      "Obtiene el detalle completo de una orden específica por su folio (ej. ORD-20261227-1740).",
    parameters: {
      type: "object",
      properties: { folio: { type: "string" } },
      required: ["folio"],
    },
  },
  {
    name: "get_cliente_detalle",
    agent: "cartera",
    description:
      "Busca todo lo registrado en caché sobre un cliente o persona (nombre o correo): órdenes, citas y saldo pendiente.",
    parameters: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  {
    name: "get_usuarios",
    agent: "usuarios",
    description:
      "Lista usuarios/clientes registrados en el sistema (nombre, correo y rol). No usar para preguntar por un caso puntual de un cliente.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_disponibilidad",
    agent: "agenda",
    description:
      "Lista bloques horarios abiertos con cupos libres (slots). No confundir con citas ya agendadas.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_citas",
    agent: "agenda",
    description:
      "Lista citas agendadas (cliente, vehículo, fecha/hora y estado).",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_ordenes",
    agent: "finanzas",
    description:
      "Lista órdenes de servicio en caché con totales, abonos, saldos y estado de pago.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_reportes",
    agent: "finanzas",
    description:
      "Devuelve KPIs y resumen financiero del período en caché (órdenes, facturado, cobrado, mano de obra, repuestos).",
    parameters: { type: "object", properties: {} },
  },
];

export function resolveSnapshot(userOrSnapshot) {
  if (
    userOrSnapshot?.cartera ||
    userOrSnapshot?.citas ||
    userOrSnapshot?.ordenes ||
    userOrSnapshot?.disponibilidad
  ) {
    return userOrSnapshot;
  }
  return buildTallerCacheSnapshot(userOrSnapshot);
}

export function executeTallerTool(toolName, userOrSnapshot, args = {}) {
  const snapshot = resolveSnapshot(userOrSnapshot);
  const moneda = snapshot?.config?.moneda || "₡";
  const locale = snapshot?.config?.locale || "es-CR";
  const agent = TALLER_TOOLS_CATALOG[toolName]?.agent || "sistema";

  switch (toolName) {
    case "get_deudores": {
      const rowsData = (snapshot?.cartera?.deudores || []).filter(
        (d) =>
          Number(d?.saldo || 0) > 0 &&
          String(d?.pago || "").toLowerCase() !== "pagada",
      );
      if (!rowsData.length) {
        return {
          agent,
          tool: toolName,
          text: `No hay deudores con saldo mayor a ${formatMoney(0, moneda, locale)}.`,
          table: null,
          data: [],
        };
      }
      const totalOrdenes = rowsData.reduce(
        (a, d) => a + (Number(d.total) || 0),
        0,
      );
      const totalAbonado = rowsData.reduce(
        (a, d) => a + (Number(d.abonado) || 0),
        0,
      );
      const totalPorCobrar = rowsData.reduce(
        (a, d) => a + (Number(d.saldo) || 0),
        0,
      );

      return {
        agent,
        tool: toolName,
        text: `Deudores (${rowsData.length}) · Por cobrar: ${formatMoney(totalPorCobrar, moneda, locale)}`,
        table: {
          columns: ["Folio", "Cliente", "Total", "Abonado", "Por pagar"],
          rows: rowsData.map((d) => [
            d.folio || "—",
            d.cliente || "—",
            formatMoney(d.total, moneda, locale),
            formatMoney(d.abonado, moneda, locale),
            formatMoney(d.saldo, moneda, locale),
          ]),
          foot: [
            "Total",
            "",
            formatMoney(totalOrdenes, moneda, locale),
            formatMoney(totalAbonado, moneda, locale),
            formatMoney(totalPorCobrar, moneda, locale),
          ],
        },
        data: rowsData,
      };
    }

    case "get_orden_folio": {
      const folio = String(args?.folio || "").toUpperCase();
      const match = (snapshot?.ordenes || []).find(
        (o) => String(o?.folio || "").toUpperCase() === folio,
      );
      if (!match) {
        return {
          agent,
          tool: toolName,
          text: `No se encontró el folio ${folio || "solicitado"} en caché.`,
          table: null,
          data: null,
        };
      }
      return {
        agent,
        tool: toolName,
        text: `Orden ${match.folio}`,
        table: {
          columns: ["Campo", "Valor"],
          rows: [
            ["Cliente", match.cliente_nombre || "—"],
            ["Vehículo", match.vehiculo || "—"],
            ["Estado", match.estado || "—"],
            ["Pago", match.estado_pago || "—"],
            ["Total", formatMoney(match.total, moneda, locale)],
            ["Abonado", formatMoney(match.monto_abonado, moneda, locale)],
            ["Saldo", formatMoney(match.saldo_pendiente, moneda, locale)],
          ],
        },
        data: match,
      };
    }

    case "get_cliente_detalle": {
      const q = String(args?.query || "")
        .trim()
        .toLowerCase();
      const citasMatch = (snapshot?.citas || []).filter((c) =>
        `${c?.cliente_nombre || ""} ${c?.cliente_email || ""}`
          .toLowerCase()
          .includes(q),
      );
      const ordenesMatch = (snapshot?.ordenes || []).filter((o) =>
        `${o?.cliente_nombre || ""} ${o?.cliente_email || ""}`
          .toLowerCase()
          .includes(q),
      );
      const deudasMatch = (snapshot?.cartera?.deudores || []).filter((d) =>
        `${d?.cliente || ""} ${d?.correo || ""}`.toLowerCase().includes(q),
      );

      if (!citasMatch.length && !ordenesMatch.length && !deudasMatch.length) {
        return {
          agent,
          tool: toolName,
          text: `No hay registros en caché para "${args?.query || ""}".`,
          table: null,
          data: { query: args?.query || "", ordenes: [], citas: [], deudas: [] },
        };
      }

      const saldoTotal = deudasMatch.reduce(
        (acc, d) => acc + (Number(d.saldo) || 0),
        0,
      );

      return {
        agent,
        tool: toolName,
        text: `Detalle de ${args?.query}: ${ordenesMatch.length} orden(es), ${citasMatch.length} cita(s) · Saldo: ${formatMoney(saldoTotal, moneda, locale)}`,
        table: {
          columns: ["Tipo", "Referencia", "Vehículo", "Estado", "Saldo"],
          rows: [
            ...ordenesMatch.map((o) => [
              "Orden",
              o.folio || "—",
              o.vehiculo || "—",
              `${o.estado || "—"} / ${o.estado_pago || "—"}`,
              formatMoney(o.saldo_pendiente, moneda, locale),
            ]),
            ...citasMatch.map((c) => [
              "Cita",
              c.fecha_hora
                ? new Date(c.fecha_hora).toLocaleString(locale)
                : "—",
              c.vehiculo || "—",
              c.estado || "—",
              "—",
            ]),
          ],
        },
        data: {
          query: args?.query || "",
          ordenes: ordenesMatch,
          citas: citasMatch,
          deudas: deudasMatch,
        },
      };
    }

    case "get_usuarios": {
      const map = new Map();
      for (const c of snapshot?.clientes || []) {
        const key = String(c?.email || c?.correo || c?.id || c?.nombre || "")
          .trim()
          .toLowerCase();
        if (!key) continue;
        map.set(key, {
          nombre: c?.nombre || c?.full_name || "—",
          correo: c?.email || c?.correo || "—",
          rol: c?.role || c?.rol || "cliente",
        });
      }
      const rowsData = [...map.values()];
      if (!rowsData.length) {
        return {
          agent,
          tool: toolName,
          text: "No hay usuarios en caché.",
          table: null,
          data: [],
        };
      }
      return {
        agent,
        tool: toolName,
        text: `Usuarios (${rowsData.length})`,
        table: {
          columns: ["Cliente", "Correo", "Rol"],
          rows: rowsData.map((u) => [u.nombre, u.correo, u.rol]),
        },
        data: rowsData,
      };
    }

    case "get_disponibilidad": {
      const slots = (snapshot?.slots || []).filter(
        (s) =>
          (s?.estado ?? "abierto") === "abierto" &&
          Number(s?.disponibles ?? 0) > 0,
      );
      if (!slots.length) {
        return {
          agent,
          tool: toolName,
          text: "No hay horarios disponibles en caché.",
          table: null,
          data: [],
        };
      }
      return {
        agent,
        tool: toolName,
        text: `Disponibilidad (${slots.length} bloques)`,
        table: {
          columns: ["Fecha/Hora", "Cupos libres", "Estado"],
          rows: slots.slice(0, 15).map((s) => [
            s.fecha_hora ? new Date(s.fecha_hora).toLocaleString(locale) : "—",
            String(s.disponibles ?? 0),
            s.estado || "abierto",
          ]),
        },
        data: slots,
      };
    }

    case "get_citas": {
      const citas = snapshot?.citas || [];
      if (!citas.length) {
        return {
          agent,
          tool: toolName,
          text: "No hay citas en caché.",
          table: null,
          data: [],
        };
      }
      return {
        agent,
        tool: toolName,
        text: `Citas (${citas.length})`,
        table: {
          columns: ["Cliente", "Vehículo", "Fecha/Hora", "Estado"],
          rows: citas.slice(0, 15).map((c) => [
            c.cliente_nombre || c.nombre || "—",
            c.vehiculo || "—",
            c.fecha_hora ? new Date(c.fecha_hora).toLocaleString(locale) : "—",
            c.estado || "—",
          ]),
        },
        data: citas,
      };
    }

    case "get_ordenes": {
      const ordenes = snapshot?.ordenes || [];
      if (!ordenes.length) {
        return {
          agent,
          tool: toolName,
          text: "No hay órdenes en caché.",
          table: null,
          data: [],
        };
      }
      return {
        agent,
        tool: toolName,
        text: `Órdenes (${ordenes.length})`,
        table: {
          columns: ["Folio", "Cliente", "Total", "Abonado", "Saldo", "Pago"],
          rows: ordenes.slice(0, 15).map((o) => [
            o.folio || "—",
            o.cliente_nombre || "—",
            formatMoney(o.total, moneda, locale),
            formatMoney(o.monto_abonado, moneda, locale),
            formatMoney(o.saldo_pendiente, moneda, locale),
            o.estado_pago || "—",
          ]),
        },
        data: ordenes,
      };
    }

    case "get_reportes": {
      const o = snapshot?.reportes?.resumen?.ordenes;
      if (!o) {
        return {
          agent,
          tool: toolName,
          text: "No hay reportes en caché.",
          table: null,
          data: null,
        };
      }
      const total = Number(o.total_monto ?? 0);
      const cobrado = Number(o.total_abonado ?? o.cobrado ?? 0);
      const pendiente = Math.max(0, total - cobrado);
      return {
        agent,
        tool: toolName,
        text: `Reportes (${snapshot.reportes.rango || "período en caché"})`,
        table: {
          columns: ["Indicador", "Valor"],
          rows: [
            ["Órdenes", String(o.total_ordenes ?? 0)],
            ["Facturado", formatMoney(total, moneda, locale)],
            ["Cobrado", formatMoney(cobrado, moneda, locale)],
            ["Por cobrar", formatMoney(pendiente, moneda, locale)],
            ["Mano de obra", formatMoney(o.mano_obra, moneda, locale)],
            ["Repuestos", formatMoney(o.repuestos, moneda, locale)],
          ],
        },
        data: o,
      };
    }

    default:
      return null;
  }
}

export function createAgentClient(agentId, allowedTools) {
  const allowed = new Set(allowedTools);
  return {
    id: agentId,
    tools: [...allowed],
    callTool(toolName, userOrSnapshot, args = {}) {
      if (!allowed.has(toolName)) {
        return {
          agent: agentId,
          tool: toolName,
          text: `Tool "${toolName}" no permitida para ${agentId}.`,
          table: null,
          data: null,
        };
      }
      return executeTallerTool(toolName, userOrSnapshot, args);
    },
  };
}