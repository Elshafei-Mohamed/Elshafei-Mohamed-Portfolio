import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";
import { fetchVisitCount } from "../lib/goatcounter";
import { getPageViewCount } from "../lib/pageviews";

const TOOLTIP_GAP = 10;
const VIEWPORT_MARGIN = 12;
const TOOLTIP_MAX_WIDTH = 340;
const HOVER_DELAY_MS = 200;
const HIDE_GRACE_MS = 120;
const OPEN_EVENT = "stat-tooltip:open";

/**
 * A single statistic card with an attached bilingual tooltip.
 *
 * The tooltip lives in the top layer via the Popover API (and is portaled to
 * `document.body` as a no-dependency fallback), so it is never clipped by the
 * hero's `overflow-hidden` or the `.rise` transform containing block. Hover
 * uses an intentional 800ms delay; touch taps and keyboard focus are immediate.
 * Positioning is measured on open and updated on scroll/resize so it stays
 * inside the viewport and flips below the card when there is not enough room
 * above.
 */
function StatCard({
  titleAr,
  titleEn,
  descriptionAr,
  descriptionEn,
  label,
  source,
  display,
  loaded,
  cardClassName,
}) {
  const tooltipId = useId();
  const cardRef = useRef(null);
  const tooltipRef = useRef(null);
  const showTimer = useRef(null);
  const hideTimer = useRef(null);
  const pointerTypeRef = useRef(null);
  const suppressFocusRef = useRef(false);
  const supportsPopoverRef = useRef(false);

  const [open, setOpen] = useState(false);

  const clearShowTimer = useCallback(() => {
    if (showTimer.current !== null) {
      clearTimeout(showTimer.current);
      showTimer.current = null;
    }
  }, []);

  const clearHideTimer = useCallback(() => {
    if (hideTimer.current !== null) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    clearShowTimer();
    clearHideTimer();
  }, [clearShowTimer, clearHideTimer]);

  const positionTooltip = useCallback(() => {
    const card = cardRef.current;
    const tip = tooltipRef.current;
    if (!card || !tip) return;

    const rect = card.getBoundingClientRect();
    // clientWidth/Height exclude the page scrollbar, so clamping never pushes
    // the tooltip under or past the visible viewport edge.
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const width = Math.min(TOOLTIP_MAX_WIDTH, viewportWidth - VIEWPORT_MARGIN * 2);
    tip.style.setProperty("--tip-width", `${Math.round(width)}px`);

    const height = tip.getBoundingClientRect().height || 180;
    const cardCenter = rect.left + rect.width / 2;

    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(cardCenter - width / 2, viewportWidth - VIEWPORT_MARGIN - width),
    );
    const arrowX = Math.max(16, Math.min(cardCenter - left, width - 16));

    const above = rect.top - TOOLTIP_GAP - height;
    const below = rect.bottom + TOOLTIP_GAP + height;
    const placeBelow =
      above < VIEWPORT_MARGIN && below <= viewportHeight - VIEWPORT_MARGIN;
    const top = Math.max(
      VIEWPORT_MARGIN,
      Math.min(placeBelow ? below : above, viewportHeight - VIEWPORT_MARGIN - height),
    );

    tip.style.setProperty("--tip-left", `${Math.round(left)}px`);
    tip.style.setProperty("--tip-top", `${Math.round(top)}px`);
    tip.style.setProperty("--tip-arrow-x", `${Math.round(arrowX)}px`);
    tip.dataset.placement = placeBelow ? "bottom" : "top";
  }, []);

  const hideTooltip = useCallback(() => {
    clearTimers();
    const tip = tooltipRef.current;
    if (supportsPopoverRef.current) {
      if (tip?.matches(":popover-open")) tip.hidePopover();
    }
    setOpen(false);
  }, [clearTimers]);

  const showTooltip = useCallback(() => {
    clearTimers();
    const tip = tooltipRef.current;
    if (!tip) return;

    document.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: tip }));
    if (supportsPopoverRef.current) {
      if (!tip.matches(":popover-open")) {
        // `manual` avoids light-dismiss firing on pointerdown before a touch
        // tap's click, which would make tap-to-toggle re-open immediately.
        try {
          tip.showPopover({ source: cardRef.current });
        } catch {
          tip.showPopover();
        }
      }
    }
    setOpen(true);
    positionTooltip();
  }, [clearTimers, positionTooltip]);

  const scheduleShow = useCallback(() => {
    clearTimers();
    showTimer.current = setTimeout(showTooltip, HOVER_DELAY_MS);
  }, [clearTimers, showTooltip]);

  const scheduleHide = useCallback(() => {
    clearTimers();
    hideTimer.current = setTimeout(hideTooltip, HIDE_GRACE_MS);
  }, [clearTimers, hideTooltip]);

  useEffect(() => {
    const tip = tooltipRef.current;
    if (!tip) return undefined;

    const supports =
      Object.hasOwn(HTMLElement.prototype, "popover") &&
      typeof tip.showPopover === "function";
    supportsPopoverRef.current = supports;
    tip.setAttribute(
      supports ? "popover" : "data-fallback",
      supports ? "manual" : "true",
    );

    // `toggle` does not bubble; listen on the popover so programmatic close
    // stays in sync with `aria-expanded`.
    const onToggle = () => {
      const isOpen = tip.matches(":popover-open");
      setOpen(isOpen);
      if (isOpen) positionTooltip();
    };
    tip.addEventListener("toggle", onToggle);

    return () => {
      tip.removeEventListener("toggle", onToggle);
      clearTimers();
      if (supports && tip.matches(":popover-open")) tip.hidePopover();
    };
  }, [clearTimers, positionTooltip]);

  useEffect(() => {
    const onPeerOpen = (event) => {
      if (event.detail !== tooltipRef.current) hideTooltip();
    };
    document.addEventListener(OPEN_EVENT, onPeerOpen);
    return () => document.removeEventListener(OPEN_EVENT, onPeerOpen);
  }, [hideTooltip]);

  useEffect(() => {
    if (!open) return undefined;

    const update = () => positionTooltip();
    const onPointerDown = (event) => {
      if (
        !cardRef.current?.contains(event.target) &&
        !tooltipRef.current?.contains(event.target)
      ) {
        hideTooltip();
      }
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        suppressFocusRef.current = true;
        hideTooltip();
      }
    };
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, hideTooltip, positionTooltip]);

  const tooltip = createPortal(
    <div
      id={tooltipId}
      ref={tooltipRef}
      role="tooltip"
      className="stat-tooltip"
      data-open={open ? "true" : undefined}
      onPointerEnter={clearTimers}
      onPointerLeave={scheduleHide}
    >
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
        <span
          dir="rtl"
          lang="ar"
          className="font-sans text-[13px] font-semibold normal-case tracking-normal"
        >
          {titleAr}
        </span>
        <span aria-hidden="true" className="text-faint">
          |
        </span>
        <span dir="ltr" lang="en">
          {titleEn}
        </span>
      </p>
      <p
        dir="rtl"
        lang="ar"
        className="mt-2 font-sans text-xs leading-[1.8] text-primary/90"
      >
        {descriptionAr}
      </p>
      <p
        dir="ltr"
        lang="en"
        className="mt-1.5 text-[11px] leading-relaxed text-secondary"
      >
        {descriptionEn}
      </p>
    </div>,
    document.body,
  );

  return (
    <>
      <button
        ref={cardRef}
        type="button"
        aria-describedby={tooltipId}
        aria-expanded={open}
        aria-controls={tooltipId}
        onPointerEnter={(event) => {
          pointerTypeRef.current = event.pointerType;
          if (event.pointerType !== "touch") {
            if (open) clearTimers();
            else scheduleShow();
          }
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") scheduleHide();
        }}
        onPointerDown={(event) => {
          pointerTypeRef.current = event.pointerType;
        }}
        onClick={(event) => {
          // Hover already opens on pointer devices; touch taps and keyboard
          // activation toggle immediately.
          if (event.detail !== 0 && pointerTypeRef.current !== "touch") return;
          if (open) hideTooltip();
          else showTooltip();
        }}
        onFocus={() => {
          // Keyboard focus (not touch tap focus) reveals the tooltip.
          if (!suppressFocusRef.current && cardRef.current?.matches(":focus-visible")) {
            showTooltip();
          }
        }}
        onBlur={() => {
          suppressFocusRef.current = false;
          scheduleHide();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            suppressFocusRef.current = true;
            hideTooltip();
            event.stopPropagation();
          }
        }}
        className={`group relative cursor-help rounded-lg ${cardClassName}`}
      >
        <Info
          size={12}
          strokeWidth={1.75}
          aria-hidden="true"
          className="absolute right-1 top-1 text-faint transition-colors duration-150 group-focus-visible:text-accent/80"
        />
        <span
          className="font-mono text-3xl font-bold leading-none tracking-tight text-white tabular-nums [text-shadow:0_0_18px_rgba(224,141,79,0.4)] sm:text-4xl"
          aria-label={`${label}: ${loaded ? display : "loading"}`}
        >
          {loaded ? display : "…"}
        </span>
        <span className="mt-2 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-white sm:text-sm">
          {label}
        </span>
        <span className="mt-1 text-[11px] leading-snug text-muted">
          {source}
        </span>
      </button>
      {tooltip}
    </>
  );
}

