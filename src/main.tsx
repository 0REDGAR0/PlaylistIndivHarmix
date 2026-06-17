import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { TrackProvider } from "./store/TrackContext";
import { GenreProvider } from "./store/GenreContext";
import { PlayerProvider } from "./store/PlayerContext";
import { App } from "./App";
import "./App.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <TrackProvider>
        <GenreProvider>
          <PlayerProvider>
            <App />
          </PlayerProvider>
        </GenreProvider>
      </TrackProvider>
    </BrowserRouter>
  </StrictMode>,
);
