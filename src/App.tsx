import { Routes, Route } from "react-router-dom";
import { Home } from "./pages/Home";
import { Callback } from "./pages/Callback";
import { PlayerBar } from "./components/PlayerBar";
import { isLoggedIn } from "./spotify/auth";

export function App() {
  return (
    <>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/callback" element={<Callback />} />
      </Routes>
      {isLoggedIn() && <PlayerBar />}
    </>
  );
}
