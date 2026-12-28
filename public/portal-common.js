/* cg.ceosvg.in — Shared Portal Common JavaScript (portal-common.js · v5.04) */

/* 1. Service Worker Registration */

if (!window.__ceosvgSwInit) { window.__ceosvgSwInit = true;
(function(){
  if (!("serviceWorker" in navigator)) return;
  if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return;
  window.addEventListener("load", function() {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(function(){});
  });
})();
}

/* 2. Universal Automatic Last-Updated Date Engine */

if (!window.__ceosvgDateInit) { window.__ceosvgDateInit = true;
/* ==========================================================================
   UNIVERSAL AUTOMATIC LAST-UPDATED DATE ENGINE (TAMIL & ENGLISH)
   Automatically updates #portalLastUpdatedDate & .footer-last-updated across all pages
   ========================================================================== */
(function() {
  var TAMIL_MONTHS = [
    "ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்",
    "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"
  ];
  var ENGLISH_MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  window.PORTAL_LAST_UPDATED = { day: 25, month: 12, year: 2026 };

  function getCurrentPortalDateParts() {
    return window.PORTAL_LAST_UPDATED;
  }

  window.updatePortalLastUpdatedDate = function(langOverride) {
    var pName = (window.location.pathname || "/").split("/").pop().toLowerCase();
    var isHome = (pName === "" || pName === "index.html") && (window.location.pathname || "/").indexOf("/ncert-mcqs") === -1;
    if (!isHome) {
      var nonHomeNodes = document.querySelectorAll(".footer-last-updated, #footerAutoUpdatedBadge");
      for (var k = 0; k < nonHomeNodes.length; k++) nonHomeNodes[k].style.display = "none";
      return;
    }
    var d = getCurrentPortalDateParts();
    var isEn = false;
    if (langOverride) {
      isEn = (langOverride === "en");
    } else {
      try {
        isEn = (localStorage.getItem("svgnext_lang") === "en") || (document.documentElement.lang === "en");
      } catch (e) {}
    }
    var formattedDate = isEn
      ? (d.day + " " + ENGLISH_MONTHS[d.month] + " " + d.year)
      : (d.day + " " + TAMIL_MONTHS[d.month] + " " + d.year);

    var dateNodes = document.querySelectorAll("#portalLastUpdatedDate, [data-auto-last-updated='date']");
    for (var i = 0; i < dateNodes.length; i++) {
      dateNodes[i].textContent = formattedDate;
      dateNodes[i].setAttribute("data-ta-date", d.day + " " + TAMIL_MONTHS[d.month] + " " + d.year);
      dateNodes[i].setAttribute("data-en-date", d.day + " " + ENGLISH_MONTHS[d.month] + " " + d.year);
    }

    var labelNodes = document.querySelectorAll(".auto-last-updated-label");
    for (var j = 0; j < labelNodes.length; j++) {
      labelNodes[j].textContent = isEn ? "Last Updated: " : "கடைசியாகப் புதுப்பிக்கப்பட்டது: ";
    }

    var badge = document.getElementById("footerAutoUpdatedBadge");
    if (badge && !badge.querySelector("#portalLastUpdatedDate")) {
      badge.innerHTML = '📅 <span class="auto-last-updated-label">' +
        (isEn ? 'Last Updated: ' : 'கடைசியாகப் புதுப்பிக்கப்பட்டது: ') +
        '</span><span id="portalLastUpdatedDate" data-auto-last-updated="date">' + formattedDate + '</span>';
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function() { window.updatePortalLastUpdatedDate(); });
  } else {
    window.updatePortalLastUpdatedDate();
  }

  document.addEventListener("click", function(e) {
    var btn = e.target && e.target.closest ? e.target.closest("#btnBilingualToggle, .lang-switch-btn") : null;
    if (btn) {
      setTimeout(function() { window.updatePortalLastUpdatedDate(); }, 60);
    }
  });
})();
}

/* 3. Universal Intl 9-Button Accessibility Toolbar */

(function() {
  if (window.__hasUniversalIntl9BtnToolbar) return;
  window.__hasUniversalIntl9BtnToolbar = true;

  var currentFontStep = 0;
  window.adjustPortalFontSize = window.adjustPortalFontSize || function(delta) {
    if (delta === 0) currentFontStep = 0;
    else currentFontStep = Math.max(-2, Math.min(3, currentFontStep + delta));
    var scale = 100 + (currentFontStep * 6);
    document.documentElement.style.fontSize = scale + "%";
    var btnNormal = document.getElementById("btnFontNormal");
    if (btnNormal) btnNormal.classList.toggle("active", currentFontStep === 0);
    try { localStorage.setItem("svgnext_font_step", String(currentFontStep)); } catch(e) {}
  };

  window.toggleHighContrastMode = window.toggleHighContrastMode || function() {
    var isHC = document.body.classList.toggle("high-contrast-mode");
    var btn = document.getElementById("btnHighContrast");
    if (btn) btn.classList.toggle("active", isHC);
    try { localStorage.setItem("svgnext_hc", isHC ? "1" : "0"); } catch(e) {}
  };

  window.toggleReadableSpacing = window.toggleReadableSpacing || function() {
    var isRS = document.body.classList.toggle("readable-spacing-mode");
    var btn = document.getElementById("btnReadableSpacing");
    if (btn) btn.classList.toggle("active", isRS);
    try { localStorage.setItem("svgnext_rs", isRS ? "1" : "0"); } catch(e) {}
  };

  var audioSpeaking = false;
  window.togglePortalAudioGuide = window.togglePortalAudioGuide || function() {
    var btn = document.getElementById("btnAudioGuide");
    if (!("speechSynthesis" in window)) {
      alert("உங்கள் உலாவியில் குரல் வழிகாட்டி வசதி (Web Speech Synthesis) இல்லை.");
      return;
    }
    if (audioSpeaking) {
      window.speechSynthesis.cancel();
      audioSpeaking = false;
      if (btn) {
        btn.classList.remove("active");
        btn.innerHTML = "🔊";
        btn.title = "பக்கத்தின் சுருக்கத்தைக் குரல் வழியாகக் கேட்க (Audio Screen Reader)";
      }
      return;
    }
    var titleText = document.title || "உயர்கல்வி மற்றும் வேலைவாய்ப்பு வழிகாட்டி";
    var h1El = document.querySelector("h1, .banner-main-title, .banner-title-tamil");
    var descEl = document.querySelector(".banner-desc, h2, p");
    var text = titleText + ". " + (h1El ? h1El.innerText : "") + ". " + (descEl ? descEl.innerText : "");
    var utter = new SpeechSynthesisUtterance(text.slice(0, 480));
    utter.lang = window.isEnglishMode ? "en-IN" : "ta-IN";
    utter.rate = 0.95;
    utter.onend = function() {
      audioSpeaking = false;
      if (btn) {
        btn.classList.remove("active");
        btn.innerHTML = "🔊";
        btn.title = "பக்கத்தின் சுருக்கத்தைக் குரல் வழியாகக் கேட்க (Audio Screen Reader)";
      }
    };
    audioSpeaking = true;
    if (btn) {
      btn.classList.add("active");
      btn.innerHTML = "⏹️";
      btn.title = "குரல் வழிகாட்டியை நிறுத்து (Stop Audio Guide)";
    }
    window.speechSynthesis.speak(utter);
  };

  var PORTAL_THEMES = [
    { cls: "", labelTa: "வண்ணம்: Neo-Aurora", labelEn: "Theme: Neo-Aurora" },
    { cls: "theme-emerald-luxe", labelTa: "வண்ணம்: Royal Emerald", labelEn: "Theme: Royal Emerald" },
    { cls: "theme-sunset-velvet", labelTa: "வண்ணம்: Sunset Velvet", labelEn: "Theme: Sunset Velvet" },
    { cls: "theme-cyber-dark", labelTa: "வண்ணம்: Cyber Dark", labelEn: "Theme: Cyber Dark" }
  ];
  var currentThemeIndex = 0;

  function applyThemeByIndex(idx) {
    currentThemeIndex = ((idx % PORTAL_THEMES.length) + PORTAL_THEMES.length) % PORTAL_THEMES.length;
    PORTAL_THEMES.forEach(function(t) {
      if (t.cls) document.body.classList.remove(t.cls);
    });
    var chosen = PORTAL_THEMES[currentThemeIndex];
    if (chosen.cls) document.body.classList.add(chosen.cls);
    var btn = document.getElementById("btnThemePalette");
    if (btn) {
      btn.innerHTML = "🎨";
      btn.title = window.isEnglishMode ? chosen.labelEn : chosen.labelTa;
    }
    try { localStorage.setItem("svgnext_theme_idx", String(currentThemeIndex)); } catch(e) {}
  }

  window.cyclePortalColorTheme = window.cyclePortalColorTheme || function() {
    applyThemeByIndex(currentThemeIndex + 1);
  };

  function ensureSubpageSearchModal() {
    var existing = document.getElementById("univSubpageSearchBackdrop");
    if (existing) return existing;
    var backdrop = document.createElement("div");
    backdrop.id = "univSubpageSearchBackdrop";
    backdrop.className = "univ-search-modal-backdrop";
    backdrop.innerHTML = [
      '<div class="univ-search-modal" role="dialog" aria-label="குரல் வழித் தேடல்">',
      '  <div class="univ-search-modal-header">',
      '    <div class="univ-search-modal-title">🎤 Voice & Instant Page Search • குரல் வழித் தேடல்</div>',
      '    <button type="button" class="univ-search-close-btn" id="univSearchCloseBtn">✕ Close / மூடுக</button>',
      '  </div>',
      '  <div class="univ-search-input-wrap">',
      '    <input type="text" id="univSearchInput" class="univ-search-input" placeholder="Type or speak to search this page / இப்பக்கத்தில் தேடவும்..." />',
      '  </div>',
      '  <div id="univSearchResults" class="univ-search-results">Search headings, tables & details on this page • இப்பக்கத்தில் உள்ள விவரங்களைத் தேடலாம்...</div>',
      '</div>'
    ].join("");
    document.body.appendChild(backdrop);

    document.getElementById("univSearchCloseBtn").onclick = function() {
      backdrop.classList.remove("open");
    };
    backdrop.addEventListener("click", function(e) {
      if (e.target === backdrop) backdrop.classList.remove("open");
    });

    var input = document.getElementById("univSearchInput");
    input.addEventListener("input", function() {
      runSubpageSearch(input.value);
    });
    return backdrop;
  }

  function runSubpageSearch(q) {
    var resBox = document.getElementById("univSearchResults");
    if (!resBox) return;
    var query = (q || "").trim().toLowerCase();
    if (!query) {
      resBox.innerHTML = "Search headings, tables & details on this page • இப்பக்கத்தில் உள்ள விவரங்களைத் தேடலாம்.";
      return;
    }
    var nodes = document.querySelectorAll("h1, h2, h3, h4, p, li, td, th, .resource-card, .card, .res-card");
    var hits = [];
    var seen = {};
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.closest("#intlAccessibilityToolbar") || el.closest("#univSubpageSearchBackdrop")) continue;
      var txt = (el.innerText || "").trim().replace(/\s+/g, " ");
      if (txt.length > 8 && txt.toLowerCase().indexOf(query) !== -1 && !seen[txt.slice(0, 80)]) {
        seen[txt.slice(0, 80)] = true;
        hits.push({ el: el, text: txt.slice(0, 160) });
        if (hits.length >= 12) break;
      }
    }
    if (!hits.length) {
      resBox.innerHTML = '<div>இப்பக்கத்தில் முடிவுகள் இல்லை. <a href="index.html" style="color:#4f46e5;font-weight:700;">🏠 முதன்மை வழிகாட்டிப் பக்கத்தில் தேட இங்கே சொடுக்கவும் →</a></div>';
      return;
    }
    resBox.innerHTML = "";
    hits.forEach(function(h) {
      var div = document.createElement("div");
      div.className = "univ-search-hit";
      div.textContent = h.text;
      div.onclick = function() {
        document.getElementById("univSubpageSearchBackdrop").classList.remove("open");
        h.el.scrollIntoView({ behavior: "smooth", block: "center" });
        var origBg = h.el.style.backgroundColor;
        h.el.style.transition = "background-color 0.4s ease";
        h.el.style.backgroundColor = "#fef08a";
        setTimeout(function() { h.el.style.backgroundColor = origBg; }, 2200);
      };
      resBox.appendChild(div);
    });
  }

  window.openVoiceSearchDirectly = window.openVoiceSearchDirectly || function() {
    var pageSearchInput = document.getElementById("searchInput") || document.getElementById("portalUniversalSearchInput");
    var modal = ensureSubpageSearchModal();
    modal.classList.add("open");
    var univInput = document.getElementById("univSearchInput");
    if (univInput) univInput.focus();

    var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    var vBtn = document.getElementById("btnVoiceQuickSearch");
    if (!SpeechRec) return;
    try {
      var rec = new SpeechRec();
      rec.lang = window.isEnglishMode ? "en-IN" : "ta-IN";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      if (vBtn) vBtn.innerHTML = "🔴";
      rec.onresult = function(event) {
        var transcript = event.results[0][0].transcript || "";
        if (univInput) {
          univInput.value = transcript;
          runSubpageSearch(transcript);
        }
        if (pageSearchInput) {
          pageSearchInput.value = transcript;
          pageSearchInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
      };
      rec.onend = function() {
        if (vBtn) vBtn.innerHTML = "🎤";
      };
      rec.onerror = function() {
        if (vBtn) vBtn.innerHTML = "🎤";
      };
      rec.start();
    } catch(e) {}
  };

  window.isEnglishMode = false;
  var COMMON_TA_EN_PAIRS = [
    ["முகப்பு", "Home"],
    ["வழிகாட்டி முகப்பு", "Guidance Home"],
    ["தள வரைபடம்", "Sitemap"],
    ["முழு தள வரைபடம் (Sitemap)", "Complete Sitemap"],
    ["கல்வி வளங்கள்", "Educational Resources"],
    ["உயர்கல்வி வழிகாட்டி", "Higher Education Guide"],
    ["வேலைவாய்ப்பு", "Career & Employment"],
    ["கல்வி உதவித்தொகை", "Scholarships"],
    ["கல்விக் கடன்", "Education Loan"],
    ["நுழைவுத் தேர்வுகள்", "Entrance Exams"],
    ["கல்லூரிகள்", "Colleges"]
  ];

  window.toggleBilingualMode = window.toggleBilingualMode || function() {
    window.isEnglishMode = !window.isEnglishMode;
    var isEn = window.isEnglishMode;
    var btnLang = document.getElementById("btnBilingualToggle");
    if (btnLang) {
      btnLang.classList.toggle("active", isEn);
      btnLang.innerHTML = "🌐";
      btnLang.title = isEn ? "Language: English ⇄ தமிழ்" : "இருமொழி மாற்றி: தமிழ் ⇄ English";
    }
    var btnHC = document.getElementById("btnHighContrast");
    if (btnHC) btnHC.innerHTML = "🌓";
    var btnRS = document.getElementById("btnReadableSpacing");
    if (btnRS) btnRS.innerHTML = "📖";
    var btnAG = document.getElementById("btnAudioGuide");
    if (btnAG && !audioSpeaking) btnAG.innerHTML = "🔊";
    var btnVQ = document.getElementById("btnVoiceQuickSearch");
    if (btnVQ) btnVQ.innerHTML = "🎤";
    var btnTP = document.getElementById("btnThemePalette");
    if (btnTP) {
      var chosen = PORTAL_THEMES[currentThemeIndex];
      btnTP.innerHTML = "🎨";
      btnTP.title = isEn ? chosen.labelEn : chosen.labelTa;
    }

    var els = document.querySelectorAll("a, button, span.btn-text, .nav-btn");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.closest("#intlAccessibilityToolbar")) continue;
      if (el.children.length === 0) {
        var txt = (el.textContent || "").trim();
        COMMON_TA_EN_PAIRS.forEach(function(pair) {
          if (isEn && txt === pair[0]) {
            el.setAttribute("data-orig-ta", txt);
            el.textContent = pair[1];
          } else if (!isEn && el.getAttribute("data-orig-ta")) {
            el.textContent = el.getAttribute("data-orig-ta");
          }
        });
      }
    }
    try { localStorage.setItem("svgnext_lang_en", isEn ? "1" : "0"); } catch(e) {}
  };

  function restorePrefs() {
    try {
      var fs = parseInt(localStorage.getItem("svgnext_font_step") || "0", 10);
      if (fs) window.adjustPortalFontSize(fs);
      if (localStorage.getItem("svgnext_hc") === "1") window.toggleHighContrastMode();
      if (localStorage.getItem("svgnext_rs") === "1") window.toggleReadableSpacing();
      var ti = parseInt(localStorage.getItem("svgnext_theme_idx") || "0", 10);
      if (ti > 0) applyThemeByIndex(ti);
    } catch(e) {}
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", restorePrefs);
  } else {
    restorePrefs();
  }
})();

