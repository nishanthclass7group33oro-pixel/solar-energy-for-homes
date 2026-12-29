(function () {
  "use strict";

  /* ==========================================================================
     Shared Constants (documented openly on about.html#assumptions)
     ========================================================================== */
  const BASE_YIELD_PER_KW_DAY = 4.2;
  const SQFT_PER_KW = 90;
  const FIXED_MONTHLY_CHARGE = 150;
  const DEGRADATION = 0.0055;
  const CO2_KG_PER_KWH = 0.82;
  const TREE_KG_PER_YR = 22;

  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const inrFormatter = new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0
  });

  function formatINR(value) {
    return "₹" + inrFormatter.format(Math.round(value));
  }

  function formatCompactINR(value) {
    const abs = Math.abs(value);
    const sign = value < 0 ? "−" : "";
    if (abs >= 10000000) {
      return sign + "₹" + (abs / 10000000).toFixed(2) + " Cr";
    }
    if (abs >= 100000) {
      const lakhs = abs / 100000;
      return sign + "₹" + (lakhs >= 10 ? lakhs.toFixed(1) : lakhs.toFixed(2).replace(/0$/, "")) + "L";
    }
    if (abs >= 1000) {
      return sign + "₹" + Math.round(abs / 1000) + "k";
    }
    return sign + formatINR(abs);
  }

  function costPerKw(kw) {
    if (kw <= 2) return 64000;
    if (kw <= 5) return 60000;
    return 56000;
  }

  function calcSubsidy(kw) {
    if (kw <= 0) return 0;
    if (kw <= 2) return kw * 30000;
    return Math.min(78000, 60000 + (kw - 2) * 18000);
  }

  function calculateSolar(opts) {
    const bill = Math.max(500, opts.bill);
    const roofSqft = Math.max(90, opts.roofSqft);
    const tariff = Math.max(3, opts.tariff);
    const sunFactor = Math.max(0.5, Math.min(1.15, opts.sunFactor));
    const includeSubsidy = Boolean(opts.includeSubsidy);

    const billableUnits = Math.max(40, (bill - FIXED_MONTHLY_CHARGE) / tariff);
    const yieldPerKwMonth = BASE_YIELD_PER_KW_DAY * sunFactor * 30;

    const idealKw = Math.max(1, Math.min(15, Math.round(billableUnits / yieldPerKwMonth)));
    const maxRoofKw = Math.max(1, Math.floor(roofSqft / SQFT_PER_KW));
    const kw = opts.fixedKw ? opts.fixedKw : Math.min(idealKw, maxRoofKw);
    const roofCapped = !opts.fixedKw && idealKw > maxRoofKw;

    const panels = Math.ceil((kw * 1000) / 540);
    const roofUsed = kw * SQFT_PER_KW;
    const monthlyGen = kw * yieldPerKwMonth;
    const annualGen = kw * BASE_YIELD_PER_KW_DAY * sunFactor * 365;

    const offsetUnits = Math.min(billableUnits, monthlyGen);
    const rawSaved = Math.round(offsetUnits * tariff);
    const newBill = Math.max(FIXED_MONTHLY_CHARGE, Math.round(bill - rawSaved));
    const monthlySaved = Math.max(0, Math.round(bill - newBill));
    const offsetPct = Math.round((monthlySaved / bill) * 100);
    const annualSavedYr1 = monthlySaved * 12;

    const grossCost = kw * costPerKw(kw);
    const subsidy = includeSubsidy ? calcSubsidy(kw) : 0;
    const netCost = Math.max(0, grossCost - subsidy);

    const yearlyCumulative = [];
    let running = 0;
    let paybackYearExact = null;
    let paybackYearIndex = null;

    for (let yr = 1; yr <= 25; yr += 1) {
      const prev = running;
      const yrSave = annualSavedYr1 * Math.pow(1 - DEGRADATION, yr - 1);
      running += yrSave;
      if (paybackYearExact === null && running >= netCost && yrSave > 0) {
        const fraction = (netCost - prev) / yrSave;
        paybackYearExact = (yr - 1) + fraction;
        paybackYearIndex = yr;
      }
      if (yr <= 10) {
        yearlyCumulative.push({ year: yr, total: running });
      }
    }

    const total25Yr = running;
    const netProfit25Yr = total25Yr - netCost;
    const paybackYears = paybackYearExact !== null ? paybackYearExact : netCost / Math.max(1, annualSavedYr1);

    const baseDaily = kw * BASE_YIELD_PER_KW_DAY * sunFactor;
    const co2Tonnes = (annualGen * CO2_KG_PER_KWH) / 1000;
    const trees = Math.round((annualGen * CO2_KG_PER_KWH) / TREE_KG_PER_YR);

    return {
      bill,
      roofSqft,
      tariff,
      sunFactor,
      includeSubsidy,
      kw,
      roofCapped,
      panels,
      roofUsed,
      monthlyGen: Math.round(monthlyGen),
      annualGen: Math.round(annualGen),
      monthlySaved,
      newBill,
      offsetPct,
      annualSavedYr1,
      grossCost,
      subsidy,
      netCost,
      yearlyCumulative,
      paybackYears,
      paybackYearIndex,
      total10Yr: yearlyCumulative[9].total,
      total25Yr,
      netProfit25Yr,
      seasonal: {
        summer: baseDaily * 1.15,
        winter: baseDaily * 1.0,
        monsoon: baseDaily * 0.8
      },
      co2Tonnes,
      trees
    };
  }

  /* ==========================================================================
     Animation Utilities (Compositor-only transforms)
     ========================================================================== */
  function setBarScale(el, scale, delayMs) {
    if (!el) return;
    const clamped = Math.max(0, Math.min(1, Number.isFinite(scale) ? scale : 0));
    el.style.setProperty("--bar-delay", (delayMs || 0) + "ms");
    el.style.setProperty("--bar-scale", clamped.toFixed(4));
  }

  const activeCounters = new WeakMap();

  function animateNumber(el, target, formatter, durationMs) {
    if (!el) return;
    const prevRaf = activeCounters.get(el);
    if (prevRaf) cancelAnimationFrame(prevRaf);

    const startVal = Number(el.dataset.numVal);
    const hasStart = Number.isFinite(startVal);
    el.dataset.numVal = String(target);

    if (prefersReducedMotion() || !hasStart) {
      el.textContent = formatter(target);
      return;
    }

    const from = startVal;
    const diff = target - from;
    const duration = durationMs || 620;
    const startTime = performance.now();

    function step(now) {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = formatter(from + diff * eased);
      if (t < 1) {
        activeCounters.set(el, requestAnimationFrame(step));
      } else {
        activeCounters.delete(el);
      }
    }

    activeCounters.set(el, requestAnimationFrame(step));
  }

  function observeOnce(el, callback) {
    if (!el) return;
    if (prefersReducedMotion() || typeof IntersectionObserver === "undefined") {
      callback();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            observer.disconnect();
            callback();
          }
        });
      },
      { threshold: 0.18 }
    );
    observer.observe(el);
  }

  function buildVerticalChart(gridEl, labelsEl, data, maxVal, paybackYearIndex) {
    if (!gridEl || !labelsEl) return [];
    const safeMax = Math.max(1, maxVal);
    const existingCols = gridEl.querySelectorAll(".vbar-col");

    if (existingCols.length !== data.length) {
      gridEl.textContent = "";
      labelsEl.textContent = "";
      data.forEach((item) => {
        const col = document.createElement("div");
        col.className = "vbar-col";

        const val = document.createElement("span");
        val.className = "vbar-val";
        val.textContent = formatCompactINR(item.total);

        const track = document.createElement("div");
        track.className = "vbar-track";

        const fill = document.createElement("div");
        fill.className = "vbar-fill";
        fill.style.setProperty("--bar-scale", "0");

        track.appendChild(fill);
        col.appendChild(val);
        col.appendChild(track);
        gridEl.appendChild(col);

        const lbl = document.createElement("span");
        lbl.textContent = "Y" + item.year;
        labelsEl.appendChild(lbl);
      });
    }

    const cols = Array.from(gridEl.querySelectorAll(".vbar-col"));
    cols.forEach((col, idx) => {
      const item = data[idx];
      col.classList.remove("is-payback", "is-profit");
      let statusLabel = "recovering cost";
      if (paybackYearIndex && item.year === paybackYearIndex) {
        col.classList.add("is-payback");
        statusLabel = "payback milestone";
      } else if (paybackYearIndex && item.year > paybackYearIndex) {
        col.classList.add("is-profit");
        statusLabel = "net surplus";
      }
      col.title = "Year " + item.year + ": " + formatINR(item.total) + " (" + statusLabel + ")";

      const valEl = col.querySelector(".vbar-val");
      if (valEl) valEl.textContent = formatCompactINR(item.total);
    });

    return cols.map((col, idx) => ({
      fill: col.querySelector(".vbar-fill"),
      scale: data[idx].total / safeMax,
      delay: idx * 45
    }));
  }

  /* ==========================================================================
     Mobile Navigation Drawer
     ========================================================================== */
  function initMobileMenu() {
    const toggle = document.getElementById("menu-toggle");
    const drawer = document.getElementById("mobile-drawer");
    if (!toggle || !drawer) return;

    function setOpen(open) {
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? "Close" : "Menu";
      drawer.hidden = !open;
      drawer.classList.toggle("is-open", open);
    }

    toggle.addEventListener("click", () => {
      const isOpen = toggle.getAttribute("aria-expanded") === "true";
      setOpen(!isOpen);
    });

    drawer.addEventListener("click", (e) => {
      if (e.target.closest("a")) setOpen(false);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  /* ==========================================================================
     Page 1: Home — Interactive Savings-Bar Comparison
     ========================================================================== */
  function initHomePage() {
    const stage = document.querySelector('[data-animate-bars="home"]');
    if (!stage) return;

    const presets = {
      small: {
        title: "2 BHK Home",
        bill: 3200,
        roofSqft: 300,
        fixedKw: 3,
        tariff: 8
      },
      medium: {
        title: "3 BHK Independent Home",
        bill: 5650,
        roofSqft: 500,
        fixedKw: 5,
        tariff: 8
      },
      large: {
        title: "Joint Family Residence",
        bill: 9200,
        roofSqft: 800,
        fixedKw: 8,
        tariff: 8
      }
    };

    const elTitle = document.getElementById("preset-title");
    const elRoof = document.getElementById("preset-roof");
    const elBigSaved = document.getElementById("preset-monthly-saved");
    const elSummary = document.getElementById("preset-summary");
    const elBeforeVal = document.getElementById("preset-before-val");
    const elAfterVal = document.getElementById("preset-after-val");
    const elSavedVal = document.getElementById("preset-saved-val");
    const elBarBefore = document.getElementById("preset-bar-before");
    const elBarAfter = document.getElementById("preset-bar-after");
    const elBarSaved = document.getElementById("preset-bar-saved");
    const elAnnual = document.getElementById("preset-annual-saved");
    const elPayback = document.getElementById("preset-payback");
    const elCo2 = document.getElementById("preset-co2");
    const elVchartSub = document.getElementById("preset-vchart-sub");
    const elVchart = document.getElementById("home-vchart");
    const elVlabels = document.getElementById("home-vchart-labels");
    const btnReplay = document.getElementById("replay-home-bars");
    const presetBtns = Array.from(document.querySelectorAll("[data-home-preset]"));

    let currentKey = "medium";
    let hasRevealed = false;
    let pendingVbars = [];
    let currentRes = null;

    function applyBars(animateFromZero) {
      if (!currentRes) return;
      const afterScale = currentRes.newBill / currentRes.bill;
      const savedScale = currentRes.monthlySaved / currentRes.bill;

      if (animateFromZero && !prefersReducedMotion()) {
        setBarScale(elBarBefore, 0, 0);
        setBarScale(elBarAfter, 0, 0);
        setBarScale(elBarSaved, 0, 0);
        pendingVbars.forEach((b) => setBarScale(b.fill, 0, 0));
        void stage.offsetWidth;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            setBarScale(elBarBefore, 1, 0);
            setBarScale(elBarAfter, afterScale, 90);
            setBarScale(elBarSaved, savedScale, 170);
            pendingVbars.forEach((b) => setBarScale(b.fill, b.scale, b.delay));
          });
        });
      } else {
        setBarScale(elBarBefore, 1, 0);
        setBarScale(elBarAfter, afterScale, 60);
        setBarScale(elBarSaved, savedScale, 120);
        pendingVbars.forEach((b) => setBarScale(b.fill, b.scale, b.delay));
      }
    }

    function renderPreset(key, shouldAnimate) {
      const p = presets[key] || presets.medium;
      currentKey = key;
      const res = calculateSolar({
        bill: p.bill,
        roofSqft: p.roofSqft,
        tariff: p.tariff,
        sunFactor: 1,
        includeSubsidy: true,
        fixedKw: p.fixedKw
      });
      currentRes = res;

      presetBtns.forEach((btn) => {
        const active = btn.dataset.homePreset === key;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });

      elTitle.textContent = p.title + " · " + res.kw + " kW";
      elRoof.textContent = "~" + res.roofUsed + " sq. ft. roof area";

      animateNumber(elBigSaved, res.monthlySaved, (v) => formatINR(v) + " / mo saved");
      elSummary.textContent =
        "Offsets roughly " +
        res.offsetPct +
        "% of a " +
        formatINR(res.bill) +
        " monthly electricity bill at ₹" +
        p.tariff.toFixed(2) +
        " per unit.";

      elBeforeVal.textContent = formatINR(res.bill);
      elAfterVal.textContent = formatINR(res.newBill);
      elSavedVal.textContent = formatINR(res.monthlySaved) + " (" + res.offsetPct + "%)";

      animateNumber(elAnnual, res.annualSavedYr1, formatINR);
      elPayback.textContent = res.paybackYears.toFixed(1) + " yrs";
      elCo2.textContent = res.co2Tonnes.toFixed(1) + " t / yr";
      elVchartSub.textContent =
        "Net system cost after " +
        formatINR(res.subsidy) +
        " subsidy: " +
        formatINR(res.netCost) +
        " · Payback in Year " +
        (res.paybackYearIndex || "—");

      const chartMax = Math.max(res.total10Yr, res.netCost * 1.1);
      pendingVbars = buildVerticalChart(
        elVchart,
        elVlabels,
        res.yearlyCumulative,
        chartMax,
        res.paybackYearIndex
      );

      if (shouldAnimate) {
        applyBars(false);
      }
    }

    renderPreset(currentKey, false);

    observeOnce(stage, () => {
      hasRevealed = true;
      applyBars(true);
    });

    presetBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        renderPreset(btn.dataset.homePreset, hasRevealed || true);
        hasRevealed = true;
      });
    });

    if (btnReplay) {
      btnReplay.addEventListener("click", () => {
        hasRevealed = true;
        applyBars(true);
      });
    }
  }

  /* ==========================================================================
     Page 2: How It Works — Daylight Flow Simulator, Tabs & Mix Bars
     ========================================================================== */
  function initHowPage() {
    const slider = document.getElementById("hour-slider");
    const hourDisplay = document.getElementById("hour-display");
    const sunGroup = document.getElementById("svg-sun-group");
    const sunCore = document.getElementById("svg-sun-core");
    const sunHalo = document.getElementById("svg-sun-halo");
    const wirePvInv = document.getElementById("wire-pv-inv");
    const wireInvHome = document.getElementById("wire-inv-home");
    const wireHomeMeter = document.getElementById("wire-home-meter");
    const wireMeterGrid = document.getElementById("wire-meter-grid");
    const gridLabel = document.getElementById("svg-grid-label");

    const readSolar = document.getElementById("read-solar");
    const readSolarNote = document.getElementById("read-solar-note");
    const readLoad = document.getElementById("read-load");
    const readLoadNote = document.getElementById("read-load-note");
    const readGrid = document.getElementById("read-grid");
    const readGridNote = document.getElementById("read-grid-note");
    const readMode = document.getElementById("read-mode");
    const modeText = document.getElementById("flow-mode-text");
    const presetBtns = Array.from(document.querySelectorAll("[data-hour-preset]"));

    function formatClock(h) {
      const hrs = Math.floor(h);
      const mins = Math.round((h - hrs) * 60);
      return String(hrs).padStart(2, "0") + ":" + String(mins).padStart(2, "0");
    }

    function periodLabel(h) {
      if (h < 9.5) return "Morning";
      if (h < 14.5) return "Solar noon";
      if (h < 18.5) return "Late afternoon";
      return "Evening / Night";
    }

    function homeLoadAt(h) {
      if (h < 7) return { kw: 0.9, note: "Fridge, lights, fans" };
      if (h < 9.5) return { kw: 2.2, note: "Water heater, kitchen, fans" };
      if (h < 14) return { kw: 1.3, note: "Fridge, fans, router" };
      if (h < 17.5) return { kw: 1.8, note: "Cooling, fans, study room" };
      if (h < 21.5) return { kw: 2.8, note: "Lighting, TV, dinner, AC" };
      return { kw: 1.9, note: "Bedroom AC, fans, fridge" };
    }

    function updateFlow(hour) {
      // Smooth sine bell from 06:00 to 18:30 (peak 4.2 kW on 5 kW plant at ~12:15)
      let solar = 0;
      const isDay = hour >= 6 && hour <= 18.5;
      if (isDay) {
        const t = (hour - 6) / 12.5;
        solar = Math.max(0, 4.2 * Math.sin(t * Math.PI));
      }

      const load = homeLoadAt(hour);
      const net = solar - load.kw; // positive = export, negative = import

      // Quadratic Bezier point on arc: P0=(90,155), P1=(460,-20), P2=(830,155)
      if (sunGroup) {
        if (isDay) {
          const t = Math.max(0, Math.min(1, (hour - 6) / 12.5));
          const x = (1 - t) * (1 - t) * 90 + 2 * (1 - t) * t * 460 + t * t * 830;
          const y = (1 - t) * (1 - t) * 155 + 2 * (1 - t) * t * -20 + t * t * 155;
          sunGroup.setAttribute("transform", "translate(" + x.toFixed(1) + ", " + y.toFixed(1) + ")");
          sunCore.setAttribute("fill", "#d97706");
          sunHalo.setAttribute("fill", "#f59e0b");
          sunHalo.setAttribute("fill-opacity", (0.12 + (solar / 4.2) * 0.22).toFixed(2));
        } else {
          sunGroup.setAttribute("transform", "translate(760, 74)");
          sunCore.setAttribute("fill", "#384a51");
          sunHalo.setAttribute("fill", "#5c8da8");
          sunHalo.setAttribute("fill-opacity", "0.14");
        }
      }

      hourDisplay.textContent = formatClock(hour) + " · " + periodLabel(hour);

      presetBtns.forEach((btn) => {
        const active = Math.abs(Number(btn.dataset.hourPreset) - hour) < 0.01;
        btn.classList.toggle("is-active", active);
      });

      const pvActive = solar >= 0.15;
      wirePvInv.setAttribute("stroke", pvActive ? "#d97706" : "#c7d1ca");
      wireInvHome.setAttribute("stroke", pvActive ? "#d97706" : "#c7d1ca");
      wirePvInv.classList.toggle("flow-path-animated", pvActive);
      wireInvHome.classList.toggle("flow-path-animated", pvActive);

      readMode.classList.remove("mode-export", "mode-balanced", "mode-import");

      if (net > 0.2) {
        wireHomeMeter.setAttribute("stroke", "#1d6b4f");
        wireMeterGrid.setAttribute("stroke", "#1d6b4f");
        wireHomeMeter.className.baseVal = "flow-path flow-path-animated";
        wireMeterGrid.className.baseVal = "flow-path flow-path-animated";
        gridLabel.textContent = "Exporting surplus →";
        gridLabel.setAttribute("fill", "#1d6b4f");

        readGrid.textContent = "+" + net.toFixed(1) + " kW";
        readGridNote.textContent = "Sent to grid as credit";
        readMode.textContent = "Exporting";
        readMode.classList.add("mode-export");
        modeText.textContent = "Surplus units bank for evening use.";
      } else if (net < -0.2) {
        wireHomeMeter.setAttribute("stroke", "#27536b");
        wireMeterGrid.setAttribute("stroke", "#27536b");
        wireHomeMeter.className.baseVal = "flow-path flow-path-reverse";
        wireMeterGrid.className.baseVal = "flow-path flow-path-reverse";
        gridLabel.textContent = "← Importing from grid";
        gridLabel.setAttribute("fill", "#27536b");

        readGrid.textContent = net.toFixed(1) + " kW";
        readGridNote.textContent = pvActive ? "Topping up solar" : "Drawing banked credits";
        readMode.textContent = pvActive ? "Shared supply" : "Grid import";
        readMode.classList.add("mode-import");
        modeText.textContent = pvActive
          ? "Solar and utility grid share your current load."
          : "Panels rest; net-meter credits cover your bill.";
      } else {
        wireHomeMeter.setAttribute("stroke", "#b45309");
        wireMeterGrid.setAttribute("stroke", "#b45309");
        wireHomeMeter.className.baseVal = "flow-path";
        wireMeterGrid.className.baseVal = "flow-path";
        gridLabel.textContent = "Balanced · near zero flow";
        gridLabel.setAttribute("fill", "#b45309");

        readGrid.textContent = "0.0 kW";
        readGridNote.textContent = "Generation matches demand";
        readMode.textContent = "Self-consuming";
        readMode.classList.add("mode-balanced");
        modeText.textContent = "Every watt produced runs directly inside the home.";
      }

      readSolar.textContent = solar.toFixed(1) + " kW";
      readSolarNote.textContent = pvActive
        ? Math.round((solar / 5) * 100) + "% of 5 kW rating"
        : "No daylight generation";
      readLoad.textContent = load.kw.toFixed(1) + " kW";
      readLoadNote.textContent = load.note;
    }

    if (slider) {
      updateFlow(Number(slider.value));
      slider.addEventListener("input", () => updateFlow(Number(slider.value)));
      presetBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          const val = Number(btn.dataset.hourPreset);
          slider.value = String(val);
          updateFlow(val);
        });
      });
    }

    // 24-hour energy mix bars
    const mixWrap = document.querySelector('[data-animate-bars="how-mix"]');
    if (mixWrap) {
      const fills = Array.from(mixWrap.querySelectorAll("[data-target-scale]"));
      observeOnce(mixWrap, () => {
        fills.forEach((fill, idx) => {
          setBarScale(fill, Number(fill.dataset.targetScale), idx * 110);
        });
      });
    }

    // System type tabs
    const tabs = Array.from(document.querySelectorAll("[data-sys-tab]"));
    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.sysTab;
        tabs.forEach((t) => {
          const active = t === tab;
          t.classList.toggle("is-active", active);
          t.setAttribute("aria-selected", String(active));
        });
        document.querySelectorAll(".tab-panel").forEach((panel) => {
          panel.classList.toggle("is-active", panel.id === "panel-" + target);
        });
      });
    });
  }

  /* ==========================================================================
     Page 3: Estimator Workbench
     ========================================================================== */
  function initEstimatorPage() {
    const form = document.getElementById("estimator-form");
    if (!form) return;

    const defaults = {
      bill: 4800,
      roofSqft: 460,
      tariff: 8,
      sunFactor: 1,
      includeSubsidy: true
    };

    const state = { ...defaults };
    let savedSnapshot = null;

    const inputBill = document.getElementById("input-bill");
    const rangeBill = document.getElementById("range-bill");
    const inputRoof = document.getElementById("input-roof");
    const rangeRoof = document.getElementById("range-roof");
    const toggleSubsidy = document.getElementById("toggle-subsidy");
    const tariffBtns = Array.from(document.querySelectorAll("[data-tariff]"));
    const sunBtns = Array.from(document.querySelectorAll("[data-sun]"));
    const sunHint = document.getElementById("sun-hint");

    const notice = document.getElementById("roof-cap-notice");
    const outKw = document.getElementById("out-kw");
    const outPanels = document.getElementById("out-panels");
    const outMonthlySaved = document.getElementById("out-monthly-saved");
    const outOffsetPct = document.getElementById("out-offset-pct");
    const outPayback = document.getElementById("out-payback");
    const out25yr = document.getElementById("out-25yr");
    const outAnnualBadge = document.getElementById("out-annual-badge");

    const estBeforeVal = document.getElementById("est-before-val");
    const estAfterVal = document.getElementById("est-after-val");
    const estSavedVal = document.getElementById("est-saved-val");
    const estBarBefore = document.getElementById("est-bar-before");
    const estBarAfter = document.getElementById("est-bar-after");
    const estBarHatch = document.getElementById("est-bar-hatch");
    const estBarSaved = document.getElementById("est-bar-saved");

    const estVchart = document.getElementById("est-vchart");
    const estVlabels = document.getElementById("est-vchart-labels");
    const estVchartSub = document.getElementById("est-vchart-sub");
    const est10yrTotal = document.getElementById("est-10yr-total");

    const ledGross = document.getElementById("led-gross");
    const ledSubsidy = document.getElementById("led-subsidy");
    const ledNet = document.getElementById("led-net");
    const ledYr1 = document.getElementById("led-yr1");
    const ledProfit = document.getElementById("led-profit");

    const seaSummerVal = document.getElementById("sea-summer-val");
    const seaWinterVal = document.getElementById("sea-winter-val");
    const seaMonsoonVal = document.getElementById("sea-monsoon-val");
    const seaBarSummer = document.getElementById("sea-bar-summer");
    const seaBarWinter = document.getElementById("sea-bar-winter");
    const seaBarMonsoon = document.getElementById("sea-bar-monsoon");

    const outCo2 = document.getElementById("out-co2");
    const outTrees = document.getElementById("out-trees");

    const compareBox = document.getElementById("compare-box");
    const compareTbody = document.getElementById("compare-tbody");
    const btnSave = document.getElementById("btn-save-snapshot");
    const btnClear = document.getElementById("btn-clear-snapshot");
    const btnReset = document.getElementById("btn-reset-est");
    const btnPrint = document.getElementById("btn-print-est");

    const sunHints = {
      "1": "Open south-facing terrace · ~4.2 kWh / kW / day",
      "0.86": "East–west tilt or brief morning/evening shade · ~3.6 kWh / kW / day",
      "0.72": "Nearby parapet, tank, or tree canopy shade · ~3.0 kWh / kW / day"
    };

    let lastResult = null;
    let firstRender = true;

    function renderComparison(current) {
      if (!savedSnapshot) {
        compareBox.classList.remove("is-visible");
        return;
      }
      compareBox.classList.add("is-visible");
      compareTbody.textContent = "";

      const rows = [
        ["Monthly bill input", formatINR(savedSnapshot.bill), formatINR(current.bill)],
        ["System size", savedSnapshot.kw + " kW (" + savedSnapshot.panels + " panels)", current.kw + " kW (" + current.panels + " panels)"],
        ["Net upfront cost", formatINR(savedSnapshot.netCost), formatINR(current.netCost)],
        ["Monthly savings", formatINR(savedSnapshot.monthlySaved) + " (" + savedSnapshot.offsetPct + "%)", formatINR(current.monthlySaved) + " (" + current.offsetPct + "%)"],
        ["Payback period", savedSnapshot.paybackYears.toFixed(1) + " yrs", current.paybackYears.toFixed(1) + " yrs"],
        ["25-year net gain", formatCompactINR(savedSnapshot.netProfit25Yr), formatCompactINR(current.netProfit25Yr)]
      ];

      rows.forEach((r) => {
        const tr = document.createElement("tr");
        const th = document.createElement("th");
        th.textContent = r[0];
        const td1 = document.createElement("td");
        td1.className = "tabular";
        td1.textContent = r[1];
        const td2 = document.createElement("td");
        td2.className = "tabular";
        td2.textContent = r[2];
        tr.appendChild(th);
        tr.appendChild(td1);
        tr.appendChild(td2);
        compareTbody.appendChild(tr);
      });
    }

    function update() {
      const res = calculateSolar(state);
      lastResult = res;

      notice.classList.toggle("is-visible", res.roofCapped);

      outKw.textContent = res.kw + " kW";
      outPanels.textContent = res.panels + " panels (540 Wp) · " + res.roofUsed + " sq. ft.";
      outMonthlySaved.textContent = formatINR(res.monthlySaved);
      outOffsetPct.textContent = res.offsetPct + "% bill offset · ~" + inrFormatter.format(res.monthlyGen) + " kWh/mo";
      outPayback.textContent = res.paybackYears.toFixed(1) + " yrs";
      out25yr.textContent = "25-yr net gain: " + formatCompactINR(res.netProfit25Yr);
      outAnnualBadge.textContent = formatINR(res.annualSavedYr1) + " saved / year";

      estBeforeVal.textContent = formatINR(res.bill);
      estAfterVal.textContent = formatINR(res.newBill);
      estSavedVal.textContent = formatINR(res.monthlySaved) + " (" + res.offsetPct + "%)";

      const afterScale = res.newBill / res.bill;
      const savedScale = res.monthlySaved / res.bill;

      const apply = () => {
        setBarScale(estBarBefore, 1, 0);
        setBarScale(estBarAfter, afterScale, firstRender ? 80 : 0);
        if (estBarHatch) {
          estBarHatch.style.setProperty("--hatch-scale", savedScale.toFixed(4));
        }
        setBarScale(estBarSaved, savedScale, firstRender ? 150 : 0);

        const chartMax = Math.max(res.total10Yr, res.netCost * 1.1);
        const vbars = buildVerticalChart(
          estVchart,
          estVlabels,
          res.yearlyCumulative,
          chartMax,
          res.paybackYearIndex
        );
        vbars.forEach((b) => setBarScale(b.fill, b.scale, firstRender ? b.delay : 0));

        const maxSeason = Math.max(1, res.seasonal.summer);
        setBarScale(seaBarSummer, res.seasonal.summer / maxSeason, firstRender ? 80 : 0);
        setBarScale(seaBarWinter, res.seasonal.winter / maxSeason, firstRender ? 140 : 0);
        setBarScale(seaBarMonsoon, res.seasonal.monsoon / maxSeason, firstRender ? 200 : 0);
      };

      if (firstRender && !prefersReducedMotion()) {
        requestAnimationFrame(() => requestAnimationFrame(apply));
        firstRender = false;
      } else {
        firstRender = false;
        apply();
      }

      estVchartSub.textContent = res.paybackYearIndex && res.paybackYearIndex <= 10
        ? "Cumulative savings recover your " + formatINR(res.netCost) + " net cost during Year " + res.paybackYearIndex + "."
        : "Net system cost: " + formatINR(res.netCost) + " (payback in ~" + res.paybackYears.toFixed(1) + " years).";
      est10yrTotal.textContent = "Year 10: " + formatCompactINR(res.total10Yr);

      ledGross.textContent = formatINR(res.grossCost);
      ledSubsidy.textContent = res.subsidy > 0 ? "− " + formatINR(res.subsidy) : "₹0 (not applied)";
      ledNet.textContent = formatINR(res.netCost);
      ledYr1.textContent = formatINR(res.annualSavedYr1);
      ledProfit.textContent = formatINR(res.netProfit25Yr);

      seaSummerVal.textContent = res.seasonal.summer.toFixed(1) + " kWh/day";
      seaWinterVal.textContent = res.seasonal.winter.toFixed(1) + " kWh/day";
      seaMonsoonVal.textContent = res.seasonal.monsoon.toFixed(1) + " kWh/day";

      outCo2.textContent = res.co2Tonnes.toFixed(1) + " tonnes / yr";
      outTrees.textContent = "~" + inrFormatter.format(res.trees) + " trees";

      renderComparison(res);
    }

    rangeBill.addEventListener("input", () => {
      state.bill = Number(rangeBill.value);
      inputBill.value = String(state.bill);
      update();
    });

    inputBill.addEventListener("input", () => {
      const val = Number(inputBill.value);
      if (Number.isFinite(val) && val >= 500) {
        state.bill = Math.min(25000, val);
        rangeBill.value = String(Math.min(18000, Math.max(1000, state.bill)));
        update();
      }
    });

    inputBill.addEventListener("blur", () => {
      const val = Math.max(1000, Math.min(18000, Number(inputBill.value) || defaults.bill));
      state.bill = val;
      inputBill.value = String(val);
      rangeBill.value = String(val);
      update();
    });

    rangeRoof.addEventListener("input", () => {
      state.roofSqft = Number(rangeRoof.value);
      inputRoof.value = String(state.roofSqft);
      update();
    });

    inputRoof.addEventListener("input", () => {
      const val = Number(inputRoof.value);
      if (Number.isFinite(val) && val >= 90) {
        state.roofSqft = Math.min(3000, val);
        rangeRoof.value = String(Math.min(1400, Math.max(120, state.roofSqft)));
        update();
      }
    });

    inputRoof.addEventListener("blur", () => {
      const val = Math.max(120, Math.min(1400, Number(inputRoof.value) || defaults.roofSqft));
      state.roofSqft = val;
      inputRoof.value = String(val);
      rangeRoof.value = String(val);
      update();
    });

    tariffBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tariff = Number(btn.dataset.tariff);
        tariffBtns.forEach((b) => {
          const active = b === btn;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-checked", String(active));
        });
        update();
      });
    });

    sunBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sunFactor = Number(btn.dataset.sun);
        sunBtns.forEach((b) => {
          const active = b === btn;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-checked", String(active));
        });
        sunHint.textContent = sunHints[btn.dataset.sun] || "";
        update();
      });
    });

    toggleSubsidy.addEventListener("change", () => {
      state.includeSubsidy = toggleSubsidy.checked;
      update();
    });

    btnSave.addEventListener("click", () => {
      if (!lastResult) return;
      savedSnapshot = { ...lastResult };
      btnSave.textContent = "Scenario Saved";
      setTimeout(() => {
        btnSave.textContent = "Save Scenario";
      }, 1500);
      renderComparison(lastResult);
    });

    btnClear.addEventListener("click", () => {
      savedSnapshot = null;
      compareBox.classList.remove("is-visible");
    });

    btnReset.addEventListener("click", () => {
      Object.assign(state, defaults);
      inputBill.value = String(defaults.bill);
      rangeBill.value = String(defaults.bill);
      inputRoof.value = String(defaults.roofSqft);
      rangeRoof.value = String(defaults.roofSqft);
      toggleSubsidy.checked = defaults.includeSubsidy;

      tariffBtns.forEach((b) => {
        const active = Number(b.dataset.tariff) === defaults.tariff;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-checked", String(active));
      });
      sunBtns.forEach((b) => {
        const active = Number(b.dataset.sun) === defaults.sunFactor;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-checked", String(active));
      });
      sunHint.textContent = sunHints[String(defaults.sunFactor)];
      update();
    });

    btnPrint.addEventListener("click", () => window.print());

    form.addEventListener("submit", (e) => e.preventDefault());

    update();
  }

  /* ==========================================================================
     Page 4: About — Community Scale Bars & FAQ Accordion
     ========================================================================== */
  function initAboutPage() {
    const wrap = document.querySelector('[data-animate-bars="community"]');
    const homeBtns = Array.from(document.querySelectorAll("[data-homes]"));

    if (wrap && homeBtns.length) {
      const elKwhVal = document.getElementById("comm-kwh-val");
      const elInrVal = document.getElementById("comm-inr-val");
      const elCo2Val = document.getElementById("comm-co2-val");
      const barKwh = document.getElementById("comm-bar-kwh");
      const barInr = document.getElementById("comm-bar-inr");
      const barCo2 = document.getElementById("comm-bar-co2");
      const elCap = document.getElementById("comm-capacity");
      const elTrees = document.getElementById("comm-trees");
      const el25yr = document.getElementById("comm-25yr");

      // Single 5 kW benchmark home (matches Estimator & Home defaults)
      const perHome = calculateSolar({
        bill: 5650,
        roofSqft: 500,
        tariff: 8,
        sunFactor: 1,
        includeSubsidy: true,
        fixedKw: 5
      });

      let currentCount = 10;
      let revealed = false;

      function renderCommunity(count, animateBars) {
        currentCount = count;
        homeBtns.forEach((btn) => {
          const active = Number(btn.dataset.homes) === count;
          btn.classList.toggle("is-active", active);
          btn.setAttribute("aria-pressed", String(active));
        });

        const totalMwh = (perHome.annualGen * count) / 1000;
        const totalInr = perHome.annualSavedYr1 * count;
        const totalCo2 = perHome.co2Tonnes * count;
        const totalTrees = perHome.trees * count;
        const total25 = perHome.total25Yr * count;

        elKwhVal.textContent =
          totalMwh < 10
            ? inrFormatter.format(Math.round(perHome.annualGen * count)) + " kWh / yr"
            : totalMwh.toFixed(1) + " MWh / yr";
        elInrVal.textContent =
          totalInr >= 100000
            ? formatCompactINR(totalInr) + " / yr"
            : formatINR(totalInr) + " / yr";
        elCo2Val.textContent = totalCo2.toFixed(1) + " tonnes / yr";

        elCap.textContent = inrFormatter.format(count * perHome.kw) + " kW";
        elTrees.textContent = "~" + inrFormatter.format(totalTrees) + " trees";
        el25yr.textContent = formatCompactINR(total25);

        if (animateBars) {
          // True proportional ratio against 100 homes, with tiny 1.5% floor at 1 home so the bar remains visible
          const ratio = Math.max(0.015, count / 100);
          setBarScale(barKwh, ratio, 0);
          setBarScale(barInr, ratio, 90);
          setBarScale(barCo2, ratio, 180);
        }
      }

      renderCommunity(currentCount, false);
      observeOnce(wrap, () => {
        revealed = true;
        renderCommunity(currentCount, true);
      });

      homeBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          revealed = true;
          renderCommunity(Number(btn.dataset.homes), true);
        });
      });
    }

    // FAQ accordion
    const triggers = Array.from(document.querySelectorAll(".faq-trigger"));
    triggers.forEach((btn) => {
      btn.addEventListener("click", () => {
        const panel = document.getElementById(btn.getAttribute("aria-controls"));
        if (!panel) return;
        const expanded = btn.getAttribute("aria-expanded") === "true";
        btn.setAttribute("aria-expanded", String(!expanded));
        panel.classList.toggle("is-open", !expanded);
      });
    });
  }

  /* ==========================================================================
     Bootstrap
     ========================================================================== */
  document.addEventListener("DOMContentLoaded", () => {
    initMobileMenu();
    const page = document.body.dataset.page;
    if (page === "home") initHomePage();
    if (page === "how") initHowPage();
    if (page === "estimator") initEstimatorPage();
    if (page === "about") initAboutPage();
  });
})();
