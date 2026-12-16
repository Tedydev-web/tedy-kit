const standalone = `
  :root {
    --bg:#0f172a; --surface:#0b1120; --panel:#1e293b; --border:#334155;
    --text:#f1f5f9; --muted:#cbd5e1; --accent:#7dd3fc; --code-bg:#0b1120;
    --ok-fg:#6ee7b7; --ok-bg:#064e3b; --warn-fg:#fde68a; --warn-bg:#78350f;
    --crit-fg:#fecaca; --crit-bg:#7f1d1d; --info-fg:#e0e7ff; --info-bg:#312e81;
    --btn-fg:#082f49; --btn-bg:#38bdf8;
  }
`;

const light = `{
    --bg:#f8fafc; --surface:#ffffff; --panel:#ffffff; --border:#cbd5e1;
    --text:#0f172a; --muted:#334155; --accent:#0369a1; --code-bg:#f1f5f9;
    --ok-fg:#065f46; --ok-bg:#d1fae5; --warn-fg:#78350f; --warn-bg:#fef3c7;
    --crit-fg:#991b1b; --crit-bg:#fee2e2; --info-fg:#3730a3; --info-bg:#e0e7ff;
    --btn-fg:#ffffff; --btn-bg:#0369a1;
  }`;

const inline = `
  :root {
    --bg:var(--background,#fff); --text:var(--foreground,#18212f);
    --surface:var(--card,var(--bg)); --panel:var(--surface);
    --line:var(--border,#cbd5e1); --code-bg:var(--code-background,var(--bg));
    --brand:var(--accent,#0369a1); --secondary-text:var(--muted-foreground,var(--text));
    --btn-bg:var(--text); --btn-fg:var(--bg);
    --ok-fg:var(--text); --warn-fg:var(--text); --crit-fg:var(--text); --info-fg:var(--text);
    --ok-bg:color-mix(in srgb,var(--success,#16a34a) 14%,var(--bg));
    --warn-bg:color-mix(in srgb,var(--warning,#d97706) 14%,var(--bg));
    --crit-bg:color-mix(in srgb,var(--destructive,#dc2626) 14%,var(--bg));
    --info-bg:color-mix(in srgb,var(--brand) 12%,var(--bg));
  }
  [data-t3-inline] body {
    --border:var(--line);
    --accent:color-mix(in srgb,var(--brand) 42%,var(--text));
    --muted:color-mix(in srgb,var(--secondary-text) 60%,var(--text));
    font-family:var(--font-sans,system-ui); background:transparent;
    overflow-wrap:anywhere; padding:0;
  }
  [data-t3-inline] #theme-btn { display:none; }
  [data-t3-inline] :is(header,main,footer,nav,.scorecard,.canvas-shell) { padding-inline:0; }
  [data-t3-inline] :is(header,nav,footer) { background:transparent; }
  [data-t3-inline] :is(header,footer,nav) > * { min-width:0; max-width:100%; }
  [data-t3-inline] body > :is(main,.canvas-shell) { max-height:760px; overflow:auto; }
  [data-t3-inline] .fresh-banner { max-height:220px; overflow:auto; }
  [data-t3-inline] .canvas-shell { grid-template-columns:minmax(0,1fr); }
  [data-t3-inline] :is(.toc-rail,footer) { position:static; }
  [data-t3-inline] .grid { grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr)); }
  [data-t3-inline] .three-q { grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr)); }
  [data-t3-inline] .fresh-banner code { background:transparent; }`;

export function reportTheme(t3Inline, { followSystem = false } = {}) {
  const mode = followSystem ? `@media(prefers-color-scheme:light){:root${light}}` : `[data-theme="light"] ${light}`;
  return (t3Inline ? inline : standalone + "  " + mode) + `
  :root {
    --chg-fg:var(--warn-fg); --chg-bg:var(--warn-bg);
    --cut-fg:var(--crit-fg); --cut-bg:var(--crit-bg);
    --ask-fg:var(--info-fg); --ask-bg:var(--info-bg);
  }`;
}
