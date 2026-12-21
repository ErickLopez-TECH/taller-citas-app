import { useEffect, useState } from "react";
import { getSession, logout } from "./services/authApi";
import { LoginForm } from "./components/LoginForm";

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    getSession()
      .then(setUser)
      .finally(() => setChecking(false));
  }, []);

  if (checking) return <p>Verificando sesión...</p>;

  if (!user) {
    return <LoginForm onSuccess={setUser} />;
  }

  return (
    <div>
      <p>Sesión activa: {user.email}</p>
      <button
        onClick={async () => {
          await logout();
          setUser(null);
        }}
      >
        Cerrar sesión
      </button>
    </div>
  );
}