/**
 * Portfolio traffic card showing two independent, clearly labeled stats:
 *
 *  - Unique Visitors (GoatCounter): site-wide unique visitors. Read-only here;
 *    GoatCounter's own script (initialized in src/main.jsx) handles tracking.
 *    This value is cached by GoatCounter and may lag by up to ~4 hours.
 *  - Total Page Views (Cloudflare D1): increments once per genuine document
 *    page load via POST /api/pageview. Refreshes and repeat visits count again.
 *
 * The card always renders. If either source is unavailable, its value shows an
 * em dash ("—") so a placeholder is never mistaken for real data and no
 * fabricated number is ever displayed. Failures in one source do not affect
 * the other or the rest of the portfolio.
 */
function VisitCounter() {
  const [uniqueVisitors, setUniqueVisitors] = useState(null);
  const [pageViews, setPageViews] = useState(null);
  const [uniqueLoaded, setUniqueLoaded] = useState(false);
  const [viewsLoaded, setViewsLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;

    // GoatCounter: read-only fetch of unique visitors (no increment here).
    fetchVisitCount()
      .then((value) => {
        if (cancelled) return;
        if (value !== null) setUniqueVisitors(value);
      })
      .catch(() => {
        // Never break the UI; leave as unavailable ("—").
      })
      .finally(() => {
        if (!cancelled) setUniqueLoaded(true);
      });

    // D1 page views: registers this document load once (memoized in
    // pageviews.js so StrictMode double-invokes / remounts do NOT double-count)
    // and returns the updated total from the same POST response.
    getPageViewCount()
      .then((value) => {
        if (cancelled) return;
        if (typeof value === "number" && Number.isFinite(value)) {
          setPageViews(value);
        }
      })
      .catch(() => {
        // Never break the UI; leave as unavailable ("—").
      })
      .finally(() => {
        if (!cancelled) setViewsLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const formatNumber = (value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    return value.toLocaleString("en-US");
  };

  return (
    <div className="rise mt-12 flex justify-center lg:mt-16">
      <div className="relative w-full max-w-2xl overflow-hidden rounded-2xl border border-line bg-raised px-5 py-5 [box-shadow:0_0_0_1px_rgba(224,141,79,0.06),0_20px_45px_-28px_rgba(0,0,0,0.9),0_0_30px_-12px_rgba(224,141,79,0.4)] sm:px-8 sm:py-6">
        {/* Restrained orange hairline across the top edge */}
        <span
          className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent"
          aria-hidden="true"
        />

        <p className="mb-4 text-center font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-muted sm:text-xs">
          Portfolio traffic
        </p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-0">
          <StatCard
            titleAr="الزوار الفريدون"
            titleEn="Unique Visitors"
            descriptionAr="يتم احتساب الزائر مرة واحدة فقط، حتى لو دخل الموقع أكثر من مرة، طالما تم التعرف عليه باعتباره نفس الزائر."
            descriptionEn="Each recognized visitor is counted only once, even if they visit the website multiple times."
            label="Unique visitors"
            source="Distinct people (GoatCounter)"
            display={uniqueVisitors ?? "—"}
            loaded={uniqueLoaded}
            cardClassName="flex flex-col items-center justify-center px-2 py-1 text-center sm:border-r sm:border-line sm:pr-8"
          />
          <StatCard
            titleAr="إجمالي مشاهدات الصفحات"
            titleEn="Total Page Views"
            descriptionAr="يتم احتساب كل مرة يتم فيها تحميل الصفحة كمشاهدة جديدة، حتى لو كان نفس الشخص قد زار الموقع من قبل."
            descriptionEn="Every page load is counted as a new view, even when the same person visits the website repeatedly."
            label="Total page views"
            source="Every page load (Cloudflare D1)"
            display={formatNumber(pageViews) ?? "—"}
            loaded={viewsLoaded}
            cardClassName="flex flex-col items-center justify-center px-2 py-1 text-center sm:pl-8"
          />
        </div>

        <p className="mt-4 text-center text-[10px] leading-relaxed text-faint">
          Unique visitors and total page views are measured separately. Reloads count as new page views.
        </p>
      </div>
    </div>
  );
}

export default React.memo(VisitCounter);
