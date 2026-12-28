import { useEffect, useState } from "react";
import { getTallerConfig, saveTallerConfig } from "../services/tallerConfig";

export function TallerBrandHeader({ isAdmin, onNameChange }) {
  const [nombre, setNombre] = useState("TallerNexus");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("TallerNexus");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getTallerConfig().then((n) => {
      if (!active) return;
      setNombre(n);
      setDraft(n);
      onNameChange?.(n);
    });
    return () => {
      active = false;
    };
  }, [onNameChange]);

  async function handleSave(e) {
    e.preventDefault();
    if (!isAdmin || saving) return;
    setError("");
    setSaving(true);
    try {
      const saved = await saveTallerConfig(draft);
      setNombre(saved);
      setDraft(saved);
      setEditing(false);
      onNameChange?.(saved);
    } catch (err) {
      setError(err?.message || "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 6, minWidth: 0, flex: 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <strong
          style={{
            fontSize: 15,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {nombre}
        </strong>
        {isAdmin && !editing && (
          <button
            type="button"
            className="ui-btn ui-btn-ghost"
            style={{ padding: "2px 8px", fontSize: 11, flexShrink: 0 }}
            onClick={() => setEditing(true)}
            title="Editar nombre del taller"
          >
            Editar
          </button>
        )}
      </div>

      {isAdmin && editing && (
        <form
          onSubmit={handleSave}
          style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
        >
          <input
            className="ui-input"
            style={{ padding: "4px 8px", fontSize: 12 }}
            value={draft}
            maxLength={80}
            onChange={(e) => setDraft(e.target.value)}
            required
          />
          <button
            type="submit"
            className="ui-btn ui-btn-primary"
            style={{ padding: "4px 10px", fontSize: 12 }}
            disabled={saving}
          >
            {saving ? "..." : "Guardar"}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn-ghost"
            style={{ padding: "4px 8px", fontSize: 12 }}
            onClick={() => {
              setDraft(nombre);
              setEditing(false);
              setError("");
            }}
          >
            Cancelar
          </button>
        </form>
      )}

      {error && (
        <small style={{ color: "#dc2626", fontSize: 11 }}>{error}</small>
      )}
    </div>
  );
}