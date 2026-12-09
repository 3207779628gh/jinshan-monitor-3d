import { HashRouter, Route, Routes } from "react-router";
import { AppToaster } from "./components/ui/sonner";
import { IntroPage } from "./pages/IntroPage";
import { TwinPage } from "./pages/TwinPage";

/** Router root. */
function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<TwinPage />} />
        <Route path="/intro" element={<IntroPage />} />
      </Routes>
      <AppToaster position="top-center" />
    </HashRouter>
  );
}

export default App;
