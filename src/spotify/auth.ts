const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID as string;
const REDIRECT_URI = "http://127.0.0.1:8888/callback";
const AUTH_ENDPOINT = "https://accounts.spotify.com/authorize";
const TOKEN_ENDPOINT = "https://accounts.spotify.com/api/token";

const SCOPES = [
  "streaming",
  "user-read-email",
  "user-read-private",
  "playlist-read-private",
  "playlist-read-collaborative",
  "user-read-playback-state",
  "user-modify-playback-state",
  "playlist-modify-private",
  "playlist-modify-public",
].join(" ");

const STORAGE_KEYS = {
  accessToken: "sp_access_token",
  refreshToken: "sp_refresh_token",
  expiresAt: "sp_expires_at",
  codeVerifier: "sp_code_verifier",
} as const;

// ---------------------------------------------------------------------------
// PKCE helpers
// ---------------------------------------------------------------------------

function generateRandomString(length: number): string {
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const values = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(values, (v) => possible[v % possible.length]).join("");
}

async function sha256(plain: string): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  return crypto.subtle.digest("SHA-256", encoder.encode(plain));
}

function base64UrlEncode(buffer: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// ---------------------------------------------------------------------------
// In-memory token cache (backed by sessionStorage for tab persistence)
// ---------------------------------------------------------------------------

let memoryAccessToken: string | null = null;

function persistTokens(accessToken: string, refreshToken: string, expiresIn: number) {
  memoryAccessToken = accessToken;
  const expiresAt = Date.now() + expiresIn * 1000;
  sessionStorage.setItem(STORAGE_KEYS.accessToken, accessToken);
  sessionStorage.setItem(STORAGE_KEYS.refreshToken, refreshToken);
  sessionStorage.setItem(STORAGE_KEYS.expiresAt, String(expiresAt));
}

function clearTokens() {
  memoryAccessToken = null;
  sessionStorage.removeItem(STORAGE_KEYS.accessToken);
  sessionStorage.removeItem(STORAGE_KEYS.refreshToken);
  sessionStorage.removeItem(STORAGE_KEYS.expiresAt);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Redirect the user to Spotify's authorization page. */
export async function redirectToSpotifyAuth(): Promise<void> {
  const codeVerifier = generateRandomString(64);
  sessionStorage.setItem(STORAGE_KEYS.codeVerifier, codeVerifier);

  const hashed = await sha256(codeVerifier);
  const codeChallenge = base64UrlEncode(hashed);

  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    scope: SCOPES,
    redirect_uri: REDIRECT_URI,
    code_challenge_method: "S256",
    code_challenge: codeChallenge,
  });

  window.location.href = `${AUTH_ENDPOINT}?${params.toString()}`;
}

/** Exchange the authorization code for tokens. Called from the /callback route. */
export async function exchangeCode(code: string): Promise<void> {
  const codeVerifier = sessionStorage.getItem(STORAGE_KEYS.codeVerifier);
  if (!codeVerifier) throw new Error("Missing code_verifier in session");

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    client_id: CLIENT_ID,
    code_verifier: codeVerifier,
  });

  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(`Token exchange failed: ${err.error_description ?? res.statusText}`);
  }

  const data = await res.json();
  persistTokens(data.access_token, data.refresh_token, data.expires_in);
  sessionStorage.removeItem(STORAGE_KEYS.codeVerifier);
}

/** Get a valid access token, refreshing if necessary. Returns null if not logged in. */
export async function getAccessToken(): Promise<string | null> {
  // Fast path: in-memory token still valid
  const expiresAt = Number(sessionStorage.getItem(STORAGE_KEYS.expiresAt) ?? "0");
  if (memoryAccessToken && Date.now() < expiresAt - 60_000) {
    return memoryAccessToken;
  }

  // Try to restore from sessionStorage
  const storedToken = sessionStorage.getItem(STORAGE_KEYS.accessToken);
  if (storedToken && Date.now() < expiresAt - 60_000) {
    memoryAccessToken = storedToken;
    return storedToken;
  }

  // Token expired or about to — try refresh
  const refreshToken = sessionStorage.getItem(STORAGE_KEYS.refreshToken);
  if (!refreshToken) return null;

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: CLIENT_ID,
  });

  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) {
    clearTokens();
    return null;
  }

  const data = await res.json();
  persistTokens(data.access_token, data.refresh_token ?? refreshToken, data.expires_in);
  return data.access_token;
}

/** Log out: clear all tokens. */
export function logout() {
  clearTokens();
}

/** Check whether we currently hold tokens (does not validate them). */
export function isLoggedIn(): boolean {
  return !!(memoryAccessToken || sessionStorage.getItem(STORAGE_KEYS.accessToken));
}
