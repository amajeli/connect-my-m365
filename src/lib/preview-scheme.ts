/**
 * Editor preview color scheme — the STORE half of the editor theme mirror.
 *
 * `theme-preview.ts` owns the postMessage side (and documents the whole
 * feature in its header); this file owns the value App.tsx reads.
 *
 * WHY IT IS A SEPARATE MODULE, and not three more functions in
 * `theme-preview.ts`: the Whop payment-test sandbox compiler
 * (`app/services/whop/sandbox/snapshot_compiler.mjs`) resolves only
 * ts/tsx/js/jsx/css modules out of a captured draft — a deliberate limit on
 * what a draft can pull into that isolated runtime. `theme-preview.ts` imports
 * the editor-origin allowlist, which imports `platform-origins.json`, so an
 * App.tsx that reached the store through `theme-preview.ts` put a `.json` module
 * in the compiler's path and the shipped template stopped compiling there
 * (`spec/javascript/sandbox_snapshot.test.mjs`). Keeping the store free of that
 * dependency is the fix; do not re-import `editor-origins` here.
 *
 * NOTHING HERE PERSISTS. A creator previewing in dark must not thereby make
 * their published app open dark for every visitor, so this writes no
 * `localStorage` and never calls next-themes' `setTheme`.
 */

export type PreviewScheme = 'light' | 'dark';

// The editor-pinned color scheme for THIS document, or null when the end
// user's own preference is in charge. Module memory only — never persisted.
let previewScheme: PreviewScheme | null = null;
const previewSchemeSubscribers = new Set<() => void>();

/**
 * React-store contract consumed by App.tsx via `useSyncExternalStore`, which
 * feeds the value to next-themes as `forcedTheme`. Kept framework-free (no
 * hooks in this file) so the module stays importable outside React.
 */
export function subscribePreviewScheme(onStoreChange: () => void): () => void {
  previewSchemeSubscribers.add(onStoreChange);
  return () => {
    previewSchemeSubscribers.delete(onStoreChange);
  };
}

export function getPreviewScheme(): PreviewScheme | null {
  return previewScheme;
}

/**
 * Set or clear the `.dark` class directly. This is the pre-existing
 * TOGGLE_DARK_MODE behaviour, kept byte-for-byte for framers that are not the
 * Overskill editor.
 */
export function toggleDarkMode(mode: PreviewScheme) {
  const root = document.documentElement;

  if (mode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }

  console.log('[ThemePreview] Dark mode:', mode);
  // No re-apply needed — both :root and .dark are already in the injected
  // <style> block, so toggling the class swaps which one cascades.
}

/**
 * THE SEAM (see the header of theme-preview.ts). Pin the document to `scheme`,
 * or pass null to release it back to the end user's stored/system preference.
 *
 * Writes the store (authoritative — next-themes honours it as `forcedTheme`)
 * AND the `.dark` class (immediate, and the only effect in an app whose
 * App.tsx no longer carries the wiring). Never writes localStorage.
 *
 * The class is re-asserted on EVERY call, including a repeat of the current
 * scheme, because in that degraded mode a re-post is the only thing that puts
 * the class back after next-themes has re-applied its own resolved theme — and
 * the write is a no-op when the class is already right. Only the store write
 * and the subscriber notification are skipped when nothing changed.
 */
export function applyPreviewScheme(scheme: PreviewScheme | null) {
  if (scheme) toggleDarkMode(scheme);

  if (previewScheme === scheme) return;
  previewScheme = scheme;

  previewSchemeSubscribers.forEach((notify) => notify());
}
