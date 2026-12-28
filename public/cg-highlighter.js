/* ============================================================================
   CG SVG SMART STUDY HIGHLIGHTER (v4.95)
   Works across all 61 NCERT MCQ Modules & 40+ Higher Education Guidance Pages
   Features: 3-Color Text Selection Highlight, Mobile 1-Tap Block Mode,
             Auto-Save (localStorage), "My Highlights" Quick Revision & Print
   ============================================================================ */
(function () {
  'use strict';
  if (window.__CG_HIGHLIGHTER_INIT__) return;
  window.__CG_HIGHLIGHTER_INIT__ = true;

  const PAGE_KEY = 'cg_study_hl_v1::' + (location.pathname || '/').replace(/\/+$/, '');
  const COLORS = {
    yellow: { bg: '#fef08a', border: '#eab308', label: '🟡 முக்கியம் (Key)' },
    green:  { bg: '#bbf7d0', border: '#22c55e', label: '🟢 சூத்திரம் (Formula)' },
    pink:   { bg: '#fbcfe8', border: '#ec4899', label: '🩷 மீண்டும் படிக்க (Revise)' }
  };

  let activeColor = 'yellow';
  let oneTapMode = false;
  let dockOpen = false;
  let pendingRange = null;

  function loadStore() {
    try {
      const raw = JSON.parse(localStorage.getItem(PAGE_KEY) || 'null');
      if (raw && Array.isArray(raw.text) && Array.isArray(raw.blocks)) return raw;
    } catch (e) {}
    return { text: [], blocks: [] };
  }

  function saveStore(store) {
    try { localStorage.setItem(PAGE_KEY, JSON.stringify(store)); } catch (e) {}
    updateCountBadge();
  }

  function uid() {
    return 'hl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  }

  function injectStyles() {
    if (document.getElementById('cgHlStyles')) return;
    const st = document.createElement('style');
    st.id = 'cgHlStyles';
    st.textContent = `
      mark.cg-hl {
        padding: 1px 2px;
        border-radius: 4px;
        color: inherit;
        cursor: pointer;
        transition: filter 0.12s ease;
      }
      mark.cg-hl:hover { filter: brightness(0.95); outline: 1.5px dashed rgba(15,23,42,0.4); }
      mark.cg-hl-yellow { background: #fef08a; }
      mark.cg-hl-green  { background: #bbf7d0; }
      mark.cg-hl-pink   { background: #fbcfe8; }

      .cg-hl-block-yellow { background: #fef9c3 !important; box-shadow: inset 4px 0 0 #eab308; border-radius: 6px; transition: background 0.15s; }
      .cg-hl-block-green  { background: #dcfce7 !important; box-shadow: inset 4px 0 0 #22c55e; border-radius: 6px; transition: background 0.15s; }
      .cg-hl-block-pink   { background: #fce7f3 !important; box-shadow: inset 4px 0 0 #ec4899; border-radius: 6px; transition: background 0.15s; }

      body.cg-hl-onetap-on main p,
      body.cg-hl-onetap-on main li,
      body.cg-hl-onetap-on main .formula,
      body.cg-hl-onetap-on main .trick-box,
      body.cg-hl-onetap-on main .ta-note,
      body.cg-hl-onetap-on main td {
        cursor: crosshair !important;
      }
      body.cg-hl-onetap-on main p:hover,
      body.cg-hl-onetap-on main li:hover,
      body.cg-hl-onetap-on main .formula:hover,
      body.cg-hl-onetap-on main .trick-box:hover,
      body.cg-hl-onetap-on main .ta-note:hover {
        outline: 1.5px dashed #eab308;
        outline-offset: 2px;
      }

      /* Floating Launcher Pill (sits cleanly above bottom-right Save button) */
      #cgHlFab {
        position: fixed;
        right: 16px;
        bottom: 68px;
        z-index: 9990;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
        color: #fef08a;
        border: 1.5px solid #fde047;
        border-radius: 999px;
        padding: 8px 13px;
        font: 800 13px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
        cursor: pointer;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.28);
      }
      #cgHlFab:hover { transform: translateY(-1px); }
      #cgHlFab .cg-hl-cnt {
        background: #fde047;
        color: #0f172a;
        border-radius: 999px;
        padding: 2px 7px;
        font-size: 11px;
        font-weight: 900;
      }

      /* Mini Control Dock */
      #cgHlDock {
        position: fixed;
        right: 16px;
        bottom: 114px;
        z-index: 9991;
        background: #ffffff;
        border: 1.5px solid #cbd5e1;
        border-radius: 14px;
        padding: 12px;
        width: 268px;
        box-shadow: 0 12px 32px rgba(15, 23, 42, 0.22);
        font: 600 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
        color: #0f172a;
        display: none;
      }
      #cgHlDock.open { display: block; }
      .cg-hl-dock-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 8px;
        font-weight: 800;
        font-size: 13.5px;
        color: #1e3a8a;
      }
      .cg-hl-dots { display: flex; gap: 8px; margin-bottom: 10px; }
      .cg-hl-dot {
        flex: 1;
        padding: 7px 6px;
        border-radius: 9px;
        border: 2px solid transparent;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        text-align: center;
        color: #0f172a;
      }
      .cg-hl-dot.active { border-color: #0f172a; box-shadow: 0 0 0 2px rgba(15,23,42,0.15); }
      .cg-hl-dock-btn {
        width: 100%;
        padding: 8px 10px;
        border-radius: 9px;
        border: 1.5px solid #cbd5e1;
        background: #f8fafc;
        color: #0f172a;
        font-weight: 800;
        font-size: 12.5px;
        cursor: pointer;
        margin-bottom: 7px;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .cg-hl-dock-btn.on { background: #fef08a; border-color: #ca8a04; color: #713f12; }
      .cg-hl-tip { font-size: 11.5px; color: #475569; margin: 4px 0 0; line-height: 1.4; }

      /* Floating Text Selection Popup */
      #cgHlPop {
        position: fixed;
        z-index: 9995;
        background: #0f172a;
        color: #ffffff;
        border-radius: 999px;
        padding: 5px 8px;
        display: none;
        align-items: center;
        gap: 6px;
        box-shadow: 0 8px 22px rgba(15, 23, 42, 0.32);
      }
      #cgHlPop button {
        width: 26px;
        height: 26px;
        border-radius: 50%;
        border: 2px solid rgba(255,255,255,0.45);
        cursor: pointer;
        font-size: 12px;
        font-weight: 900;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
      }

      /* My Highlights Revision Modal */
      #cgHlModalBg {
        position: fixed;
        inset: 0;
        z-index: 9998;
        background: rgba(15, 23, 42, 0.55);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 14px;
      }
      #cgHlModalBg.open { display: flex; }
      #cgHlModal {
        background: #ffffff;
        border-radius: 16px;
        max-width: 640px;
        width: 100%;
        max-height: 84vh;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        box-shadow: 0 18px 48px rgba(15, 23, 42, 0.35);
        font: 500 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
      }
      .cg-hl-mhead {
        background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
        color: #ffffff;
        padding: 14px 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .cg-hl-mbody { padding: 14px 16px; overflow-y: auto; flex: 1; }
      .cg-hl-mfoot {
        padding: 10px 16px;
        border-top: 1px solid #e2e8f0;
        display: flex;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        background: #f8fafc;
      }
      .cg-hl-item {
        border: 1px solid #e2e8f0;
        border-left-width: 5px;
        border-radius: 10px;
        padding: 10px 12px;
        margin-bottom: 9px;
        background: #ffffff;
      }
      .cg-hl-item-meta {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 11.5px;
        font-weight: 800;
        color: #475569;
        margin-bottom: 5px;
      }
      .cg-hl-item-txt { font-size: 13.8px; color: #0f172a; line-height: 1.5; }
      .cg-hl-mini-btn {
        border: 1px solid #cbd5e1;
        background: #ffffff;
        color: #0f172a;
        border-radius: 7px;
        padding: 4px 9px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      @media print {
        #cgHlFab, #cgHlDock, #cgHlPop, #cgHlModalBg { display: none !important; }
      }
    `;
    document.head.appendChild(st);
  }

  function isExcludedNode(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el) return true;
    return !!el.closest('#cgHlFab, #cgHlDock, #cgHlPop, #cgHlModalBg, script, style, button, input, select, textarea, nav, header, .tabs, .no-print');
  }

  function getContentRoot() {
    return document.querySelector('main') || document.body;
  }

  function getBlockElements() {
    const root = getContentRoot();
    return Array.from(root.querySelectorAll('p, li, .formula, .trick-box, .ta-note, td')).filter(el => !isExcludedNode(el));
  }

  /* ---- Safely wrap selected Range text nodes in <mark class="cg-hl"> ---- */
  function wrapRange(range, color, id) {
    const root = range.commonAncestorContainer.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentNode;
    if (!root) return false;

    const textNodes = [];
    if (range.startContainer === range.endContainer && range.startContainer.nodeType === 3) {
      textNodes.push(range.startContainer);
    } else {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
      let n;
      while ((n = tw.nextNode())) {
        if (!n.nodeValue || !n.nodeValue.trim()) continue;
        if (isExcludedNode(n)) continue;
        if (range.intersectsNode(n)) textNodes.push(n);
      }
    }
    if (!textNodes.length) return false;

    textNodes.forEach((tn) => {
      let target = tn;
      let startOff = (tn === range.startContainer) ? range.startOffset : 0;
      let endOff = (tn === range.endContainer) ? range.endOffset : tn.nodeValue.length;
      if (startOff >= endOff) return;
      if (endOff < target.nodeValue.length) target.splitText(endOff);
      if (startOff > 0) target = target.splitText(startOff);
      if (!target.nodeValue.trim()) return;
      const mark = document.createElement('mark');
      mark.className = 'cg-hl cg-hl-' + color;
      mark.dataset.hlId = id;
      mark.title = 'கிளிக் செய்தால் Highlight நீக்கலாம் (Click to remove)';
      target.parentNode.insertBefore(mark, target);
      mark.appendChild(target);
    });
    return true;
  }

  function removeMarkById(id) {
    document.querySelectorAll('mark.cg-hl[data-hl-id="' + id + '"]').forEach((m) => {
      const parent = m.parentNode;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
      parent.normalize();
    });
    const store = loadStore();
    store.text = store.text.filter(x => x.id !== id);
    saveStore(store);
  }

  function applySelectionHighlight(color) {
    if (!pendingRange) return;
    const text = pendingRange.toString().trim();
    if (text.length < 2) { hidePop(); return; }

    // Capture small surrounding context for accurate reload restoration
    let prefix = '', suffix = '';
    try {
      const sc = pendingRange.startContainer;
      if (sc.nodeType === 3) prefix = sc.nodeValue.slice(Math.max(0, pendingRange.startOffset - 20), pendingRange.startOffset);
      const ec = pendingRange.endContainer;
      if (ec.nodeType === 3) suffix = ec.nodeValue.slice(pendingRange.endOffset, pendingRange.endOffset + 20);
    } catch (e) {}

    const id = uid();
    if (wrapRange(pendingRange, color, id)) {
      const store = loadStore();
      store.text.push({ id, color, text: text.slice(0, 600), prefix, suffix, ts: Date.now() });
      saveStore(store);
    }
    try { window.getSelection().removeAllRanges(); } catch (e) {}
    pendingRange = null;
    hidePop();
  }

  /* ---- Restore saved highlights on page load ---- */
  function restoreHighlights() {
    const store = loadStore();
    const root = getContentRoot();

    // 1. Restore 1-Tap block highlights
    const blocks = getBlockElements();
    store.blocks.forEach((b) => {
      const el = blocks[b.idx];
      if (el) {
        el.classList.remove('cg-hl-block-yellow', 'cg-hl-block-green', 'cg-hl-block-pink');
        el.classList.add('cg-hl-block-' + b.color);
        el.dataset.hlBlockId = b.id;
      }
    });

    // 2. Restore inline text highlights via TextNode search
    if (store.text.length) {
      store.text.forEach((item) => {
        if (!item.text || item.text.length < 2) return;
        const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
        let n;
        while ((n = tw.nextNode())) {
          if (isExcludedNode(n) || (n.parentElement && n.parentElement.closest('mark.cg-hl'))) continue;
          const pos = n.nodeValue.indexOf(item.text);
          if (pos !== -1) {
            const r = document.createRange();
            r.setStart(n, pos);
            r.setEnd(n, pos + item.text.length);
            wrapRange(r, item.color, item.id);
            break;
          }
        }
      });
    }
    updateCountBadge();
  }

  /* ---- UI Construction ---- */
  function buildUI() {
    // 1. Floating Launcher Pill
    const fab = document.createElement('button');
    fab.id = 'cgHlFab';
    fab.type = 'button';
    fab.title = 'புத்தகத்தில் குறிப்பது போல் Highlight செய்து படிக்க';
    fab.innerHTML = '<span>🖍️ Highlight</span><span class="cg-hl-cnt" id="cgHlCnt">0</span>';
    fab.onclick = () => {
      dockOpen = !dockOpen;
      document.getElementById('cgHlDock').classList.toggle('open', dockOpen);
    };
    document.body.appendChild(fab);

    // 2. Mini Dock
    const dock = document.createElement('div');
    dock.id = 'cgHlDock';
    dock.innerHTML = `
      <div class="cg-hl-dock-head">
        <span>🖍️ Study Highlighter • குறிப்பான்</span>
        <button type="button" style="border:0;background:none;font-size:15px;cursor:pointer;color:#64748b;" id="cgHlDockClose">✕</button>
      </div>
      <div class="cg-hl-dots">
        <button type="button" class="cg-hl-dot active" data-col="yellow" style="background:#fef08a;">🟡 மஞ்சள்</button>
        <button type="button" class="cg-hl-dot" data-col="green" style="background:#bbf7d0;">🟢 பச்சை</button>
        <button type="button" class="cg-hl-dot" data-col="pink" style="background:#fbcfe8;">🩷 பிங்க்</button>
      </div>
      <button type="button" class="cg-hl-dock-btn" id="cgHlOneTapBtn">
        <span>👆 1-Tap பத்தி Highlight (Mobile)</span>
        <span id="cgHlOneTapState">OFF</span>
      </button>
      <button type="button" class="cg-hl-dock-btn" id="cgHlOpenModalBtn">
        <span>📑 என் குறிப்புகள் (My Highlights)</span>
        <span id="cgHlModalCnt">0</span>
      </button>
      <p class="cg-hl-tip">💡 எந்த வரியையும் Select செய்து Highlight செய்யலாம் — அல்லது <strong>1-Tap ON</strong> செய்து பத்தியைத் தட்டினால் போதும்!</p>
    `;
    document.body.appendChild(dock);

    // 3. Selection Popup
    const pop = document.createElement('div');
    pop.id = 'cgHlPop';
    pop.innerHTML = `
      <button type="button" data-col="yellow" style="background:#fef08a;" title="Yellow Highlight"></button>
      <button type="button" data-col="green"  style="background:#bbf7d0;" title="Green Highlight"></button>
      <button type="button" data-col="pink"   style="background:#fbcfe8;" title="Pink Highlight"></button>
      <button type="button" id="cgHlPopClose" style="background:#334155;color:#fff;border-color:transparent;" title="Close">✕</button>
    `;
    document.body.appendChild(pop);

    // 4. My Highlights Modal
    const mbg = document.createElement('div');
    mbg.id = 'cgHlModalBg';
    mbg.innerHTML = `
      <div id="cgHlModal">
        <div class="cg-hl-mhead">
          <strong>📑 என் குறிப்புகள் • My Highlights (Quick Revision)</strong>
          <button type="button" id="cgHlModalClose" style="border:0;background:rgba(255,255,255,.16);color:#fff;border-radius:8px;padding:4px 10px;cursor:pointer;font-weight:800;">✕</button>
        </div>
        <div class="cg-hl-mbody" id="cgHlModalBody"></div>
        <div class="cg-hl-mfoot">
          <button type="button" class="cg-hl-mini-btn" id="cgHlPrintBtn">🖨️ Print / Save PDF</button>
          <button type="button" class="cg-hl-mini-btn" id="cgHlClearAllBtn" style="color:#b91c1c;border-color:#fca5a5;">🗑️ அனைத்தையும் அழி</button>
        </div>
      </div>
    `;
    document.body.appendChild(mbg);

    // Wire Dock events
    document.getElementById('cgHlDockClose').onclick = () => {
      dockOpen = false;
      dock.classList.remove('open');
    };
    dock.querySelectorAll('.cg-hl-dot').forEach((btn) => {
      btn.onclick = () => {
        activeColor = btn.dataset.col;
        dock.querySelectorAll('.cg-hl-dot').forEach(b => b.classList.toggle('active', b === btn));
      };
    });
    document.getElementById('cgHlOneTapBtn').onclick = () => {
      oneTapMode = !oneTapMode;
      document.body.classList.toggle('cg-hl-onetap-on', oneTapMode);
      const b = document.getElementById('cgHlOneTapBtn');
      b.classList.toggle('on', oneTapMode);
      document.getElementById('cgHlOneTapState').textContent = oneTapMode ? 'ON ✓' : 'OFF';
    };
    document.getElementById('cgHlOpenModalBtn').onclick = () => {
      renderModal();
      mbg.classList.add('open');
    };

    // Wire Selection Popup events
    pop.querySelectorAll('button[data-col]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => { e.preventDefault(); });
      btn.addEventListener('click', () => applySelectionHighlight(btn.dataset.col));
    });
    document.getElementById('cgHlPopClose').onclick = hidePop;

    // Wire Modal events
    document.getElementById('cgHlModalClose').onclick = () => mbg.classList.remove('open');
    mbg.addEventListener('click', (e) => { if (e.target === mbg) mbg.classList.remove('open'); });
    document.getElementById('cgHlPrintBtn').onclick = () => {
      mbg.classList.remove('open');
      setTimeout(() => window.print(), 120);
    };
    document.getElementById('cgHlClearAllBtn').onclick = () => {
      if (!confirm('இந்தப் பக்கத்தில் நீங்கள் குறித்த அனைத்து Highlights-களையும் நீக்கவா?')) return;
      document.querySelectorAll('mark.cg-hl').forEach((m) => {
        const p = m.parentNode;
        while (m.firstChild) p.insertBefore(m.firstChild, m);
        p.removeChild(m);
        p.normalize();
      });
      document.querySelectorAll('.cg-hl-block-yellow,.cg-hl-block-green,.cg-hl-block-pink').forEach((el) => {
        el.classList.remove('cg-hl-block-yellow', 'cg-hl-block-green', 'cg-hl-block-pink');
        delete el.dataset.hlBlockId;
      });
      saveStore({ text: [], blocks: [] });
      renderModal();
    };
  }

  function hidePop() {
    const pop = document.getElementById('cgHlPop');
    if (pop) pop.style.display = 'none';
  }

  function updateCountBadge() {
    const store = loadStore();
    const total = store.text.length + store.blocks.length;
    const c1 = document.getElementById('cgHlCnt');
    const c2 = document.getElementById('cgHlModalCnt');
    if (c1) c1.textContent = String(total);
    if (c2) c2.textContent = String(total);
  }

  function renderModal() {
    const body = document.getElementById('cgHlModalBody');
    const store = loadStore();
    const items = [
      ...store.text.map(x => ({ kind: 'text', ...x })),
      ...store.blocks.map(x => ({ kind: 'block', ...x }))
    ].sort((a, b) => (b.ts || 0) - (a.ts || 0));

    if (!items.length) {
      body.innerHTML = '<p style="color:#64748b;text-align:center;padding:24px 10px;margin:0;">இன்னும் இந்தப் பக்கத்தில் எதுவும் Highlight செய்யப்படவில்லை.<br/>எந்த வரியையும் Select செய்தோ அல்லது <strong>1-Tap Mode</strong> மூலமோ குறிக்கலாம்!</p>';
      return;
    }

    body.innerHTML = items.map((it) => {
      const col = COLORS[it.color] || COLORS.yellow;
      const safeTxt = String(it.text || '').replace(/</g, '&lt;');
      return `<div class="cg-hl-item" style="border-left-color:${col.border};">
        <div class="cg-hl-item-meta">
          <span>${col.label}</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="cg-hl-mini-btn" data-jump="${it.kind}:${it.id}">📍 செல்</button>
            <button type="button" class="cg-hl-mini-btn" data-del="${it.kind}:${it.id}" style="color:#b91c1c;">🗑️</button>
          </div>
        </div>
        <div class="cg-hl-item-txt">${safeTxt}</div>
      </div>`;
    }).join('');

    body.querySelectorAll('button[data-jump]').forEach((btn) => {
      btn.onclick = () => {
        const [kind, id] = btn.dataset.jump.split(':');
        document.getElementById('cgHlModalBg').classList.remove('open');
        const target = kind === 'text'
          ? document.querySelector('mark.cg-hl[data-hl-id="' + id + '"]')
          : document.querySelector('[data-hl-block-id="' + id + '"]');
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      };
    });
    body.querySelectorAll('button[data-del]').forEach((btn) => {
      btn.onclick = () => {
        const [kind, id] = btn.dataset.del.split(':');
        if (kind === 'text') {
          removeMarkById(id);
        } else {
          const el = document.querySelector('[data-hl-block-id="' + id + '"]');
          if (el) {
            el.classList.remove('cg-hl-block-yellow', 'cg-hl-block-green', 'cg-hl-block-pink');
            delete el.dataset.hlBlockId;
          }
          const st = loadStore();
          st.blocks = st.blocks.filter(x => x.id !== id);
          saveStore(st);
        }
        renderModal();
      };
    });
  }

  /* ---- Global Event Listeners ---- */
  function attachEvents() {
    // Show floating color bar when user selects text
    function onSelectionDone() {
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) { hidePop(); return; }
        const txt = sel.toString().trim();
        if (txt.length < 2) { hidePop(); return; }
        const range = sel.getRangeAt(0);
        if (isExcludedNode(range.startContainer) || isExcludedNode(range.endContainer)) { hidePop(); return; }
        pendingRange = range.cloneRange();
        const rect = range.getBoundingClientRect();
        if (!rect || (!rect.width && !rect.height)) { hidePop(); return; }
        const pop = document.getElementById('cgHlPop');
        pop.style.display = 'inline-flex';
        const top = Math.max(10, rect.top - 44);
        const left = Math.min(window.innerWidth - 150, Math.max(10, rect.left + rect.width / 2 - 68));
        pop.style.top = top + 'px';
        pop.style.left = left + 'px';
      }, 20);
    }
    document.addEventListener('mouseup', onSelectionDone);
    document.addEventListener('touchend', onSelectionDone);

    // Click to remove existing inline highlight OR 1-Tap block toggle
    document.addEventListener('click', (e) => {
      const mark = e.target.closest ? e.target.closest('mark.cg-hl') : null;
      if (mark && !isExcludedNode(mark)) {
        if (confirm('இந்த Highlight-ஐ நீக்கவா? (Remove this highlight?)')) {
          removeMarkById(mark.dataset.hlId);
        }
        return;
      }

      if (!oneTapMode) return;
      if (isExcludedNode(e.target)) return;
      const blk = e.target.closest('p, li, .formula, .trick-box, .ta-note, td');
      if (!blk || isExcludedNode(blk)) return;
      if (e.target.closest('a')) return; // Don't hijack links!

      const blocks = getBlockElements();
      const idx = blocks.indexOf(blk);
      if (idx === -1) return;

      const store = loadStore();
      const existing = store.blocks.find(b => b.idx === idx);
      blk.classList.remove('cg-hl-block-yellow', 'cg-hl-block-green', 'cg-hl-block-pink');
      if (existing && existing.color === activeColor) {
        delete blk.dataset.hlBlockId;
        store.blocks = store.blocks.filter(b => b.idx !== idx);
      } else {
        const id = existing ? existing.id : uid();
        blk.classList.add('cg-hl-block-' + activeColor);
        blk.dataset.hlBlockId = id;
        const preview = (blk.innerText || blk.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 260);
        store.blocks = store.blocks.filter(b => b.idx !== idx);
        store.blocks.push({ id, idx, color: activeColor, text: preview, ts: Date.now() });
      }
      saveStore(store);
    });
  }

  function init() {
    injectStyles();
    buildUI();
    attachEvents();
    restoreHighlights();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
