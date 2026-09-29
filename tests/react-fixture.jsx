import React, { useState } from "react";
import { createRoot } from "react-dom/client";
function App() {
  const [value, setValue] = useState("");
  return (
    <form id="react-form">
      <label>
        React本文
        <input
          id="react-input"
          name="body"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <output id="react-state">{value}</output>
      <button
        type="button"
        id="rerender"
        onClick={() => setValue((v) => v + "!")}
      >
        再描画
      </button>
    </form>
  );
}
createRoot(document.getElementById("react-root")).render(<App />);