/* 4. Sidebar Navigation Toggle */

if (typeof window.toggleSidebarMenu !== 'function') {
window.toggleSidebarMenu = function toggleSidebarMenu() {
  var sidebar = document.getElementById('desktopLeftSidebar');
  var backdrop = document.getElementById('sidebarBackdrop');
  if (sidebar) sidebar.classList.toggle('sidebar-open');
  if (backdrop) backdrop.classList.toggle('active');
}

function toggleAccordion(id) {
  var header = document.getElementById('acc-hdr-' + id);
  var content = document.getElementById('acc-cnt-' + id);
  if (header && content) {
    var isOpen = content.classList.contains('open');
    if (isOpen) {
      content.classList.remove('open');
      header.classList.remove('open');
    } else {
      content.classList.add('open');
      header.classList.add('open');
    }
  }
}

function toggleSubAccordion(id) {
  var header = document.getElementById('sub-hdr-' + id);
  var content = document.getElementById('sub-cnt-' + id);
  if (header && content) {
    var isOpen = content.classList.contains('open');
    if (isOpen) {
      content.classList.remove('open');
      header.classList.remove('open');
    } else {
      content.classList.add('open');
      header.classList.add('open');
    }
  }
}

document.addEventListener('DOMContentLoaded', function() {
  var rawPath = window.location.pathname;
  var currentPage = rawPath.substring(rawPath.lastIndexOf('/') + 1) || 'index.html';
  
  // Highlight active main button
  var mainBtns = document.querySelectorAll('.desktop-left-sidebar .sidebar-main-btn');
  mainBtns.forEach(function(btn) {
    var href = btn.getAttribute('href');
    if (href && href.split('#')[0] === currentPage) {
      btn.classList.add('active-page');
    }
  });

  // Highlight active sub-link and auto-expand parent accordion & nested sub-accordion
  var subLinks = document.querySelectorAll('.desktop-left-sidebar .sidebar-link');
  subLinks.forEach(function(l) {
    var href = l.getAttribute('href');
    if (href) {
      var baseHref = href.split('#')[0];
      if (baseHref === currentPage) {
        l.classList.add('active-page');
        
        // Open nested sub-accordion if inside one
        var parentNested = l.closest('.sidebar-nested-content');
        if (parentNested) {
          parentNested.classList.add('open');
          var subId = parentNested.id.replace('sub-cnt-', '');
          var subHdr = document.getElementById('sub-hdr-' + subId);
          if (subHdr) subHdr.classList.add('open');
        }

        // Open main accordion if inside one
        var parentContent = l.closest('.sidebar-accordion-content');
        if (parentContent) {
          parentContent.classList.add('open');
          var accId = parentContent.id.replace('acc-cnt-', '');
          var header = document.getElementById('acc-hdr-' + accId);
          if (header) header.classList.add('open');
        }
      }
    }
    l.addEventListener('click', function() {
      if (window.innerWidth <= 1024) toggleSidebarMenu();
    });
  });
});
}

/* 5. Creator Typewriter Animation & Back-To-Top */

