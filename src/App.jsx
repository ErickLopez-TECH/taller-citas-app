import { useEffect, useState } from "react";
import LoginForm from "./components/LoginForm";
import AppShell from "./components/AppShell";

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [activeModule, setActiveModule] = useState("citas");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.user) setUser(data.user);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCheckingSession(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function handleLogout() {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    }).catch(() => {});
    setUser(null);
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
      activeModule={activeModule}
      onSelectModule={setActiveModule}
      onLogout={handleLogout}
    >
      <section className="ui-card" style={{ maxWidth: "100%" }}>
        <h1 className="ui-title" style={{ textTransform: "capitalize" }}>
          {activeModule}
        </h1>
        <p className="ui-subtitle">
          Módulo listo para conectar con Supabase.
        </p>
      </section>
    </AppShell>
  );
}