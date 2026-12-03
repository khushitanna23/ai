/**
 * Normalized backend API base URL.
 * Empty string locally (proxied by Vite /api -> localhost:5000);
 * in production on Vercel + Render, set VITE_API_BASE_URL to the Render service URL (trailing slash stripped).
 */
export const API_BASE = String(import.meta.env.VITE_API_BASE_URL || '')
  .trim()
  .replace(/\/+$/, '');

export const apiUrl = (path = '') => {
  const cleanPath = String(path || '').startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${cleanPath}`;
};
