const TALLER_CONFIG_STORAGE_KEY = "tallernexus_config_24h_v1";
const TALLER_CONFIG_TTL_MS = 24 * 60 * 60 * 1000;

const money = (n) =>
  Number(n || 0).toLocaleString("es-CR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function getNombreTallerDesdeLocalStorage() {
  try {
    const raw = localStorage.getItem(TALLER_CONFIG_STORAGE_KEY);
    if (!raw) return "TallerNexus";
    const parsed = JSON.parse(raw);
    if (
      parsed?.nombre_taller &&
      Date.now() - Number(parsed.savedAt || 0) <= TALLER_CONFIG_TTL_MS
    ) {
      return String(parsed.nombre_taller).trim() || "TallerNexus";
    }
  } catch {}
  return "TallerNexus";
}

function getSiglasTaller(nombre) {
  const clean = String(nombre || "TallerNexus").trim();
  if (!clean) return "TN";

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  const single = words[0];
  const camelParts = single.match(
    /[A-Z]?[a-z]+|[A-Z]+(?=[A-Z][a-z]|\d|\W|$)/g,
  );
  if (camelParts && camelParts.length >= 2) {
    return (camelParts[0][0] + camelParts[1][0]).toUpperCase();
  }

  return single.slice(0, 2).toUpperCase();
}

