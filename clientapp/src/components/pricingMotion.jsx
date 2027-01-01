import React, { useEffect, useRef, useSyncExternalStore } from 'react'
import './pricingMotion.css'

const motionQuery = '(prefers-reduced-motion: reduce)'
const mouseQuery = '(hover: hover) and (pointer: fine)'
const subscribers = new Set()
let stopPolicy

// Numeric, stable snapshot for useSyncExternalStore. SSR starts without animation.
export function suiteMotionSnapshot() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 0
  const root = document.documentElement
  const animate = !document.hidden && !window.matchMedia(motionQuery).matches
  const micro = root.dataset.vcMicro !== 'off' && root.dataset.vm !== 'off' && !root.hasAttribute('data-vm-lite')
  return (animate ? 1 : 0) | (animate && micro ? 2 : 0)
}

function subscribePolicy(notify) {
  subscribers.add(notify)
  if (!stopPolicy && typeof window !== 'undefined') {
    const media = window.matchMedia(motionQuery)
    const publish = () => subscribers.forEach(fn => fn())
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(publish) : null
    media.addEventListener?.('change', publish)
    if (!media.addEventListener) media.addListener?.(publish)
    document.addEventListener('visibilitychange', publish)
    observer?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-vm', 'data-vc-micro', 'data-vm-lite'] })
    stopPolicy = () => {
      media.removeEventListener?.('change', publish)
      if (!media.removeEventListener) media.removeListener?.(publish)
      document.removeEventListener('visibilitychange', publish)
      observer?.disconnect()
    }
  }
  return () => {
    subscribers.delete(notify)
    if (!subscribers.size && stopPolicy) { stopPolicy(); stopPolicy = undefined }
  }
}

export function useSuiteMotionPolicy() {
  return useSyncExternalStore(subscribePolicy, suiteMotionSnapshot, () => 0)
}

const chromeControls = '.vsky-topbar :is(button.vsky-nav-tab,button.vefx-trigger-btn,button.vsky-hamburger,.vsky-brand,button.vc-top-btn,.topbar-user-btn,.topbar-logout-btn), .pricing-reference button.btn'
export function usePricingChrome(enabled) {
  const policy = useSuiteMotionPolicy()
  const rootRef = useRef(null)
  useEffect(() => {
    const root = rootRef.current
    const header = root?.querySelector(':scope > .vsky-topbar')
    if (!enabled || !root || !header) return undefined
    const rootStyle = root.style
    const name = '--pricing-chrome-height'
    const original = rootStyle.getPropertyValue(name)
    const measure = () => {
      const value = Math.ceil(header.getBoundingClientRect().height) + 'px'
      if (value !== rootStyle.getPropertyValue(name)) rootStyle.setProperty(name, value)
    }
    measure()
    const size = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    size?.observe(header)
    window.addEventListener('resize', measure, { passive: true })
    const allowed = window.matchMedia(mouseQuery)
    let frame = 0, target = null, x = 0, y = 0
    function paint() {
      frame = 0
      if (!target?.isConnected || !allowed.matches || !(suiteMotionSnapshot() & 2)) return
      const rect = target.getBoundingClientRect()
      target.style.setProperty('--suite-x', (x - rect.left) + 'px')
      target.style.setProperty('--suite-y', (y - rect.top) + 'px')
    }
    function move(e) {
      if (e.pointerType === 'touch' || !allowed.matches || !(suiteMotionSnapshot() & 2)) return
      target = e.target.closest?.(chromeControls)
      if (!target || !root.contains(target) || target.matches(':disabled,[aria-disabled="true"]')) return
      x = e.clientX; y = e.clientY
      if (!frame) frame = window.requestAnimationFrame(paint)
    }
    const stop = subscribePolicy(() => {
      if (!(suiteMotionSnapshot() & 2) && frame) { window.cancelAnimationFrame(frame); frame = 0 }
    })
    root.addEventListener('pointermove', move, { passive: true })
    return () => {
      stop()
      root.removeEventListener('pointermove', move)
      window.removeEventListener('resize', measure)
      size?.disconnect()
      if (frame) window.cancelAnimationFrame(frame)
      if (original) rootStyle.setProperty(name, original); else rootStyle.removeProperty(name)
    }
  }, [enabled])
  return { ref: rootRef, motion: (policy & 2) ? "on" : "off" }
}


/* Only real pending state from authentication or the accepted report owner.
   No fabricated amount, percentage, completion or automatic retry. */
export function PricingPending({ full = false, label, announce = true }) {
  const policy = useSuiteMotionPolicy()
  return <div className={"pricing-pending " + (full ? "pricing-pending-full" : "pricing-pending-inline")} data-pricing-pending={(policy & 2) ? "on" : "off"} role={announce ? "status" : undefined} aria-live={announce ? "polite" : undefined}>
    <svg className="pricing-pending-mark" viewBox="0 0 60 60" fill="none" aria-hidden="true" focusable="false">
      <circle className="pricing-pending-track" cx="30" cy="30" r="25" />
      <circle className="pricing-pending-arc" cx="30" cy="30" r="25" strokeDasharray="34 124" />
      {full && <g stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round"><path d="M19 39V21m0 18h23M23 35l6-8 5 4 7-10m-5 0h5v5" /></g>}
    </svg>
    <div>{full && <strong>MiniPricing</strong>}<span>{label}</span></div>
  </div>
}

export function pricingReferenceRoute(location) {
  const views = new URLSearchParams(location.search).getAll("view")
  return /^\/simulator\/?$/i.test(location.pathname) && views.length === 1 && views[0] === "reference"
}
