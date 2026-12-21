import { useEffect, useState } from "react";
import LoginForm from "./components/LoginForm";
import AppShell from "./components/AppShell";
import CitasPanel from "./components/CitasPanel";
import ClientesPanel from "./components/ClientesPanel";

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

  const effectiveModule = user?.role === "admin" ? activeModule : "citas";

  async function handleLogout() {
    if (user?.id) {
      try {
        sessionStorage.removeItem(`taller_citas_${user.id}`);
        sessionStorage.removeItem(`taller_clientes_${user.id}`);
      } catch {}
    }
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
      ) :effectiveModule === "clientes" ? (
        <ClientesPanel user={user} />
      ) :
       (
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