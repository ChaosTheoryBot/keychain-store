export const THEME_STORAGE_KEY = "ck_theme";

export type ThemeChoice = "light" | "dark";

/** Dark unless the visitor explicitly saved light. Device preference is ignored. */
export const THEME_BOOTSTRAP = `(function(){try{var k=${JSON.stringify(THEME_STORAGE_KEY)};var s=localStorage.getItem(k);var light=s==="light";var root=document.documentElement;root.classList.toggle("light",light);root.classList.toggle("dark",!light);root.style.colorScheme=light?"light":"dark";}catch(e){}})();`;
