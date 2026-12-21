"use client";

import { useEffect, useState } from "react";
import { THEME_STORAGE_KEY, type ThemeChoice } from "@/lib/theme";

function readTheme(): ThemeChoice {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function applyTheme(theme: ThemeChoice) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.classList.toggle("light", theme === "light");
  root.style.colorScheme = theme;
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeChoice>("dark");

  useEffect(() => {
    setTheme(readTheme());
  }, []);

  function choose(next: ThemeChoice) {
    applyTheme(next);
    setTheme(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* private mode */
    }
  }

  return (
    <div
      className="grid grid-cols-2 gap-2"
      role="group"
      aria-label="Color theme"
    >
      <button
        type="button"
        onClick={() => choose("light")}
        aria-pressed={theme === "light"}
        className={`inline-flex min-h-11 items-center justify-center rounded-full px-3 text-sm font-semibold ${
          theme === "light"
            ? "bg-accent text-accent-foreground"
            : "border border-border bg-background text-charcoal"
        }`}
      >
        Light
      </button>
      <button
        type="button"
        onClick={() => choose("dark")}
        aria-pressed={theme === "dark"}
        className={`inline-flex min-h-11 items-center justify-center rounded-full px-3 text-sm font-semibold ${
          theme === "dark"
            ? "bg-accent text-accent-foreground"
            : "border border-border bg-background text-charcoal"
        }`}
      >
        Dark
      </button>
    </div>
  );
}