if (!window.__ceosvgCreatorInit) { window.__ceosvgCreatorInit = true;
// Standardized Creator Typewriter Animation (Guaranteed Execution & Colors)
(function() {
  let hasTyped = false;
  const creatorSegments = [
    { text: "இணையதள வடிவமைப்பு: ", tag: "span", class: "creator-label" },
    { text: "கூ. பூவலிங்கம்", tag: "span", class: "creator-name-ta" },
    { text: ", பள்ளித் துணை ஆய்வாளர்  |  ", tag: "span", class: "creator-role" },
    { text: "K. Poovalingam", tag: "span", class: "creator-name-en" },
    { text: ", Deputy Inspector of Schools", tag: "span", class: "creator-role" }
  ];

  function runCreatorTypewriter() {
    if (hasTyped || window.__ceosvgCreatorTypedDone) return;
    window.__ceosvgCreatorTypedDone = true;
    const container = document.getElementById('creatorTypewriterTarget');
    const cursor = document.getElementById('creatorCursor');
    const phonePill = document.getElementById('footerPhonePill');
    if (!container) return;

    hasTyped = true;
    container.innerHTML = '';
    if (cursor) cursor.style.display = 'inline-block';
    if (phonePill) phonePill.style.display = 'none';

    let segIdx = 0;
    let charIdx = 0;
    let currentElem = null;

    function step() {
      if (segIdx >= creatorSegments.length) {
        if (cursor) {
          cursor.style.animation = 'none';
          cursor.style.opacity = '0';
          setTimeout(() => { if (cursor) cursor.remove(); }, 300);
        }
        if (phonePill) {
          phonePill.style.display = 'inline-flex';
          phonePill.style.opacity = '1';
        }
        return;
      }

      const seg = creatorSegments[segIdx];
      if (charIdx === 0) {
        currentElem = document.createElement(seg.tag);
        currentElem.className = seg.class;
        container.appendChild(currentElem);
      }

      currentElem.textContent += seg.text.charAt(charIdx);
      charIdx++;

      if (charIdx >= seg.text.length) {
        segIdx++;
        charIdx = 0;
      }

      setTimeout(step, 25);
    }

    step();
  }

  function initCreatorObserver() {
    const cardElem = document.querySelector('.creator-card');
    if (!cardElem) {
      setTimeout(runCreatorTypewriter, 500);
      return;
    }

    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            runCreatorTypewriter();
            observer.disconnect();
          }
        });
      }, { threshold: 0.1 });
      observer.observe(cardElem);
      // Fallback timer: guarantees execution even if scroll event is missed
      setTimeout(runCreatorTypewriter, 3500);
    } else {
      setTimeout(runCreatorTypewriter, 500);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCreatorObserver);
  } else {
    initCreatorObserver();
  }
})();


  // Floating Back to Top Button Controller
  (function() {
    function setupBackToTop() {
      const btt = document.getElementById('floatingBackToTop');
      if (!btt) return;
      function checkScroll() {
        const scrollPos = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
        if (scrollPos > 120) {
          btt.classList.add('visible');
        } else {
          btt.classList.remove('visible');
        }
      }
      window.addEventListener('scroll', checkScroll, { passive: true });
      checkScroll();
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', setupBackToTop);
    } else {
      setupBackToTop();
    }
  })();
}

/* 6. Floating Back-To-Top Button */

