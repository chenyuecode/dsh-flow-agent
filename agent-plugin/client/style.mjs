import { appearance } from './appearance.mjs'

export const styles = `
${appearance}
.sfa-root [data-dsh-part="progress"] { display: grid; min-width: 0; gap: .45em; padding-block: .3em; }
.sfa-root [data-dsh-part="progress"] > [data-dsh-part="meta"] {
  display: flex; justify-content: space-between; align-items: baseline; gap: 4px 12px; flex-wrap: wrap;
  font-variant-numeric: tabular-nums; color: var(--dsh-muted); overflow-wrap: anywhere;
}
.sfa-root [role="progressbar"] {
  height: max(6px,.38em); overflow: hidden; border-radius: 1em;
  background: color-mix(in srgb, var(--dsh-focus) 15%, var(--dsh-surface));
}
.sfa-root [role="progressbar"] > span {
  display: block; height: 100%; border-radius: inherit; background: var(--dsh-focus); transition: width .2s;
}
.sfa-root [data-measured="false"] [role="progressbar"] > span {
  width: 38%; animation: sfa-progress 1.45s ease-in-out infinite alternate;
}
@keyframes sfa-progress { from { transform: translateX(0); } to { transform: translateX(163%); } }
@media (prefers-reduced-motion: reduce) {
  .sfa-root [role="progressbar"] > span { transition: none; }
  .sfa-root [data-measured="false"] [role="progressbar"] > span {
    animation: none; width: 100%;
    background: repeating-linear-gradient(120deg,var(--dsh-focus) 0 6px,transparent 6px 12px);
  }
}


.sfa-root {
  --sfa-rule: color-mix(in srgb, var(--dsh-border) 70%, transparent);
  --sfa-tint: color-mix(in srgb, var(--dsh-focus) 13%, transparent);
  --sfa-press: color-mix(in srgb, var(--dsh-focus) 22%, transparent);
  --sfa-gutter: clamp(14px, 1.7cqi, 28px);
  --sfa-heading: var(--dsh-display-font, inherit);
  display:flex; width:100%; height:100%; min-width:0; min-height:0; container-type:inline-size;
  font-family:system-ui, -apple-system, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif;
  text-align:left;
}
.sfa-root *, .sfa-root *::before, .sfa-root *::after { box-sizing:border-box; }
.sfa-root :is(h1,h2,h3,p,form,fieldset) { margin:0; }
.sfa-root :is(h1,h2,h3) { line-height:1.38; color:inherit; font-weight:650; overflow-wrap:anywhere; }
.sfa-root :is(h1,h2) { font-family:var(--sfa-heading); }
.sfa-root :is(button, select, input, textarea) { font-family:inherit; letter-spacing:normal; margin:0; }
.sfa-root :is(input,textarea,select) {
  min-width:0; max-width:100%; padding:.5em .68em; line-height:1.55; border:1px solid var(--dsh-border);
  background:var(--dsh-surface); color:var(--dsh-text); border-radius:.64em;
}
.sfa-root input:not([type=checkbox]) { min-height:var(--dsh-control-height); }
.sfa-root :is(input,textarea)::placeholder { color:var(--dsh-muted); opacity:.88; }
.sfa-root select { cursor:pointer; text-overflow:ellipsis; }
.sfa-root select:hover:not(:disabled) { border-color:var(--dsh-focus); }
.sfa-root svg { flex-shrink:0; }
.sfa-root [hidden] { display:none; }
.sfa-root .sfa-button { border:1px solid var(--dsh-tool-border); appearance:none; flex:none; }
.sfa-root .sfa-button svg { width:1.18em; height:1.18em; }
.sfa-root[data-dsh-theme] .sfa-button[aria-pressed="true"] { color:var(--dsh-focus); border-color:currentColor; background:var(--dsh-raised); box-shadow:inset 0 0 0 1px currentColor; }
.sfa-root .sfa-button[data-icon-only] { padding:.35em; min-width:var(--dsh-control-height); }
.sfa-root .sfa-primary svg { color:currentColor; }
.sfa-root .sfa-tools .sfa-button svg { color:currentColor; }
.sfa-root .sfa-workspace {
  display:flex; flex-direction:column; width:100%; min-width:0; min-height:0; overflow:auto; background:var(--dsh-panel);
}
:where(.sfa-root) .sfa-topbar, :where(.sfa-root) .sfa-brand, :where(.sfa-root) .sfa-tools, :where(.sfa-root) .sfa-wordmark, :where(.sfa-root) .sfa-session-actions, :where(.sfa-root) .sfa-pane-head,
:where(.sfa-root) .sfa-pane-heading, :where(.sfa-root) .sfa-map-heading-actions, :where(.sfa-root) .sfa-status-line, :where(.sfa-root) .sfa-session-select, :where(.sfa-root) .sfa-compose-actions {
  display:flex; align-items:center; min-width:0; gap:8px;
}
:where(.sfa-root) .sfa-topbar {
  flex:none; justify-content:space-between; flex-wrap:wrap; gap:10px 20px;
  background:var(--dsh-panel);
  padding:clamp(12px,1.4cqi,23px) var(--sfa-gutter); border-bottom:1px solid var(--sfa-rule);
}
:where(.sfa-root) .sfa-brand { gap:.65em; font-size:var(--dsh-title-size); font-family:var(--sfa-heading); }
:where(.sfa-root) .sfa-wordmark { gap:.34em; flex:none; font-size:1.04em; font-weight:750; letter-spacing:.02em; white-space:nowrap; }
:where(.sfa-root) .sfa-wordmark svg { width:1.97em; height:.95em; }
:where(.sfa-root) .sfa-brand::before { content:""; width:1px; height:1em; background:currentColor; opacity:.7; order:1; }
:where(.sfa-root) .sfa-brand h1 { order:2; letter-spacing:.018em; }
:where(.sfa-root) .sfa-tools, :where(.sfa-root) .sfa-map-heading-actions, :where(.sfa-root) .sfa-session-actions { flex-wrap:wrap; }
:where(.sfa-root) .sfa-tools { gap:10px; }
.sfa-root .sfa-tools [data-dsh-part="display"] { margin-inline-end:.33em; }
:where(.sfa-root) .sfa-trail { flex:none; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px; padding:6px var(--sfa-gutter); border-bottom:1px solid var(--sfa-rule); }
:where(.sfa-root) .sfa-trail ol { display:flex; align-items:center; flex-wrap:wrap; gap:3px 8px; min-width:0; margin:0; padding:0; list-style:none; }
:where(.sfa-root) .sfa-trail li { display:flex; align-items:center; gap:8px; min-width:0; overflow-wrap:anywhere; }
:where(.sfa-root) .sfa-trail li + li::before { content:'›'; color:var(--dsh-muted); }
.sfa-root .sfa-trail li button { padding:3px; border:0; background:none; color:var(--dsh-focus); }
:where(.sfa-root) .sfa-trail button:hover { text-decoration:underline; text-underline-offset:3px; }
:where(.sfa-root) .sfa-trail [aria-current] { font-weight:650; }
:where(.sfa-root) .sfa-split { flex:1 0 0; display:grid; grid-template-columns:minmax(360px,36%) minmax(0,1fr); min-height:560px; min-width:0; }
:where(.sfa-root) .sfa-pane { display:flex; flex-direction:column; min-height:0; min-width:0; overflow:auto; }
:where(.sfa-root) .sfa-chat { border-right:1px solid var(--sfa-rule); background:var(--dsh-panel); }
:where(.sfa-root) .sfa-map { position:relative; background:var(--dsh-bg); }
:where(.sfa-root) .sfa-pane-head { flex:none; justify-content:space-between; flex-wrap:wrap; gap:10px; padding:1.05em var(--sfa-gutter) .8em; }
:where(.sfa-root) .sfa-pane-heading { flex:1 1 max-content; text-wrap:balance; }
:where(.sfa-root) .sfa-pane-heading svg { width:1.25em; height:1.25em; color:var(--dsh-focus); }
:where(.sfa-root) .sfa-map .sfa-pane-heading { flex-basis:11em; }
:where(.sfa-root) .sfa-heading-copy { min-width:0; }
:where(.sfa-root) .sfa-heading-copy p { margin-top:.18em; font-size:var(--dsh-meta-size); color:var(--dsh-muted); overflow-wrap:anywhere; }
.sfa-root :is(.sfa-session-actions,.sfa-map-heading-actions,.sfa-zoom,.sfa-layout-actions,.sfa-row-actions,.sfa-note-actions) .sfa-button { padding:.38em .65em; gap:.35em; }
.sfa-root .sfa-button[data-icon-only] { padding:.3em; }
:where(.sfa-root) .sfa-session-select { flex:none; padding:0 var(--sfa-gutter) 1em; border-bottom:1px solid var(--sfa-rule); gap:12px; }
:where(.sfa-root) .sfa-session-select label, :where(.sfa-root) .sfa-revision { white-space:nowrap; color:var(--dsh-muted); font-size:var(--dsh-meta-size); }
:where(.sfa-root) .sfa-session-select select { flex:1 1 auto; width:100%; }
:where(.sfa-root) .sfa-revision { margin-inline-start:.4em; font-variant-numeric:tabular-nums; }
:where(.sfa-root) .sfa-stage, :where(.sfa-root) .sfa-messages {
  flex:1 1 0; min-height:100px; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin;
  scrollbar-color:var(--dsh-border) transparent;
}
:where(.sfa-root) .sfa-stage { min-height:216px; outline-offset:-3px; overflow-anchor:none; background:var(--dsh-bg); border-top:1px solid var(--sfa-rule); }
.sfa-root .sfa-art button {
  display:grid; place-items:center; padding:0; min-width:0; min-height:0; max-width:none; line-height:1; border-radius:6px;
}
.sfa-root .sfa-art .sfa-node-select[data-shape="diamond"] { border-radius:0; }
.sfa-root .sfa-art button:focus-visible { outline-offset:2px; }
.sfa-root .sfa-art-svg .fc-edge-item > :is(.fc-edge, .fc-crossing-continuity),
.sfa-root .sfa-art-svg .fc-label-leader { stroke:currentColor; }
/* Distinguish branches that share a hue with the main line. Keep the legend in sync. */
.sfa-root[data-dsh-theme="cinnabar"] [data-dsh-flow="reject"] > :is(.fc-edge,.fc-crossing-continuity),
.sfa-root:is([data-dsh-theme="apricot"],[data-dsh-theme="beeswax"]) [data-dsh-flow="supplement"] > :is(.fc-edge,.fc-crossing-continuity) {
  stroke-width:3px;
}
.sfa-root[data-dsh-theme="cinnabar"] .sfa-legend .sfa-rejection,
.sfa-root:is([data-dsh-theme="apricot"],[data-dsh-theme="beeswax"]) .sfa-legend .sfa-supplement {
  border-top-width:3px;
}
.sfa-root .sfa-art-svg .fc-edge-item > path:not([class]), .sfa-root .sfa-art-svg .fc-edge-label text { fill:currentColor; }
.sfa-root .sfa-art-svg .fc-node > :first-child { fill:var(--dsh-surface); stroke:var(--dsh-step-border); }
.sfa-root .sfa-art-svg .fc-node[data-dsh-node="decision"] > :first-child { fill:var(--dsh-raised); stroke:var(--dsh-focus); }
.sfa-root .sfa-art-svg .fc-node[data-dsh-node="correction"] > :first-child { fill:var(--dsh-correction-bg); stroke:var(--dsh-error); }
.sfa-root .sfa-art-svg :is(.fc-text, [data-mind-topic] text) { fill:var(--dsh-text); }
:where(.sfa-root) .sfa-art-svg [data-mind-branch] { --sfa-branch:var(--dsh-focus); }
:where(.sfa-root) .sfa-art-svg [data-mind-branch="1"] { --sfa-branch:var(--dsh-success); }
:where(.sfa-root) .sfa-art-svg [data-mind-branch="2"] { --sfa-branch:var(--dsh-muted); }
:where(.sfa-root) .sfa-art-svg [data-mind-branch="3"] { --sfa-branch:var(--dsh-attention); }
:where(.sfa-root) .sfa-art-svg path[data-mind-branch] { stroke:var(--sfa-branch); }
:where(.sfa-root) .sfa-art-svg [data-mind-topic] rect { fill:var(--dsh-surface); stroke:var(--sfa-branch); }
:where(.sfa-root) .sfa-art-svg [data-mind-branch="root"] rect { fill:var(--dsh-raised); stroke:var(--dsh-focus); }
:where(.sfa-root) .sfa-mind-select { position: absolute; padding: 0; border: 0; border-radius: 8px; background: transparent; cursor: pointer; }
:where(.sfa-root) .sfa-mind-select:not(:disabled):hover, :where(.sfa-root) .sfa-mind-select:focus-visible { outline: 2px solid var(--dsh-focus); outline-offset: 2px; }
:where(.sfa-root) .sfa-mind-select[aria-pressed="true"] { outline: 2px solid var(--dsh-focus); outline-offset: 3px; background: var(--sfa-tint); }
:where(.sfa-root) .sfa-mind-select[data-changed="true"] { box-shadow: 0 0 0 3px var(--dsh-attention); animation: sfa-mind-change 2.4s ease-out 1; }
@keyframes sfa-mind-change { 0%,45% { background: color-mix(in srgb, var(--dsh-attention) 16%, transparent); } 100% { background: transparent; } }
@media (prefers-reduced-motion: reduce) { :where(.sfa-root) .sfa-mind-select[data-changed="true"] { animation: none; } }
.sfa-root .sfa-art-svg [data-mind-topic] text { text-rendering:geometricPrecision; }
/* Inline fold controls share the topic's scale. Only the chevron is painted. */
.sfa-root .sfa-art button.sfa-mind-toggle {
  position:absolute; z-index:3; appearance:none; border:0; background:transparent; color:var(--dsh-focus);
  border-radius:4px; cursor:pointer; touch-action:manipulation;
}
.sfa-root .sfa-art .sfa-mind-toggle:disabled { visibility:hidden; }
.sfa-root .sfa-art .sfa-mind-toggle svg { stroke-width:2.6; stroke-linecap:round; stroke-linejoin:round; }
.sfa-root .sfa-art .sfa-mind-toggle[data-side="left"][aria-expanded="false"] svg { transform:rotate(180deg); }
.sfa-root .sfa-art .sfa-mind-toggle[aria-expanded="true"] svg { transform:rotate(90deg); }
.sfa-root .sfa-art .sfa-mind-toggle:is(:hover,:focus-visible) { background:var(--sfa-tint); outline-offset:-2px; }
/* At reduced zoom a full-size magnetic port would intercept the chevron. */
.sfa-root [data-mind-map] .sfa-art button[data-port] { scale:var(--sfa-mind-port-scale); }
:where(.sfa-root) .sfa-mind-target-path, :where(.sfa-root) .sfa-mind-impact { display: flex; align-items: center; gap: 7px; min-width: 0; }
:where(.sfa-root) .sfa-mind-target-path { color: var(--dsh-focus); font-size: var(--dsh-meta-size); }
:where(.sfa-root) .sfa-mind-target-path>span { min-width: 0; overflow-wrap: anywhere; }
:where(.sfa-root) .sfa-mind-target-path>.sfa-button { margin-left: auto; width: var(--dsh-control-height); padding: 3px; flex: none; }
:where(.sfa-root) .sfa-mind-impact { margin-top: 7px; flex-wrap: wrap; }
:where(.sfa-root) .sfa-mind-impact>span, :where(.sfa-root) .sfa-turn-target { color: var(--dsh-muted); font-size: var(--dsh-meta-size); }
:where(.sfa-root) .sfa-mind-impact .sfa-button { padding: 3px 8px; }
:where(.sfa-root) .sfa-mind-hint { font-size: var(--dsh-meta-size); color: var(--dsh-muted); }
:where(.sfa-root) .sfa-layout-bar { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; padding: 7px 12px; border-top: 1px solid var(--sfa-rule); }
:where(.sfa-root) .sfa-layout-bar p { font-size: var(--dsh-meta-size); }
:where(.sfa-root) .sfa-layout-actions { display: flex; flex-wrap: wrap; gap: 6px; }
:where(.sfa-root) .sfa-layout-actions .sfa-button { padding: 4px 7px; }
:where(.sfa-root) .sfa-plot { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: start; min-width: max-content; min-height: 100%; padding: 16px; }
:where(.sfa-root) .sfa-plot[data-subflow="true"] { align-items: safe center; }
:where(.sfa-root) .sfa-art { position: relative; grid-column: 2; }
:where(.sfa-root) .sfa-art-svg { position: absolute; left: 0; top: 0; }
.sfa-root .sfa-art button.sfa-edge-select {
  position:absolute; padding:0; border:0; appearance:none; background:transparent; cursor:text;
}
.sfa-root .sfa-art button.sfa-edge-select:is(:hover,:focus-visible) { background:var(--sfa-tint); }
.sfa-root [data-empty-edge=true] { cursor:text; stroke-linecap:round; }
.sfa-root [data-empty-edge=true]:is(:hover,:focus-visible) { stroke:var(--dsh-focus); stroke-opacity:.22; outline:none; }
:where(.sfa-root) .sfa-art-svg svg { display: block; width: 100%; height: 100%; max-width: none; }
:where(.sfa-root) .sfa-stage[data-layout-frame="true"] .sfa-art-svg svg { overflow: visible; }
:where(.sfa-root) .sfa-map :is(.sfa-node-select,.sfa-mind-select) { cursor: grab; touch-action: none; user-select: none; }
:where(.sfa-root) .sfa-map[data-layout-busy="true"] .sfa-node-select { cursor: default; }
:where(.sfa-root) .sfa-map .sfa-node-select[data-layout-drag] { z-index: 2; cursor: grabbing; background: var(--sfa-press); box-shadow: 0 0 0 2px var(--dsh-focus); }
:where(.sfa-root) .sfa-map .sfa-node-select[data-layout-drag="blocked"] { cursor: no-drop; background: color-mix(in srgb, var(--dsh-error) 23%, transparent); box-shadow: 0 0 0 2px var(--dsh-error); }
:where(.sfa-root) .sfa-node-select, :where(.sfa-root) .sfa-node-meta { position: absolute; appearance: none; margin: 0; padding: 0; border: 0; cursor: pointer; }
:where(.sfa-root) .sfa-node-select { border-radius: 7px; background: transparent; }
:where(.sfa-root) .sfa-node-select:hover { background: var(--sfa-tint); }
:where(.sfa-root) .sfa-node-select[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--dsh-focus); }
:where(.sfa-root) .sfa-node-select[data-shape="diamond"] { border-radius: 0; clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%); }
:where(.sfa-root) .sfa-node-select[data-shape="diamond"][aria-pressed="true"], :where(.sfa-root) .sfa-node-select[data-shape="diamond"]:focus-visible { background: var(--sfa-press); }
:where(.sfa-root) .sfa-node-meta { z-index: 1; display: grid; place-items: center; border-radius: 5px; color: var(--dsh-muted); background: var(--dsh-panel); }
:where(.sfa-root) .sfa-node-meta svg { width: 94%; height: 94%; stroke-width: 1.8; }
:where(.sfa-root) .sfa-node-meta[data-has-note="true"], .sfa-root [data-flow-node-open] svg { color: var(--dsh-detail); }
:where(.sfa-root) .sfa-button[data-flow-node-info] svg { color: var(--dsh-muted); }
:where(.sfa-root) .sfa-button[data-flow-node-info][data-has-note="true"] svg { color: var(--dsh-detail); }
.sfa-root [data-flow-node-open], .sfa-root [data-flow-context-open][data-has-child="true"] { color: var(--dsh-detail); background: var(--dsh-raised); border-color: var(--dsh-focus); }
.sfa-root [data-flow-context-open][data-has-child="true"] svg { color: var(--dsh-detail); }
:where(.sfa-root) .sfa-node-meta[aria-expanded="true"], :where(.sfa-root) .sfa-node-meta:hover, :where(.sfa-root) .sfa-node-meta:focus-visible { color: var(--dsh-text); background: var(--dsh-raised); }
.sfa-root .sfa-art .sfa-node-meta[data-flow-node-open] { border:1px solid var(--dsh-focus); }
:where(.sfa-root) .sfa-node-context { display: flex; flex: none; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px; min-width: 0; padding: 7px 12px; border-top: 1px solid var(--sfa-rule); }
:where(.sfa-root) .sfa-node-context > span { display: inline-flex; align-items: center; gap: 6px; min-width: 0; color: var(--dsh-muted); font-size: var(--dsh-meta-size); overflow-wrap: anywhere; margin-right:auto; }
:where(.sfa-root) .sfa-node-context > span svg { color: var(--dsh-focus); }
:where(.sfa-root) .sfa-node-context .sfa-button { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
:where(.sfa-root) .sfa-node-error { flex: none; padding: 6px 12px; font-size: var(--dsh-meta-size); }
:where(.sfa-root) .sfa-note-card {
  position: absolute; z-index: 3; top: 68px; right: 8px; display: flex; flex-direction: column;
  overflow: auto; width: min(19em, calc(100% - 16px)); max-height: calc(100% - 24px); padding: 11px;
  border: 1px solid var(--dsh-border); border-radius: 9px;
  background: var(--dsh-raised); box-shadow: 0 8px 26px #07160722; font-size: var(--dsh-body-size); overflow-wrap: anywhere;
}
:where(.sfa-root) .sfa-note-card[data-docked="true"] { position: static; flex: none; width: auto; margin: 4px 8px; max-height: min(345px, 50dvh); }
:where(.sfa-root) .sfa-note-card header { display: flex; flex: none; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 6px; }
:where(.sfa-root) .sfa-note-card h3 { min-width: 0; font-size: var(--dsh-body-size); }
:where(.sfa-root) .sfa-note-card header .sfa-button { min-width: var(--dsh-control-height); padding: 3px; background: transparent; border-color: transparent; }
:where(.sfa-root) .sfa-note-card header .sfa-button:hover { background: var(--dsh-panel); }
:where(.sfa-root) .sfa-note-card form { display: flex; flex-direction: column; min-height: 0; }
:where(.sfa-root) .sfa-note-content { min-height: 0; max-height: 9em; overflow: auto; overscroll-behavior: contain; }
:where(.sfa-root) .sfa-note-card p { white-space: pre-wrap; }
:where(.sfa-root) .sfa-note-card textarea { display: block; min-width: 0; width: 100%; min-height: 4em; max-height: 8em; padding: 6px 8px; resize: vertical; border: 1px solid var(--dsh-border); border-radius: 6px; background: var(--dsh-surface); color: var(--dsh-text); }
:where(.sfa-root) .sfa-note-card textarea::placeholder { color: var(--dsh-muted); }
:where(.sfa-root) .sfa-note-card .sfa-error { margin-top: 5px; }
:where(.sfa-root) .sfa-note-actions { display: flex; flex: none; justify-content: flex-end; gap: 5px; flex-wrap: wrap; margin-top: 7px; }
:where(.sfa-root) .sfa-messages { min-height: 7em; padding: 1.3em var(--sfa-gutter); }
:where(.sfa-root) .sfa-empty { display: grid; min-height: 100%; place-content: center; justify-items: center; text-align: center; padding: 18px; gap: 8px; }
:where(.sfa-root) .sfa-empty p { color: var(--dsh-muted); max-width: 22em; font-size: var(--dsh-meta-size); }
:where(.sfa-root) .sfa-turn { display: grid; gap: 1.2em; padding-bottom: 1.75em; }
:where(.sfa-root) .sfa-turn:last-child { padding-bottom: 0; }
.sfa-root .sfa-turn.sfa-edits { gap:.32em; overflow-wrap:anywhere; }
.sfa-root .sfa-edits header, .sfa-root .sfa-change-caption {
  display:flex; align-items:center; flex-wrap:wrap; gap:.45em;
  color:var(--dsh-muted); font-size:var(--dsh-meta-size);
}
.sfa-root .sfa-edits header { gap:.4em .85em; }
.sfa-root .sfa-edits header>.sfa-button {
  margin-left:auto; min-height:2.2em; padding:.3em .65em; font-size:var(--dsh-meta-size);
}
.sfa-root .sfa-edits .sfa-change-toggle {
  padding:.28em .1em; border:0; border-radius:.35em; min-height:2.2em;
  font-size:inherit; color:var(--dsh-focus); background:none;
}
.sfa-root .sfa-edits .sfa-change-toggle:hover { background:var(--dsh-raised); }
.sfa-root .sfa-change-caption { color:var(--dsh-focus); font-weight:550; }
.sfa-root .sfa-change-toggle[aria-expanded=true] svg:last-child { transform:rotate(90deg); }
.sfa-root .sfa-edits ol { list-style:none; margin:0 0 0 .48em; padding:0 0 0 1em; border-left:1px solid var(--dsh-border); }
.sfa-root .sfa-edits li { display:grid; padding-block:.28em; }
.sfa-root .sfa-edits small { color:var(--dsh-muted); }
:where(.sfa-root) .sfa-message { min-width: 0; overflow-wrap: anywhere; }
:where(.sfa-root) .sfa-message header { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin: 0 0 6px; font-weight: 630; font-size: var(--dsh-meta-size); color: var(--dsh-text); }
:where(.sfa-root) .sfa-message time, :where(.sfa-root) .sfa-message-revision { color: var(--dsh-muted); font-size: var(--dsh-meta-size); font-weight: 500; }
:where(.sfa-root) .sfa-message-revision { color: var(--dsh-focus); padding-left: 6px; }
:where(.sfa-root) .sfa-message-text { white-space: pre-wrap; line-height: 1.65; }
:where(.sfa-root) .sfa-user { justify-self: end; max-width: min(95%, 54ch); border-radius: 1em 1em .2em 1em; background: var(--dsh-raised); padding: .74em 1em; }
:where(.sfa-root) .sfa-assistant { padding: 2px 0; }
:where(.sfa-root) .sfa-assistant header > span:first-child { color: var(--dsh-focus); }
:where(.sfa-root) .sfa-assistant ul, :where(.sfa-root) .sfa-outline ul { margin: 4px 0; padding-inline-start: 23px; }
:where(.sfa-root) .sfa-turn-error { display: grid; justify-items: start; gap: 7px; margin-top: 8px; color: var(--dsh-error); }
:where(.sfa-root) .sfa-composer { flex: none; display: grid; gap: 8px; border-top: 1px solid var(--sfa-rule); background: var(--dsh-panel); padding: .88em var(--sfa-gutter); }
:where(.sfa-root) .sfa-composer textarea { border: 1px solid var(--dsh-border); border-radius: 8px; background: var(--dsh-surface); color: var(--dsh-text); width: 100%; min-width: 0; min-height: 76px; max-height: 210px; padding: 9px 10px; resize: vertical; line-height: 1.5; }
:where(.sfa-root) .sfa-composer textarea::placeholder { color: var(--dsh-muted); }
:where(.sfa-root) .sfa-compose-actions { display: flex; align-items: center; gap: 8px; }
:where(.sfa-root) .sfa-compose-actions .sfa-primary { margin-left: auto; min-width: 68px; }
:where(.sfa-root) .sfa-key-hint { margin-left: auto; color: var(--dsh-muted); font-size: var(--dsh-meta-size); white-space: nowrap; }

:where(.sfa-root) .sfa-recording, :where(.sfa-root) .sfa-recording:hover:not(:disabled) { background: var(--dsh-panel); border-color: var(--dsh-attention); color: var(--dsh-attention); }
:where(.sfa-root) .sfa-recording svg, :where(.sfa-root) .sfa-recording-note { color: var(--dsh-attention); }
:where(.sfa-root) .sfa-map-footer { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; padding: .68em var(--sfa-gutter); border-top: 1px solid var(--sfa-rule); }
:where(.sfa-root) .sfa-legend, :where(.sfa-root) .sfa-zoom { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
:where(.sfa-root) .sfa-legend { gap: 12px; }
:where(.sfa-root) .sfa-legend span, :where(.sfa-root) .sfa-zoom-value { display: inline-flex; align-items: center; gap: 5px; color: var(--dsh-muted); font-size: var(--dsh-meta-size); white-space: nowrap; }
:where(.sfa-root) .sfa-legend i { display: inline-block; width: 16px; border-top: 2px solid var(--dsh-focus); }
:where(.sfa-root) .sfa-legend .sfa-supplement { border-color: var(--dsh-attention); }
:where(.sfa-root) .sfa-legend .sfa-exception { border-top: 2px dashed var(--dsh-reject-line); }
:where(.sfa-root) .sfa-zoom-value { justify-content: center; min-width: 32px; font-variant-numeric: tabular-nums; }
:where(.sfa-root) .sfa-outline { flex: 0 1 auto; max-height: 42%; overflow: auto; border-top: 1px solid var(--sfa-rule); padding: 10px 12px; }
:where(.sfa-root) .sfa-outline h3 { font-size: var(--dsh-meta-size); }
:where(.sfa-root) .sfa-outline .sfa-outline-nodes { display: grid; gap: 5px; list-style: none; padding: 0; }
:where(.sfa-root) .sfa-outline-nodes li { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
:where(.sfa-root) .sfa-outline-nodes .sfa-button { padding: 4px 7px; }
:where(.sfa-root) .sfa-node-text { flex: 1 1 6em; min-width: 0; margin: 0; padding: 4px 5px; border: 1px solid transparent; border-radius: 5px; background: transparent; color: var(--dsh-text); cursor: pointer; text-align: left; overflow-wrap: anywhere; }
:where(.sfa-root) .sfa-node-text:hover, :where(.sfa-root) .sfa-node-text[aria-pressed="true"] { border-color: var(--dsh-focus); background: var(--dsh-surface); }
:where(.sfa-root) .sfa-inline-status, :where(.sfa-root) .sfa-offline { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; font-size: var(--dsh-meta-size); }
:where(.sfa-root) .sfa-offline { padding: 5px 10px; border: 1px solid var(--dsh-border); border-radius: 7px; color: var(--dsh-error); }
:where(.sfa-root) .sfa-muted { color: var(--dsh-muted); }
:where(.sfa-root) .sfa-error { color: var(--dsh-error); }
:where(.sfa-root) .sfa-attention { color: var(--dsh-attention); }
:where(.sfa-root) .sfa-success { color: var(--dsh-success); }
:where(.sfa-root) .sfa-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; white-space: nowrap; clip-path: inset(50%); }
:where(.sfa-root) .sfa-dialog { font: inherit; max-height: 88dvh; overflow: auto; width: min(37em, calc(100vw - 34px)); margin: auto; padding: 0; border: 1px solid var(--dsh-border); border-radius: 13px; color: var(--dsh-text); background: var(--dsh-panel); box-shadow: 0 18px 60px #16220725; }
:where(.sfa-root) .sfa-dialog[data-history-dialog] { width: min(44em, calc(100vw - 34px)); }
:where(.sfa-root) .sfa-mode-strip, :where(.sfa-root) .sfa-row-actions, :where(.sfa-root) .sfa-history-edit, :where(.sfa-root) .sfa-history-confirm { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
:where(.sfa-root) .sfa-mode-strip { gap: 4px; }
:where(.sfa-root) .sfa-mode-strip .sfa-button[aria-pressed="true"] { color: var(--dsh-focus); border-color: var(--dsh-focus); }
:where(.sfa-root) .sfa-history-list { max-height: 44dvh; overflow-y: auto; margin: 0; padding: 0; list-style: none; }
:where(.sfa-root) .sfa-history-item { padding: 10px 1px; border-bottom: 1px solid var(--dsh-border); display:flex; align-items:center; flex-wrap:wrap; gap:8px 14px; }
:where(.sfa-root) .sfa-history-info { display: grid; gap: 3px; min-width: 0; flex: 1 1 170px; }
:where(.sfa-root) .sfa-history-info small { font-size: var(--dsh-meta-size); color: var(--dsh-muted); }
:where(.sfa-root) .sfa-history-name { padding: 0; min-width: 0; border: 0; background: transparent; color: var(--dsh-text); font: inherit; text-align: start; overflow-wrap: anywhere; }
:where(.sfa-root) button.sfa-history-name { color: var(--dsh-focus); cursor: pointer; }
:where(.sfa-root) .sfa-history-edit, :where(.sfa-root) .sfa-history-confirm { flex: 1 1 100%; }
:where(.sfa-root) .sfa-history-edit input { flex: 1 1 170px; }
:where(.sfa-root) .sfa-history-confirm span { flex: 1 1 160px; }
:where(.sfa-root) .sfa-dialog .sfa-danger { color: var(--dsh-error); }
:where(.sfa-root) .sfa-push-start { margin-right: auto; }
:where(.sfa-root) [data-mind-map] .sfa-mind-select:active { cursor:grabbing; }
.sfa-root .sfa-inline-edit {
  position:relative; z-index:3; width:240px; display:grid; grid-template-columns:minmax(0,1fr); gap:6px; align-items:start;
  text-align:left; line-height:1.4; pointer-events:auto;
}
.sfa-root .sfa-inline-edit[data-anchored="true"] { position:absolute; }
.sfa-root[data-dsh-theme] .sfa-inline-edit textarea {
  display:block; width:100%; min-height:2.55em; max-height:7.5em; resize:none; overflow:auto;
  color:var(--dsh-text); background:var(--dsh-surface); border:1px solid var(--dsh-focus);
  padding:.47em .6em; line-height:1.45; text-align:center; font-weight:550; border-radius:.48em;
  box-shadow:0 0 0 1px var(--dsh-focus),0 4px 10px #0815341c;
}
.sfa-root[data-dsh-theme] .sfa-inline-edit textarea:focus-visible { outline:0; box-shadow:0 0 0 2px var(--dsh-focus),0 4px 10px #0815341c; }
.sfa-root .sfa-inline-actions { display:flex; justify-self:center; flex-wrap:wrap; justify-content:center; gap:6px; }
.sfa-root .sfa-inline-edit[data-above=true] .sfa-inline-actions { order:-1; }
.sfa-root[data-dsh-theme] .sfa-inline-actions button.sfa-button {
  display:inline-flex; font-size:var(--dsh-meta-size); min-height:2.25em; padding:.32em .75em;
  line-height:1.3;
}
.sfa-root .sfa-art:has(.sfa-inline-edit) :is(.sfa-node-select,.sfa-mind-select):disabled {
  box-shadow:none; background:transparent; outline:none;
}
.sfa-root .sfa-art-svg [data-editing-label] text { visibility:hidden; }
.sfa-root .sfa-inline-edit [role="alert"] {
  padding:.35em .55em; background:var(--dsh-surface); border-radius:6px; overflow-wrap:anywhere;
}
:where(.sfa-root) .sfa-dialog::backdrop { background: #0e1a155e; }
:where(.sfa-root) .sfa-dialog-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 17px; border-bottom: 1px solid var(--dsh-border); }
:where(.sfa-root) .sfa-dialog-body, :where(.sfa-root) .sfa-model-fields { display: grid; gap: 12px; }
:where(.sfa-root) .sfa-dialog-body { padding: 16px 17px; }
:where(.sfa-root) .sfa-model-current { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 11px; padding: 10px; border: 1px solid var(--dsh-border); border-radius: 7px; background: var(--dsh-surface); }
:where(.sfa-root) .sfa-model-current span { color: var(--dsh-muted); font-size: var(--dsh-meta-size); }
:where(.sfa-root) .sfa-model-current strong { color: var(--dsh-focus); }
:where(.sfa-root) .sfa-field { display: grid; grid-template-columns: 5.4em minmax(0, 1fr); align-items: center; gap: 8px; }
:where(.sfa-root) .sfa-dialog-actions, :where(.sfa-root) .sfa-export-options { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
:where(.sfa-root) .sfa-export-group { display: grid; gap: 9px; }
:where(.sfa-root) .sfa-export-group + .sfa-export-group { border-top: 1px solid var(--sfa-rule); padding-top: 13px; }
:where(.sfa-root) .sfa-export-group h3 { margin: 0; font-size: var(--dsh-body-size); }
:where(.sfa-root) .sfa-export-group p, :where(.sfa-root) .sfa-dialog-body > [role] { overflow-wrap: anywhere; }
:where(.sfa-root) .sfa-dialog-actions { justify-content: end; }
:where(.sfa-root) .sfa-legend .sfa-rejection { border-color:var(--dsh-reject-line); }
:where(.sfa-root) .sfa-legend i { width:1.28em; }
:where(.sfa-root) .sfa-legend span { gap:.42em; }
:where(.sfa-root) .sfa-zoom { margin-left:auto; }
:where(.sfa-root) .sfa-zoom-value { min-width:3.4em; }
.sfa-root .sfa-node-text, .sfa-root button.sfa-history-name { justify-content:flex-start; padding:.2em .4em; text-align:start; }
:where(.sfa-root) .sfa-history-name:hover { text-decoration:underline; text-underline-offset:.22em; }
.sfa-root .sfa-dialog-head h2 { margin-right:auto; }
.sfa-root .sfa-dialog .sfa-danger { color:var(--dsh-error); }
.sfa-root .sfa-dialog :is(.sfa-field,.sfa-dialog-body,.sfa-model-fields) { min-width:0; overflow-wrap:anywhere; grid-auto-columns:minmax(0,1fr); }
.sfa-root .sfa-dialog-head [data-dsh-part="display"] { margin-inline-start:auto; }
:where(.sfa-root) .sfa-dialog-body input[type="checkbox"] { accent-color:var(--dsh-focus); }
.sfa-root .sfa-art .sfa-node-meta { background:transparent; }
.sfa-root .sfa-art .sfa-node-meta[data-has-note=true] svg { fill:var(--dsh-raised); }
.sfa-root .sfa-art .sfa-node-meta:is(:hover,:focus-visible,[aria-expanded=true],[data-flow-node-open]) { background:var(--dsh-raised); }
:where(.sfa-root) .sfa-status-line { flex-wrap:wrap; justify-content:space-between; gap:4px 12px; color:var(--dsh-muted); font-size:var(--dsh-meta-size); }
.sfa-root [data-flow-service] { display:flex; align-items:center; gap:.5em; border:none; border-radius:0; padding:0; background:none; }
:where(.sfa-root) .sfa-status-line i { width:.48em; height:.48em; border-radius:50%; background:currentColor; }
:where(.sfa-root) .sfa-current { overflow-wrap:anywhere; }
:where(.sfa-root) .sfa-current span { white-space:nowrap; }
.sfa-root .sfa-compose-actions .sfa-recording { color:var(--dsh-attention); border-color:currentColor; }
:where(.sfa-root) .sfa-compose-actions { flex-wrap:wrap; }
.sfa-root .sfa-empty-icon { display:grid; place-items:center; width:3em; height:3em; color:var(--dsh-focus); border:1px solid var(--sfa-rule); border-radius:50%; }
:where(.sfa-root) .sfa-empty-icon svg { height:1.45em; width:1.45em; }
.sfa-root[data-dsh-theme] .sfa-empty h3 { font-size:var(--dsh-heading-size); font-family:var(--sfa-heading); }
.sfa-root[data-dsh-theme] .sfa-map-empty[data-dsh-part="empty"] {
  display:grid; grid-template-columns:minmax(0,1fr); justify-items:center; gap:.85em;
  min-height:100%; border-radius:0; font-family:inherit;
}
.sfa-root[data-dsh-theme] .sfa-map-empty h3 { font-size:var(--dsh-title-size); text-wrap:balance; }
.sfa-root .sfa-map-empty .sfa-inline-edit { max-width:100%; }
.sfa-root .sfa-map-empty [role=alert] { color:var(--dsh-error); }
@container qiushan-result (min-width:390px) {
  .sfa-root[data-dsh-theme] .sfa-map-empty[data-dsh-part="empty"]:not([data-dsh-art="off"]) {
    --peak-width:min(39cqi,320px);
    min-height:max(100%,calc(var(--peak-width) * .86 + 1.8em));
    padding-inline:4cqi calc(var(--peak-width) + 8cqi);
    --scene-width:100%;
    background-position:right 8% center,right center,center;
  }
}
.sfa-root[data-dsh-mode="project"] .sfa-split { min-height:590px; }
.sfa-root[data-dsh-mode="project"] .sfa-tools { gap:8px; }
.sfa-root[data-dsh-mode="project"] .sfa-tools .sfa-button { padding-inline:.64em; }
.sfa-root[data-dsh-mode="project"] .sfa-tools [data-dsh-mode-option] { padding-inline:.62em; }
.sfa-root[data-dsh-mode="project"] .sfa-legend { gap:10px; }
.sfa-root[data-dsh-mode="project"] .sfa-legend i { width:1em; }
.sfa-root[data-dsh-mode="project"] .sfa-legend span { gap:.32em; }
.sfa-root[data-dsh-mode="project"] .sfa-session-actions .sfa-button { padding-inline:.44em; }
@container (max-width: 1420px) {
  .sfa-root[data-dsh-mode="project"] .sfa-key-hint { display:none; }
}
@container (max-width: 1140px) {
  :where(.sfa-root) .sfa-key-hint { display:none; }
  :where(.sfa-root) .sfa-topbar { gap:.6em; }
  :where(.sfa-root) .sfa-tools { gap:7px; }
  .sfa-root .sfa-tools .sfa-button { padding-inline:.72em; }
  /* A wrapped header should not push the send button out of a projected window. */
  .sfa-root[data-dsh-mode="project"] .sfa-pane-head { padding-block:.55em; }
  .sfa-root[data-dsh-mode="project"] .sfa-session-select { padding-bottom:.55em; }
  .sfa-root[data-dsh-mode="project"] .sfa-composer { padding-block:.55em; }
  .sfa-root[data-dsh-mode="project"] .sfa-compose-actions .sfa-button[data-dsh-role="secondary"] { padding-inline:.5em; }
  .sfa-root[data-dsh-mode="project"] .sfa-messages { min-height:5em; padding-block:.7em; }
  .sfa-root[data-dsh-mode="project"] .sfa-composer textarea { height:4em; }
}
@container (max-width: 930px) {
  :where(.sfa-root) .sfa-topbar { flex-wrap:wrap; }
  :where(.sfa-root) .sfa-tools { justify-content:flex-start; }
  :where(.sfa-root) .sfa-split { grid-template-columns:minmax(300px,40%) minmax(0,1fr); }
  :where(.sfa-root) .sfa-legend { gap:8px; }
  .sfa-root .sfa-split .sfa-key-hint { display:none; }
}
@container (max-width: 729px) {
  :where(.sfa-root) .sfa-split { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(520px,62vh) minmax(580px,72vh); flex:none; }
  .sfa-root[data-dsh-mode="project"] .sfa-split { grid-template-rows:minmax(730px,80vh) minmax(760px,80vh); }
  :where(.sfa-root) .sfa-chat { border:none; border-bottom:1px solid var(--dsh-border); }
  :where(.sfa-root) .sfa-topbar, :where(.sfa-root) .sfa-pane-head { padding-block:12px; }
  .sfa-root .sfa-tools [data-dsh-part="display"] { margin-inline-end:0; }
}
@container (max-width: 480px) {
  :where(.sfa-root) .sfa-wordmark { font-size:.86em; }
  :where(.sfa-root) .sfa-wordmark svg { width:1.5em; }
  :where(.sfa-root) .sfa-brand { gap:.42em; }
  .sfa-root .sfa-tools .sfa-button { padding-inline:.56em; }
  .sfa-root .sfa-tools .sfa-button svg { display:none; }
  .sfa-root .sfa-dialog .sfa-field { grid-template-columns:minmax(0,1fr); gap:4px; }
  .sfa-root .sfa-dialog-head [data-dsh-part="display"] { order:1; margin:0; }
}

/* Same mounted canvas for system fullscreen and window-only hosts. */
.sfa-root .sfa-workspace[data-canvas-fullscreen] {
  position:fixed; inset:0; z-index:1000; width:100%; height:100%; max-width:none; max-height:none;
  margin:0; padding:0; border:0; border-radius:0; color:var(--dsh-text); background:var(--dsh-bg);
  box-sizing:border-box; overflow:hidden; container-type:inline-size;
}
.sfa-root .sfa-workspace[data-canvas-fullscreen] :is(.sfa-topbar,.sfa-chat) { display:none; }
.sfa-root .sfa-workspace[data-canvas-fullscreen] .sfa-split { display:flex; flex:1 1 0; min-height:0; }
.sfa-root .sfa-workspace[data-canvas-fullscreen] .sfa-map { flex:1 1 0; }
.sfa-root .sfa-workspace[data-canvas-fullscreen] .sfa-pane-head {
  position:sticky; top:0; z-index:4; background:var(--dsh-bg); padding-block:.7em;
}
.sfa-root .sfa-workspace[data-canvas-fullscreen] .sfa-stage { min-height:9em; }
.sfa-root .sfa-workspace[data-canvas-fullscreen] .sfa-trail { max-height:22vh; overflow:auto; }
.sfa-root .sfa-workspace[data-mac-window][data-canvas-fullscreen="window"] { padding-top:38px; }
.sfa-root .sfa-map-heading-actions [data-canvas-expand] { white-space:nowrap; }
.sfa-root .sfa-map-heading-actions [data-canvas-expand][aria-pressed=true] svg { color:currentColor; }

.sfa-root .sfa-ports { position:absolute; pointer-events:none; z-index:3; visibility:hidden; }
.sfa-root :is(.sfa-node-select,.sfa-mind-select):is(:hover,:focus-visible) + .sfa-ports,
.sfa-root .sfa-ports:is(:hover,[data-visible]) { visibility:visible; }
.sfa-root .sfa-art button[data-port] {
  position:absolute; border:0; border-radius:50%; width:18px; height:18px; background:transparent;
  translate:-50% -50%; cursor:crosshair; touch-action:none; pointer-events:auto; user-select:none;
}
.sfa-root .sfa-art button[data-port]::after {
  content:""; display:block; width:10px; height:10px; border-radius:50%; border:2px solid var(--dsh-focus);
  background:var(--dsh-surface); box-shadow:0 0 0 1.5px var(--dsh-surface);
}
.sfa-root .sfa-art button[data-port]:is(:hover,[data-magnet])::after {
  background:var(--dsh-focus); box-shadow:0 0 0 2px var(--dsh-surface),0 0 0 5px var(--sfa-press);
}
.sfa-root .sfa-art button[data-magnet=target]::after { width:13px; height:13px; }
.sfa-root .sfa-map[data-layout-busy=false] .sfa-art:has([data-layout-drag]) :is(.sfa-ports,.sfa-node-meta,[data-edge-route],.sfa-edge-select) { visibility:hidden; }
.sfa-root[data-dsh-theme] .sfa-art button[data-port]:active:not(:disabled) { box-shadow:none; }
.sfa-root[data-dsh-theme] .sfa-art button[data-layout-drag="moving"]:active:not(:disabled) {
  box-shadow:0 0 0 2px var(--dsh-focus); background:var(--sfa-tint);
}
.sfa-root .sfa-wire-overlay {
  position:absolute; inset:0; z-index:4; pointer-events:none; overflow:visible;
  stroke:var(--dsh-focus); fill:var(--dsh-surface); stroke-width:2;
}
.sfa-root .sfa-wire-overlay line { stroke-dasharray:4 4; stroke-width:1.5; }
.sfa-root .sfa-wire-overlay path[data-wire-preview=free] { stroke-dasharray:6 4; }
.sfa-root .sfa-art button[data-flow-endpoint] {
  position:absolute; z-index:5; width:22px; height:22px; translate:-50% -50%;
  border:0; border-radius:50%; background:transparent; cursor:grab; touch-action:none; user-select:none;
}
.sfa-root .sfa-art button[data-flow-endpoint]::after {
  content:""; width:13px; height:13px; border:2.5px solid var(--dsh-focus); border-radius:50%;
  background:var(--dsh-surface); box-shadow:0 0 0 2px var(--dsh-surface), 0 0 0 4px var(--sfa-press);
}
.sfa-root .sfa-art button[data-flow-endpoint=to]::after { background:var(--dsh-focus); width:15px; height:15px; }
.sfa-root .sfa-art button[data-flow-endpoint=to]::before {
  content:""; position:absolute; width:8px; height:7px; background:var(--dsh-surface);
  clip-path:polygon(0 4%,100% 4%,50% 100%); transform:rotate(var(--sfa-tip,0deg));
}
.sfa-root [data-flow-endpoint][data-side=left] { --sfa-tip:-90deg; }
.sfa-root [data-flow-endpoint][data-side=right] { --sfa-tip:90deg; }
.sfa-root [data-flow-endpoint][data-side=bottom] { --sfa-tip:180deg; }
.sfa-root .sfa-art button[data-flow-endpoint]:is(:hover,:focus-visible,[data-dragging])::after {
  width:16px; height:16px; box-shadow:0 0 0 2px var(--dsh-surface),0 0 0 6px var(--sfa-press);
}
.sfa-root .sfa-art button[data-flow-endpoint][data-dragging] { cursor:grabbing; z-index:6; }
.sfa-root .sfa-art:has([data-layout-drag]) button[data-flow-endpoint] { visibility:hidden; }
.sfa-root .sfa-art .fc-edge-item[data-reconnecting] { opacity:.18; }
.sfa-root [data-reconnect] .sfa-art [data-edge-route][data-current] { stroke:transparent; }
.sfa-root .sfa-art [data-edge-route] { cursor:pointer; stroke-linecap:round; }
.sfa-root .sfa-art [data-edge-route]:is(:hover,:focus-visible,[data-current]) { stroke:var(--dsh-focus); stroke-opacity:.19; outline:none; }
.sfa-root .sfa-heading-copy .sfa-edit-title {
  padding:0; min-height:0; margin-top:.18em; display:block; text-align:left; font:inherit; font-size:var(--dsh-meta-size);
  overflow-wrap:anywhere; background:none; color:var(--dsh-muted); border:0; cursor:text;
}
.sfa-root .sfa-edit-title:hover { text-decoration:underline; text-underline-offset:3px; }
.sfa-root .sfa-canvas-bar {
  display:flex; flex-wrap:wrap; gap:.6em; align-items:center; min-width:0; flex:none;
  padding:.65em var(--sfa-gutter); border-top:1px solid var(--dsh-border);
  background:var(--dsh-raised); color:var(--dsh-text); font-size:var(--dsh-meta-size);
}
.sfa-root .sfa-action-fields { display:flex; flex:1 1 14em; min-width:0; align-items:center; gap:.55em; flex-wrap:wrap; overflow-wrap:anywhere; }
.sfa-root .sfa-canvas-bar .sfa-danger { color:var(--dsh-error); border-color:currentColor; }
.sfa-root .sfa-action-fields label { display:flex; flex:1 1 10em; align-items:center; gap:5px; min-width:0; white-space:nowrap; }
.sfa-root .sfa-action-fields :is(input,select) { width:100%; max-width:100%; min-width:0; flex:1 1 8em; }
.sfa-root .sfa-action-fields :is(input,select), .sfa-root .sfa-node-context .sfa-kind {
  padding:.45em .55em; background:var(--dsh-surface); border:1px solid var(--dsh-border); border-radius:.5em;
  color:var(--dsh-text); font-size:inherit; line-height:1.45;
}
.sfa-root .sfa-map .sfa-node-context { gap:6px; }
.sfa-root .sfa-map .sfa-node-context > span { flex:1 1 6em; }
.sfa-root .sfa-map .sfa-node-context .sfa-button { padding:.4em .58em; }
.sfa-root .sfa-map .sfa-button[data-icon-only] { padding:.3em; min-width:var(--dsh-control-height); min-height:var(--dsh-control-height); }
.sfa-root .sfa-map .sfa-zoom { gap:5px; }
.sfa-root .sfa-map .sfa-map-footer { padding:.6em 12px; column-gap:7px; }
.sfa-root .sfa-map .sfa-zoom-value { min-width:2.9em; }
.sfa-root .sfa-map .sfa-legend { gap:.62em; }
.sfa-root .sfa-map .sfa-legend span { gap:.28em; }
.sfa-root .sfa-map .sfa-legend i { width:1.1em; }
`
