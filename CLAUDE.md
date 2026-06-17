# PlaylistIndivHarmix

Outil DJ personnel : import de playlists Spotify, tri par dossiers de genre custom, construction future de chaines de morceaux lies, puis ordre harmonique base sur BPM/tonalite.

## Stack

- Vite + React + TypeScript
- Serveur de dev : HTTP sur `127.0.0.1:8888`
- Auth Spotify : Authorization Code with PKCE, 100 % cote client, tokens en memoire + sessionStorage

## Regles Spotify

- Ne jamais modifier la playlist Spotify d'origine.
- Toute exportation doit creer une nouvelle playlist Spotify.
- Le redirect URI local reste `http://127.0.0.1:8888/callback` sauf necessite explicite.

## Conventions

- Repondre en francais.
- Garder l'architecture existante autant que possible.
- A la fin de CHAQUE tache, conclure la reponse par le bloc exact demande dans `AGENTS.md`.
