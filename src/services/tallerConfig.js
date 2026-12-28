export const TALLER_CONFIG_STORAGE_KEY = "tallernexus_config_24h_v1";
export const TALLER_CONFIG_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_NAME = "TallerNexus";

let inFlightConfigPromise = null;

export function buildInitials(nombre) {
  const clean = String(nombre || DEFAULT_NAME).trim();
  if (!clean) return "TN";

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  const single = words[0];
  // Detecta camelCase / PascalCase (ej. "TallerNexus" -> "TN")
  const camelParts = single.match(
    /[A-Z]?[a-z]+|[A-Z]+(?=[A-Z][a-z]|\d|\W|$)/g,
  );
  if (camelParts && camelParts.length >= 2) {
    return (camelParts[0][0] + camelParts[1][0]).toUpperCase();
  }

  return single.slice(0, 2).toUpperCase();
}

export function readTallerConfigCache() {
  try {
    const raw = localStorage.getItem(TALLER_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.nombre_taller !== "string") return null;
    if (Date.now() - Number(parsed.savedAt || 0) > TALLER_CONFIG_TTL_MS) {
      return null;
    }
    return {
      nombre_taller: parsed.nombre_taller.trim() || DEFAULT_NAME,
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

export function writeTallerConfigCache(nombreTaller) {
  const nombre = String(nombreTaller || "").trim() || DEFAULT_NAME;
  try {
    localStorage.setItem(
      TALLER_CONFIG_STORAGE_KEY,
      JSON.stringify({ nombre_taller: nombre, savedAt: Date.now() }),
    );
  } catch {}
  return nombre;
}

export async function getTallerConfig({ force = false } = {}) {
  if (!force) {
    const cached = readTallerConfigCache();
    if (cached) return cached.nombre_taller;
  }

  if (inFlightConfigPromise && !force) {
    return inFlightConfigPromise;
  }

  inFlightConfigPromise = (async () => {
    try {
      const res = await fetch("/api/taller-config", { credentials: "include" });
      if (!res.ok) {
        return readTallerConfigCache()?.nombre_taller || DEFAULT_NAME;
      }
      const data = await res.json().catch(() => ({}));
      return writeTallerConfigCache(data?.nombre_taller || DEFAULT_NAME);
    } catch {
      return readTallerConfigCache()?.nombre_taller || DEFAULT_NAME;
    } finally {
      inFlightConfigPromise = null;
    }
  })();

  return inFlightConfigPromise;
}

export async function saveTallerConfig(nombreTaller) {
  const res = await fetch("/api/taller-config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      nombre_taller: String(nombreTaller || "").trim(),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "No se pudo guardar el nombre del taller");
  }
  const saved = writeTallerConfigCache(data?.nombre_taller || nombreTaller);
  inFlightConfigPromise = null;
  return saved;
}