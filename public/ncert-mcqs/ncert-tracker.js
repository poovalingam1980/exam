(function(){
  'use strict';
  const STORAGE_KEY = 'cg_ncert_progress_v1';

  function getMeta(name) {
    const el = document.querySelector('meta[name="cg-ncert-' + name + '"]');
    return el ? el.getAttribute('content') : '';
  }

  const CH = {
    id: getMeta('id'),
    cls: getMeta('class'),
    subj: getMeta('subj'),
    ch: getMeta('ch'),
    en: getMeta('en'),
    ta: getMeta('ta'),
    mcqs: parseInt(getMeta('mcqs') || '100', 10)
  };
  if (!CH.id) return;

  function loadAll() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function saveAll(data) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) {}
  }

  function recordScore(score, total, mode) {
    if (!total || total < 5 || score < 0 || score > total) return;
    const pct = Math.round((score / total) * 100);
    const all = loadAll();
    const prev = all[CH.id] || {
      id: CH.id, cls: CH.cls, subj: CH.subj, ch: CH.ch, en: CH.en, ta: CH.ta,
      bestScore: 0, bestTotal: total, bestPct: 0, attempts: 0, history: []
    };
    // Avoid duplicate rapid fires for identical score within 4 seconds
    const now = Date.now();
    if (prev._lastTs && (now - prev._lastTs) < 4000 && prev.lastScore === score && prev.lastTotal === total) {
      return;
    }
    prev._lastTs = now;
    prev.attempts = (prev.attempts || 0) + 1;
    prev.lastScore = score;
    prev.lastTotal = total;
    prev.lastPct = pct;
    prev.lastMode = mode || 'Quiz';
    prev.lastDate = new Date().toLocaleString('ta-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    if (pct >= (prev.bestPct || 0)) {
      prev.bestPct = pct;
      prev.bestScore = score;
      prev.bestTotal = total;
    }
    prev.history = prev.history || [];
    prev.history.unshift({ score: score, total: total, pct: pct, mode: prev.lastMode, date: prev.lastDate });
    if (prev.history.length > 8) prev.history = prev.history.slice(0, 8);
    all[CH.id] = prev;
    saveAll(all);
    updateTopBar(prev);
    let syncedCloud = false;
    try {
      const sess = JSON.parse(localStorage.getItem('ceosvg_student_session_v1') || 'null');
      if (sess && sess.token) {
        syncedCloud = true;
        fetch('/api/mcq-score', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + sess.token },
          body: JSON.stringify({
            chapter_id: CH.id,
            class_name: CH.cls,
            subject: CH.subj === 'maths' ? 'Maths' : 'Physics',
            chapter_title: 'Ch ' + CH.ch + ': ' + CH.en,
            score: score,
            total: total,
            mode: prev.lastMode
          })
        }).catch(() => {});
      }
    } catch (e) {}
    showToast(score, total, pct, prev.bestPct, syncedCloud);
  }

  // Inject styles for top navigation & review bar
  const style = document.createElement('style');
  style.textContent = `
    #cgNcertTopBar {
      position: sticky; top: 0; z-index: 9999;
      background: linear-gradient(90deg, #0f172a 0%, #1e3a8a 60%, #0369a1 100%);
      color: #ffffff; padding: 10px 16px;
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
      font-family: system-ui, -apple-system, 'Noto Sans Tamil', sans-serif;
      box-shadow: 0 4px 14px rgba(15, 23, 42, 0.25);
      border-bottom: 2px solid #38bdf8;
    }
    #cgNcertTopBar a, #cgNcertTopBar button {
      text-decoration: none; font-size: 13px; font-weight: 600;
      padding: 6px 12px; border-radius: 999px; border: none; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; transition: transform 0.15s, opacity 0.15s;
    }
    #cgNcertTopBar a:hover, #cgNcertTopBar button:hover { transform: translateY(-1px); opacity: 0.95; }
    .cg-nt-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .cg-nt-back { background: #ffffff; color: #0f172a !important; }
    .cg-nt-home { background: rgba(255,255,255,0.16); color: #ffffff !important; border: 1px solid rgba(255,255,255,0.3) !important; }
    .cg-nt-title { font-size: 13.5px; font-weight: 700; color: #e0f2fe; }
    .cg-nt-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .cg-nt-badge { background: rgba(16, 185, 129, 0.22); border: 1px solid #34d399; color: #ecfdf5; padding: 5px 12px; border-radius: 999px; font-size: 12.5px; font-weight: 700; }
    .cg-nt-review-btn { background: #f59e0b; color: #111827 !important; }
    #cgNcertToast {
      position: fixed; bottom: 18px; right: 18px; z-index: 10000;
      background: #0f172a; color: #ffffff; padding: 14px 18px; border-radius: 14px;
      box-shadow: 0 12px 30px rgba(0,0,0,0.3); border-left: 5px solid #10b981;
      max-width: 340px; font-family: system-ui, 'Noto Sans Tamil', sans-serif;
      display: none; animation: cgSlideUp 0.25s ease;
    }
    @keyframes cgSlideUp { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
    #cgNcertModalBg {
      position: fixed; inset: 0; background: rgba(15,23,42,0.65); z-index: 10001;
      display: none; align-items: center; justify-content: center; padding: 16px;
      font-family: system-ui, 'Noto Sans Tamil', sans-serif;
    }
    #cgNcertModal {
      background: #ffffff; color: #0f172a; border-radius: 16px; max-width: 560px; width: 100%;
      max-height: 85vh; overflow-y: auto; padding: 20px; box-shadow: 0 20px 45px rgba(0,0,0,0.3);
    }
    .cg-nt-hist-row {
      display: flex; justify-content: space-between; align-items: center;
      padding: 8px 12px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; margin-bottom: 8px;
      font-size: 13px;
    }
    .cg-nt-filter-bar {
      display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; padding: 10px 12px;
      background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; align-items: center;
    }
    .cg-nt-fbtn {
      background: #ffffff; color: #1e3a8a; border: 1px solid #93c5fd; border-radius: 999px;
      padding: 5px 12px; font-size: 12.5px; font-weight: 700; cursor: pointer;
    }
    .cg-nt-fbtn.active { background: #1e3a8a; color: #ffffff; }
    @media print { #cgNcertTopBar, #cgNcertToast, #cgNcertModalBg { display: none !important; } }
  `;
  document.head.appendChild(style);

  // Build Sticky Top Bar
  const subjTa = CH.subj === 'maths' ? 'கணிதம்' : (CH.subj === 'chemistry' ? 'வேதியியல்' : 'இயற்பியல்');
  const bar = document.createElement('div');
  bar.id = 'cgNcertTopBar';
  bar.innerHTML = `
    <div class="cg-nt-left">
      <a class="cg-nt-back" href="../index.html">← NCERT பயிற்சி மையம்</a>
      <a class="cg-nt-home" href="../../index.html">🏠 CG SVG</a>
      <span class="cg-nt-title">${CH.cls}-ஆம் வகுப்பு ${subjTa} • Ch ${CH.ch}: ${CH.en}</span>
    </div>
    <div class="cg-nt-right">
      <span class="cg-nt-badge" id="cgNtScoreBadge">📊 மதிப்பெண்: தொடங்கவில்லை</span>
      <button type="button" class="cg-nt-review-btn" id="cgNtOpenModal">📋 மதிப்பெண் & மீளாய்வு</button>
    </div>
  `;
  document.body.insertBefore(bar, document.body.firstChild);

  // Toast
  const toast = document.createElement('div');
  toast.id = 'cgNcertToast';
  document.body.appendChild(toast);

  function showToast(score, total, pct, bestPct, syncedCloud) {
    const grade = pct >= 80 ? '🌟 Excellent! • மிகச் சிறப்பு!' : (pct >= 60 ? '👍 Good! • நன்று!' : '💪 Keep Practicing! • மேலும் பயிற்சி செய்க!');
    toast.innerHTML = `
      <div style="font-weight:800;font-size:14px;margin-bottom:4px;">${grade} ${syncedCloud ? "☁️ Cloud-இல் பதிவானது" : "💾 Score Saved • மதிப்பெண் சேமிக்கப்பட்டது"}</div>
      <div style="font-size:13px;color:#cbd5e1;">தற்போதைய மதிப்பெண்: <strong style="color:#34d399;">${score}/${total} (${pct}%)</strong> | சிறந்தது: <strong>${bestPct}%</strong></div>
      <div style="margin-top:8px;display:flex;gap:8px;">
        <a href="../index.html#my-scores" style="background:#38bdf8;color:#0f172a;padding:4px 10px;border-radius:8px;font-size:12px;font-weight:700;text-decoration:none;">📊 முழு மதிப்பெண் பலகை</a>
        <button type="button" onclick="this.closest('#cgNcertToast').style.display='none'" style="background:rgba(255,255,255,0.15);color:#fff;border:none;padding:4px 10px;border-radius:8px;font-size:12px;cursor:pointer;">மூடு</button>
      </div>
    `;
    toast.style.display = 'block';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { toast.style.display = 'none'; }, 7500);
  }

  // Modal for chapter score history + quick wrong-answer filter
  const modalBg = document.createElement('div');
  modalBg.id = 'cgNcertModalBg';
  modalBg.innerHTML = `<div id="cgNcertModal"></div>`;
  modalBg.addEventListener('click', (e) => { if (e.target === modalBg) modalBg.style.display = 'none'; });
  document.body.appendChild(modalBg);

  function updateTopBar(rec) {
    const b = document.getElementById('cgNtScoreBadge');
    if (!b) return;
    if (rec && rec.attempts > 0) {
      b.textContent = `🏆 சிறந்தது: ${rec.bestScore}/${rec.bestTotal} (${rec.bestPct}%) • ${rec.attempts} முயற்சி`;
    } else {
      b.textContent = '📊 Score: Not Started • தொடங்கவில்லை';
    }
  }

  function renderModal() {
    const all = loadAll();
    const rec = all[CH.id];
    const m = document.getElementById('cgNcertModal');
    let histHtml = '<p style="color:#64748b;font-size:13.5px;">இந்தப் பாடத்தில் இன்னும் தேர்வு எழுதவில்லை. கீழே உள்ள Quiz / Mock Test-ஐ முடித்தவுடன் உங்கள் மதிப்பெண் தானாக இங்கே சேமிக்கப்படும்.</p>';
    if (rec && rec.history && rec.history.length) {
      histHtml = rec.history.map((h, i) => `
        <div class="cg-nt-hist-row">
          <div><strong>#${rec.attempts - i} (${h.mode})</strong><div style="font-size:11.5px;color:#64748b;">${h.date}</div></div>
          <div style="font-weight:800;color:${h.pct>=80?'#059669':h.pct>=60?'#d97706':'#dc2626'};">${h.score} / ${h.total} (${h.pct}%)</div>
        </div>
      `).join('');
    }
    m.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <div>
          <h3 style="margin:0;font-size:17px;color:#0f172a;">📋 ${CH.en}</h3>
          <div style="font-size:13px;color:#475569;">${CH.ta} (${CH.cls}-ஆம் வகுப்பு ${subjTa})</div>
        </div>
        <button type="button" onclick="document.getElementById('cgNcertModalBg').style.display='none'" style="background:#f1f5f9;border:none;border-radius:8px;padding:6px 10px;cursor:pointer;font-weight:700;">✕</button>
      </div>
      <div class="cg-nt-filter-bar">
        <span style="font-size:12.5px;font-weight:700;color:#1e3a8a;">🔍 விடை மீளாய்வு:</span>
        <button type="button" class="cg-nt-fbtn" id="cgFilterWrongBtn">❌ தவறானவை மட்டும்</button>
        <button type="button" class="cg-nt-fbtn" id="cgFilterAllBtn">📋 அனைத்தும் காட்டு</button>
        <button type="button" class="cg-nt-fbtn" id="cgJumpQuizBtn">⬇️ Quiz பகுதிக்குச் செல்</button>
      </div>
      <h4 style="margin:14px 0 8px 0;font-size:14px;color:#1e293b;">🏆 எனது முயற்சி வரலாறு (Score History)</h4>
      ${histHtml}
      <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;border-top:1px solid #e2e8f0;padding-top:12px;">
        <a href="../index.html#my-scores" style="background:#1e3a8a;color:#fff;padding:8px 14px;border-radius:10px;font-size:13px;font-weight:700;text-decoration:none;">📊 அனைத்துப் பாட மதிப்பெண்கள்</a>
        <button type="button" onclick="document.getElementById('cgNcertModalBg').style.display='none'" style="background:#e2e8f0;color:#0f172a;border:none;padding:8px 14px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">மூடு</button>
      </div>
    `;

    document.getElementById('cgFilterWrongBtn').onclick = () => { filterQuestions(true); modalBg.style.display = 'none'; };
    document.getElementById('cgFilterAllBtn').onclick = () => { filterQuestions(false); modalBg.style.display = 'none'; };
    document.getElementById('cgJumpQuizBtn').onclick = () => {
      modalBg.style.display = 'none';
      const q = document.querySelector('#quiz, #test, #testArea, #quizQuestions, #questions');
      if (q) q.scrollIntoView({ behavior: 'smooth' });
    };
  }

  function filterQuestions(wrongOnly) {
    // Works across Maths MCQ cards (.q-card, .question, .mcq, .quiz-item, #questions > div, #quizQuestions > div)
    const cards = document.querySelectorAll('#questions > div, #quizQuestions > div, .q-card, .question-card, .mcq-card, #reviewList > div, #reviewArea > div');
    if (!cards.length) return;
    let shown = 0;
    cards.forEach(c => {
      if (!wrongOnly) {
        c.style.display = '';
        shown++;
      } else {
        const txt = (c.innerText || '').toLowerCase();
        const isWrong = txt.includes('wrong') || txt.includes('incorrect') || txt.includes('✗') || txt.includes('✘') || txt.includes('❌') || c.querySelector('.wrong, .incorrect, [style*="dc2626"], [style*="ef4444"], [style*="b91c1c"]');
        c.style.display = isWrong ? '' : 'none';
        if (isWrong) shown++;
      }
    });
    if (wrongOnly && shown === 0) {
      cards.forEach(c => { c.style.display = ''; });
      alert('தவறான விடைகள் எதுவும் காணப்படவில்லை (அல்லது இன்னும் தேர்வை Submit செய்யவில்லை).');
    } else {
      const first = Array.from(cards).find(c => c.style.display !== 'none');
      if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  document.getElementById('cgNtOpenModal').addEventListener('click', () => {
    renderModal();
    modalBg.style.display = 'flex';
  });

  // Initial load of saved score
  updateTopBar(loadAll()[CH.id]);

  // Automatic Score Observer across all 28 Maths & Physics result containers
  const SCORE_SELECTORS = '#score, #scoreBox, #scorebox, #scorepill, #finalScore, #quizresult, #testResult, #examResult, #creativeScore, #practiceResult, #practiceScore, #result, #currentScore';
  function inspectElement(el) {
    if (!el) return;
    const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!txt) return;
    // Match patterns like "Score: 42 / 100", "42/100", "Correct: 12 / 15", "You scored 14 out of 15"
    let m = txt.match(/(?:score|correct|marks|result|scored)[^0-9]{0,20}(\d+)\s*(?:\/|out of)\s*(\d+)/i);
    if (!m) m = txt.match(/\b(\d+)\s*\/\s*(\d+)\b/);
    if (m) {
      const s = parseInt(m[1], 10);
      const t = parseInt(m[2], 10);
      if (t >= 5 && s >= 0 && s <= t) {
        // Ignore initial "0 / 100" before any attempt unless text mentions submitted/completed/grade
        if (s === 0 && !/submit|complete|finish|result|grade|attempt/i.test(txt)) return;
        const mode = /practice/i.test(el.id || txt) ? 'Practice' : (t >= 50 ? 'Full Test' : 'Quiz');
        recordScore(s, t, mode);
      }
    }
  }

  const obs = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      const target = mut.target.nodeType === 1 ? mut.target : mut.target.parentElement;
      if (!target) continue;
      const box = target.closest ? target.closest(SCORE_SELECTORS) : null;
      if (box) inspectElement(box);
    }
  });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true });

  // ============================================================================
  // BILINGUAL (தமிழ் + ENGLISH) ENGINE — v4.95
  // 1) Offline Bilingual UI labels across all 58 NCERT chapters
  // 2) Instant Offline Tamil-English Maths & Physics Glossary Modal (180+ terms)
  // 3) 1-Click Live Full-Page Tamil Translation (with notranslate protection)
  // ============================================================================
  (function initNcertBilingual() {
    const topBar = document.getElementById('cgNcertTopBar');
    if (topBar) topBar.classList.add('notranslate');
    const toastEl = document.getElementById('cgNcertToast');
    if (toastEl) toastEl.classList.add('notranslate');
    const modalBgEl = document.getElementById('cgNcertModalBg');
    if (modalBgEl) modalBgEl.classList.add('notranslate');

    // Add Bilingual buttons to sticky top bar
    const rightGroup = topBar ? topBar.querySelector('.cg-nt-right') : null;
    if (rightGroup) {
      const glossBtn = document.createElement('button');
      glossBtn.type = 'button';
      glossBtn.id = 'cgNtGlossBtn';
      glossBtn.style.cssText = 'background:#e0f2fe;color:#0c4a6e;';
      glossBtn.textContent = '📖 Glossary • கலைச்சொற்கள்';
      rightGroup.insertBefore(glossBtn, rightGroup.firstChild);

      const langBtn = document.createElement('button');
      langBtn.type = 'button';
      langBtn.id = 'cgNtLangBtn';
      langBtn.style.cssText = 'background:#10b981;color:#ffffff;';
      langBtn.textContent = '🌐 தமிழ் / EN';
      rightGroup.insertBefore(langBtn, rightGroup.firstChild);

      // Hidden Google Translate mount
      const gtDiv = document.createElement('div');
      gtDiv.id = 'cg_google_translate_el';
      gtDiv.style.display = 'none';
      document.body.appendChild(gtDiv);

      // Completely suppress Google Translate top banner bar & tooltips (2025/2026 VIpgJd + legacy classes)
      const gtStyle = document.createElement('style');
      gtStyle.textContent = `
        .goog-te-banner-frame, .goog-te-banner-frame.skiptranslate,
        iframe.goog-te-banner-frame, iframe.skiptranslate,
        iframe.VIpgJd-ZVi9od-ORHb-OEVmcd, .VIpgJd-ZVi9od-ORHb-OEVmcd,
        body > .skiptranslate, #goog-gt-tt, .goog-te-balloon-frame,
        .VIpgJd-ZVi9od-aZ2wEe-wOHMyf, .VIpgJd-ZVi9od-aZ2wEe-OiiCO {
          display: none !important; visibility: hidden !important; height: 0 !important; width: 0 !important; opacity: 0 !important; pointer-events: none !important;
        }
        html, body { top: 0px !important; margin-top: 0px !important; position: static !important; }
        .goog-tooltip, .goog-tooltip:hover { display: none !important; }
        .goog-text-highlight { background-color: transparent !important; box-shadow: none !important; }
        font { background: transparent !important; box-shadow: none !important; }
      `;
      document.head.appendChild(gtStyle);

      // Active guard: strip inline body top:40px and hide any injected GT banner iframe immediately
      function suppressGtBanner() {
        if (document.body && document.body.style.top && document.body.style.top !== '0px') {
          document.body.style.top = '0px';
        }
        document.querySelectorAll('iframe.skiptranslate, iframe.VIpgJd-ZVi9od-ORHb-OEVmcd, body > div.skiptranslate').forEach(el => {
          if (el.id !== 'cg_google_translate_el') {
            el.style.setProperty('display', 'none', 'important');
            el.style.setProperty('height', '0', 'important');
          }
        });
      }
      suppressGtBanner();
      setInterval(suppressGtBanner, 400);

      // Protect formula/code/option-letter spans from mangled translation
      document.querySelectorAll('code, pre, math, .formula, .eq').forEach(el => el.classList.add('notranslate'));

      const LANG_KEY = 'cg_ncert_lang_v2';

      function getSavedLang() {
        try {
          return localStorage.getItem(LANG_KEY) === 'ta' ? 'ta' : 'en';
        } catch (e) {
          return 'en';
        }
      }

      function setSavedLang(lang) {
        try {
          localStorage.setItem(LANG_KEY, lang === 'ta' ? 'ta' : 'en');
        } catch (e) {}
      }

      function getAllDomains() {
        const host = (location.hostname || '').toLowerCase();
        const domains = [''];
        if (host && host !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
          const parts = host.split('.');
          for (let i = 0; i <= parts.length - 2; i++) {
            const d = parts.slice(i).join('.');
            domains.push(d);
            domains.push('.' + d);
          }
        }
        return Array.from(new Set(domains));
      }

      function getAllPaths() {
        const paths = ['/'];
        const segs = (location.pathname || '/').split('/').filter(Boolean);
        let cur = '';
        for (let i = 0; i < segs.length; i++) {
          cur += '/' + segs[i];
          paths.push(cur);
          paths.push(cur + '/');
        }
        return Array.from(new Set(paths));
      }

      function clearAllGoogTransCookies() {
        const domains = getAllDomains();
        const paths = getAllPaths();
        const exp = 'expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0';
        for (const p of paths) {
          for (const d of domains) {
            const domPart = d ? '; domain=' + d : '';
            document.cookie = 'googtrans=; ' + exp + '; path=' + p + domPart;
          }
        }
      }

      function setGoogTransCookie(val) {
        clearAllGoogTransCookies();
        document.cookie = 'googtrans=' + val + '; path=/; SameSite=Lax';
      }

      function updateLangBtn() {
        const isTa = getSavedLang() === 'ta';
        langBtn.textContent = isTa ? '🌐 English (ஆங்கிலம்)' : '🌐 தமிழ் (Tamil)';
        langBtn.style.background = isTa ? '#f97316' : '#10b981';
        langBtn.title = isTa ? 'ஆங்கிலத்திற்கு மாற்றவும் (Switch to English)' : 'தமிழில் படிக்க (Translate to Tamil)';
      }

      function applyComboLang(lang, triesLeft) {
        const combo = document.querySelector('.goog-te-combo');
        if (combo) {
          combo.value = lang;
          combo.dispatchEvent(new Event('change'));
          updateLangBtn();
          return;
        }
        if (triesLeft > 0) {
          setTimeout(() => applyComboLang(lang, triesLeft - 1), 250);
        } else if (lang === 'ta') {
          location.reload();
        }
      }

      function loadGoogleTranslate(autoTarget) {
        window.googleTranslateElementInit = function() {
          if (window.google && window.google.translate) {
            new window.google.translate.TranslateElement({
              pageLanguage: 'en',
              includedLanguages: 'ta,en',
              autoDisplay: false
            }, 'cg_google_translate_el');
            if (autoTarget) {
              setTimeout(() => applyComboLang(autoTarget, 15), 350);
            }
          }
        };
        if (!document.getElementById('cgGtScript')) {
          const s = document.createElement('script');
          s.id = 'cgGtScript';
          s.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
          s.async = true;
          document.head.appendChild(s);
        } else if (autoTarget) {
          applyComboLang(autoTarget, 12);
        }
      }

      // Default is strictly English ('en'): wipe any stale googtrans cookies unless user explicitly chose Tamil
      if (getSavedLang() === 'ta') {
        setGoogTransCookie('/en/ta');
        loadGoogleTranslate('ta');
      } else {
        clearAllGoogTransCookies();
      }
      updateLangBtn();

      langBtn.addEventListener('click', () => {
        const currentlyTa = getSavedLang() === 'ta';
        if (currentlyTa) {
          setSavedLang('en');
          clearAllGoogTransCookies();
          const combo = document.querySelector('.goog-te-combo');
          if (combo) {
            try {
              combo.value = 'en';
              combo.dispatchEvent(new Event('change'));
            } catch (e) {}
          }
          clearAllGoogTransCookies();
          langBtn.textContent = '⏳ English ஏற்றப்படுகிறது...';
          setTimeout(() => {
            clearAllGoogTransCookies();
            location.reload();
          }, 120);
          return;
        }
        setSavedLang('ta');
        setGoogTransCookie('/en/ta');
        langBtn.textContent = '⏳ தமிழ் ஏற்றப்படுகிறது...';
        loadGoogleTranslate('ta');
      });

      // Offline Bilingual Glossary Modal
      let glossCache = null;
      const glossBg = document.createElement('div');
      glossBg.id = 'cgGlossBg';
      glossBg.className = 'notranslate';
      glossBg.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.65);z-index:10002;display:none;align-items:center;justify-content:center;padding:16px;font-family:system-ui,"Noto Sans Tamil",sans-serif;';
      glossBg.innerHTML = `<div style="background:#fff;color:#0f172a;border-radius:16px;max-width:600px;width:100%;max-height:85vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 45px rgba(0,0,0,0.3);">
        <div style="padding:14px 18px;background:#1e3a8a;color:#fff;display:flex;justify-content:space-between;align-items:center;">
          <div><strong style="font-size:15px;">📖 NCERT தமிழ் – ஆங்கிலக் கலைச்சொல் அகராதி</strong><div style="font-size:12px;color:#bfdbfe;">100% ஆஃப்லைன் — கணிதம், இயற்பியல் &amp; வேதியியல்</div></div>
          <button type="button" id="cgGlossClose" style="background:rgba(255,255,255,0.2);color:#fff;border:none;border-radius:8px;padding:6px 10px;cursor:pointer;font-weight:800;">✕</button>
        </div>
        <div style="padding:12px 16px;border-bottom:1px solid #e2e8f0;display:flex;gap:8px;flex-wrap:wrap;">
          <input type="search" id="cgGlossSearch" placeholder="🔍 English அல்லது தமிழ் சொல் தேடுங்கள் (எ.கா: Velocity / விசை)..." style="flex:1;min-width:200px;padding:8px 12px;border:1.5px solid #cbd5e1;border-radius:10px;font-size:13.5px;"/>
          <select id="cgGlossSubj" style="padding:8px 10px;border:1.5px solid #cbd5e1;border-radius:10px;font-size:13px;font-weight:700;">
            <option value="all">அனைத்தும்</option>
            <option value="Maths">கணிதம் (Maths)</option>
            <option value="Physics">இயற்பியல் (Physics)</option>
            <option value="Chemistry">வேதியியல் (Chemistry)</option>
          </select>
        </div>
        <div id="cgGlossList" style="padding:12px 16px;overflow-y:auto;flex:1;"></div>
      </div>`;
      glossBg.addEventListener('click', (e) => { if (e.target === glossBg) glossBg.style.display = 'none'; });
      document.body.appendChild(glossBg);
      document.getElementById('cgGlossClose').onclick = () => { glossBg.style.display = 'none'; };

      function renderGloss() {
        const listEl = document.getElementById('cgGlossList');
        if (!glossCache) { listEl.innerHTML = '<p style="color:#64748b;">Loading... • ஏற்றப்படுகிறது...</p>'; return; }
        const q = (document.getElementById('cgGlossSearch').value || '').trim().toLowerCase();
        const sf = document.getElementById('cgGlossSubj').value;
        const rows = glossCache.filter(item => {
          if (sf !== 'all' && item[2] !== sf) return false;
          if (q && !(item[0].toLowerCase().includes(q) || item[1].toLowerCase().includes(q))) return false;
          return true;
        });
        listEl.innerHTML = rows.length ? rows.map(r => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-bottom:1px solid #f1f5f9;gap:10px;">
            <div><strong style="color:#0f172a;font-size:13.5px;">${r[0]}</strong> <span style="font-size:11px;background:#eef2ff;color:#3730a3;padding:2px 6px;border-radius:6px;font-weight:700;">${r[2]}</span></div>
            <div style="color:#0369a1;font-weight:700;font-size:13.5px;text-align:right;">${r[1]}</div>
          </div>
        `).join('') : '<p style="text-align:center;color:#64748b;">No matching terms found • பொருந்தும் சொற்கள் இல்லை.</p>';
      }

      document.getElementById('cgGlossSearch').addEventListener('input', renderGloss);
      document.getElementById('cgGlossSubj').addEventListener('change', renderGloss);

      glossBtn.addEventListener('click', () => {
        document.getElementById('cgGlossSubj').value = CH.subj === 'maths' ? 'Maths' : (CH.subj === 'chemistry' ? 'Chemistry' : 'Physics');
        glossBg.style.display = 'flex';
        if (glossCache) { renderGloss(); return; }
        fetch('../glossary_ta_en.json').then(r => r.json()).then(d => {
          glossCache = d;
          renderGloss();
        }).catch(() => {
          document.getElementById('cgGlossList').innerHTML = '<p style="color:#dc2626;">Could not load glossary • அகராதி ஏற்ற முடியவில்லை.</p>';
        });
      });
    }

    // Offline Bilingual UI enhancement on standard chapter buttons (non-destructive)
    const UI_MAP = [
      [/^Submit Quiz$/i, 'Submit Quiz (சமர்ப்பி)'],
      [/^Submit Test$/i, 'Submit Test (தேர்வை முடி)'],
      [/^Submit Exam$/i, 'Submit Exam (தேர்வை முடி)'],
      [/^Reset Quiz$/i, 'Reset Quiz (மீண்டும்)'],
      [/^Restart Quiz$/i, 'Restart Quiz (மீண்டும்)'],
      [/^Start Test$/i, 'Start Test (தேர்வு தொடங்கு)'],
      [/^Review Answers$/i, 'Review Answers (மீளாய்வு)'],
      [/^Show Review$/i, 'Show Review (மீளாய்வு)'],
      [/^Check Answers$/i, 'Check Answers (சரிபார்)']
    ];
    document.querySelectorAll('button').forEach(btn => {
      if (btn.closest('#cgNcertTopBar, #cgNcertModalBg, #cgGlossBg')) return;
      const t = (btn.textContent || '').trim();
      for (const [rePat, rep] of UI_MAP) {
        if (rePat.test(t)) {
          btn.textContent = rep;
          btn.classList.add('notranslate');
          break;
        }
      }
    });
  })();

})();


