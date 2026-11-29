// Pre-configured API key injected at build time via GitHub Actions secret GEMINI_API_KEY.
// If the placeholder is not replaced, the app falls back to the user-entered key in settings.
window.PRECONFIGURED_API_KEY = '__GEMINI_API_KEY__';
// The free Gemini key (a project without billing), from the GEMINI_FREE_KEY secret the same way:
// the app reads with it first and needs no key typed in.
window.PRECONFIGURED_FREE_KEY = '__GEMINI_FREE_KEY__';

// Library worker (server/): Project Gutenberg downloads and the shared narration cache.
window.LIBRARY_API = 'https://razkazvach-library.radilov-k.workers.dev';
