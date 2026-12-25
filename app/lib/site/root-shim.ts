// Lead forms post to `/_forms/<form>` from the address root (lib/publish). On an
// instance of one address a site sits under a path, so that root is the panel's: this
// script, put ahead of the page's own, sends those calls under the site's root instead.
//
// Under a viewer key the page runs in the panel's frame (lib/site/frame-page.ts): the
// same script tells the frame where the page is and what it is called, and sends a
// link that leaves the site to the whole tab. Opened as a tab itself, the page moves
// to its clean address, where the panel decides and frames it.

import { LEAD_SUBMIT_PREFIX } from "@/lib/publish";

import { injectIntoHead } from "@/lib/html-inject";

// The frame's side of the panel's page; R is the root, C the root without its key.
const FRAME_BRIDGE =
  "var C=R.replace(/\\/~[^/]*$/,'');if(C!==R){" +
  "if(window.top===window){location.replace(C+location.pathname.slice(R.length)+location.search+location.hash);return}" +
  "var s=function(){var p=location.pathname;if(p.indexOf(R)!==0)return;" +
  "parent.postMessage({birta:'page',root:R,path:(p.slice(R.length)||'/')+location.search+location.hash,title:document.title},'*')};" +
  "addEventListener('pageshow',s);addEventListener('hashchange',s);addEventListener('popstate',s);" +
  "['pushState','replaceState'].forEach(function(m){var o=history[m];history[m]=function(){var r=o.apply(this,arguments);s();return r}});" +
  "document.addEventListener('DOMContentLoaded',function(){var t=document.querySelector('title');" +
  "if(t)new MutationObserver(s).observe(t,{childList:true,characterData:true,subtree:true});s()});" +
  "document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;" +
  "if(!a||a.target||a.hasAttribute('download'))return;var u;try{u=new URL(a.href,location.href)}catch(x){return}" +
  "if(u.protocol!=='http:'&&u.protocol!=='https:')return;" +
  "if(u.origin===location.origin&&u.pathname.indexOf(R+'/')===0)return;a.target='_top'},true);" +
  // A form that posts off the site takes the whole tab too, as a link would; the button
  // that sent it may name its own address and target.
  "document.addEventListener('submit',function(e){var m=e.target,b=e.submitter;if(!m)return;" +
  "if(m.getAttribute('target')||(b&&b.getAttribute('formtarget')))return;" +
  "var a=b&&b.hasAttribute('formaction')?b.getAttribute('formaction'):m.getAttribute('action');var u;" +
  "try{u=new URL(a||location.href,location.href)}catch(x){return}" +
  "if(u.origin===location.origin&&u.pathname.indexOf(R+'/')===0)return;" +
  "if(b&&b.hasAttribute('formaction'))b.setAttribute('formtarget','_top');else m.setAttribute('target','_top')},true)}";

/** The script that puts a site's form posts under its root. */
function shimTag(root: string): string {
  // The root is a bare path (checked by the caller), so it cannot leave the literal.
  return (
    "<script>(function(){" +
    `var R=${JSON.stringify(root)},P="/${LEAD_SUBMIT_PREFIX}/";` +
    "function f(u){if(typeof u==='string')return u.indexOf(P)===0?R+u:u;" +
    "if(u instanceof URL&&u.origin===location.origin&&u.pathname.indexOf(P)===0)return new URL(R+u.pathname+u.search,location.href);return u}" +
    "var F=window.fetch;if(F)window.fetch=function(i,o){return F.call(this,f(i),o)};" +
    "var X=window.XMLHttpRequest;if(X){var O=X.prototype.open;X.prototype.open=function(){var a=Array.prototype.slice.call(arguments);a[1]=f(a[1]);return O.apply(this,a)}}" +
    FRAME_BRIDGE +
    "})();</script>"
  );
}

/** The page with its form posts kept under the site's root; as it is on a site's own host. */
export function keepUnderRoot(page: Uint8Array<ArrayBuffer>, root: string): Uint8Array<ArrayBuffer> {
  if (root === "") return page;
  if (/[^A-Za-z0-9._~/-]/.test(root)) throw new Error(`Site root must be a bare URL path: ${root}`);
  return injectIntoHead(page, shimTag(root));
}
