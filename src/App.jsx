import { lazy, Suspense, useEffect, useState } from "react";

const AppShell = lazy(() => import("./components/AppShell"));
const LoginForm = lazy(() => import("./components/LoginForm"));
const CitasPanel = lazy(() => import("./components/CitasPanel"));
const ClientesPanel = lazy(() => import("./components/ClientesPanel"));
const OrdenesPanel = lazy(() => import("./components/OrdenesPanel"));
const ReportesPanel = lazy(() => import("./components/ReportesPanel"));

const ADMIN_ONLY_MODULES = new Set(["clientes", "reportes"]);

let inFlightSessionCheck = null;

function fetchCurrentSession() {
  if (inFlightSessionCheck) return inFlightSessionCheck;

  inFlightSessionCheck = (async () => {
    try {
      const res = await fetch("/api/auth/me", { credentials: "include" });
      if (!res.ok) return null;
      return await res.json().catch(() => null);
    } catch {
      return null;
    } finally {
      inFlightSessionCheck = null;
    }
  })();

  return inFlightSessionCheck;
}

async function clearOrdenesMemoryCache() {
  try {
    const mod = await import("./services/ordenesApi");
    mod.clearOrdenesCache?.();
    mod.clearCitasCache?.();
  } catch {}
}

function ModuleFallback({ label = "módulo" }) {
  return (
    <section className="ui-card" style={{ maxWidth: "100%" }}>
      <p className="ui-subtitle">Cargando {label}...</p>
    </section>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [activeModule, setActiveModule] = useState("citas");

  useEffect(() => {
    let active = true;

    fetchCurrentSession()
      .then((data) => {
        if (active && data?.user) {
          setUser({
            ...data.user,
            role: data.user.role === "admin" ? "admin" : "cliente",
          });
        }
      })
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
    void clearOrdenesMemoryCache();
    if (!userId) return;

    try {
      sessionStorage.removeItem(`taller_citas_${userId}`);
      sessionStorage.removeItem(`taller_citas_v2_${userId}`);
      sessionStorage.removeItem(`taller_clientes_${userId}`);
      sessionStorage.removeItem(`taller_ordenes_${userId}`);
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
    return (
      <Suspense
        fallback={
          <main className="ui-shell">
            <p className="ui-subtitle">Cargando acceso...</p>
          </main>
        }
      >
        <LoginForm onLogin={setUser} />
      </Suspense>
    );
  }

  return (
    <Suspense
      fallback={
        <main className="ui-shell">
          <p className="ui-subtitle">Cargando taller...</p>
        </main>
      }
    >
      <AppShell
        user={user}
        activeModule={effectiveModule}
        onSelectModule={setActiveModule}
        onLogout={handleLogout}
      >
        {effectiveModule === "citas" ? (
          <Suspense fallback={<ModuleFallback label="citas" />}>
            <CitasPanel user={user} />
          </Suspense>
        ) : effectiveModule === "clientes" ? (
          <Suspense fallback={<ModuleFallback label="clientes" />}>
            <ClientesPanel user={user} />
          </Suspense>
        ) : effectiveModule === "ordenes" ? (
          <Suspense fallback={<ModuleFallback label="órdenes" />}>
            <OrdenesPanel
              user={user}
              onInvalidateCache={() => invalidateTallerCache(user.id)}
            />
          </Suspense>
        ) : effectiveModule === "reportes" ? (
          <Suspense fallback={<ModuleFallback label="reportes" />}>
            <ReportesPanel user={user} />
          </Suspense>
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
    </Suspense>
  );
}