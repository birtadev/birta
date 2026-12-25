// The look of a document page.

// One look for every document on every address, in both colour schemes: Birta's own
// (the product's zinc neutrals, its deep-teal accent, an article's reading rhythm and
// its headings set tight). Kept small and self-contained: the page loads nothing but
// the document's own pictures, so the product's faces are named first and the
// visitor's system faces stand in wherever they are not installed.
export const PAGE_STYLE = `
:root{color-scheme:light dark;--bg:#ffffff;--fg:#09090b;--text:rgb(9 9 11/.9);--muted:#71717a;--soft:#f4f4f5;--line:#e4e4e7;--accent:#0f766e;--select:rgb(15 118 110/.16)}
@media (prefers-color-scheme:dark){:root{--bg:#09090b;--fg:#fafafa;--text:rgb(250 250 250/.9);--muted:#a1a1aa;--soft:#18181b;--line:rgb(255 255 255/.1);--accent:#5eead4;--select:rgb(94 234 212/.2)}}
*{box-sizing:border-box}
html{background:var(--bg);color:var(--fg);-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;font:16px/1.75 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
::selection{background:var(--select)}
main{max-width:44rem;margin:0 auto;padding:4rem 1.25rem 6rem}
@media (max-width:640px){main{padding:2.5rem 1rem 4rem}}
article{overflow-wrap:break-word;color:var(--text)}
article>:first-child{margin-top:0}
h1,h2,h3,h4,h5,h6{color:var(--fg);line-height:1.25;margin:2.25rem 0 .75rem;scroll-margin-top:1.5rem}
h1,h2{font-family:"Space Grotesk",Manrope,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-weight:600;letter-spacing:-.025em}
h1{font-size:2.25rem;line-height:1.15;margin-bottom:1.25rem}
h2{font-size:1.5rem}
h3{font-size:1.25rem;font-weight:500}
h4{font-size:1rem;font-weight:600}
h5,h6{font-size:.875rem;font-weight:600;color:var(--muted)}
@media (max-width:640px){h1{font-size:1.875rem}h2{font-size:1.375rem}}
p,ul,ol,blockquote,pre,table,figure{margin:0 0 1rem}
ul,ol{padding-left:1.5rem}
li{padding-left:.25rem}
li+li,li>ul,li>ol{margin-top:.5rem}
li>ul,li>ol{margin-bottom:0}
li>p{margin:.5rem 0}
li::marker{color:var(--muted)}
strong{color:var(--fg);font-weight:600}
a{color:var(--fg);font-weight:500;text-decoration:underline;text-decoration-color:var(--accent);text-decoration-thickness:1px;text-underline-offset:4px;transition:text-decoration-thickness .15s}
a:hover{text-decoration-thickness:2px}
a:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}
blockquote{padding-left:1rem;border-left:2px solid var(--line);color:var(--muted);font-style:italic}
code,pre{font-family:"Geist Mono","JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
code{font-size:.875em;background:var(--soft);padding:.125rem .375rem;border-radius:6px}
pre{font-size:.875rem;line-height:1.6;background:var(--soft);border:1px solid var(--line);padding:.625rem .875rem;border-radius:8px;overflow-x:auto}
pre code{font-size:inherit;background:none;padding:0;border-radius:0}
table{display:block;width:fit-content;max-width:100%;overflow-x:auto;border-collapse:separate;border-spacing:0;border:1px solid var(--line);border-radius:10px;font-size:.875rem;margin:1.5rem 0}
th,td{padding:.75rem 1rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;line-height:1.5}
th{color:var(--fg);font-weight:600;background:var(--soft);white-space:nowrap}
tr:last-child>td{border-bottom:0}
img{max-width:100%;height:auto;border-radius:10px}
hr{border:0;border-top:1px solid var(--line);margin:2.5rem 0}
del{color:var(--muted)}
input[type=checkbox]{appearance:none;-webkit-appearance:none;width:1rem;height:1rem;margin:0 .5em 0 -1.5em;vertical-align:-.15em;border:1px solid var(--muted);border-radius:4px;background:var(--bg) center/.75rem no-repeat}
input[type=checkbox]:checked{border-color:var(--accent);background-color:var(--accent);background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.5 8.5l3 3 6-7' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")}
@media (prefers-color-scheme:dark){input[type=checkbox]:checked{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.5 8.5l3 3 6-7' fill='none' stroke='%2309090b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")}}
li:has(>input[type=checkbox]){list-style:none}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.footnotes{margin-top:3rem;padding-top:1.5rem;border-top:1px solid var(--line);font-size:.875rem;color:var(--muted)}
@media (prefers-reduced-motion:reduce){a{transition:none}}
`.trim();
