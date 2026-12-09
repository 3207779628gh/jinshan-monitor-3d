import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

// 样式顺序有意义：Tailwind 与全局变量 → KD 设计系统 → 数字孪生业务样式
import "./styles/index.css";
import "./styles/kd/tokens.css";
import "./styles/kd/base.css";
import "./styles/kd/components.css";
import "./styles/twin/base.css";
import "./styles/twin/shell.css";
import "./styles/twin/panels.css";
import "./styles/twin/widgets.css";
import "./styles/twin/overlays.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
