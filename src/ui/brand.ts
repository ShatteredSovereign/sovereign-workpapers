/**
 * Sovereign Workpapers local UI branding: Dark Obsidian default + Crisp Paper-Light theme,
 * tabular-nums typography, and the original 4-pointed Sovereign Crown SVG emblem.
 */

export const SOVEREIGN_PALETTE = {
  obsidianBg: '#0B0B10',
  obsidianSurface: '#13131A',
  paperBg: '#F8F7F4',
  paperSurface: '#FFFFFF',
  deepPurple: '#3B2667',
  gold: '#C9A24B',
  goldBright: '#D4AF37',
  emerald: '#10B981',
  textPrimary: '#F4F4F8',
  textMuted: '#A1A1B5',
} as const;

/** Escape HTML special characters to prevent XSS in local UI rendering. */
export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const DEFAULT_CROWN_SIZE = 32;
const MIN_CROWN_SIZE = 16;
const MAX_CROWN_SIZE = 128;

/** Render the original 4-pointed Sovereign Crown inline SVG emblem. */
export function renderSovereignCrownSvg(size = DEFAULT_CROWN_SIZE): string {
  const clamped = Number.isFinite(size)
    ? Math.max(MIN_CROWN_SIZE, Math.min(MAX_CROWN_SIZE, Math.round(size)))
    : DEFAULT_CROWN_SIZE;
  const s = String(clamped);
  return [
    `<svg class="sov-crown" width="${s}" height="${s}" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`,
    '<rect x="2" y="2" width="28" height="28" rx="6" fill="#13131A" stroke="#3B2667" stroke-width="1.5"/>',
    '<path d="M8.4 21.2L6.5 13.4L10.4 17.2L13.3 10.2L16 15.8L18.7 10.2L21.6 17.2L25.5 13.4L23.6 21.2H8.4Z" fill="#C9A24B"/>',
    '<circle cx="6.5" cy="12.4" r="1.1" fill="#D4AF37"/>',
    '<circle cx="13.3" cy="9.2" r="1.15" fill="#D4AF37"/>',
    '<circle cx="18.7" cy="9.2" r="1.15" fill="#D4AF37"/>',
    '<circle cx="25.5" cy="12.4" r="1.1" fill="#D4AF37"/>',
    '<path d="M16 5.6L17.05 8.1A1.1 1.1 0 1 1 14.95 8.1Z" fill="#D4AF37"/>',
    '<rect x="8.4" y="22.1" width="15.2" height="3.1" rx="0.9" fill="#C9A24B" stroke="#D4AF37" stroke-width="0.6"/>',
    '<circle cx="12" cy="23.65" r="0.85" fill="#D4AF37"/>',
    '<circle cx="16" cy="23.65" r="0.85" fill="#D4AF37"/>',
    '<circle cx="20" cy="23.65" r="0.85" fill="#D4AF37"/>',
    '</svg>',
  ].join('');
}

/** Shared CSS for Dark Obsidian (default) and Crisp Paper-Light theme with tabular-nums. */
export const WORKPAPERS_CSS = [
  ':root{--bg:#0B0B10;--surface:#13131A;--border:#3B2667;--text:#F4F4F8;--muted:#A1A1B5;--accent:#D4AF37;--ok:#10B981;--err:#F87171}',
  '[data-theme="light"]{--bg:#F8F7F4;--surface:#FFFFFF;--border:#D6D3CD;--text:#18181B;--muted:#52525B;--accent:#6F4E0F;--ok:#047857;--err:#B91C1C}',
  '*{box-sizing:border-box}body{background:var(--bg);color:var(--text);font-family:ui-sans-serif,system-ui,sans-serif;margin:0;padding:24px;line-height:1.45}',
  '.num,td.num,th.num,.val{font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1}',
  'header{display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--border);padding-bottom:16px;margin-bottom:20px;flex-wrap:wrap}',
  '.brand{display:flex;align-items:center;gap:12px}h1{margin:0;font-size:20px;color:var(--accent)}',
  '.toolbar,.tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;align-items:center}',
  '.field{display:inline-flex;align-items:center;gap:6px;flex-wrap:nowrap}',
  '.form-grid{display:grid;grid-template-columns:8.5rem minmax(0,1fr);gap:8px 10px;align-items:start;margin:12px 0}',
  '.form-grid label{padding-top:8px}',
  '.form-grid input,.form-grid select{width:100%;min-width:0}',
  '.form-actions{display:flex;gap:8px;align-items:center;min-width:0}',
  '.form-actions input,.form-actions select{flex:1 1 auto;min-width:0}',
  '.advanced-id{margin:4px 0 8px}.advanced-id summary{cursor:pointer;color:var(--muted);font-size:13px}',
  'input[type=file]{color:var(--text)}',
  'input[type=file]::file-selector-button,input[type=file]::-webkit-file-upload-button{background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:6px 10px;margin-right:8px;cursor:pointer}',
  'button,.btn{background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:7px 12px;font-size:13px;cursor:pointer;text-decoration:none;white-space:nowrap}',
  'button.active,.btn.primary{border-color:var(--accent);color:var(--accent)}',
  '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:20px}',
  '.card{background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:14px;margin-bottom:16px}',
  '.cards .card h2{min-height:2.6em;line-height:1.3}.card h2{margin:0 0 8px;font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}',
  '.val{font-size:22px;font-weight:700;color:var(--accent)}',
  '.table-wrap{width:100%;overflow-x:auto}',
  'table{width:100%;border-collapse:collapse}th,td{padding:8px 10px;border-bottom:1px solid var(--border);text-align:left;font-size:13px;vertical-align:middle}',
  'th{color:var(--accent)}th.num,td.num{text-align:right;white-space:nowrap}',
  '.dropzone{border:2px dashed var(--accent);border-radius:8px;padding:20px;text-align:center;margin:10px 0;background:transparent}',
  '.ok{color:var(--ok)}.err{color:var(--err)}.muted{color:var(--muted)}',
  '.panel{display:none}.panel.active{display:block}',
  'dialog{background:var(--surface);color:var(--text);border:1px solid var(--accent);border-radius:10px;max-width:520px;padding:20px}',
  'input,select,textarea{background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:7px 10px;font:inherit}',
  'label{font-size:13px;color:var(--text)}',
  '.add-client{margin:12px 0;padding:12px;border:1px solid var(--border);border-radius:8px}',
  'a{color:var(--accent);text-decoration:underline;text-underline-offset:2px}',
  'a.btn{color:var(--text);text-decoration:none}',
  'a:hover,a:focus-visible{color:var(--accent)}',
  'button:focus-visible,.btn:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
  '@media (max-width:1024px){body{padding:12px}.toolbar,.tabs{gap:6px}}',
  '@media (max-width:760px){body{padding:10px}.cards{grid-template-columns:1fr 1fr}.form-grid{grid-template-columns:6.75rem minmax(0,1fr)}.form-actions{flex-wrap:wrap}}',
].join('');
