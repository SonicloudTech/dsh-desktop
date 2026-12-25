/**
 * Baked popup pages: the toolbar and result window HTML are main-process
 * template strings, so the pages and the owner share one source of truth —
 * channel names and copy interpolate from the same TS constants the owner
 * sends on, and no string can drift between the two ends (the failure class
 * a file-based page cannot structurally avoid). Builders are pure functions
 * and unit-testable.
 *
 * The toolbar appears at full opacity. Only the result page animates
 * when the window becomes visible.
 * @module desktop/text-selection/popup-html
 */

import { TEXT_SELECTION_IPC } from './text-selection-api.ts'
import { TEXT_SELECTION_LANGUAGE_LABELS, textSelectionCopy } from './text-selection-locale.ts'
import type { TextSelectionResultLabels, TextSelectionToolbarLabels } from './text-selection-api.ts'

/** UI locale tag the copy tables resolve on. */
export type TextSelectionUiLocale = 'zh-CN' | 'en-US'

/**
 * The translate button's fill. The baked page cannot read the app's CSS
 * variables, so the brand primary lands here as a literal; keep it in step
 * with the client palette.
 */
const BRAND_PRIMARY = '#4d6bfe'
/** Hover shade of {@link BRAND_PRIMARY}. */
const BRAND_PRIMARY_HOVER = '#3f5cf5'

/** Escape one text-chunk value before it lands in the page. */
function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Replay the result panel's entrance when the window reopens. */
const RESULT_VISIBILITY_REPLAY = `
document.addEventListener('visibilitychange', function(){
  if (document.visibilityState !== 'visible') return;
  var replay = document.querySelectorAll('[data-entry]');
  for (var i = 0; i < replay.length; i += 1) {
    var el = replay[i];
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }
});`

/**
 * The toolbar page: translate as the primary action (brand fill), copy as a
 * secondary text button, and a close icon. Label changes keep the gesture ID.
 * @param labels - locale-bound button labels.
 * @returns a complete HTML document.
 */
export function buildToolbarHtml(labels: TextSelectionToolbarLabels): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:transparent;overflow:hidden;height:100%;
  font-family:"Microsoft Yahei","PingFang SC","Segoe UI",system-ui,sans-serif;}
.bar{display:flex;align-items:center;gap:5px;height:42px;padding:0 7px;
  background:#ffffff;border:1px solid #e5e6eb;border-radius:11px;
  box-shadow:0 8px 24px rgba(0,0,0,.14),0 1px 3px rgba(0,0,0,.06);box-sizing:border-box;}
button{height:31px;padding:0 13px;border:none;border-radius:8px;cursor:pointer;
  font-size:13px;color:#4e5969;background:transparent;white-space:nowrap;
  letter-spacing:.2px;transition:background .12s,color .12s;}
