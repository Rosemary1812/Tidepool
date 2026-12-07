export type Submission = { action: string; data: unknown };

export function parseSubmission(raw: string, token: string): Submission | null {
  if (raw.length > 32768) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || !("token" in value) || value.token !== token
      || !("action" in value) || typeof value.action !== "string"
      || !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(value.action)
      || !("data" in value)) return null;
    return { action: value.action, data: value.data };
  } catch { return null; }
}

function scriptJSON(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

// The generated document never shares an origin with the trusted outer page.
// Its inherited CSP cannot be relaxed by adding or removing its own meta tags.
export function genuiPage(html: string, state: unknown, token: string): string {
  const bridge = `<script>Object.defineProperty(window,'tidepool',{value:Object.freeze({state:${scriptJSON(state)},submit(action,data){parent.postMessage({kind:'tidepool-submit',action,data},'*')}})});<\/script>`;
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'self'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body,iframe{margin:0;width:100%;height:100%;border:0}body{overflow:hidden}</style></head><body>
<iframe id="page" sandbox="allow-scripts" allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"></iframe>
<script>(()=>{const frame=document.getElementById('page');const token=${scriptJSON(token)};
window.addEventListener('message',event=>{if(event.source!==frame.contentWindow)return;const v=event.data;
if(!v||v.kind!=='tidepool-submit'||typeof v.action!=='string')return;
try{const raw=JSON.stringify({token,action:v.action,data:v.data});if(raw.length<=32768)window.nsh.postMessage(raw)}catch{}});
frame.srcdoc=${scriptJSON(bridge + html)};})();<\/script></body></html>`;
}