(function() {
  function initFloatingBtt() {
    var btt = document.getElementById('floatingBackToTop');
    if (!btt) return;
    function checkScroll() {
      var sy = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
      if (sy > 100) {
        btt.classList.add('visible');
      } else {
        btt.classList.remove('visible');
      }
    }
    window.addEventListener('scroll', checkScroll, { passive: true });
    btt.addEventListener('click', function(e) {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    checkScroll();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFloatingBtt);
  } else {
    initFloatingBtt();
  }
})();

/* 7. Hybrid Bookmark (localStorage) + Optional Cloudflare D1 Cloud Sync (v5.04) */
(function() {
  if (window.__ceosvgBookmarkInit) return;
  window.__ceosvgBookmarkInit = true;

  var rawPath = (window.location.pathname || "").split("/").pop() || "index.html";
  if (rawPath === "portal_feedback.html" || rawPath === "student_queries.html") return;

  var LS_BM_KEY = "ceosvg_saved_bookmarks_v1";
  var LS_AUTH_KEY = "ceosvg_student_session_v1";

  function inferCategory(file) {
    if (file.indexOf("01_") === 0) return "நுழைவுத்தேர்வுகள்";
    if (file.indexOf("02_") === 0) return "நேரடிச் சேர்க்கை";
    if (file.indexOf("03_") === 0) return "கல்லூரிகள் அடைவு";
    if (file.indexOf("04_") === 0) return "அரசுத் தேர்வுகள்";
    if (file.indexOf("05_") === 0) return "திறன் & வேலைவாய்ப்பு";
    if (file.indexOf("06_") === 0) return "உதவி மையம்";
    if (file.indexOf("07_") === 0) return "கல்வி வளங்கள்";
    if (file.indexOf("neet") !== -1 || file.indexOf("choice_filling") !== -1) return "சாய்ஸ் ஃபில்லிங்";
    return "உயர்கல்வி வழிகாட்டி";
  }

  function getCurrentPageMeta() {
    var title = (document.title || rawPath).split("|")[0].trim();
    return {
      page_url: rawPath,
      course_title: title || rawPath,
      category: inferCategory(rawPath),
      saved_at: new Date().toISOString()
    };
  }

  function loadBookmarks() {
    try {
      var arr = JSON.parse(localStorage.getItem(LS_BM_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function saveBookmarks(arr) {
    try { localStorage.setItem(LS_BM_KEY, JSON.stringify(arr)); } catch (e) {}
  }

  function loadSession() {
    try {
      var obj = JSON.parse(localStorage.getItem(LS_AUTH_KEY) || "null");
      return (obj && obj.token && (obj.student || obj.user)) ? obj : null;
    } catch (e) { return null; }
  }

  function saveSession(obj) {
    try {
      if (!obj) localStorage.removeItem(LS_AUTH_KEY);
      else localStorage.setItem(LS_AUTH_KEY, JSON.stringify(obj));
    } catch (e) {}
  }

  window.__cgShowToast = showToast;
  function showToast(msg) {
    var el = document.getElementById("cgBmToast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(window.__cgBmToastTimer);
    window.__cgBmToastTimer = setTimeout(function() { el.classList.remove("show"); }, 2600);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function mergeBookmarks(localList, remoteList) {
    var map = {};
    (remoteList || []).forEach(function(it) { if (it && it.page_url) map[it.page_url] = it; });
    (localList || []).forEach(function(it) { if (it && it.page_url && !map[it.page_url]) map[it.page_url] = it; });
    return Object.keys(map).map(function(k) { return map[k]; });
  }

  function cloudSyncAdd(item) {
    var sess = loadSession();
    if (!sess) return;
    fetch("/api/bookmarks", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + sess.token },
      body: JSON.stringify(item)
    }).catch(function() {});
  }

  function cloudSyncDelete(pageUrl) {
    var sess = loadSession();
    if (!sess) return;
    fetch("/api/bookmarks?page_url=" + encodeURIComponent(pageUrl), {
      method: "DELETE",
      headers: { "Authorization": "Bearer " + sess.token }
    }).catch(function() {});
  }

  function initBookmarkUI() {
    if (document.getElementById("cgBmFab")) return;

    var fab = document.createElement("div");
    fab.id = "cgBmFab";
    fab.className = "cg-bm-fab no-print";
    fab.innerHTML =
      '<button type="button" class="cg-bm-btn" id="cgBmToggleBtn" title="Save this page • இந்தப் பக்கத்தைச் சேமிக்க"><span>⭐</span><span id="cgBmToggleTxt">சேமி</span></button>' +
      '<span class="cg-bm-divider"></span>' +
      '<button type="button" class="cg-bm-btn" id="cgBmOpenBtn" title="Saved Courses • சேமித்த படிப்புகள்"><span>📌</span><span class="cg-bm-count" id="cgBmCountBadge">0</span></button>';
    document.body.appendChild(fab);

    var toast = document.createElement("div");
    toast.id = "cgBmToast";
    toast.className = "cg-bm-toast no-print";
    document.body.appendChild(toast);

    var overlay = document.createElement("div");
    overlay.id = "cgBmOverlay";
    overlay.className = "cg-bm-overlay no-print";
    overlay.innerHTML =
      '<div class="cg-bm-modal" role="dialog" aria-label="Portal Login">' +
        '<div class="cg-bm-hdr">' +
          '<h3>🔐 Portal Login</h3>' +
          '<button type="button" class="cg-bm-close" id="cgBmCloseBtn" aria-label="Close">✕</button>' +
        '</div>' +
        '<div class="cg-bm-body">' +
          '<div class="cg-bm-cloud" id="cgBmCloudBox" style="margin-top:0 !important;"></div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    var authMode = "login";

    function updateFabState() {
      var list = loadBookmarks();
      var saved = list.some(function(it) { return it.page_url === rawPath; });
      var tBtn = document.getElementById("cgBmToggleBtn");
      var tTxt = document.getElementById("cgBmToggleTxt");
      var cnt = document.getElementById("cgBmCountBadge");
      if (tBtn) tBtn.classList.toggle("is-saved", saved);
      if (tTxt) tTxt.textContent = saved ? "Saved • சேமிக்கப்பட்டது" : "Save • சேமி";
      if (cnt) cnt.textContent = String(list.length);
      updateHeaderPill(list.length);
    }

    function updateHeaderPill(count) {
      var hp = document.getElementById("cgHdrAuthPill");
      if (!hp) return;
      var sess = loadSession();
      var activeUser = sess && (sess.student || sess.user);
      if (sess && activeUser) {
        hp.classList.add("is-logged-in");
        var icon = sess.role === "teacher" ? "👩‍🏫 " : (sess.role === "public" ? "👥 " : "👤 ");
        var shortName = String(activeUser.name || "Account").slice(0, 18);
        hp.innerHTML = '<span class="cg-hdr-auth-dot"></span><span>' + icon + escapeHtml(shortName) + '</span>';
        hp.title = "My Account";
      } else {
        hp.classList.remove("is-logged-in");
        hp.innerHTML = '<span>👤</span><span>Login / Register</span>';
        hp.title = "Portal Login / Register";
      }
    }

    function injectHeaderPill() {
      if (document.getElementById("cgHdrAuthPill")) return;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.id = "cgHdrAuthPill";
      btn.className = "cg-hdr-auth-pill no-print";
      btn.onclick = function() {
        renderList();
        renderCloudBox();
        overlay.classList.add("open");
        var cb = document.getElementById("cgBmCloudBox");
        if (cb && cb.scrollIntoView) setTimeout(function() { cb.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, 60);
      };
      var hdr = document.querySelector("header.portal-top-frame");
      if (hdr) {
        if (hdr.querySelector(".top-frame-side-btn")) btn.classList.add("has-home-btn");
        hdr.appendChild(btn);
      } else {
        var tb = document.getElementById("intlAccessibilityToolbar");
        if (tb && tb.parentNode) {
          var bar = document.createElement("div");
          bar.className = "cg-hdr-auth-fallback-bar no-print";
          bar.appendChild(btn);
          tb.parentNode.insertBefore(bar, tb.nextSibling);
        }
      }
    }
    injectHeaderPill();
    (function injectStandaloneRefreshBtn() {
      try {
        var isStandaloneOnly = (
          (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
          (window.navigator && window.navigator.standalone === true)
        );
        if (!isStandaloneOnly || document.getElementById("cgPwaRefreshBtn")) return;
        var rb = document.createElement("button");
        rb.type = "button";
        rb.id = "cgPwaRefreshBtn";
        rb.className = "cg-pwa-refresh-btn no-print";
        rb.title = "Refresh Page";
        rb.setAttribute("aria-label", "Refresh Page");
        rb.innerHTML = "↻ Refresh";
        rb.onclick = function() { window.location.reload(); };
        var pill = document.getElementById("cgHdrAuthPill");
        if (pill && pill.parentNode) {
          pill.parentNode.insertBefore(rb, pill.nextSibling);
        }
      } catch (e) {}
    })();

    var activeLoginRole = "student"; // 'student' | 'school' | 'public' | 'ceo' | 'admin'

    var TN_DISTRICTS = [
      "Sivagangai", "Ariyalur", "Chengalpattu", "Chennai", "Coimbatore", "Cuddalore",
      "Dharmapuri", "Dindigul", "Erode", "Kallakurichi", "Kancheepuram", "Kanniyakumari",
      "Karur", "Krishnagiri", "Madurai", "Mayiladuthurai", "Nagapattinam", "Namakkal",
      "Nilgiris", "Perambalur", "Pudukkottai", "Ramanathapuram", "Ranipet", "Salem",
      "Tenkasi", "Thanjavur", "Theni", "Thoothukudi", "Tiruchirappalli", "Tirunelveli",
      "Tirupathur", "Tiruppur", "Tiruvallur", "Tiruvannamalai", "Tiruvarur", "Vellore",
      "Viluppuram", "Virudhunagar", "Other State / UT"
    ];

    function buildDistrictOptionsHtml() {
      return TN_DISTRICTS.map(function(d) {
        return '<option value="' + escapeHtml(d) + '"' + (d === "Sivagangai" ? ' selected' : '') + '>' + escapeHtml(d) + (d === "Sivagangai" ? ' (Default)' : '') + '</option>';
      }).join('');
    }

    function wireDistrictSchoolPicker(prefix) {
      var distSel = document.getElementById(prefix + "District");
      var svgWrap = document.getElementById(prefix + "SvgWrap");
      var searchInp = document.getElementById(prefix + "SchoolSearch");
      var schoolSel = document.getElementById(prefix + "School");
      var otherInp = document.getElementById(prefix + "SchoolOther");
      if (!distSel || !svgWrap || !schoolSel || !otherInp) return;

      function syncDistrictMode() {
        var dist = distSel.value || "Sivagangai";
        if (dist === "Sivagangai") {
          svgWrap.style.display = "block";
          otherInp.placeholder = "Enter School Name";
          otherInp.style.display = (schoolSel.value === "__OTHER__") ? "block" : "none";
          otherInp.required = (schoolSel.value === "__OTHER__");
        } else {
          svgWrap.style.display = "none";
          otherInp.placeholder = "Enter School Name (" + dist + " District)";
          otherInp.style.display = "block";
          otherInp.required = true;
        }
      }

      function populate(list) {
        window.__cgSchoolsCache = list || [];
        function filterSchools() {
          var q = ((searchInp && searchInp.value) || "").trim().toLowerCase();
          var filtered = list.filter(function(s) {
            if (!q) return true;
            return (s.school_name_en || "").toLowerCase().indexOf(q) !== -1 ||
                   (s.school_name_ta || "").toLowerCase().indexOf(q) !== -1 ||
                   (s.udise || "").indexOf(q) !== -1;
          });
          schoolSel.innerHTML = '<option value="">Select School (' + filtered.length + ')</option>' +
            filtered.slice(0, 150).map(function(s) {
              var lbl = (s.school_name_en || "") + (s.block_name ? " (" + s.block_name + ")" : "");
              return '<option value="' + escapeHtml(s.udise) + '" data-name="' + escapeHtml(s.school_name_en || "") + '" data-block="' + escapeHtml(s.block_name || "") + '">' + escapeHtml(lbl) + '</option>';
            }).join('') +
            '<option value="__OTHER__">Not Listed - Other School</option>';
          syncDistrictMode();
        }

        if (searchInp) searchInp.oninput = filterSchools;
        schoolSel.onchange = syncDistrictMode;
        distSel.onchange = syncDistrictMode;
        filterSchools();
      }

      distSel.onchange = syncDistrictMode;
      syncDistrictMode();

      if (window.__cgSchoolsCache && window.__cgSchoolsCache.length) {
        populate(window.__cgSchoolsCache);
      } else {
        fetch("/api/schools").then(function(r) { return r.json(); }).then(function(d) {
          if (d && d.ok && Array.isArray(d.schools) && d.schools.length) populate(d.schools);
          else return fetch("/sivagangai_schools.json").then(function(r2) { return r2.json(); }).then(populate);
        }).catch(function() {
          fetch("/sivagangai_schools.json").then(function(r2) { return r2.json(); }).then(populate).catch(function() {});
        });
      }
    }

    function renderCloudBox() {
      var box = document.getElementById("cgBmCloudBox");
      if (!box) return;
      var sess = loadSession();
      if (sess) {
        var isTea = sess.role === "teacher";
        var isPub = sess.role === "public";
        var uObj = (isTea || isPub) ? (sess.user || {}) : (sess.student || {});
        var idLbl = isTea
          ? ("Mobile: " + escapeHtml(uObj.mobile || ""))
          : (isPub ? ("Mobile: " + escapeHtml(uObj.mobile || "")) : ("EMIS: " + escapeHtml(uObj.emis_id || uObj.mobile || "")));
        var badgeTxt = isTea ? "Teacher Account" : (isPub ? "Public Account" : "Student Account");
        var badgeIcon = isTea ? "👩‍🏫 " : (isPub ? "👥 " : "🎓 ");
        box.innerHTML =
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
            '<div>' +
              '<div style="font-size:0.86rem;font-weight:800;color:#065f46;">' + badgeIcon + badgeTxt + '</div>' +
              '<div style="font-size:0.80rem;color:#334155;margin-top:3px;"><strong>' + escapeHtml(uObj.name || "") + '</strong> • ' + idLbl + (uObj.class_group ? (' • ' + escapeHtml(uObj.class_group)) : '') + (isTea && uObj.subject ? (' • ' + escapeHtml(uObj.subject)) : '') + (isPub && uObj.location ? (' • ' + escapeHtml(uObj.location)) : '') + '</div>' +
              (uObj.school_name ? ('<div style="font-size:0.75rem;color:#1e40af;margin-top:2px;font-weight:700;">🏫 ' + escapeHtml(uObj.school_name) + (uObj.district ? (' (' + escapeHtml(uObj.district) + ')') : (uObj.block_name ? (' (' + escapeHtml(uObj.block_name) + ')') : '')) + '</div>') : '') +
            '</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              ((sess.role === "student" || sess.student) ? '<a href="./student-dashboard.html" style="background:#1e3a8a;color:#fff;text-decoration:none;border-radius:8px;padding:7px 12px;font-size:0.78rem;font-weight:800;display:inline-flex;align-items:center;">👨‍🎓 மாணவர் முகப்பு</a>' : '') +
              (isTea ? '<a href="./teacher-dashboard.html" style="background:#0f766e;color:#fff;text-decoration:none;border-radius:8px;padding:7px 12px;font-size:0.78rem;font-weight:800;display:inline-flex;align-items:center;">👩‍🏫 ஆசிரியர் முகப்பு</a>' : '') +
              '<button type="button" id="cgBmLogoutBtn" style="background:#e2e8f0;color:#0f172a;border:none;border-radius:8px;padding:7px 14px;font-size:0.78rem;font-weight:800;cursor:pointer;">Logout</button>' +
            '</div>' +
          '</div>';
        document.getElementById("cgBmLogoutBtn").onclick = function() {
          saveSession(null);
          renderCloudBox();
          updateFabState();
          showToast("Logged out successfully");
        };
        return;
      }

      var ROLE_META = {
        student: { icon: "🎓", label: "Student", title: "🎓 Student Access", color: "#4f46e5" },
        teacher: { icon: "👩‍🏫", label: "Teacher", title: "👩‍🏫 Teacher Access", color: "#059669" },
        school:  { icon: "🏫", label: "School",  title: "🏫 School Login",  color: "#0f766e" },
        public:  { icon: "👥", label: "Public",  title: "👥 Public Access", color: "#0284c7" },
        ceo:     { icon: "🏛️", label: "CEO",     title: "🏛️ CEO Login",     color: "#1e3a8a" },
        admin:   { icon: "⚙️", label: "Admin",   title: "⚙️ Admin Login",   color: "#7c3aed" }
      };

      function roleBtn(role) {
        var m = ROLE_META[role];
        var active = activeLoginRole === role;
        return '<button type="button" class="cg-role-pill" data-role="' + role + '" style="border:1.5px solid ' +
          (active ? (m.color + ';background:' + m.color + ';color:#fff;box-shadow:0 3px 10px rgba(15,23,42,0.16);') : '#cbd5e1;background:#fff;color:#1e293b;') + '">' +
          '<span>' + m.icon + '</span><span>' + m.label + '</span>' +
        '</button>';
      }

      var rolePills =
        '<div class="cg-login-sidebar">' +
          '<div class="cg-login-sidebar-lbl">Login Role</div>' +
          roleBtn("student") +
          roleBtn("teacher") +
          roleBtn("school") +
          roleBtn("public") +
          roleBtn("ceo") +
          roleBtn("admin") +
        '</div>';

      function buildForgotFormHtml(role) {
        var idPlaceholder = role === "student" ? "10-Digit EMIS ID" : "10-Digit Mobile Number";
        var btnColor = (ROLE_META[role] && ROLE_META[role].color) || "#2563eb";
        return '<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
            '<strong style="font-size:0.82rem;color:#1e3a8a;">📧 Reset PIN via Email OTP</strong>' +
            '<button type="button" id="cgOtpBackBtn" style="background:none;border:none;color:#2563eb;font-size:0.75rem;font-weight:800;cursor:pointer;padding:0;">← Back to Login</button>' +
          '</div>' +
          '<form id="cgOtpSendForm">' +
            '<input class="cg-bm-input" id="cgOtpId" type="tel" inputmode="numeric" placeholder="' + idPlaceholder + '" required maxlength="10"/>' +
            '<input class="cg-bm-input" id="cgOtpEmail" type="email" placeholder="Registered Email Address" required maxlength="120"/>' +
            '<button type="submit" class="cg-bm-submit" id="cgOtpSendBtn" style="background:' + btnColor + ';">Send 6-Digit OTP</button>' +
          '</form>' +
          '<form id="cgOtpVerifyForm" style="display:none;margin-top:10px;padding-top:10px;border-top:1px dashed #cbd5e1;">' +
            '<input class="cg-bm-input" id="cgOtpCode" type="tel" inputmode="numeric" autocomplete="off" placeholder="Enter 6-Digit Email OTP" required maxlength="6"/>' +
            '<input class="cg-bm-input" id="cgOtpNewPin" type="password" inputmode="numeric" autocomplete="off" placeholder="New 4-Digit PIN" required maxlength="4"/>' +
            '<button type="submit" class="cg-bm-submit" id="cgOtpVerifyBtn" style="background:#059669;">Verify OTP &amp; Reset PIN</button>' +
          '</form>' +
          '<div class="cg-bm-msg" id="cgBmAuthMsg"></div>' +
        '</div>';
      }

      var formHtml = "";
      if ((activeLoginRole === "student" || activeLoginRole === "teacher" || activeLoginRole === "public") && authMode === "forgot") {
        formHtml = buildForgotFormHtml(activeLoginRole);
      } else if (activeLoginRole === "student") {
        formHtml =
          '<div class="cg-bm-tabs">' +
            '<button type="button" class="cg-bm-tab ' + (authMode === "login" ? "active" : "") + '" id="cgBmTabLogin">Login</button>' +
            '<button type="button" class="cg-bm-tab ' + (authMode === "register" ? "active" : "") + '" id="cgBmTabReg">New Register</button>' +
          '</div>' +
          '<form id="cgBmAuthForm">' +
            (authMode === "register" ? '<input class="cg-bm-input" id="cgBmName" type="text" placeholder="Student Full Name" required maxlength="80"/>' : '') +
            '<input class="cg-bm-input" id="cgBmMobile" type="tel" inputmode="numeric" placeholder="10-Digit EMIS ID" required maxlength="10"/>' +
            (authMode === "register" ? (
              '<input class="cg-bm-input" id="cgBmEmail" type="email" placeholder="Email Address (for PIN Reset OTP)" required maxlength="120"/>' +
              '<select class="cg-bm-input" id="cgBmDistrict" style="background:#fff;font-weight:700;">' + buildDistrictOptionsHtml() + '</select>' +
              '<div id="cgBmSvgWrap">' +
                '<input class="cg-bm-input" id="cgBmSchoolSearch" type="search" placeholder="Search School Name or UDISE..." autocomplete="off"/>' +
                '<select class="cg-bm-input" id="cgBmSchool" style="background:#fff;"><option value="">Select School</option></select>' +
              '</div>' +
              '<input class="cg-bm-input" id="cgBmSchoolOther" type="text" placeholder="Enter School Name" maxlength="140" style="display:none;"/>' +
              '<input class="cg-bm-input" id="cgBmGroup" type="text" placeholder="Class &amp; Group (e.g. 12 Bio-Maths / 10th)" maxlength="60"/>'
            ) : '') +
            (authMode === "login"
              ? '<input class="cg-bm-input" id="cgBmPin" type="password" autocomplete="off" placeholder="கடவுச்சொல்: EMIS கடைசி 4 இலக்கம்@பிறந்த வருடம் (எ.கா: 7890@2011) / PIN" required maxlength="16"/>'
              : '<input class="cg-bm-input" id="cgBmPin" type="password" inputmode="numeric" autocomplete="off" placeholder="4-Digit PIN" required maxlength="4"/>') +
            '<button type="submit" class="cg-bm-submit" id="cgBmAuthSubmit">' + (authMode === "register" ? "Register Student" : "Student Login") + '</button>' +
            (authMode === "login" ? '<div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;"><button type="button" id="cgForgotPinLink" style="background:none;border:none;color:#2563eb;font-size:0.76rem;font-weight:800;cursor:pointer;padding:0;text-decoration:underline;">Forgot PIN? Reset via Email OTP</button></div>' : '') +
            '<div class="cg-bm-msg" id="cgBmAuthMsg"></div>' +
          '</form>';
      } else if (activeLoginRole === "teacher") {
        formHtml =
          '<div class="cg-bm-tabs">' +
            '<button type="button" class="cg-bm-tab ' + (authMode === "login" ? "active" : "") + '" id="cgBmTabLogin">Login</button>' +
            '<button type="button" class="cg-bm-tab ' + (authMode === "register" ? "active" : "") + '" id="cgBmTabReg">New Register</button>' +
          '</div>' +
          '<form id="cgBmTeacherForm">' +
            (authMode === "register" ? '<input class="cg-bm-input" id="cgTeaName" type="text" placeholder="Teacher Full Name" required maxlength="80"/>' : '') +
            (authMode === "login" ? '<div style="font-size:0.73rem;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;padding:6px 9px;border-radius:8px;margin-bottom:8px;font-weight:700;">portal.ceosvg.in வகுப்பு / பாட ஆசிரியர்கள்: EMIS ID + முதல் 4 இலக்க WhatsApp@பிறந்த ஆண்டு (எ.கா: 9626@1980)</div>' : '') +
            '<input class="cg-bm-input" id="cgTeaMobile" type="text" placeholder="' + (authMode === "login" ? "ஆசிரியர் EMIS ID (portal.ceosvg.in)" : "10-Digit Mobile Number") + '" required maxlength="20"/>' +
            (authMode === "register" ? (
              '<input class="cg-bm-input" id="cgTeaEmail" type="email" placeholder="Email Address (for PIN Reset OTP)" required maxlength="120"/>' +
              '<input class="cg-bm-input" id="cgTeaSubject" type="text" placeholder="Designation / Subject (e.g. PG Asst - Physics)" maxlength="80"/>' +
              '<select class="cg-bm-input" id="cgTeaDistrict" style="background:#fff;font-weight:700;">' + buildDistrictOptionsHtml() + '</select>' +
              '<div id="cgTeaSvgWrap">' +
                '<input class="cg-bm-input" id="cgTeaSchoolSearch" type="search" placeholder="Search School Name or UDISE..." autocomplete="off"/>' +
                '<select class="cg-bm-input" id="cgTeaSchool" style="background:#fff;"><option value="">Select School</option></select>' +
              '</div>' +
              '<input class="cg-bm-input" id="cgTeaSchoolOther" type="text" placeholder="Enter School Name" maxlength="140" style="display:none;"/>'
            ) : '') +
            '<input class="cg-bm-input" id="cgTeaPin" type="password" autocomplete="off" placeholder="' + (authMode === "login" ? "முதல் 4 இலக்க WhatsApp@பிறந்த ஆண்டு (எ.கா: 9626@1980)" : "4-Digit PIN") + '" required maxlength="32"/>' +
            '<button type="submit" class="cg-bm-submit" style="background:#059669;" id="cgTeaSubmit">' + (authMode === "register" ? "Register Teacher" : "Teacher Login") + '</button>' +
            (authMode === "login" ? '<div style="margin-top:8px;"><button type="button" id="cgForgotPinLink" style="background:none;border:none;color:#059669;font-size:0.76rem;font-weight:800;cursor:pointer;padding:0;text-decoration:underline;">Forgot PIN? Reset via Email OTP</button></div>' : '') +
            '<div class="cg-bm-msg" id="cgBmAuthMsg"></div>' +
          '</form>';
      } else if (activeLoginRole === "public") {
        formHtml =
          '<div class="cg-bm-tabs">' +
            '<button type="button" class="cg-bm-tab ' + (authMode === "login" ? "active" : "") + '" id="cgBmTabLogin">Login</button>' +
            '<button type="button" class="cg-bm-tab ' + (authMode === "register" ? "active" : "") + '" id="cgBmTabReg">New Register</button>' +
          '</div>' +
          '<form id="cgBmPublicForm">' +
            (authMode === "register" ? '<input class="cg-bm-input" id="cgPubName" type="text" placeholder="Full Name (Parent / Public)" required maxlength="80"/>' : '') +
            '<input class="cg-bm-input" id="cgPubMobile" type="tel" inputmode="numeric" placeholder="10-Digit Mobile Number" required maxlength="10"/>' +
            (authMode === "register" ? (
              '<input class="cg-bm-input" id="cgPubEmail" type="email" placeholder="Email Address (for PIN Reset OTP)" required maxlength="120"/>' +
              '<input class="cg-bm-input" id="cgPubLoc" type="text" placeholder="Town / District (Optional)" maxlength="80"/>'
            ) : '') +
            '<input class="cg-bm-input" id="cgPubPin" type="password" inputmode="numeric" autocomplete="off" placeholder="4-Digit PIN" required maxlength="4"/>' +
            '<button type="submit" class="cg-bm-submit" style="background:#0284c7;" id="cgPubSubmit">' + (authMode === "register" ? "Register Public Account" : "Public Login") + '</button>' +
            (authMode === "login" ? '<div style="margin-top:8px;"><button type="button" id="cgForgotPinLink" style="background:none;border:none;color:#0284c7;font-size:0.76rem;font-weight:800;cursor:pointer;padding:0;text-decoration:underline;">Forgot PIN? Reset via Email OTP</button></div>' : '') +
            '<div class="cg-bm-msg" id="cgBmAuthMsg"></div>' +
          '</form>';
      } else if (activeLoginRole === "school") {
        formHtml =
          '<form id="cgBmSchoolForm">' +
            '<div style="font-size:0.74rem;background:#f0fdfa;border:1px solid #99f6e4;color:#0f766e;padding:6px 9px;border-radius:8px;margin-bottom:8px;font-weight:700;">Sign in using your portal.ceosvg.in credentials (U.No / UDISE + Password / 6-Digit PIN)</div>' +
            '<input class="cg-bm-input" id="cgSchUdise" type="text" placeholder="School U.No or 11-Digit UDISE" required maxlength="20"/>' +
            '<div style="position:relative;margin-bottom:8px;">' +
              '<input class="cg-bm-input" id="cgSchPwd" type="password" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Password / 6-Digit PIN" required style="margin-bottom:0 !important;padding-right:42px !important;"/>' +
              '<button type="button" data-eye-for="cgSchPwd" title="Show/Hide Password" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:1rem;padding:2px 6px;color:#475569;">👁️</button>' +
            '</div>' +
            '<button type="submit" class="cg-bm-submit" style="background:#0f766e;" id="cgSchSubmit">Open School Dashboard</button>' +
            '<div class="cg-bm-msg" id="cgBmAuthMsg"></div>' +
          '</form>';
      } else if (activeLoginRole === "ceo") {
        formHtml =
          '<form id="cgBmCeoForm">' +
            '<div style="position:relative;margin-bottom:8px;">' +
              '<input class="cg-bm-input" id="cgCeoPwd" type="password" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="CEO Password" required style="margin-bottom:0 !important;padding-right:42px !important;"/>' +
              '<button type="button" data-eye-for="cgCeoPwd" title="Show/Hide Password" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:1rem;padding:2px 6px;color:#475569;">👁️</button>' +
            '</div>' +
            '<button type="submit" class="cg-bm-submit" style="background:#1e3a8a;" id="cgCeoSubmit">Open CEO Dashboard</button>' +
            '<div style="font-size:0.72rem;color:#475569;margin-top:6px;">District Executive Overview: State Board HSS Schools.</div>' +
            '<div class="cg-bm-msg" id="cgBmAuthMsg"></div>' +
          '</form>';
      } else if (activeLoginRole === "admin") {
        formHtml =
          '<form id="cgBmAdminForm">' +
            '<div style="position:relative;margin-bottom:8px;">' +
              '<input class="cg-bm-input" id="cgAdmKey" type="password" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Admin Password (ADMIN_KEY)" required style="margin-bottom:0 !important;padding-right:42px !important;"/>' +
              '<button type="button" data-eye-for="cgAdmKey" title="Show/Hide Password" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:1rem;padding:2px 6px;color:#475569;">👁️</button>' +
            '</div>' +
            '<button type="submit" class="cg-bm-submit" style="background:#7c3aed;" id="cgAdmSubmit">Open Admin Dashboard</button>' +
            '<div class="cg-bm-msg" id="cgBmAuthMsg"></div>' +
          '</form>';
      }

      var curMeta = ROLE_META[activeLoginRole] || ROLE_META.student;
      box.innerHTML =
        '<div class="cg-login-split">' +
          rolePills +
          '<div class="cg-login-main">' +
            '<div class="cg-login-main-hdr" style="color:' + curMeta.color + ' !important;">' + curMeta.title + '</div>' +
            formHtml +
          '</div>' +
        '</div>';

      box.querySelectorAll(".cg-role-pill").forEach(function(p) {
        p.onclick = function() {
          activeLoginRole = p.getAttribute("data-role") || "student";
          if (authMode === "forgot") authMode = "login";
          renderCloudBox();
        };
      });
      box.querySelectorAll("[data-eye-for]").forEach(function(eyeBtn) {
        eyeBtn.onclick = function() {
          var target = document.getElementById(eyeBtn.getAttribute("data-eye-for"));
          if (!target) return;
          var isPwd = target.type === "password";
          target.type = isPwd ? "text" : "password";
          eyeBtn.textContent = isPwd ? "🙈" : "👁️";
          target.focus();
        };
      });

      var tabLogin = document.getElementById("cgBmTabLogin");
      var tabReg = document.getElementById("cgBmTabReg");
      var forgotLink = document.getElementById("cgForgotPinLink");
      var otpBackBtn = document.getElementById("cgOtpBackBtn");
      if (tabLogin) tabLogin.onclick = function() { authMode = "login"; renderCloudBox(); };
      if (tabReg) tabReg.onclick = function() { authMode = "register"; renderCloudBox(); };
      if (forgotLink) forgotLink.onclick = function() { authMode = "forgot"; renderCloudBox(); };
      if (otpBackBtn) otpBackBtn.onclick = function() { authMode = "login"; renderCloudBox(); };

      if (activeLoginRole === "student" && authMode === "register") {
        wireDistrictSchoolPicker("cgBm");
      }
      if (activeLoginRole === "teacher" && authMode === "register") {
        wireDistrictSchoolPicker("cgTea");
      }

      // Forgot PIN Email OTP handlers (Student / Teacher / Public)
      var otpSendForm = document.getElementById("cgOtpSendForm");
      var otpVerifyForm = document.getElementById("cgOtpVerifyForm");
      if (otpSendForm && otpVerifyForm) {
        otpSendForm.onsubmit = function(e) {
          e.preventDefault();
          var msgEl = document.getElementById("cgBmAuthMsg");
          var btn = document.getElementById("cgOtpSendBtn");
          var identifier = (document.getElementById("cgOtpId").value || "").replace(/\D/g, "");
          var email = (document.getElementById("cgOtpEmail").value || "").trim().toLowerCase();
          btn.disabled = true;
          msgEl.style.color = "#1d4ed8";
          msgEl.textContent = "Sending OTP to your email...";
          fetch("/api/auth/forgot-pin", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ step: "send_otp", role: activeLoginRole, identifier: identifier, email: email })
          })
          .then(function(r) { return r.json(); })
          .then(function(d) {
            btn.disabled = false;
            if (!d || !d.ok) {
              msgEl.style.color = "#b91c1c";
              msgEl.textContent = (d && d.error) || "Could not send OTP.";
              return;
            }
            msgEl.style.color = "#065f46";
            msgEl.textContent = "✅ " + (d.message || "OTP sent! Check your email inbox.");
            otpVerifyForm.style.display = "block";
            btn.textContent = "Resend OTP";
          })
          .catch(function() {
            btn.disabled = false;
            msgEl.style.color = "#b91c1c";
            msgEl.textContent = "Network error. Please try again.";
          });
        };

        otpVerifyForm.onsubmit = function(e) {
          e.preventDefault();
          var msgEl = document.getElementById("cgBmAuthMsg");
          var btn = document.getElementById("cgOtpVerifyBtn");
          var identifier = (document.getElementById("cgOtpId").value || "").replace(/\D/g, "");
          var email = (document.getElementById("cgOtpEmail").value || "").trim().toLowerCase();
          var otp = (document.getElementById("cgOtpCode").value || "").replace(/\D/g, "");
          var newPin = (document.getElementById("cgOtpNewPin").value || "").trim();
          btn.disabled = true;
          msgEl.style.color = "#059669";
          msgEl.textContent = "Verifying OTP...";
          fetch("/api/auth/forgot-pin", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ step: "verify_reset", role: activeLoginRole, identifier: identifier, email: email, otp: otp, new_pin: newPin })
          })
          .then(function(r) { return r.json(); })
          .then(function(d) {
            btn.disabled = false;
            if (!d || !d.ok) {
              msgEl.style.color = "#b91c1c";
              msgEl.textContent = (d && d.error) || "OTP verification failed.";
              return;
            }
            showToast("PIN reset successful! Please sign in.");
            authMode = "login";
            renderCloudBox();
          })
          .catch(function() {
            btn.disabled = false;
            msgEl.style.color = "#b91c1c";
            msgEl.textContent = "Network error. Please try again.";
          });
        };
      }

      var stuForm = document.getElementById("cgBmAuthForm");
      if (stuForm) {
        stuForm.onsubmit = function(e) {
          e.preventDefault();
          var msgEl = document.getElementById("cgBmAuthMsg");
          var btn = document.getElementById("cgBmAuthSubmit");
          var payload = {
            action: authMode,
            emis_id: (document.getElementById("cgBmMobile").value || "").replace(/\D/g, ""),
            pin: (document.getElementById("cgBmPin").value || "").trim()
          };
          if (authMode === "register") {
            payload.name = (document.getElementById("cgBmName").value || "").trim();
            payload.email = (document.getElementById("cgBmEmail").value || "").trim().toLowerCase();
            payload.class_group = (document.getElementById("cgBmGroup").value || "").trim();
            var dist = (document.getElementById("cgBmDistrict").value || "Sivagangai").trim();
            payload.district = dist;
            if (dist === "Sivagangai") {
              var scSel = document.getElementById("cgBmSchool");
              var opt = scSel && scSel.options[scSel.selectedIndex];
              if (!scSel || !scSel.value) {
                msgEl.style.color = "#b91c1c";
                msgEl.textContent = "Please select your school.";
                return;
              }
              if (scSel.value === "__OTHER__") {
                payload.school_udise = "";
                payload.school_name = (document.getElementById("cgBmSchoolOther").value || "").trim();
                payload.block_name = "Other";
              } else {
                payload.school_udise = scSel.value;
                payload.school_name = (opt && opt.getAttribute("data-name")) || "";
                payload.block_name = (opt && opt.getAttribute("data-block")) || "";
              }
            } else {
              payload.school_udise = "";
              payload.school_name = (document.getElementById("cgBmSchoolOther").value || "").trim();
              payload.block_name = dist;
              if (!payload.school_name) {
                msgEl.style.color = "#b91c1c";
                msgEl.textContent = "Please enter your school name.";
                return;
              }
            }
          }
          btn.disabled = true;
          msgEl.style.color = "#1d4ed8";
          msgEl.textContent = "Verifying...";
          fetch("/api/auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          })
          .then(function(r) { return r.json(); })
          .then(function(d) {
            btn.disabled = false;
            if (!d || !d.ok) {
              msgEl.style.color = "#b91c1c";
              msgEl.textContent = (d && d.error) || "Authentication failed.";
              return;
            }
            saveSession({ role: "student", token: d.token, student: d.student });
            var merged = mergeBookmarks(loadBookmarks(), d.bookmarks || []);
            saveBookmarks(merged);
            renderCloudBox();
            updateFabState();
            showToast("Welcome, " + (d.student && d.student.name ? d.student.name : "Student") + "!"); var _cb = document.getElementById("cgBmCloseBtn"); if (_cb) _cb.click();
            sessionStorage.removeItem("cg_post_login_next");
          })
          .catch(function() {
            btn.disabled = false;
            msgEl.style.color = "#b91c1c";
            msgEl.textContent = "Network error. Please try again.";
          });
        };
      }

      var teaForm = document.getElementById("cgBmTeacherForm");
      if (teaForm) {
        teaForm.onsubmit = function(e) {
          e.preventDefault();
          var msgEl = document.getElementById("cgBmAuthMsg");
          var btn = document.getElementById("cgTeaSubmit");
          var rawTeaId = (document.getElementById("cgTeaMobile").value || "").trim();
          var rawTeaPwd = (document.getElementById("cgTeaPin").value || "").trim();
          var payload = {
            action: authMode,
            emis_id: rawTeaId,
            mobile: rawTeaId.replace(/\D/g, ""),
            password: rawTeaPwd,
            pin: rawTeaPwd
          };
          if (authMode === "register") {
            payload.name = (document.getElementById("cgTeaName").value || "").trim();
            payload.email = (document.getElementById("cgTeaEmail").value || "").trim().toLowerCase();
            payload.subject = (document.getElementById("cgTeaSubject").value || "").trim();
            var dist = (document.getElementById("cgTeaDistrict").value || "Sivagangai").trim();
            payload.district = dist;
            if (dist === "Sivagangai") {
              var scSel = document.getElementById("cgTeaSchool");
              var opt = scSel && scSel.options[scSel.selectedIndex];
              if (!scSel || !scSel.value) {
                msgEl.style.color = "#b91c1c";
                msgEl.textContent = "Please select your school.";
                return;
              }
              if (scSel.value === "__OTHER__") {
                payload.school_udise = "";
                payload.school_name = (document.getElementById("cgTeaSchoolOther").value || "").trim();
                payload.block_name = "Other";
              } else {
                payload.school_udise = scSel.value;
                payload.school_name = (opt && opt.getAttribute("data-name")) || "";
                payload.block_name = (opt && opt.getAttribute("data-block")) || "";
              }
            } else {
              payload.school_udise = "";
              payload.school_name = (document.getElementById("cgTeaSchoolOther").value || "").trim();
              payload.block_name = dist;
            }
            if (!payload.school_name) {
              msgEl.style.color = "#b91c1c";
              msgEl.textContent = "Please enter your school name.";
              return;
            }
          }
          btn.disabled = true;
          msgEl.style.color = "#059669";
          msgEl.textContent = "Verifying...";
          fetch("/api/teacher-auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          })
          .then(function(r) { return r.json(); })
          .then(function(d) {
            btn.disabled = false;
            if (!d || !d.ok) {
              msgEl.style.color = "#b91c1c";
              msgEl.textContent = (d && d.error) || "Teacher login failed.";
              return;
            }
            saveSession({ role: "teacher", token: d.token, user: d.user });
            renderCloudBox();
            updateFabState();
            showToast("Welcome, " + (d.user && d.user.name ? d.user.name : "Teacher") + "!"); var _cb = document.getElementById("cgBmCloseBtn"); if (_cb) _cb.click();
            sessionStorage.removeItem("cg_post_login_next");
          })
          .catch(function() {
            btn.disabled = false;
            msgEl.style.color = "#b91c1c";
            msgEl.textContent = "Network error. Please try again.";
          });
        };
      }

      var pubForm = document.getElementById("cgBmPublicForm");
      if (pubForm) {
        pubForm.onsubmit = function(e) {
          e.preventDefault();
          var msgEl = document.getElementById("cgBmAuthMsg");
          var btn = document.getElementById("cgPubSubmit");
          var payload = {
            action: authMode,
            mobile: (document.getElementById("cgPubMobile").value || "").replace(/\D/g, ""),
            pin: (document.getElementById("cgPubPin").value || "").trim()
          };
          if (authMode === "register") {
            payload.name = (document.getElementById("cgPubName").value || "").trim();
            payload.email = (document.getElementById("cgPubEmail").value || "").trim().toLowerCase();
            payload.location = (document.getElementById("cgPubLoc").value || "").trim();
          }
          btn.disabled = true;
          msgEl.style.color = "#0284c7";
          msgEl.textContent = "Verifying...";
          fetch("/api/public-auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          })
          .then(function(r) { return r.json(); })
          .then(function(d) {
            btn.disabled = false;
            if (!d || !d.ok) { msgEl.style.color = "#b91c1c"; msgEl.textContent = (d && d.error) || "Login failed."; return; }
            saveSession({ role: "public", token: d.token, user: d.user });
            var merged = mergeBookmarks(loadBookmarks(), d.bookmarks || []);
            saveBookmarks(merged);
            renderCloudBox();
            updateFabState();
            showToast("Welcome, " + (d.user && d.user.name ? d.user.name : "User") + "!"); var _cb = document.getElementById("cgBmCloseBtn"); if (_cb) _cb.click();
          })
          .catch(function() { btn.disabled = false; msgEl.style.color = "#b91c1c"; msgEl.textContent = "Network error."; });
        };
      }

      var schForm = document.getElementById("cgBmSchoolForm");
      if (schForm) {
        schForm.onsubmit = function(e) {
          e.preventDefault();
          var msgEl = document.getElementById("cgBmAuthMsg");
          var btn = document.getElementById("cgSchSubmit");
          btn.disabled = true;
          msgEl.style.color = "#0f766e";
          msgEl.textContent = "Verifying school login...";
          var rawId = (document.getElementById("cgSchUdise").value || "").trim();
          fetch("/api/school-auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "login",
              uNo: rawId,
              udise: rawId.replace(/\D/g, ""),
              password: (document.getElementById("cgSchPwd").value || "").trim()
            })
          })
          .then(function(r) { return r.json(); })
          .then(function(d) {
            btn.disabled = false;
            if (!d || !d.ok) { msgEl.style.color = "#b91c1c"; msgEl.textContent = (d && d.error) || "Invalid school credentials."; return; }
            var str = JSON.stringify({ token: d.token, school: d.school, must_change_password: d.must_change_password });
            sessionStorage.setItem("ceosvg_school_session_v1", str);
            localStorage.setItem("ceosvg_school_session_v1", str);
            window.location.href = "/school-dashboard.html";
          })
          .catch(function() { btn.disabled = false; msgEl.style.color = "#b91c1c"; msgEl.textContent = "Network error."; });
        };
      }

      var ceoForm = document.getElementById("cgBmCeoForm");
      if (ceoForm) {
        ceoForm.onsubmit = function(e) {
          e.preventDefault();
          var msgEl = document.getElementById("cgBmAuthMsg");
          var btn = document.getElementById("cgCeoSubmit");
          btn.disabled = true;
          msgEl.style.color = "#1e3a8a";
          msgEl.textContent = "Verifying CEO login...";
          fetch("/api/ceo-auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              password: (document.getElementById("cgCeoPwd").value || "").trim()
            })
          })
          .then(function(r) { return r.json(); })
          .then(function(d) {
            btn.disabled = false;
            if (!d || !d.ok) { msgEl.style.color = "#b91c1c"; msgEl.textContent = (d && d.error) || "Invalid CEO password."; return; }
            var str = JSON.stringify({ token: d.token, ceo: d.ceo });
            sessionStorage.setItem("ceosvg_ceo_session_v1", str);
            localStorage.setItem("ceosvg_ceo_session_v1", str);
            window.location.href = "/ceo-dashboard.html";
          })
          .catch(function() { btn.disabled = false; msgEl.style.color = "#b91c1c"; msgEl.textContent = "Network error."; });
        };
      }

      var admForm = document.getElementById("cgBmAdminForm");
      if (admForm) {
        admForm.onsubmit = function(e) {
          e.preventDefault();
          var msgEl = document.getElementById("cgBmAuthMsg");
          var btn = document.getElementById("cgAdmSubmit");
          var k = (document.getElementById("cgAdmKey").value || "").trim();
          btn.disabled = true;
          msgEl.style.color = "#7c3aed";
          msgEl.textContent = "Verifying...";
          fetch("/api/admin-data", { headers: { "x-admin-key": k }, cache: "no-store" })
          .then(function(r) {
            return r.text().then(function(txt) {
              var d = null;
              try { d = JSON.parse(txt); } catch (e) {}
              if (!d) {
                throw new Error("HTTP " + r.status + (r.status === 404 ? " (API route not deployed)" : " (Non-JSON server response)"));
              }
              return { ok: r.ok, status: r.status, data: d };
            });
          })
          .then(function(res) {
            btn.disabled = false;
            var d = res.data;
            if (!res.ok || !d || !d.ok) {
              msgEl.style.color = "#b91c1c";
              msgEl.textContent = (d && d.error) || ("Login failed (HTTP " + res.status + ").");
              return;
            }
            sessionStorage.setItem("ceosvg_admin_key_v1", k);
            window.location.href = "/admin.html";
          })
          .catch(function(err) {
            btn.disabled = false;
            msgEl.style.color = "#b91c1c";
            msgEl.textContent = (err && err.message && err.message.indexOf("HTTP ") === 0)
              ? ("Server Error: " + err.message)
              : ("Network error: " + ((err && err.message) || "Failed to fetch"));
          });
        };
      }
    }

    function renderList() {
      var wrap = document.getElementById("cgBmListWrap");
      if (!wrap) return;
      var list = loadBookmarks();
      if (!list.length) {
        wrap.innerHTML = '<div style="text-align:center;padding:18px 10px;color:#64748b;font-size:0.84rem;">No courses saved yet • இன்னும் எந்தப் படிப்பும் சேமிக்கப்படவில்லை.<br/>பிடித்த பக்கங்களில் கீழே உள்ள <b>⭐ சேமி</b> பொத்தானை அழுத்தவும்.</div>';
        return;
      }
      wrap.innerHTML = list.map(function(it) {
        return '<div class="cg-bm-item">' +
          '<div><a href="./' + escapeHtml(it.page_url) + '">' + escapeHtml(it.course_title) + '</a><div><span class="cg-bm-cat">' + escapeHtml(it.category || "வழிகாட்டி") + '</span></div></div>' +
          '<button type="button" class="cg-bm-del" data-del-url="' + escapeHtml(it.page_url) + '">Remove / நீக்கு</button>' +
        '</div>';
      }).join("");

      wrap.querySelectorAll("[data-del-url]").forEach(function(b) {
        b.onclick = function() {
          var u = b.getAttribute("data-del-url");
          var next = loadBookmarks().filter(function(x) { return x.page_url !== u; });
          saveBookmarks(next);
          cloudSyncDelete(u);
          updateFabState();
          renderList();
          showToast("Removed from list • பட்டியலில் இருந்து நீக்கப்பட்டது");
        };
      });
    }

    document.getElementById("cgBmToggleBtn").onclick = function() {
      var list = loadBookmarks();
      var exists = list.some(function(it) { return it.page_url === rawPath; });
      if (exists) {
        saveBookmarks(list.filter(function(it) { return it.page_url !== rawPath; }));
        cloudSyncDelete(rawPath);
        showToast("⭐ Removed from saved • சேமிப்பிலிருந்து நீக்கப்பட்டது");
      } else {
        var meta = getCurrentPageMeta();
        list.unshift(meta);
        saveBookmarks(list);
        cloudSyncAdd(meta);
        showToast("⭐ Saved to bookmarks! • விருப்பப் படிப்புகளில் சேமிக்கப்பட்டது!");
      }
      updateFabState();
    };

    document.getElementById("cgBmOpenBtn").onclick = function() {
      renderList();
      renderCloudBox();
      overlay.classList.add("open");
    };

    document.getElementById("cgBmCloseBtn").onclick = function() { overlay.classList.remove("open"); };
    overlay.onclick = function(e) { if (e.target === overlay) overlay.classList.remove("open"); };

    var waBtnEl = document.getElementById("cgBmWaBtn"); if (waBtnEl) waBtnEl.onclick = function() {
      var list = loadBookmarks();
      if (!list.length) { showToast("Save at least 1 page first to share • பகிர முதலில் 1 பக்கத்தைச் சேமிக்கவும்"); return; }
      var lines = ["⭐ *எனது உயர்கல்வி விருப்பப் படிப்புகள் (cg.ceosvg.in)*", ""];
      list.forEach(function(it, idx) {
        lines.push((idx + 1) + ". " + it.course_title);
        lines.push("   https://cg.ceosvg.in/" + it.page_url);
      });
      window.open("https://wa.me/?text=" + encodeURIComponent(lines.join("\n")), "_blank", "noopener,noreferrer");
    };

    updateFabState();

    // Background silent Cloud sync if already logged in
    var sess = loadSession();
    if (sess) {
      fetch(sess.role === "teacher" ? "/api/teacher-auth" : (sess.role === "public" ? "/api/public-auth" : "/api/auth"), { headers: { "Authorization": "Bearer " + sess.token } })
        .then(function(r) { return r.ok ? r.json() : null; })
        .then(function(d) {
          if (d && d.ok && Array.isArray(d.bookmarks)) {
            saveBookmarks(mergeBookmarks(loadBookmarks(), d.bookmarks));
            updateFabState();
          }
        })
        .catch(function() {});
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initBookmarkUI);
  } else {
    initBookmarkUI();
  }
})();


