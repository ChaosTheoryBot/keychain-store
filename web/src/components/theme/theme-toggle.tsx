"use client";

import { useEffect, useState } from "react";
import { THEME_STORAGE_KEY, type ThemeChoice } from "@/lib/theme";

function readTheme(): ThemeChoice {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function applyTheme(theme: ThemeChoice) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeChoice>("light");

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
      className="inline-flex shrink-0 items-center rounded-full border border-border bg-background-elevated p-0.5"
      role="group"
      aria-label="Color theme"
    >
      <button
        type="button"
        onClick={() => choose("light")}
        aria-pressed={theme === "light"}
        aria-label="Light mode"
        className={`inline-flex h-9 w-9 items-center justify-center rounded-full ${
          theme === "light"
            ? "bg-accent text-accent-foreground"
            : "text-muted hover:text-charcoal"
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 3v1.6M12 19.4V21M4.9 4.9l1.1 1.1M18 18l1.1 1.1M3 12h1.6M19.4 12H21M4.9 19.1 6 18M18 6l1.1-1.1" />
        </svg>
      </button>
      <button
        type="button"
        onClick={() => choose("dark")}
        aria-pressed={theme === "dark"}
        aria-label="Dark mode"
        className={`inline-flex h-9 w-9 items-center justify-center rounded-full ${
          theme === "dark"
            ? "bg-accent text-accent-foreground"
            : "text-muted hover:text-charcoal"
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d="M16.5 13.2A6.4 6.4 0 0 1 10.8 4.6 7 7 0 1 0 19.4 14a6.3 6.3 0 0 1-2.9-.8Z" />
        </svg>
      </button>
    </div>
  );
}
