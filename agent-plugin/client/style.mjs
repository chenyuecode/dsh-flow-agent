export const styles = `
.sfa-root {
  --sfa-bg: #071f46;
  --sfa-panel: #0a294f;
  --sfa-surface: #0d3056;
  --sfa-surface-raised: #123960;
  --sfa-divider: #315474;
  --sfa-ink: #f4f7ff;
  --sfa-muted: #b9cce4;
  --sfa-cyan: #65cbff;
  --sfa-coral: #ff9989;
  --sfa-success: #91e2bc;
  --sfa-success-bg: #103a39;
  --sfa-success-border: #285950;
  --sfa-attention: #ffbc68;
  --sfa-tool-bg: #203b59;
  --sfa-tool-border: #4b6883;
  --sfa-tool-text: #e5edf5;
  --sfa-tool-icon: #b7cbdf;
  --sfa-detail: #aadaff;
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  color: var(--sfa-ink);
  background: var(--sfa-bg);
  color-scheme: dark;
  container-type: inline-size;
  font: 14px/1.5 system-ui, -apple-system, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif;
}
.sfa-root *, .sfa-root *::before, .sfa-root *::after { box-sizing: border-box; }
.sfa-root h1, .sfa-root h2, .sfa-root h3, .sfa-root p { margin: 0; }
.sfa-root h1, .sfa-root h2, .sfa-root h3 { color: var(--sfa-ink); }
.sfa-root :focus-visible { outline: 2px solid var(--sfa-cyan); outline-offset: 2px; }
.sfa-root button, .sfa-root select, .sfa-root textarea { font: inherit; }
.sfa-root svg { flex-shrink: 0; }
.sfa-workspace { display: flex; flex-direction: column; gap: 16px; width: 100%; min-height: 0; min-width: 0; padding: 22px 24px 24px; }
.sfa-topbar { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 12px 24px; }
.sfa-brand, .sfa-tools, .sfa-model-tool, .sfa-pane-heading { display: flex; align-items: center; gap: 11px; min-width: 0; }
.sfa-brand-icon, .sfa-empty-icon { display: grid; place-items: center; flex: 0 0 auto; color: var(--sfa-cyan); background: var(--sfa-surface); border: 1px solid var(--sfa-divider); }
.sfa-brand-icon { width: 42px; height: 42px; border-radius: 10px; }
.sfa-brand h1 { font-size: 23px; line-height: 1.25; letter-spacing: .005em; font-weight: 680; }
.sfa-brand p { display: flex; align-items: center; gap: 7px; margin-top: 4px; color: var(--sfa-muted); font-size: 12px; }
.sfa-brand p i { width: 6px; height: 6px; border-radius: 50%; background: var(--sfa-muted); }
.sfa-brand p[data-flow-service="ready"] { width: fit-content; max-width: 100%; padding: 1px 8px; border: 1px solid var(--sfa-success-border); border-radius: 1em; color: var(--sfa-success); background: var(--sfa-success-bg); }
.sfa-brand p[data-flow-service="ready"] i { background: #79dfa9; }
.sfa-brand p[data-flow-service="unavailable"] { color: var(--sfa-coral); }
.sfa-brand p[data-flow-service="unavailable"] i { background: var(--sfa-coral); }
.sfa-tools { flex-wrap: wrap; justify-content: flex-end; }
.sfa-trail { flex: none; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 5px 16px; padding-inline: 3px; }
.sfa-trail ol { display: flex; align-items: center; flex-wrap: wrap; gap: 3px 7px; min-width: 0; margin: 0; padding: 0; list-style: none; }
.sfa-trail li { display: flex; align-items: center; gap: 7px; min-width: 0; }
.sfa-trail li + li::before { content: '›'; color: var(--sfa-muted); }
.sfa-trail li button, .sfa-trail [aria-current] { min-width: 0; max-width: 42ch; padding: 6px 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sfa-trail li button { border: 0; border-radius: 4px; background: none; color: var(--sfa-cyan); cursor: pointer; }
.sfa-trail li button:hover { text-decoration: underline; text-underline-offset: 3px; }
.sfa-trail [aria-current] { font-weight: 670; }
.sfa-model-tool { gap: 9px; padding-right: 11px; border-right: 1px solid var(--sfa-divider); }
.sfa-current { display: flex; align-items: center; gap: 7px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--sfa-ink); font-size: 12px; }
.sfa-current span { padding: 2px 6px; border-radius: 4px; background: var(--sfa-surface); color: var(--sfa-cyan); }
.sfa-button {
  display: inline-flex; justify-content: center; align-items: center; gap: 6px; flex: 0 0 auto;
  min-width: 34px; min-height: 34px; margin: 0; padding: 6px 10px;
  appearance: none; border: 1px solid var(--sfa-tool-border); border-radius: 7px;
  background: var(--sfa-tool-bg); color: var(--sfa-tool-text); font-size: 13px !important;
  line-height: 1.35 !important; font-weight: 560 !important; white-space: nowrap; cursor: pointer;
}
.sfa-button:hover:not(:disabled), .sfa-button[aria-pressed="true"] { background: var(--sfa-surface-raised); border-color: var(--sfa-cyan); }
.sfa-button:disabled, .sfa-button[aria-disabled="true"], .sfa-node-meta[aria-disabled="true"] { opacity: .49; cursor: default; }
.sfa-button svg { color: var(--sfa-tool-icon); }
.sfa-primary, .sfa-primary:hover:not(:disabled) { border-color: var(--sfa-cyan); background: var(--sfa-cyan); color: #092747; }
.sfa-primary:hover:not(:disabled) { background: #99deff; }
.sfa-primary svg { color: #092747; }
.sfa-split { flex: 1 1 auto; min-height: 0; min-width: 0; display: grid; grid-template-columns: minmax(315px, .73fr) minmax(0, 1fr); gap: 14px; }
.sfa-pane { display: flex; flex-direction: column; min-height: 0; min-width: 0; background: var(--sfa-panel); border: 1px solid var(--sfa-divider); border-radius: 11px; overflow: hidden; }
.sfa-pane-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 60px; padding: 10px 16px; border-bottom: 1px solid var(--sfa-divider); }
.sfa-pane-heading svg { color: var(--sfa-cyan); }
.sfa-pane-heading h2, .sfa-dialog-head h2 { overflow: hidden; text-overflow: ellipsis; color: var(--sfa-ink); font-size: 16px; font-weight: 660; white-space: nowrap; }
.sfa-heading-copy { min-width: 0; }
.sfa-heading-copy p { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--sfa-muted); font-size: 12px; }
.sfa-session-select { display: flex; flex: none; align-items: center; gap: 8px; padding: 10px 16px; border-bottom: 1px solid var(--sfa-divider); }
.sfa-session-select label { white-space: nowrap; color: var(--sfa-muted); font-size: 12px; }
.sfa-root select {
  min-width: 0; min-height: 34px; max-width: 100%; padding: 4px 8px;
  background: var(--sfa-surface); color: var(--sfa-ink); border: 1px solid var(--sfa-divider); border-radius: 6px; font-size: 13px;
}
.sfa-session-select select { flex: 1 1 auto; width: 100%; }
.sfa-root select:disabled { color: var(--sfa-muted); }
.sfa-revision { flex: 0 0 auto; color: var(--sfa-cyan); background: var(--sfa-surface); border: 1px solid var(--sfa-divider); border-radius: 5px; padding: 3px 8px; font-size: 12px; }
.sfa-stage, .sfa-messages {
  flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: #6288ab var(--sfa-panel);
}
.sfa-map { position: relative; }
.sfa-stage { background-color: #082246; outline-offset: -2px !important; }
.sfa-stage[data-layout-frame="true"] { overflow-anchor: none; }
.sfa-map-heading-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 6px; }
.sfa-map-heading-actions .sfa-button { min-height: 30px; padding: 4px 7px; }
.sfa-map-heading-actions .sfa-button svg { width: 15px; height: 15px; }
.sfa-layout-bar { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; padding: 7px 12px; border-top: 1px solid var(--sfa-divider); }
.sfa-layout-bar p { font-size: 12px; }
.sfa-layout-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.sfa-layout-actions .sfa-button { min-height: 30px; padding: 4px 7px; }
.sfa-plot { display: grid; grid-template-columns: minmax(0, .83fr) auto minmax(0, 1.17fr); align-items: start; min-width: max-content; min-height: 100%; padding: 16px; }
.sfa-plot[data-subflow="true"] { grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: safe center; }
.sfa-art { position: relative; grid-column: 2; }
.sfa-art-svg { position: absolute; left: 0; top: 0; }
.sfa-art-svg svg { display: block; width: 100%; height: 100%; max-width: none; }
.sfa-stage[data-layout-frame="true"] .sfa-art-svg svg { overflow: visible; }
.sfa-map[data-layout-editing="true"] .sfa-node-select { cursor: grab; touch-action: none; user-select: none; }
.sfa-map[data-layout-editing="true"][data-layout-busy="true"] .sfa-node-select { cursor: default; }
.sfa-map[data-layout-editing="true"] .sfa-node-select[data-layout-drag] { z-index: 2; cursor: grabbing; background: #65cbff32; box-shadow: 0 0 0 2px var(--sfa-cyan); }
.sfa-map[data-layout-editing="true"] .sfa-node-select[data-layout-drag="blocked"] { cursor: no-drop; background: #ff998945; box-shadow: 0 0 0 2px var(--sfa-coral); }
.sfa-node-select, .sfa-node-meta { position: absolute; appearance: none; margin: 0; padding: 0; border: 0; cursor: pointer; }
.sfa-node-select { border-radius: 7px; background: transparent; }
.sfa-node-select:hover { background: #65cbff16; }
.sfa-node-select[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--sfa-cyan); }
.sfa-node-select[data-shape="diamond"] { border-radius: 0; clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%); }
.sfa-node-select[data-shape="diamond"][aria-pressed="true"], .sfa-node-select[data-shape="diamond"]:focus-visible { background: #65cbff32; }
.sfa-node-meta { z-index: 1; display: grid; place-items: center; border-radius: 5px; color: #9abfe1; background: var(--sfa-panel); }
.sfa-node-meta svg { width: 73%; height: 73%; }
.sfa-node-meta[data-has-note="true"], .sfa-root [data-flow-node-open] svg { color: var(--sfa-detail); }
.sfa-button[data-flow-node-info] svg { color: #9abfe1; }
.sfa-button[data-flow-node-info][data-has-note="true"] svg { color: var(--sfa-detail); }
.sfa-root [data-flow-node-open], .sfa-root [data-flow-context-open][data-has-child="true"] { color: var(--sfa-detail); background: #183c64; border-color: #77baf1; }
.sfa-root [data-flow-context-open][data-has-child="true"] svg { color: var(--sfa-detail); }
.sfa-node-meta[aria-expanded="true"], .sfa-node-meta:hover, .sfa-node-meta:focus-visible { color: var(--sfa-ink); background: #18456c; }
.sfa-node-meta[data-flow-node-open]::before { position: absolute; inset: 1px; border: 1px solid #77baf1; border-radius: 5px; content: ''; pointer-events: none; }
.sfa-node-context { display: flex; flex: none; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px; min-width: 0; padding: 7px 12px; border-top: 1px solid var(--sfa-divider); }
.sfa-node-context > span { display: inline-flex; align-items: center; gap: 6px; min-width: 0; color: var(--sfa-muted); font-size: 12px; overflow-wrap: anywhere; }
.sfa-node-context > span svg { color: var(--sfa-cyan); }
.sfa-node-context .sfa-button { max-width: 100%; min-height: 31px; white-space: normal; overflow-wrap: anywhere; }
.sfa-node-error { flex: none; padding: 6px 12px; font-size: 12px; }
.sfa-note-card {
  position: absolute; z-index: 3; top: 68px; right: 8px; display: flex; flex-direction: column;
  width: min(248px, calc(100% - 16px)); max-height: calc(100% - 24px); padding: 11px;
  border: 1px solid #5a86ad; border-radius: 9px;
  background: var(--sfa-surface-raised); box-shadow: 0 8px 26px #041427b0; font-size: 13px; overflow-wrap: anywhere;
}
.sfa-note-card[data-docked="true"] { position: static; flex: none; width: auto; margin: 4px 8px; max-height: min(220px, 42dvh); }
.sfa-note-card header { display: flex; flex: none; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 6px; }
.sfa-note-card h3 { min-width: 0; font-size: 14px; }
.sfa-note-card header .sfa-button { min-width: 27px; min-height: 28px; padding: 3px; background: transparent; border-color: transparent; }
.sfa-note-card header .sfa-button:hover { background: var(--sfa-panel); }
.sfa-note-card form { display: flex; flex-direction: column; min-height: 0; }
.sfa-note-content { min-height: 0; max-height: 115px; overflow: auto; overscroll-behavior: contain; }
.sfa-note-card p { white-space: pre-wrap; }
.sfa-note-card textarea { display: block; min-width: 0; width: 100%; min-height: 58px; max-height: 105px; padding: 6px 8px; resize: vertical; border: 1px solid #6288ab; border-radius: 6px; background: #082246; color: var(--sfa-ink); }
.sfa-note-card textarea::placeholder { color: var(--sfa-muted); }
.sfa-note-card .sfa-error { margin-top: 5px; }
.sfa-note-actions { display: flex; flex: none; justify-content: flex-end; gap: 5px; flex-wrap: wrap; margin-top: 7px; }
.sfa-note-actions .sfa-button { min-height: 31px; padding: 5px 7px; }
.sfa-messages { min-height: 0; padding: 15px 16px 18px; }
.sfa-empty { display: grid; min-height: 100%; place-content: center; justify-items: center; text-align: center; padding: 18px; gap: 8px; }
.sfa-empty-icon { width: 49px; height: 49px; border-radius: 11px; margin-bottom: 3px; }
.sfa-map-empty .sfa-empty-icon { width: 56px; height: 56px; }
.sfa-empty h3 { font-size: 16px; font-weight: 640; }
.sfa-empty p { color: var(--sfa-muted); max-width: 29ch; font-size: 13px; }
.sfa-turn { display: grid; gap: 13px; padding-bottom: 18px; }
.sfa-turn:last-child { padding-bottom: 0; }
.sfa-message { min-width: 0; overflow-wrap: anywhere; }
.sfa-message header { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin: 0 0 6px; font-weight: 630; font-size: 12px; color: var(--sfa-ink); }
.sfa-message time, .sfa-message-revision { color: var(--sfa-muted); font-size: 11px; font-weight: 500; }
.sfa-message-revision { color: var(--sfa-cyan); padding-left: 6px; }
.sfa-message-text { white-space: pre-wrap; line-height: 1.65; }
.sfa-user { justify-self: end; max-width: min(100%, 54ch); border: 1px solid #456b8c; border-radius: 10px 10px 3px 10px; background: var(--sfa-surface-raised); padding: 9px 12px; }
.sfa-assistant { border-left: 2px solid #4f9cc6; padding: 2px 0 3px 11px; }
.sfa-assistant header > span:first-child { color: var(--sfa-cyan); }
.sfa-assistant ul, .sfa-outline ul { margin: 4px 0; padding-inline-start: 23px; }
.sfa-turn-error { display: grid; justify-items: start; gap: 7px; margin-top: 8px; color: var(--sfa-coral); }
.sfa-composer { flex: none; display: grid; gap: 8px; border-top: 1px solid var(--sfa-divider); background: var(--sfa-panel); padding: 12px 14px; }
.sfa-composer textarea { border: 1px solid #456b8c; border-radius: 8px; background: #082246; color: var(--sfa-ink); width: 100%; min-width: 0; min-height: 76px; max-height: 210px; padding: 9px 10px; resize: vertical; line-height: 1.5; }
.sfa-composer textarea::placeholder { color: #adc0d9; }
.sfa-compose-actions { display: flex; align-items: center; gap: 8px; }
.sfa-compose-actions .sfa-primary { margin-left: auto; min-width: 68px; }
.sfa-key-hint { margin-left: auto; color: var(--sfa-muted); font-size: 11px; white-space: nowrap; }
.sfa-key-hint + .sfa-primary { margin-left: 0; }
.sfa-recording, .sfa-recording:hover:not(:disabled) { background: var(--sfa-panel); border-color: var(--sfa-attention); color: var(--sfa-attention); }
.sfa-recording svg, .sfa-recording-note { color: var(--sfa-attention); }
.sfa-map-footer { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; padding: 9px 12px; border-top: 1px solid var(--sfa-divider); }
.sfa-legend, .sfa-zoom { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.sfa-legend { gap: 12px; }
.sfa-legend span, .sfa-zoom-value { display: inline-flex; align-items: center; gap: 5px; color: var(--sfa-muted); font-size: 11px; white-space: nowrap; }
.sfa-legend i { display: inline-block; width: 16px; border-top: 2px solid var(--sfa-cyan); }
.sfa-legend .sfa-supplement { border-color: var(--sfa-attention); }
.sfa-legend .sfa-exception { border-top: 2px dashed #ff8a79; }
.sfa-zoom .sfa-button { min-width: 29px; min-height: 30px; padding: 4px 6px; }
.sfa-zoom .sfa-button svg { width: 15px; height: 15px; }
.sfa-zoom-value { justify-content: center; min-width: 32px; font-variant-numeric: tabular-nums; }
.sfa-outline { flex: 0 1 auto; max-height: 42%; overflow: auto; border-top: 1px solid var(--sfa-divider); padding: 10px 12px; }
.sfa-outline h3 { font-size: 13px; }
.sfa-outline .sfa-outline-nodes { display: grid; gap: 5px; list-style: none; padding: 0; }
.sfa-outline-nodes li { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.sfa-outline-nodes .sfa-button { min-height: 30px; padding: 4px 7px; }
.sfa-node-text { flex: 1 1 6em; min-width: 0; margin: 0; padding: 4px 5px; border: 1px solid transparent; border-radius: 5px; background: transparent; color: var(--sfa-ink); cursor: pointer; text-align: left; overflow-wrap: anywhere; }
.sfa-node-text:hover, .sfa-node-text[aria-pressed="true"] { border-color: var(--sfa-cyan); background: var(--sfa-surface); }
.sfa-inline-status, .sfa-offline { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; font-size: 12px; }
.sfa-offline { padding: 5px 10px; border: 1px solid var(--sfa-divider); border-radius: 7px; color: var(--sfa-coral); }
.sfa-muted { color: var(--sfa-muted); }
.sfa-error { color: var(--sfa-coral); }
.sfa-attention { color: var(--sfa-attention); }
.sfa-success { color: var(--sfa-success); }
.sfa-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; white-space: nowrap; clip-path: inset(50%); }
.sfa-dialog { max-height: 85vh; width: min(490px, calc(100vw - 34px)); margin: auto; padding: 0; border: 1px solid #456b8c; border-radius: 13px; color: var(--sfa-ink); background: var(--sfa-panel); box-shadow: 0 18px 60px #061528b3; }
.sfa-dialog::backdrop { background: #031225ad; }
.sfa-dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 17px; border-bottom: 1px solid var(--sfa-divider); }
.sfa-dialog-body, .sfa-model-fields { display: grid; gap: 12px; }
.sfa-dialog-body { padding: 16px 17px; }
.sfa-model-current { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 11px; padding: 10px; border: 1px solid var(--sfa-divider); border-radius: 7px; background: var(--sfa-surface); }
.sfa-model-current span { color: var(--sfa-muted); font-size: 12px; }
.sfa-model-current strong { color: var(--sfa-cyan); }
.sfa-field { display: grid; grid-template-columns: 90px minmax(0, 1fr); align-items: center; gap: 8px; }
.sfa-dialog-actions, .sfa-export-options { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.sfa-export-group { display: grid; gap: 9px; }
.sfa-export-group + .sfa-export-group { border-top: 1px solid var(--sfa-divider); padding-top: 13px; }
.sfa-export-group h3 { margin: 0; font-size: 14px; }
.sfa-export-group p, .sfa-dialog-body > [role] { overflow-wrap: anywhere; }
.sfa-dialog-actions { justify-content: end; }
@container (max-width: 840px) {
  .sfa-workspace { padding: 15px; gap: 12px; }
  .sfa-topbar { gap: 10px; }
  .sfa-brand h1 { font-size: 20px; }
  .sfa-model-tool { flex-wrap: wrap; gap: 3px 8px; border-right: 0; padding: 0; }
  .sfa-tools { gap: 8px; }
  .sfa-legend { gap: 7px; }
  .sfa-split { gap: 10px; }
  .sfa-key-hint { display: none; }
  .sfa-key-hint + .sfa-primary { margin-left: auto; }
  .sfa-trail li button, .sfa-trail [aria-current] { max-width: min(42ch, 55cqi); }
}
@container (max-width: 650px) {
  .sfa-workspace { padding: 10px; }
  .sfa-topbar { flex-wrap: wrap; }
  .sfa-tools { justify-content: flex-start; }
  .sfa-split { grid-template-columns: minmax(228px, .82fr) minmax(0, 1fr); gap: 8px; }
  .sfa-pane-head { min-height: 54px; padding: 8px 10px; }
  .sfa-session-select, .sfa-messages, .sfa-composer { padding-inline: 10px; }
  .sfa-map-footer { padding: 7px 8px; }
}
@container (max-width: 519px) {
  .sfa-workspace { overflow: auto; min-height: 0; padding: 11px; }
  .sfa-topbar { align-items: flex-start; flex-wrap: wrap; }
  .sfa-split { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(370px, 55vh) minmax(370px, 55vh); flex: none; padding-bottom: 2px; }
}
`