/* =========================================================================
   v5.04: LIVE PORTAL NOTIFICATIONS FOR REGISTERED STUDENTS & PUBLIC USERS
   ========================================================================= */
(function initPortalUserNotifications() {
  function run() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem("ceosvg_student_session_v1") || "null"); } catch (e) {}
    if (!raw || !raw.token) return; // Show specifically for registered logged-in Students & Public Users
    var role = raw.role === "public" ? "public" : "student";
    var udise = (raw.student && raw.student.school_udise) ? raw.student.school_udise : "";

    fetch("/api/notifications?role=" + encodeURIComponent(role) + "&udise=" + encodeURIComponent(udise))
      .then(function(r) { return r.ok ? r.json() : null; })
      .then(function(d) {
        if (!d || !d.ok || !Array.isArray(d.notifications) || !d.notifications.length) return;
        var list = d.notifications;
        var seen = [];
        try { seen = JSON.parse(localStorage.getItem("ceosvg_seen_notif_ids_v1") || "[]"); } catch (e) {}
        var unread = list.filter(function(n) { return seen.indexOf(n.id) === -1; }).length;

        var escH = function(s) {
          return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
        };

        var bell = document.createElement("button");
        bell.id = "cgUserNotifBell";
        bell.type = "button";
        bell.title = "CEO Office Notifications / அறிவிப்புகள்";
        bell.style.cssText = "position:fixed;right:18px;bottom:142px;z-index:9990;background:linear-gradient(135deg,#1d4ed8,#0f766e);color:#fff;border:2px solid #fff;border-radius:999px;padding:9px 14px;font-family:inherit;font-size:13px;font-weight:800;box-shadow:0 8px 24px rgba(15,23,42,0.28);cursor:pointer;display:flex;align-items:center;gap:6px;";
        bell.innerHTML = '🔔 <span>Alerts • அறிவிப்புகள்</span>' + (unread > 0 ? '<span id="cgNotifBadge" style="background:#ef4444;color:#fff;border-radius:999px;padding:1px 7px;font-size:11px;font-weight:900;">' + unread + '</span>' : '');
        document.body.appendChild(bell);

        var modal = document.createElement("div");
        modal.id = "cgUserNotifModal";
        modal.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,0.65);z-index:10050;align-items:center;justify-content:center;padding:16px;";
        var itemsHtml = list.map(function(n) {
          var bc = n.priority === "urgent" ? "#dc2626" : (n.priority === "important" ? "#d97706" : "#2563eb");
          var bg = n.priority === "urgent" ? "#fef2f2" : (n.priority === "important" ? "#fffbeb" : "#f8fafc");
          var tag = n.priority === "urgent" ? "🔴 URGENT" : (n.priority === "important" ? "🟠 IMPORTANT" : "🔵 INFO");
          return '<div style="padding:11px 13px;border-radius:10px;border:1px solid #e2e8f0;border-left:4px solid ' + bc + ';background:' + bg + ';margin-bottom:9px;">'
            + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">'
            + '<strong style="color:#0f172a;font-size:13.5px;">' + tag + ' • ' + escH(n.title) + '</strong>'
            + '<span style="font-size:11px;color:#64748b;">' + escH((n.created_at || "").slice(0, 10)) + '</span>'
            + '</div>'
            + '<div style="font-size:13px;color:#334155;margin-top:5px;line-height:1.5;white-space:pre-line;">' + escH(n.message) + '</div>'
            + (n.action_url ? '<a href="' + escH(n.action_url) + '" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:6px;font-size:12px;font-weight:800;color:#1d4ed8;">🔗 இணைப்பைத் திற / Open Link →</a>' : '')
            + '</div>';
        }).join("");

        modal.innerHTML = '<div style="background:#fff;border-radius:16px;max-width:500px;width:100%;max-height:85vh;overflow-y:auto;padding:20px;box-shadow:0 24px 48px rgba(0,0,0,0.3);font-family:inherit;">'
          + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">'
          + '<h3 style="margin:0;font-size:16px;color:#0f172a;">🔔 Notifications • அறிவிப்புகள்</h3>'
          + '<button type="button" id="cgNotifCloseBtn" style="border:none;background:#f1f5f9;border-radius:8px;padding:5px 10px;font-weight:800;cursor:pointer;">✕</button>'
          + '</div>'
          + itemsHtml
          + '<div style="text-align:right;margin-top:8px;"><button type="button" id="cgNotifReadBtn" style="background:#0f766e;color:#fff;border:none;border-radius:8px;padding:7px 14px;font-weight:800;font-size:12.5px;cursor:pointer;">✓ Mark All Read / அனைத்தும் படித்தேன்</button></div>'
          + '</div>';
        document.body.appendChild(modal);

        bell.onclick = function() { modal.style.display = "flex"; };
        modal.onclick = function(e) { if (e.target === modal) modal.style.display = "none"; };
        document.getElementById("cgNotifCloseBtn").onclick = function() { modal.style.display = "none"; };
        document.getElementById("cgNotifReadBtn").onclick = function() {
          var allIds = list.map(function(n) { return n.id; });
          try { localStorage.setItem("ceosvg_seen_notif_ids_v1", JSON.stringify(allIds)); } catch (e) {}
          var b = document.getElementById("cgNotifBadge");
          if (b) b.remove();
          modal.style.display = "none";
        };
      })
      .catch(function() {});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
})();