button:hover{background:#f2f3f5;}
button:active{background:#e5e6eb;}
#translate{background:${BRAND_PRIMARY};color:#fff;font-weight:600;padding:0 18px;
  box-shadow:0 2px 6px rgba(77,107,254,.35);}
#translate:hover{background:${BRAND_PRIMARY_HOVER};}
#translate:active{background:${BRAND_PRIMARY_HOVER};}
#close{color:#86909c;font-size:14px;padding:0 10px;}
#close:hover{color:#4e5969;}
</style></head><body><div class="bar">
<button type="button" id="translate">${escapeHtml(labels.translate)}</button>
<button type="button" id="copy">${escapeHtml(labels.copy)}</button>
<button type="button" id="close" title="${escapeHtml(labels.close)}">✕</button>
</div><script>
(function(){
  var api = window.textSelection;
  if (api === undefined) return;
  var selectionId, pressedId;
  api.onCommand('${TEXT_SELECTION_IPC.locale}', function(update){
    document.documentElement.lang = update.locale;
    document.getElementById('translate').textContent = update.labels.translate;
    document.getElementById('copy').textContent = update.labels.copy;
    document.getElementById('close').title = update.labels.close;
  });
  api.onCommand('${TEXT_SELECTION_IPC.toolbarSelection}', function(id){ selectionId = id; });
  document.addEventListener('pointerdown', function(){ pressedId = selectionId; });
  function act(type){
    if (selectionId === undefined || pressedId !== selectionId) return;
    api.sendAction({ type: type, selectionId: selectionId });
  }
  document.getElementById('translate').addEventListener('click', function(){ act('translate-click'); });
  document.getElementById('copy').addEventListener('click', function(){ act('copy-click'); });
  document.getElementById('close').addEventListener('click', function(){ act('toolbar-close'); });
})();
</script></body></html>`
}

/**
 * The result page (对照加强 layout): the original sits on a muted gray block
 * and the translation leads in white below it. Language pickers are in-page
 * pill menus — the window stays `focusable: false` (native `<select>` popups
 * cannot open there), so the dropdowns are plain div lists that need no
 * focus. Copy, truncation and errors stay in the caption above the scrolling
 * translation. A re-translate keeps the previous translation muted and
 * breathing instead of flashing back to the placeholder. Locale updates
 * replace labels in place without changing the current result revision.
 * @param labels - locale-bound copy plus language labels.
 * @returns a complete HTML document.
 */
export function buildResultHtml(labels: TextSelectionResultLabels): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:transparent;overflow:hidden;height:100%;
  font-family:"Microsoft Yahei","PingFang SC","Segoe UI",system-ui,sans-serif;}
@keyframes entry{from{opacity:0;transform:translateY(-6px);}to{opacity:1;transform:translateY(0);}}
@keyframes breathe{0%,100%{opacity:.45;}50%{opacity:1;}}
.panel{height:100%;display:flex;flex-direction:column;background:#fff;
  border:1px solid #e5e6eb;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.18);
  box-sizing:border-box;overflow:hidden;animation:entry .15s ease-out;}
.head{display:flex;align-items:center;gap:6px;padding:9px 12px 7px;
  -webkit-app-region:drag;cursor:move;}
.head .pill,.head button{-webkit-app-region:no-drag;}
.pill{position:relative;height:27px;padding:0 11px;border:1px solid #d9def5;border-radius:14px;
  background:#f6f8fa;font-size:12px;color:#1d2129;cursor:pointer;user-select:none;
  display:inline-flex;align-items:center;max-width:130px;box-sizing:border-box;}
.pill:hover{border-color:#4d6bfe;}
.pill .label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.pill .caret{margin-left:5px;color:#a9aeb8;font-size:10px;}
.menu{position:absolute;top:31px;left:0;min-width:118px;max-height:236px;overflow-y:auto;
  background:#fff;border:1px solid #e5e6eb;border-radius:9px;padding:4px;
  box-shadow:0 6px 18px rgba(0,0,0,.16);display:none;z-index:10;}
.pill.open .menu{display:block;}
.menu div{padding:6px 10px;border-radius:6px;font-size:12px;color:#1d2129;cursor:pointer;
  white-space:nowrap;}
.menu div:hover{background:#f2f3f5;}
.menu div.on{color:#4d6bfe;font-weight:600;background:#f0f3ff;}
.arrow{color:#c9cdd4;font-size:12px;}
.spacer{flex:1;}
button{cursor:pointer;border:none;background:transparent;font-family:inherit;}
.icon{height:26px;min-width:26px;border-radius:6px;color:#86909c;font-size:12px;}
.icon:hover{background:#f2f3f5;color:#4e5969;}
.orig{background:#f7f8fa;border-bottom:1px solid #f0f1f3;padding:9px 16px 11px;max-height:38%;overflow-y:auto;}
.orig .cap{position:sticky;top:0;background:#f7f8fa;}
.result-cap{display:flex;align-items:center;gap:8px;padding:11px 16px 0;white-space:nowrap;}
.result{padding:0 16px 8px;flex:1;overflow-y:auto;}
.orig::-webkit-scrollbar,.result::-webkit-scrollbar{width:6px;}
.orig::-webkit-scrollbar-thumb,.result::-webkit-scrollbar-thumb{background:#e5e6eb;border-radius:3px;}
.orig::-webkit-scrollbar-track,.result::-webkit-scrollbar-track{background:transparent;}
.cap{font-size:11px;color:#86909c;margin-bottom:5px;}
.cap b{color:#4e5969;font-weight:600;margin-right:6px;}
.text{white-space:pre-wrap;word-break:break-word;line-height:1.6;}
.orig .text{font-size:13px;color:#555;cursor:text;}
.result .text{font-size:16px;font-weight:500;color:#1a1a1a;}
.text.pending{animation:breathe 1.2s ease-in-out infinite;}
.text.stale{opacity:.55;filter:grayscale(.3);}
.inline{flex:none;height:23px;padding:0 8px;font-size:11px;color:#86909c;border:1px solid #e5e6eb;
  border-radius:5px;}
.inline:enabled:hover{color:#4d6bfe;border-color:#4d6bfe;background:#f0f3ff;}
.inline:disabled{opacity:.5;cursor:default;}
.error{display:flex;align-items:center;gap:6px;min-width:0;height:23px;padding:0 8px;
  border-radius:6px;background:#fdf0ef;color:#c0392b;font-size:11px;}
.error[hidden]{display:none;}
#errorText{overflow:hidden;text-overflow:ellipsis;}
.foot{display:flex;align-items:center;justify-content:flex-end;gap:6px;padding:6px 16px 11px;}
</style></head><body><div class="panel" data-entry>
<div class="head">
  <div class="pill" id="from"><span class="label"></span><span class="caret">▾</span><ul class="menu" style="list-style:none;margin:0;"></ul></div>
  <span class="arrow">&#8594;</span>
  <div class="pill" id="to"><span class="label"></span><span class="caret">▾</span><ul class="menu" style="list-style:none;margin:0;"></ul></div>
  <span class="spacer"></span>
  <button type="button" id="pin" class="icon" title=""></button>
  <button type="button" id="close" class="icon"></button>
</div>
<div class="orig">
  <div class="cap"><b id="origLang"></b></div>
  <div class="text" id="original"></div>
</div>
<div class="cap result-cap">
  <b id="resultLang"></b>
  <button type="button" id="copy" class="inline" disabled></button>
  <div class="error" id="errorNote" role="alert" hidden><span aria-hidden="true">&#9888;</span><span id="errorText"></span></div>
</div>
<div class="result">
  <div class="text" id="content"></div>
</div>
<div class="foot">
  <button type="button" id="regen" class="icon"></button>
</div>
</div><script>
(function(){
  var api = window.textSelection;
  var labels = ${JSON.stringify(labels).replaceAll('<', '\\u003c')};
  var channel = ${JSON.stringify(TEXT_SELECTION_IPC.resultCommand)};
  var current = null;
  var copyTimer = null;
  var originalTimer = null;
  var originalLabel = '';
  var els = ['from','to','pin','close','original','content','errorNote','errorText',
    'copy','origLang','resultLang','regen'].reduce(function(acc, id){
      acc[id] = document.getElementById(id); return acc;
    }, {});
  function langName(code){
    return code === 'auto' ? labels.autoDetect : (labels.languages[code] || code);
  }
  // In-page pill menu: opens a plain div list (no native popup — the window
  // is focusable:false, where native <select> layers cannot open). One open
  // menu at a time; any other click closes it.
  function makePill(pill, codes, includeAuto, onPick){
    var label = pill.querySelector('.label');
    var menu = pill.querySelector('.menu');
    var value = codes[0];
    codes.forEach(function(code){
      var row = document.createElement('div');
      row.dataset.code = code;
      row.textContent = langName(code);
      row.addEventListener('click', function(ev){
        ev.stopPropagation();
        setValue(code);
        closeMenu();
        onPick(code);
      });
      menu.appendChild(row);
    });
    function markSelected(){
      var rows = menu.querySelectorAll('div');
      for (var i = 0; i < rows.length; i += 1) {
        rows[i].classList.toggle('on', rows[i].dataset.code === value);
      }
    }
    function setValue(v){
      value = v;
      label.textContent = langName(v);
      markSelected();
    }
    // Closes the pill's dropdown menu; a bare close call would resolve to
    // the window's own close and destroy the popup.
    function closeMenu(){
      pill.classList.remove('open');
    }
    pill.addEventListener('click', function(ev){
      ev.stopPropagation();
      var opening = !pill.classList.contains('open');
      var all = document.querySelectorAll('.pill.open');
      for (var i = 0; i < all.length; i += 1) all[i].classList.remove('open');
      if (opening) {
        markSelected();
        pill.classList.add('open');
      }
    });
    document.addEventListener('click', function(){ pill.classList.remove('open'); });
    return {
      setValue: setValue,
      display: function(text){ label.textContent = text; },
    };
  }
  var toCodes = Object.keys(labels.languages);
  var fromCodes = ['auto'].concat(toCodes);
  var fromPill = makePill(els.from, fromCodes, true, function(code){ api.sendAction({ type: 'from-change', from: code }); });
  var toPill = makePill(els.to, toCodes, false, function(code){ api.sendAction({ type: 'target-change', to: code }); });
  function resetFeedback(){
    clearTimeout(copyTimer);
    clearTimeout(originalTimer);
    copyTimer = originalTimer = null;
    els.copy.textContent = labels.copyButton;
    els.origLang.textContent = originalLabel;
  }
  function refreshLabels(){
    var command = current;
    els.close.title = labels.close;
    els.regen.title = labels.regenerate;
    els.copy.textContent = copyTimer === null ? labels.copyButton : '✓ ' + labels.copiedLabel;
    if (!command) return;
    var sourceLabel = command.from === 'auto'
      ? (command.detected === null ? labels.autoDetect : langName(command.detected))
      : langName(command.from);
    originalLabel = labels.original + ' · ' + sourceLabel;
    els.origLang.textContent = originalTimer === null ? originalLabel : '✓ ' + labels.copiedLabel;
    els.resultLang.textContent = labels.result + ' · ' + langName(command.contentLanguage || command.to);
    if (command.type === 'show-result' && command.contentLanguage === null) els.content.textContent = labels.translating;
    var notices = [];
    if (command.truncated) notices.push(labels.truncatedNote);
    if (command.errorNote !== undefined) notices.push(command.errorNote || labels.translateFailed);
    els.errorNote.hidden = notices.length === 0;
    els.errorText.textContent = notices.join(' · ');
    els.errorNote.title = els.errorText.textContent;
    els.pin.title = command.pinned ? labels.pinOff : labels.pinOn;
    fromPill.setValue(command.from);
    // Auto mode resolves to a detected language; the pill itself states the
    // outcome instead of a detached status line.
    if (command.from === 'auto' && command.detected !== null) {
      fromPill.display(labels.autoDetect + ' · ' + langName(command.detected));
    }
    toPill.setValue(command.to);
  }
  function render(command){
    current = command;
    resetFeedback();
    els.original.textContent = command.original;
    els.copy.disabled = command.contentLanguage === null;
    els.content.textContent = command.content;
    els.content.classList.toggle('pending', command.type === 'show-result');
    els.content.classList.toggle('stale', command.type === 'show-result' && !els.copy.disabled);
    els.pin.textContent = command.pinned ? '📌' : '📍';
    refreshLabels();
  }
  els.close.textContent = '✕';
  els.regen.textContent = '↻';
  refreshLabels();
  els.copy.addEventListener('click', async function(){
    var shown = current;
    if (!shown || els.copy.disabled) return;
    clearTimeout(copyTimer);
    copyTimer = null;
    els.copy.textContent = labels.copyButton;
    var copied = await api.sendAction({ type: 'copy-content', revision: shown.revision });
    if (!copied || shown !== current || document.hidden) return;
    els.copy.textContent = '✓ ' + labels.copiedLabel;
    if (copyTimer !== null) clearTimeout(copyTimer);
    copyTimer = setTimeout(function(){
      copyTimer = null;
      els.copy.textContent = labels.copyButton;
    }, 1500);
  });
  // A hide freezes the page mid-interaction: an outside press closes the
  // popup through the host hook (that click never reaches this document),
  // so an open pill menu and the copied feedback would resurface with the
  // next selection. Reset both when the page flips to hidden.
  document.addEventListener('visibilitychange', function(){
    if (document.visibilityState !== 'hidden') return;
    var open = document.querySelectorAll('.pill.open');
    for (var i = 0; i < open.length; i += 1) open[i].classList.remove('open');
    resetFeedback();
  });
  els.original.addEventListener('dblclick', async function(){
    var shown = current;
    if (!shown) return;
    clearTimeout(originalTimer);
    originalTimer = null;
    els.origLang.textContent = originalLabel;
    var copied = await api.sendAction({ type: 'copy-original', revision: shown.revision });
    if (!copied || shown !== current || document.hidden) return;
    clearTimeout(originalTimer);
    els.origLang.textContent = '✓ ' + labels.copiedLabel;
    originalTimer = setTimeout(function(){ originalTimer = null; els.origLang.textContent = originalLabel; }, 1200);
  });
  els.pin.addEventListener('click', function(){ api.sendAction({ type: 'pin-toggle', pinned: !current.pinned }); });
  els.close.addEventListener('click', function(){ api.sendAction({ type: 'close' }); });
  els.regen.addEventListener('click', function(){ api.sendAction({ type: 'regenerate' }); });
  if (api !== undefined) {
    api.onCommand('${TEXT_SELECTION_IPC.locale}', function(update){
      document.documentElement.lang = update.locale;
      labels = update.labels;
      document.querySelectorAll('.menu [data-code]').forEach(function(row){
        row.textContent = langName(row.dataset.code);
      });
      refreshLabels();
    });
    api.onCommand(channel, render);
  }
})();
${RESULT_VISIBILITY_REPLAY}
</script></body></html>`
}
/**
 * Resolve the result-page labels for one locale: the copy table plus the
 * language labels in the locale's spelling.
 * @param locale - UI locale.
 * @returns the baked-content bundle {@link buildResultHtml} reads.
 */
export function resultLabelsFor(locale: TextSelectionUiLocale): TextSelectionResultLabels {
  return {
    ...textSelectionCopy(locale),
    languages: Object.fromEntries(
      Object.entries(TEXT_SELECTION_LANGUAGE_LABELS).map(([code, labels]) => [code, labels[locale]]),
    ),
  }
}

/**
 * Resolve the toolbar labels for one locale.
 * @param locale - UI locale.
 * @returns the baked button labels.
 */
export function toolbarLabelsFor(locale: TextSelectionUiLocale): TextSelectionToolbarLabels {
  return textSelectionCopy(locale).toolbar
}
