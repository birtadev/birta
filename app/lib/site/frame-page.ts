// The page a site opens in on an instance of one address: a page of the panel
// whose address stays the clean one, holding the site full-size in a sandboxed frame.
// The viewer key lives only in the frame's address. The site's page tells the frame
// where it is (lib/site/root-shim.ts), and the address and the tab's title follow it.

import { randomBytes } from "node:crypto";

// What a framed page may do: as the sandbox of its own answers (path-site.ts), and a
// link the reader follows may take the whole tab, for a link that leaves the site.
export const FRAME_SANDBOX_TOKENS =
  "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-top-navigation-by-user-activation";

/** Text set into HTML: an attribute value or element content. */
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * The panel's page for a site's page: `root` is the clean root (`/s/<project>`),
 * `keyRoot` the root with the key, `page` the page inside the site with its query, and
 * `proof` what the menu in the frame asks for (path-site.ts proofFor): only this page,
 * served to the browser the decision was made for, holds it.
 */
export function framePage(title: string, root: string, keyRoot: string, page: string, proof: string): Response {
  const nonce = randomBytes(16).toString("base64");
  // The frame reports a path inside the site; only that, resolved and still under the
  // site's root, goes into the bar — never another address. A reload asked by the frame (its key ran out, access changed) is
  // done once in a while, so a decision that keeps disagreeing cannot spin.
  const script =
    "(function(){" +
    `var R=${JSON.stringify(root)},K=${JSON.stringify(keyRoot)},P=${JSON.stringify(proof)},f=document.getElementById("birta-frame");` +
    "addEventListener('message',function(e){" +
    "if(e.source!==f.contentWindow||!e.data||typeof e.data!=='object')return;var d=e.data;" +
    "if(d.birta==='page'&&d.root===K&&typeof d.path==='string'&&d.path.charAt(0)==='/'){var u;try{u=new URL(R+d.path,location.href)}catch(x){u=null}" +
    "if(u&&u.origin===location.origin&&u.pathname.indexOf(R+'/')===0){history.replaceState(history.state,'',u.pathname+u.search+u.hash);" +
    "if(typeof d.title==='string'&&d.title!=='')document.title=d.title}}" +
    // Every document in the sandboxed frame has the origin "null", so the frame proves
    // it is the site's page by naming the key in its own address — a page the frame
    // was sent off to does not know it.
    "if(d.birta==='proof?'&&d.root===K)f.contentWindow.postMessage({birta:'proof',proof:P},'*');" +
    "if(d.birta==='reload'){var k='birta-reframe',t=0;try{t=+sessionStorage.getItem(k)||0}catch(x){}" +
    "if(Date.now()-t<10000)return;try{sessionStorage.setItem(k,String(Date.now()))}catch(x){}location.reload()}" +
    "})})();";
  const html =
    "<!doctype html><html><head><meta charset=\"utf-8\">" +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>${escapeHtml(title)}</title>` +
    `<link rel="icon" href="${escapeHtml(`${keyRoot}/favicon.ico`)}">` +
    "<style>html,body{margin:0;height:100%;overflow:hidden}" +
    "iframe{display:block;border:0;width:100%;height:100%}</style></head><body>" +
    `<iframe id="birta-frame" src="${escapeHtml(`${keyRoot}${page}`)}" sandbox="${FRAME_SANDBOX_TOKENS}"` +
    ' allow="fullscreen; clipboard-write" allowfullscreen></iframe>' +
    `<script nonce="${nonce}">${script}</script></body></html>`;
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      // Nothing frames this page: a frame inside a frame would only ever be a loop. The
      // frame itself may go anywhere the site sends it — a script, a form, a redirect.
      "Content-Security-Policy":
        `default-src 'none'; frame-src 'self' https: http:; img-src 'self'; style-src 'unsafe-inline'; ` +
        `script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "X-Robots-Tag": "noindex",
    },
  });
}

/**
 * What a framed page gets when the frame can no longer open it on its key — the key
 * ran out, or the site asks for a sign-in or a password: the panel's page reloads and
 * decides afresh at the clean address. Opened as a tab, it goes there itself.
 */
export function reframePage(cleanUrl: string): Response {
  const html =
    "<!doctype html><html><head><meta charset=\"utf-8\"></head><body><script>" +
    `if(window.top===window)location.replace(${JSON.stringify(cleanUrl).replace(/</g, "\\u003c")});` +
    "else parent.postMessage({birta:'reload'},'*');" +
    "</script></body></html>";
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}