/* ==========================================================================
   v5.04: GLOBAL ONE-CLICK SSO BRIDGE FROM portal.ceosvg.in (?sso_code=...)
   ========================================================================== */
(function () {
  try {
    var path = (window.location.pathname || "").toLowerCase();
    if (path.indexOf("school-dashboard") !== -1) return; // handled natively by school-dashboard.html
    var url = new URL(window.location.href);
    var ssoCode = (url.searchParams.get("sso_code") || "").trim();
    if (!ssoCode) return;
    url.searchParams.delete("sso_code");
    window.history.replaceState({}, document.title, url.pathname + (url.search || "") + (url.hash || ""));
    fetch("/api/school-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "portal_sso", sso_code: ssoCode })
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.ok && d.token) {
          var str = JSON.stringify({ token: d.token, school: d.school, auth_source: "portal.ceosvg.in", sso: true });
          sessionStorage.setItem("ceosvg_school_session_v1", str);
          localStorage.setItem("ceosvg_school_session_v1", str);
          window.location.href = "/school-dashboard.html";
        } else {
          alert((d && d.error) || "portal.ceosvg.in SSO இணைப்பு காலாவதியாகிவிட்டது. மீண்டும் உள்நுழையவும்.");
        }
      })
      .catch(function () {});
  } catch (e) {}
})();

