import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { exchangeCode } from "../spotify/auth";

export function Callback() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const exchanged = useRef(false);

  useEffect(() => {
    if (exchanged.current) return;
    exchanged.current = true;

    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const authError = params.get("error");

    if (authError) {
      setError(`Spotify a refusé l'accès : ${authError}`);
      return;
    }

    if (!code) {
      setError("Aucun code d'autorisation reçu.");
      return;
    }

    exchangeCode(code)
      .then(() => navigate("/", { replace: true }))
      .catch((err: Error) => setError(err.message));
  }, [navigate]);

  if (error) {
    return (
      <div>
        <h1>Erreur</h1>
        <p>{error}</p>
        <button className="btn-login" onClick={() => navigate("/")}>
          Retour à l'accueil
        </button>
      </div>
    );
  }

  return <p>Connexion en cours…</p>;
}
