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

export function abrirComprobanteParaPdf(orden) {
  const win = window.open("", "_blank", "width=820,height=900");
  if (!win) return;

  const items = Array.isArray(orden.items) ? orden.items : [];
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

  win.document.write(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${esc(orden.folio || "Comprobante")} - TallerNexus</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 28px; }
    .head { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 12px; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; margin: 16px 0; font-size: 14px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { border-bottom: 1px solid #cbd5e1; padding: 8px; text-align: left; }
    .num { text-align: right; }
    .totales { margin-left: auto; width: 260px; margin-top: 16px; font-size: 14px; }
    .totales div { display: flex; justify-content: space-between; padding: 4px 0; }
    .total-final { border-top: 2px solid #0f172a; font-weight: 700; font-size: 16px; margin-top: 6px; padding-top: 8px; }
    @media print { body { margin: 12mm; } }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <h1 style="margin:0;font-size:20px;">TallerNexus</h1>
      <small>Comprobante de servicio (no fiscal)</small>
    </div>
    <div style="text-align:right;">
      <strong>${esc(orden.folio || "")}</strong><br />
      <small>Estado: ${esc(orden.estado || "")} · Pago: ${esc(orden.estado_pago || "")}</small>
    </div>
  </div>

  <div class="meta">
    <div><strong>Cliente:</strong> ${esc(orden.cliente_nombre || "—")}</div>
    <div><strong>Correo:</strong> ${esc(orden.cliente_email || "—")}</div>
    <div><strong>Vehículo:</strong> ${esc(orden.vehiculo || "—")}</div>
    <div><strong>Teléfono:</strong> ${esc(orden.cliente_telefono || "—")}</div>
  </div>

  <p style="font-size:14px;"><strong>Diagnóstico:</strong> ${esc(orden.diagnostico || "Sin notas.")}</p>

  <table>
    <thead>
      <tr>
        <th>Tipo</th><th>Descripción</th><th class="num">Cant.</th><th class="num">Unitario</th><th class="num">Subtotal</th>
      </tr>
    </thead>
    <tbody>${filas || `<tr><td colspan="5">Sin líneas registradas.</td></tr>`}</tbody>
  </table>

  <div class="totales">
    <div><span>Mano de obra</span><span>₡${money(orden.subtotal_mano_obra)}</span></div>
    <div><span>Repuestos</span><span>₡${money(orden.subtotal_repuestos)}</span></div>
    <div><span>Impuesto</span><span>₡${money(orden.impuesto)}</span></div>
    <div class="total-final"><span>Total</span><span>₡${money(orden.total)}</span></div>
  </div>

  <script>
    window.onload = () => { setTimeout(() => { window.print(); }, 150); };
  </script>
</body>
</html>`);
  win.document.close();
}