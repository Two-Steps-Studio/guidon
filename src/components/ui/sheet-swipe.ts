"use client"

import * as React from "react"
import { animate } from "motion"

import { useReducedMotionPreference } from "@/lib/use-reduced-motion"

type Sample = { at: number; offset: number }
type Gesture = { id: number; x: number; y: number; locked: boolean; base: number; samples: Sample[] }

/** Rubber-band past the open edge: the further the drag, the less it follows. */
export function rubberband(overshoot: number, size: number, constant = 0.55) {
  return (overshoot * size * constant) / (size + constant * Math.abs(overshoot))
}

/** Where a flick at `velocity` px/s comes to rest (scroll-style exponential decay). */
export function projectedOffset(offset: number, velocity: number, rate = 0.99) {
  return offset + ((velocity / 1000) * rate) / (1 - rate)
}

const SKIP = 'input, textarea, select, [contenteditable="true"], [data-no-sheet-swipe]'

function scrollsSideways(target: Element, root: Element) {
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true
  }
  return false
}

/**
 * Touch swipe toward a side sheet's edge closes it: the sheet follows the
 * finger 1:1, the overlay dims with it, and the release velocity carries
 * into the close (or the spring back), so there is no seam.
 */
export function useSheetSwipe(side: string | null | undefined, close: () => void) {
  const reduceMotion = useReducedMotionPreference()
  const gesture = React.useRef<Gesture | null>(null)
  // The running settle and the offset on screen, so a new touch can catch the sheet mid-flight.
  const settling = React.useRef<{ stop: () => void } | null>(null)
  const shown = React.useRef(0)
  const direction = side === "left" ? -1 : side === "right" ? 1 : 0

  if (!direction) return {}

  // The overlay is rendered right before the content in the same portal.
  const overlayOf = (el: HTMLElement) => {
    const prev = el.previousElementSibling
    return prev instanceof HTMLElement && prev.dataset.slot === "sheet-overlay" ? prev : null
  }

  const paint = (el: HTMLElement, offset: number) => {
    shown.current = offset
    el.style.transform = `translateX(${offset * direction}px)`
    const overlay = overlayOf(el)
    if (overlay) overlay.style.opacity = String(1 - Math.max(0, offset) / el.offsetWidth)
  }

  const settle = (el: HTMLElement, from: number, to: number, velocity: number, done?: () => void) => {
    if (reduceMotion) { paint(el, to); done?.(); return }
    settling.current = animate(from, to, {
      type: "spring", bounce: 0, duration: 0.35, velocity,
      onUpdate: value => paint(el, value),
      onComplete: () => { settling.current = null; done?.() },
    })
  }

  return {
    onPointerDown(event: React.PointerEvent<HTMLElement>) {
      if (event.pointerType === "mouse" || !event.isPrimary) return
      const target = event.target as Element
      if (target.closest(SKIP) || scrollsSideways(target, event.currentTarget)) return
      // Grabbing the sheet while it springs back stops it where it is.
      const caught = settling.current !== null && shown.current !== 0
      settling.current?.stop()
      settling.current = null
      gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, locked: caught, base: caught ? shown.current : 0, samples: [] }
      // Already held: track both ways from here, no direction test.
      if (caught) event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove(event: React.PointerEvent<HTMLElement>) {
      const g = gesture.current
      if (!g || g.id !== event.pointerId) return
      const dx = event.clientX - g.x
      const dy = event.clientY - g.y
      if (!g.locked) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return
        // Only a sideways move toward the edge is ours; anything else stays a scroll or tap.
        if (Math.abs(dx) <= Math.abs(dy) || Math.sign(dx) !== direction) { gesture.current = null; return }
        g.locked = true
        g.x = event.clientX
        event.currentTarget.setPointerCapture(event.pointerId)
        event.currentTarget.style.transition = "none"
      }
      const el = event.currentTarget
      const raw = g.base + (event.clientX - g.x) * direction
      const offset = raw < 0 ? rubberband(raw, el.offsetWidth) : raw
      g.samples = [...g.samples.filter(s => event.timeStamp - s.at < 100), { at: event.timeStamp, offset }]
      paint(el, offset)
    },
    onPointerUp(event: React.PointerEvent<HTMLElement>) {
      const g = gesture.current
      gesture.current = null
      if (!g?.locked || g.id !== event.pointerId) return
      const el = event.currentTarget
      const last = g.samples[g.samples.length - 1]
      const first = g.samples[0]
      const offset = last?.offset ?? g.base
      const velocity = last && first && last.at > first.at && event.timeStamp - last.at < 100
        ? ((last.offset - first.offset) / (last.at - first.at)) * 1000
        : 0
      if (projectedOffset(offset, velocity) > el.offsetWidth / 2) {
        settle(el, offset, el.offsetWidth, velocity, () => {
          // Already off-screen: skip the CSS exit slide so it doesn't replay from 0.
          el.dataset.motion = "none"
          const overlay = overlayOf(el)
          if (overlay) overlay.dataset.motion = "none"
          close()
        })
      } else {
        settle(el, offset, 0, velocity, () => { el.style.transform = ""; el.style.transition = "" })
      }
    },
    onPointerCancel(event: React.PointerEvent<HTMLElement>) {
      const g = gesture.current
      gesture.current = null
      if (!g?.locked) return
      const el = event.currentTarget
      shown.current = 0
      el.style.transform = ""
      el.style.transition = ""
      const overlay = overlayOf(el)
      if (overlay) overlay.style.opacity = ""
    },
  }
}