/* === Auto-load CG Smart Study Highlighter across all Career Guidance Pages === */
(function(){
  if (document.getElementById('cgHighlighterScript')) return;
  var s = document.createElement('script');
  s.id = 'cgHighlighterScript';
  s.src = './cg-highlighter.js?v=5.04';
  s.defer = true;
  document.head.appendChild(s);
})();


/* ===== v5.06: UNIFIED ONE-CLICK HANDOFF (cg.ceosvg.in -> exam.ceosvg.in) ===== */
(function() {
  function getActiveAnyCgToken() {
    try {
      var s0 = JSON.parse(localStorage.getItem("ceosvg_student_session_v1") || "null");
      if (s0 && s0.token) return s0.token;
    } catch (e) {}
    try {
      var s1 = JSON.parse(localStorage.getItem("cg_ceosvg_session_v1") || "null");
      if (s1 && s1.token) return s1.token;
    } catch (e) {}
    try {
      var s2 = JSON.parse(sessionStorage.getItem("ceosvg_school_session_v1") || localStorage.getItem("ceosvg_school_session_v1") || "null");
      if (s2 && s2.token) return s2.token;
    } catch (e) {}
    try {
      var s3 = JSON.parse(sessionStorage.getItem("ceosvg_ceo_session_v1") || localStorage.getItem("ceosvg_ceo_session_v1") || "null");
      if (s3 && s3.token) return s3.token;
    } catch (e) {}
    return "";
  }

  function openAppPopupWindow(targetUrl, winName) {
    try {
      var w = (window.screen && screen.availWidth) ? screen.availWidth : 1366;
      var h = (window.screen && screen.availHeight) ? screen.availHeight : 768;
      var feats = "popup=yes,toolbar=no,location=no,directories=no,status=no,menubar=no,scrollbars=yes,resizable=yes,left=0,top=0,width=" + w + ",height=" + h;
      var pop = window.open(targetUrl, winName || "ceosvg_exam_app", feats);
      if (pop && !pop.closed) {
        try { pop.focus(); } catch (e) {}
        return true;
      }
    } catch (e) {}
    window.location.href = targetUrl;
    return false;
  }

  window.openUnifiedExamPortal = async function(triggerBtn) {
    // Students always land on their clean Student Dashboard (cg.ceosvg.in/student-dashboard.html) in a full-screen app popup
    try {
      var stuSess = JSON.parse(localStorage.getItem("ceosvg_student_session_v1") || "null");
      if (stuSess && stuSess.token && (stuSess.role === "student" || stuSess.student)) {
        window.location.href = "./student-dashboard.html";
        return;
      }
      if (stuSess && stuSess.token && stuSess.role === "teacher") {
        window.location.href = "./teacher-dashboard.html";
        return;
      }
    } catch (e) {}
    var tok = getActiveAnyCgToken();
    if (!tok) {
      sessionStorage.removeItem("cg_post_login_next");
      if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = "📝 E-Descriptive Exam"; }
      var fab = document.getElementById("cgBmFab");
      if (fab) {
        fab.click();
        if (typeof window.__cgShowToast === "function") {
          window.__cgShowToast("முதலில் உள்நுழையவும் — பிறகு தேவைப்படும்போது E-Descriptive Exam செல்லலாம்.");
        }
        return;
      }
      window.location.href = "https://exam.ceosvg.in/";
      return;
    }
    try {
      var ctrl = new AbortController();
      var tmr = setTimeout(function() { ctrl.abort(); }, 4000);
      var r = await fetch("/api/sso/exam-handoff", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + tok },
        body: JSON.stringify({}),
        signal: ctrl.signal
      });
      clearTimeout(tmr);
      var d = await r.json();
      if (r.ok && d && d.ok && d.exam_sso) {
        window.location.href = "https://exam.ceosvg.in/?exam_sso=" + encodeURIComponent(d.exam_sso);
        return;
      }
    } catch (e) {}
    window.location.href = "https://exam.ceosvg.in/";
  };

  try {
    var u = new URL(window.location.href);
    if (u.searchParams.get("next") === "exam") {
      sessionStorage.setItem("cg_post_login_next", "exam");
      setTimeout(function() {
        var tok = getActiveAnyCgToken();
        if (tok) { window.openUnifiedExamPortal(); return; }
        var fab = document.getElementById("cgBmFab");
        if (fab) fab.click();
      }, 450);
    }
  } catch (e) {}
})();
