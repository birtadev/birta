// The look of the richer parts of a document page: markup an author writes, the
// collapsible block, the property table, diagrams and the diagram window. Kept apart
// from the base look (page-style.ts) only for size; the two are one stylesheet.

// A chevron drawn as a mask, so a collapsible block the author wrote carries one with
// no markup of ours inside it.
const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m9 6 6 6-6 6'/%3E%3C/svg%3E")`;

// The document is a stacking context of its own (isolation above), so nothing an
// author's style stacks can rise over what the page puts outside it. The window is
// under the review widget (its host sits at the top layer) and the site's mark.
const WINDOW_LAYER = 2147400000;

export const RICH_STYLE = `
article[data-birta-doc]{position:relative;isolation:isolate}
article[data-birta-doc] [style]{max-width:100%}
kbd{font-family:"Geist Mono","JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.875em;background:var(--soft);padding:.125rem .375rem;border-radius:6px;border:1px solid var(--line);color:var(--fg)}
mark{background:var(--select);color:var(--fg);padding:0 .15em;border-radius:3px}
abbr[title]{text-decoration:underline dotted var(--muted);text-underline-offset:3px;cursor:help}
sup,sub{font-size:.7em;line-height:0}
dl{margin:0 0 1rem}dt{color:var(--fg);font-weight:600}dd{margin:0 0 .5rem 1.25rem}
td+td,th+th{border-left:1px solid var(--line)}
figcaption{font-size:.875rem;color:var(--muted);margin-top:.5rem}
article details:not(.props){border:1px solid var(--line);border-radius:10px;margin:0 0 1rem;padding:0 1rem}
article details:not(.props)>summary{list-style:none;display:flex;align-items:center;gap:.5rem;min-height:44px;margin:0 -1rem;padding:.5rem 1rem;cursor:pointer;color:var(--fg);font-weight:500;border-radius:9px}
article details:not(.props)>summary::-webkit-details-marker{display:none}
article details:not(.props)>summary::before{content:"";flex:none;width:16px;height:16px;background:var(--muted);-webkit-mask:${CHEVRON} center/contain no-repeat;mask:${CHEVRON} center/contain no-repeat;transition:transform .2s cubic-bezier(.23,1,.32,1)}
article details:not(.props)>summary:hover{background:var(--soft)}
article details:not(.props)[open]>summary{margin-bottom:1rem;border-bottom:1px solid var(--line);border-bottom-left-radius:0;border-bottom-right-radius:0}
article details:not(.props)[open]>summary::before{transform:rotate(90deg)}
summary:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.props{position:relative;margin:0 0 2.5rem;border:1px solid var(--line);border-radius:14px;font-size:14px;line-height:20px;color:var(--fg)}
.props>summary{list-style:none;display:flex;align-items:center;gap:8px;min-height:44px;padding:0 6px 0 10px;border-radius:13px;cursor:pointer}
.props>summary::-webkit-details-marker{display:none}
.props>summary:hover{background:var(--soft)}
.props-peek{flex:1;min-width:0;display:flex;gap:6px;overflow:hidden;-webkit-mask-image:linear-gradient(90deg,#000 88%,transparent);mask-image:linear-gradient(90deg,#000 88%,transparent)}
.prop-chip,.prop-pill{display:inline-flex;align-items:center;flex:none;gap:6px;height:24px;padding:0 9px;border-radius:999px;background:var(--soft);color:var(--fg);font-size:12px;font-weight:500;white-space:nowrap}
.prop-chip{padding-left:7px}
.prop-pill{margin:0 4px 4px 0}
.prop-icon{width:14px;height:14px;flex:none;color:var(--muted);stroke-width:1.75}
.props-sign{flex:none;width:32px;height:32px;padding:8px;border-radius:8px;color:var(--muted);transition:transform .2s cubic-bezier(.23,1,.32,1)}
.props[open]>summary{position:absolute;top:6px;right:6px;z-index:1;min-height:0;padding:0;border-radius:8px}
.props[open]>summary .props-peek{display:none}
.props[open] .props-sign{transform:rotate(180deg)}
.props>table{display:block;width:auto;max-width:none;overflow:visible;border:0;border-radius:0;margin:0;padding:6px;font-size:inherit}
.props>table>tbody{display:block}
.props>table>tbody>tr{display:grid;grid-template-columns:16px 144px minmax(0,1fr);align-items:start;gap:8px;padding:6px 10px;border-radius:8px}
.props>table>tbody>tr:first-child{padding-right:44px}
.props>table>tbody>tr:hover{background:var(--soft)}
.props>table>tbody>tr>th,.props>table>tbody>tr>td{padding:0;border:0;background:none;line-height:20px}
.props>table>tbody>tr>th{color:var(--muted);font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:4px}
.props .prop-kind{display:flex;align-items:center;height:20px}
.props .prop-kind .prop-icon{width:16px;height:16px}
[data-birta-prop-value]{min-width:0;overflow-wrap:anywhere}
.props>table>tbody>tr[data-birta-prop-kind=text]>[data-birta-prop-value]{white-space:pre-line}
.prop-check{display:inline-block;width:16px;height:16px;margin-right:6px;vertical-align:-3px;border:1px solid var(--muted);border-radius:4px}
.prop-check.on{border-color:var(--accent);background:var(--accent) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.5 8.5l3 3 6-7' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/12px no-repeat}
.prop-nested{max-width:100%;overflow-x:auto}
.props .prop-nested table{display:table;width:auto;padding:0;border:1px solid var(--line);border-radius:10px;border-collapse:separate;border-spacing:0;font-size:13px;line-height:18px}
.props .prop-nested th,.props .prop-nested td{padding:6px 12px;border:0;border-bottom:1px solid var(--line);white-space:nowrap}
.props .prop-nested th{background:var(--soft);color:var(--muted);font-weight:500;font-size:12px}
.props .prop-nested td+td,.props .prop-nested th+th{border-left:1px solid var(--line)}
.props .prop-nested tr:last-child>td{border-bottom:0}
.prop-pairs{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 12px;margin:0}
.prop-pairs dt{font-weight:400;color:var(--muted)}.prop-pairs dd{margin:0}
.prop-source,.props-raw code{white-space:pre;display:block;overflow-x:auto}
@media (max-width:640px){.props>table>tbody>tr{grid-template-columns:16px minmax(0,1fr)}.props>table>tbody>tr>td[data-birta-prop-value]{grid-column:2}}
.dg-btn,figure[data-birta-diagram]>[data-birta-control]{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;min-width:32px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--muted);font:500 13px/1 Inter,ui-sans-serif,system-ui,sans-serif;cursor:pointer;transition:color .15s,background-color .15s}
.dg-btn:hover:not(:disabled),figure[data-birta-diagram]>[data-birta-control]:hover{color:var(--fg);background:var(--soft)}
.dg-btn:active:not(:disabled),figure[data-birta-diagram]>[data-birta-control]:active{transform:scale(.97)}
.dg-btn:focus-visible,figure[data-birta-diagram]>[data-birta-control]:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.dg-btn:disabled{opacity:.4;cursor:default}
.dg-icon-only{padding:0;width:32px}
.dg-icon{width:14px;height:14px;flex:none}
[data-birta-control][hidden],figure[data-birta-diagram]>[data-birta-control][hidden]{display:none}
figure[data-birta-diagram]{position:relative;margin:1.5rem 0}
figure[data-birta-diagram][data-birta-wide]{padding-top:2.75rem}
figure[data-birta-diagram]>[data-birta-control]{position:absolute;top:0;right:0}
.dg-canvas svg{display:block;max-width:100%;height:auto;margin:0 auto}
.dg-failed{margin:0 0 .5rem;font-size:.875rem;color:var(--muted)}
.dg-source{margin:0}
.dg-fallback{max-height:none}
figure[data-birta-diagram]:not([data-birta-diagram=drawn]):not([data-birta-diagram=failed])>.dg-fallback{max-height:0;overflow:hidden;visibility:hidden;animation:dg-reveal 0s linear 10s forwards}
figure[data-birta-diagram=drawn]>.dg-fallback,figure[data-birta-diagram=failed]>.dg-canvas{display:none}
@keyframes dg-reveal{to{max-height:none;overflow:visible;visibility:visible}}
html.dg-locked{overflow:hidden}
.dg-window{position:fixed;inset:0;z-index:${WINDOW_LAYER};display:flex;padding:24px}
.dg-window[hidden]{display:none}
.dg-backdrop{position:absolute;inset:0;background:rgb(9 9 11/.55)}
.dg-dialog{position:relative;flex:1;min-width:0;display:flex;flex-direction:column;background:var(--bg);border:1px solid var(--line);border-radius:14px;box-shadow:0 1px 2px rgb(9 9 11/.08),0 24px 64px -12px rgb(9 9 11/.35);overflow:hidden;animation:dg-in .22s cubic-bezier(.23,1,.32,1) both}
@keyframes dg-in{from{opacity:0;transform:scale(.97)}}
.dg-bar{display:flex;align-items:center;gap:8px;height:56px;padding:0 12px 0 20px;border-bottom:1px solid var(--line);flex:none}
.dg-title{flex:1;min-width:0;font:600 15px/1.2 "Space Grotesk",Manrope,ui-sans-serif,system-ui,sans-serif;letter-spacing:-.01em;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dg-zoom{min-width:48px;text-align:center;font:500 13px/1 Inter,ui-sans-serif,system-ui,sans-serif;color:var(--muted);font-variant-numeric:tabular-nums}
.dg-sep{width:1px;height:20px;background:var(--line);margin:0 4px}
.dg-stage{flex:1;min-height:0;overflow:auto;display:grid;place-items:center;padding:32px;background:var(--soft)}
.dg-stage svg{display:block;max-width:none}
@media (max-width:640px){.dg-window{padding:0}.dg-dialog{border-radius:0}.dg-bar{padding-left:12px}.dg-stage{padding:16px}}
@media (prefers-reduced-motion:reduce){.dg-dialog{animation:none}.dg-btn,.props-sign,article details>summary::before{transition:none}}
`.trim();
