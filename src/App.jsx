import { useEffect, useState } from "react";
import LoginForm from "./components/LoginForm";
import AppShell from "./components/AppShell";
import CitasPanel from "./components/CitasPanel";
import ClientesPanel from "./components/ClientesPanel";
import OrdenesPanel from "./components/OrdenesPanel";
import ReportesPanel from "./components/ReportesPanel";

const ADMIN_ONLY_MODULES = new Set(["clientes", "reportes"]);

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [activeModule, setActiveModule] = useState("citas");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.user) {
          setUser({
            ...data.user,
            role: data.user.role === "admin" ? "admin" : "cliente",
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCheckingSession(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const isAdmin = user?.role === "admin";
  const effectiveModule =
    !isAdmin && ADMIN_ONLY_MODULES.has(activeModule) ? "citas" : activeModule;

  function invalidateTallerCache(userId = user?.id) {
    if (!userId) return;
    try {
      sessionStorage.removeItem(`taller_citas_${userId}`);
      sessionStorage.removeItem(`taller_clientes_${userId}`);
      sessionStorage.removeItem(`taller_ordenes_${userId}`);
      // AGREGADO: limpia también la caché de Reportes con TTL del usuario
      Object.keys(sessionStorage).forEach((key) => {
        if (key.startsWith(`taller_reportes_v1_${userId}_`)) {
          sessionStorage.removeItem(key);
        }
      });
    } catch {}
  }

  async function handleLogout() {
    invalidateTallerCache(user?.id);
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    }).catch(() => {});
    setUser(null);
    setActiveModule("citas");
  }

  if (checkingSession) {
    return (
      <main className="ui-shell">
        <p className="ui-subtitle">Verificando sesión...</p>
      </main>
    );
  }

  if (!user) {
    return <LoginForm onLogin={setUser} />;
  }

  return (
    <AppShell
      user={user}
      activeModule={effectiveModule}
      onSelectModule={setActiveModule}
      onLogout={handleLogout}
    >
      {effectiveModule === "citas" ? (
        <CitasPanel user={user} />
      ) : effectiveModule === "clientes" ? (
        <ClientesPanel user={user} />
      ) : effectiveModule === "ordenes" ? (
        <OrdenesPanel
          user={user}
          onInvalidateCache={() => invalidateTallerCache(user.id)}
        />
      ) : effectiveModule === "reportes" ? (
        // AGREGADO: renderiza el panel de Reportes cuando el módulo activo es "reportes"
        <ReportesPanel user={user} />
      ) : (
        <section className="ui-card" style={{ maxWidth: "100%" }}>
          <h1 className="ui-title" style={{ textTransform: "capitalize" }}>
            {effectiveModule}
          </h1>
          <p className="ui-subtitle">
            Módulo administrativo listo para conectar con Supabase.
          </p>
        </section>
      )}
    </AppShell>
  );
}