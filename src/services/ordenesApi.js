export async function fetchCitasParaOrden() {
  const res = await fetch("/api/citas", { credentials: "include" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "No se pudieron cargar las citas");
  return Array.isArray(data.citas) ? data.citas : Array.isArray(data) ? data : [];
}

export async function fetchOrdenes({ q = "", estado = "", folio = "" } = {}) {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (estado) params.set("estado", estado);
  if (folio.trim()) params.set("folio", folio.trim());

  const query = params.toString();
  const res = await fetch(`/api/ordenes${query ? `?${query}` : ""}`, {
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Error al cargar órdenes");
  return data;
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
  return data.orden;
}