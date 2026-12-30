export const VOICE_ACTION_STYLES = `
  :host{--surface:#fff;--text:#172033;--muted:#475467;--border:#cbd2df;--subtle:#f5f7fa;--accent:#7257c7;--hover:#f1f5f9;--error:#912018;--error-bg:#fef3f2;--error-border:#fecdca;font:15px/1.6 system-ui,sans-serif;color:var(--text);text-align:left;color-scheme:light dark}
  *{box-sizing:border-box}
  .actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  button,select{font:inherit;color:inherit}
  button{border:1px solid var(--border);border-radius:8px;background:var(--surface);padding:9px 16px;min-height:44px;cursor:pointer}
  button:hover{background:var(--hover)}
  button:disabled{opacity:.6;cursor:default}
  button:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  .transcribe,.download{border-radius:999px;margin-top:6px;font-size:12px;font-weight:600;min-height:32px;padding:4px 12px}
  .download{background:var(--text);border-color:var(--text);color:var(--surface)}
  .download:hover{opacity:.85;background:var(--text)}
  .download[data-state=error]{background:var(--error-bg);border-color:var(--error-border);color:var(--error)}
  .download_error{font-size:14px;line-height:1.6;padding:12px;max-width:360px;order:2;flex-basis:100%}
  [hidden]{display:none!important}
  dialog{position:fixed;inset:0;margin:auto;padding:0;width:min(560px,calc(100vw - 32px));max-width:none;max-height:calc(100dvh - 48px);border:1px solid var(--border);border-radius:16px;background:var(--surface);color:var(--text);font:15px/1.6 system-ui,sans-serif;text-align:left;direction:ltr;box-shadow:0 20px 70px #0004;overflow:hidden}
  dialog::backdrop{background:#10182880}
  section{display:flex;flex-direction:column;max-height:calc(100dvh - 50px);overflow-wrap:anywhere}
  section[hidden]{display:none}
  .dialog_header{padding:24px 24px 16px;flex-shrink:0}
  .title{margin:0;font-size:20px;line-height:1.3;font-weight:700}
  .dialog_body{padding:0 24px 20px;overflow:auto;min-height:0;overscroll-behavior:contain}
  .status{margin:0 0 16px;font-size:16px;font-weight:600;line-height:1.5}
  .status:empty{display:none}
  p{margin:12px 0;color:var(--muted)}
  label{display:block;color:var(--muted);font-size:14px;font-weight:600}
  select{display:block;width:100%;min-height:44px;margin:6px 0 20px;border:1px solid var(--border);border-radius:8px;padding:9px 12px;background:var(--surface);font-size:15px;font-weight:400}
  .text{white-space:pre-wrap;unicode-bidi:plaintext;color:var(--text);font-size:16px;line-height:1.75;user-select:text;padding:16px;background:var(--subtle);border-radius:10px;margin-bottom:0}
  .error{color:var(--error);background:var(--error-bg);border:1px solid var(--error-border);border-radius:8px;padding:14px 16px;font-size:15px}
  .primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}
  .primary:hover{background:#6145b2}
  .dialog_actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:16px 24px;border-top:1px solid var(--border);flex-shrink:0}
  .dialog_actions .exit{margin-left:auto}
  progress{display:block;width:100%;height:10px;margin:16px 0;accent-color:var(--accent)}
  summary{cursor:pointer}
  @media(prefers-color-scheme:dark){:host{--surface:#1c2028;--text:#edf0f7;--muted:#bbc3d2;--border:#465064;--subtle:#272e3b;--hover:#30394a;--accent:#8061cf;--error:#ffb4ab;--error-bg:#401f24;--error-border:#82434a}}
  @media(max-width:400px){.dialog_header{padding:20px 20px 16px}.dialog_body{padding:0 20px 16px}.dialog_actions{padding:16px 20px}.dialog_actions>button{flex:1 1 auto}}
`