/* =========================================================================
   v4.95: AUTO-HIDE LEGACY OFFLINE NAME/SCHOOL/ROLL INPUTS & FILL FROM EMIS
   ========================================================================= */
(function cgHideOfflineRegFields() {
  function run() {
    var sess = null;
    try { sess = JSON.parse(localStorage.getItem("ceosvg_student_session_v1") || "null"); } catch (e) {}
    var st = (sess && sess.student) ? sess.student : {};
    var defName = st.name || (sess && sess.display_name) || "Student";
    var defSchool = st.school_name || "Sivagangai District";
    var defClass = st.class_group || "Class 12";
    var defRoll = st.emis_id || st.mobile || "EMIS";

    var fieldMap = {
      studentName: defName, student: defName, sname: defName, name: defName,
      schoolName: defSchool, school: defSchool, studentSchool: defSchool,
      className: defClass, classsec: defClass, classroom: defClass, studentClass: defClass,
      rollNo: defRoll, roll: defRoll
    };

    var hiddenContainers = new Set();
    Object.keys(fieldMap).forEach(function(id) {
      var el = document.getElementById(id);
      if (!el || el.tagName !== "INPUT") return;
      if (!el.value || !el.value.trim()) el.value = fieldMap[id];
      // Hide its label or direct field wrapper
      var lbl = el.closest("label");
      var target = lbl || el;
      target.style.display = "none";
      var parent = target.parentElement;
      if (parent && (parent.classList.contains("grid") || parent.classList.contains("row") || parent.classList.contains("inputs") || parent.classList.contains("form-grid") || parent.tagName === "DIV")) {
        hiddenContainers.add(parent);
      }
    });

    // If a wrapper div only contained these hidden inputs/labels, hide the wrapper cleanly
    hiddenContainers.forEach(function(box) {
      var visibleKids = Array.from(box.children).filter(function(ch) {
        return ch.style.display !== "none" && ch.tagName !== "SCRIPT";
      });
      if (visibleKids.length === 0) {
        box.style.display = "none";
      }
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
})();

/* === Auto-load CG Smart Study Highlighter across all 61 NCERT MCQ Modules === */
(function(){
  if (document.getElementById('cgHighlighterScript')) return;
  var s = document.createElement('script');
  s.id = 'cgHighlighterScript';
  s.src = '../cg-highlighter.js?v=5.04';
  s.defer = true;
  document.head.appendChild(s);
})();
