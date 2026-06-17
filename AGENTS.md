# AGENTS.md

## Projet

- Nom du projet : PlaylistIndivHarmix
- Stack : React + Vite + TypeScript
- Objectif : outil DJ de classement de playlists Spotify par dossiers personnalises, chaines fixes de morceaux, puis tri harmonique BPM/tonalite.

## Regles importantes

- Ne jamais modifier la playlist Spotify d'origine.
- Toujours exporter dans une nouvelle playlist Spotify.
- Le projet doit rester une application personnelle locale.
- Ne pas toucher au Client ID Spotify.
- Ne pas changer le redirect URI actuel sans necessite ; il doit rester coherent avec `http://127.0.0.1:8888/callback`.
- Corriger les problemes en gardant l'architecture existante autant que possible.

## Regle de fin de tache

Toujours finir la reponse par un resume exactement encadre par :

=== RESUME POUR CHATGPT ===
[Resume clair de ce qui a ete fait]
[Fichiers explores]
[Fichiers modifies]
[Fichiers crees]
[Points a tester]
[Prochaine etape recommandee]
=== FIN RESUME POUR CHATGPT ===

Le marqueur de fin doit etre seul sur sa propre ligne.