function formatFechaHora(val) {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString("es-CR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function getAbonos(orden) {
  const candidates = [
    orden?.abonos,
    orden?.historial_abonos,
    orden?.pagos,
    orden?.ledger?.historial,
  ];
  const raw = candidates.find((arr) => Array.isArray(arr)) || [];
  return raw
    .map((p) => ({
      fecha: p?.fecha || p?.created_at || p?.timestamp || "",
      detalle: p?.detalle || p?.concepto || p?.nota || "Abono a orden",
      monto: Number(p?.monto ?? p?.amount ?? 0) || 0,
    }))
    .filter((p) => p.monto > 0 || p.detalle);
}

export function abrirComprobanteParaPdf(orden) {
  const win = window.open("", "_blank", "width=880,height=960");
  if (!win) return;

  const nombreTaller = getNombreTallerDesdeLocalStorage();
  const siglasTaller = getSiglasTaller(nombreTaller);

  const items = Array.isArray(orden.items) ? orden.items : [];
  const totalOrden = Number(orden.total) || 0;
  const abonos = getAbonos(orden);
  const sumaAbonos = abonos.reduce((acc, a) => acc + a.monto, 0);
  const totalAbonado = Math.min(
    totalOrden > 0 ? totalOrden : Infinity,
    Number(orden.monto_abonado ?? orden.total_abonado ?? sumaAbonos) || 0,
  );
  const porPagar = Math.max(0, Number((totalOrden - totalAbonado).toFixed(2)));
  const estadoPagoRaw = String(orden.estado_pago || "").toLowerCase();
  const estaPagado =
    (totalOrden > 0 && porPagar <= 0.009) ||
    (estadoPagoRaw === "pagada" && porPagar <= 0.009);

  const filas = items
    .map((it) => {
      const cant = Number(it.cantidad) || 1;
      const unit = Number(it.precio_unitario) || 0;
      const sub = Number(it.subtotal ?? cant * unit);
      const tipo = it.tipo === "mano_obra" ? "Mano de obra" : "Repuesto";
      return `
        <tr>
          <td>${esc(tipo)}</td>
          <td>${esc(it.descripcion)}</td>
          <td class="num">${esc(cant)}</td>
          <td class="num">₡${money(unit)}</td>
          <td class="num">₡${money(sub)}</td>
        </tr>
      `;
    })
    .join("");

  const filasAbonos =
    abonos.length > 0
      ? abonos
          .map(
            (a) => `
        <tr>
          <td>${esc(formatFechaHora(a.fecha))}</td>
          <td>${esc(a.detalle)}</td>
          <td class="num">₡${money(a.monto)}</td>
        </tr>
      `,
          )
          .join("")
      : `
        <tr>
          <td colspan="3" class="muted">Sin abonos registrados en esta orden.</td>
        </tr>
      `;

  const badgeText = estaPagado ? "Pagada" : "Saldo pendiente";
  const badgeStyle = estaPagado
    ? "background:#d1fae5;color:#065f46;border:1px solid #10b981;"
    : "background:#fef3c7;color:#92400e;border:1px solid #f59e0b;";

  const selloTexto = estaPagado ? "Pagado" : "En proceso";
  const selloClase = estaPagado ? "sello-pagado" : "sello-proceso";

  win.document.write(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${esc(orden.folio || "Comprobante")} - ${esc(nombreTaller)}</title>
  <style>
    :root {
      --ink: #0f172a;
      --muted: #475569;
      --line: #cbd5e1;
      --emerald: #0f766e;
      --emerald-soft: #ecfdf5;
      --emerald-border: #6ee7b7;
      --surface: #ffffff;
    }
    * { box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      color: var(--ink);
      background: #f1f5f9;
      margin: 0;
      padding: 24px;
    }
    .sheet {
      max-width: 820px;
      margin: 0 auto;
      background: var(--surface);
      border-radius: 16px;
      padding: 28px 32px;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
      border: 1px solid #e2e8f0;
    }
    .head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      padding-bottom: 16px;
      border-bottom: 2px solid var(--emerald);
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo {
      width: 42px; height: 42px; border-radius: 10px;
      background: linear-gradient(135deg, #0f766e, #0f2043);
      color: #fff; font-weight: 800; font-size: 15px;
      display: grid; place-items: center; letter-spacing: 0.04em;
    }
    .brand h1 { margin: 0; font-size: 20px; color: var(--ink); }
    .brand small { color: var(--muted); font-size: 12px; }
    .folio-box { text-align: right; }
    .folio-box strong { font-size: 15px; color: var(--ink); }
    .folio-box .sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .meta {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px 28px;
      margin: 18px 0 10px;
      font-size: 14px;
    }
    .meta .label { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); font-weight: 700; }
    .meta .val { font-weight: 600; color: var(--ink); }
    .diag {
      font-size: 13.5px;
      margin: 10px 0 16px;
      padding: 10px 14px;
      border-radius: 10px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
      border: 1px solid var(--line);
      border-radius: 10px;
      overflow: hidden;
    }
    thead th {
      background: #f8fafc;
      color: var(--ink);
      font-weight: 700;
      text-align: left;
      padding: 10px 12px;
      border-bottom: 1px solid var(--line);
    }
    tbody td {
      padding: 10px 12px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
    }
    tbody tr:last-child td { border-bottom: none; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .muted { color: var(--muted); }
    .cards-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
      margin-top: 18px;
    }
    .box {
      border: 1px solid var(--line);
      border-radius: 12px;
      padding: 16px 18px;
      background: #ffffff;
    }
    .box.estado {
      background: var(--emerald-soft);
      border-color: var(--emerald-border);
    }
    .box-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
    }
    .box-title { margin: 0; font-size: 15px; font-weight: 700; color: var(--ink); }
    .badge {
      font-size: 11px; font-weight: 700; padding: 3px 9px;
      border-radius: 999px; ${badgeStyle}
    }
    .row-kv {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      padding: 5px 0;
      font-size: 13.5px;
      font-variant-numeric: tabular-nums;
    }
    .row-kv .abonado { color: #047857; font-weight: 700; }
    .row-total {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1.5px solid #cbd5e1;
      font-weight: 800;
      font-size: 15.5px;
      font-variant-numeric: tabular-nums;
    }
    .historial {
      margin-top: 18px;
      border: 1px solid #cbd5e1;
      border-left: 4px solid var(--emerald);
      border-radius: 12px;
      padding: 16px 18px;
      background: #ffffff;
    }
    .hist-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 12px;
    }
    .hist-sub { font-size: 12.5px; color: var(--muted); margin-top: 2px; }
    .pill-count {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 700;
      color: var(--ink);
    }
    .hist-foot td {
      font-weight: 800;
      background: #f8fafc;
      border-top: 1.5px solid #cbd5e1;
    }
    .sello-wrap {
      margin-top: 24px;
      display: flex;
      justify-content: center;
    }
    .sello {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 210px;
      padding: 12px 32px;
      border-radius: 12px;
      border: 2.5px solid;
      font-size: 20px;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sello-pagado {
      background: #ecfdf5;
      color: #047857;
      border-color: #10b981;
      box-shadow: inset 0 0 0 1px rgba(16, 185, 129, 0.25);
    }
    .sello-proceso {
      background: #fffbeb;
      color: #b45309;
      border-color: #f59e0b;
      box-shadow: inset 0 0 0 1px rgba(245, 158, 11, 0.25);
    }
    @media print {
      body { background: #fff; padding: 0; }
      .sheet { box-shadow: none; border: none; padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div class="brand">
        <div class="logo">${esc(siglasTaller)}</div>
        <div>
          <h1>${esc(nombreTaller)}</h1>
          <small>Comprobante de servicio y estado de cuenta</small>
        </div>
      </div>
      <div class="folio-box">
        <strong>${esc(orden.folio || "ORDEN")}</strong>
        <div class="sub">Estado: ${esc(orden.estado || "—")} · Pago: ${esc(orden.estado_pago || (estaPagado ? "pagada" : "parcial"))}</div>
      </div>
    </div>

    <div class="meta">
      <div><span class="label">Cliente</span><span class="val">${esc(orden.cliente_nombre || "—")}</span></div>
      <div><span class="label">Correo</span><span class="val">${esc(orden.cliente_email || "—")}</span></div>
      <div><span class="label">Vehículo</span><span class="val">${esc(orden.vehiculo || "—")}</span></div>
      <div><span class="label">Teléfono</span><span class="val">${esc(orden.cliente_telefono || "—")}</span></div>
    </div>

    <div class="diag"><strong>Diagnóstico:</strong> ${esc(orden.diagnostico || "Sin notas.")}</div>

    <table>
      <thead>
        <tr>
          <th>Tipo</th><th>Descripción</th><th class="num">Cant.</th><th class="num">Unitario</th><th class="num">Subtotal</th>
        </tr>
      </thead>
      <tbody>${filas || `<tr><td colspan="5" class="muted">Sin líneas registradas.</td></tr>`}</tbody>
    </table>

    <div class="cards-2">
      <div class="box">
        <div class="box-head"><h2 class="box-title">1. Facturación</h2></div>
        <div class="row-kv"><span>Mano de obra</span><span>₡${money(orden.subtotal_mano_obra)}</span></div>
        <div class="row-kv"><span>Repuestos</span><span>₡${money(orden.subtotal_repuestos)}</span></div>
        <div class="row-kv"><span>Impuesto</span><span>₡${money(orden.impuesto)}</span></div>
        <div class="row-total"><span>Total de la orden</span><span>₡${money(totalOrden)}</span></div>
      </div>

      <div class="box estado">
        <div class="box-head">
          <h2 class="box-title">2. Estado de cuenta</h2>
          <span class="badge">${esc(badgeText)}</span>
        </div>
        <div class="row-kv"><span>Total de la orden</span><span>₡${money(totalOrden)}</span></div>
        <div class="row-kv"><span>Total abonado</span><span class="abonado">- ₡${money(totalAbonado)}</span></div>
        <div class="row-total"><span>Por pagar</span><span>₡${money(porPagar)}</span></div>
      </div>
    </div>

    <div class="historial">
      <div class="hist-top">
        <div>
          <h2 class="box-title">Historial de abonos</h2>
          <div class="hist-sub">Movimientos aplicados al saldo de esta orden</div>
        </div>
        <span class="pill-count">${abonos.length} ${abonos.length === 1 ? "abono" : "abonos"}</span>
      </div>

      <table>
        <thead>
          <tr><th>Fecha</th><th>Detalle</th><th class="num">Monto</th></tr>
        </thead>
        <tbody>${filasAbonos}</tbody>
        <tfoot>
          <tr class="hist-foot">
            <td colspan="2">Total abonado acumulado</td>
            <td class="num">₡${money(totalAbonado)}</td>
          </tr>
        </tfoot>
      </table>
    </div>

    <div class="sello-wrap">
      <div class="sello ${selloClase}">${esc(selloTexto)}</div>
    </div>
  </div>

  <script>
    window.onload = () => { setTimeout(() => { window.print(); }, 180); };
  </script>
</body>
</html>`);
  win.document.close();
}