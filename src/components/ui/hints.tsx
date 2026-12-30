"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { cn } from "@/lib/utils"

const DELAY_MS = 400
const GAP = 6

type Hint = { text: string; anchor: DOMRect; error: boolean }
type Field = HTMLInputElement | HTMLTextAreaElement

/** Which of our messages explains why the browser refuses this field. */
function problem({ validity, type }: Field) {
  if (validity.valueMissing) return type === "checkbox" ? "missingCheck" : type === "radio" ? "missingChoice" : "missing"
  if (validity.typeMismatch) return type === "email" ? "email" : "url"
  if (validity.tooShort) return "tooShort"
  if (validity.rangeUnderflow) return "min"
  if (validity.rangeOverflow) return "max"
  if (validity.badInput) return "number"
  if (validity.patternMismatch || validity.stepMismatch) return "format"
  return null
}

/**
 * The app's own bubbles in place of two the browser draws: the tooltip of a
 * `title` attribute, and "Please fill out this field" when a form is sent
 * with a field the browser refuses. One host for the whole app
 * (layout.tsx), so neither needs any code where it is used.
 */
export function HintHost() {
  const t = useTranslations("formHints")
  const [hint, setHint] = useState<Hint | null>(null)
  const bubble = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let timer = 0
    // The element whose title is taken away while the pointer is on it, so
    // the browser shows none of its own.
    let hovered: { element: Element; title: string } | null = null
    let refused: { element: Element; description: string | null } | null = null

    const leave = () => {
      window.clearTimeout(timer)
      if (hovered && !hovered.element.hasAttribute("title")) hovered.element.setAttribute("title", hovered.title)
      hovered = null
    }
    const hide = () => {
      leave()
      if (refused?.description) refused.element.setAttribute("aria-description", refused.description)
      else refused?.element.removeAttribute("aria-description")
      refused = null
      setHint(null)
    }
    const over = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || !(event.target instanceof Element) || refused) return
      const element = event.target.closest("[title]:not(iframe)")
      if (hovered?.element.contains(event.target) && !(element && hovered.element.contains(element))) return
      if (hovered) hide()
      const title = element?.getAttribute("title")
      if (!element || !title) return
      hovered = { element, title }
      element.removeAttribute("title")
      timer = window.setTimeout(() => {
        if (element.isConnected) setHint({ text: title, anchor: element.getBoundingClientRect(), error: false })
      }, DELAY_MS)
    }
    const out = (event: PointerEvent) => {
      if (hovered && !(event.relatedTarget instanceof Node && hovered.element.contains(event.relatedTarget))) hide()
    }
    const invalid = (event: Event) => {
      const field = event.target as Field
      const found = problem(field)
      const { min = "", max = "" } = field as HTMLInputElement
      const text = found ? t(found, { min: found === "tooShort" ? field.minLength : min, max }) : field.validationMessage
      event.preventDefault()
      // Every refused field reports itself; the first one in the form speaks.
      const first = Array.from(field.form?.elements ?? [field]).find((element) => (element as Field).willValidate && !(element as Field).validity.valid)
      if (first !== field || !text) return
      hide()
      field.focus()
      // A custom control hands focus to its visible button.
      const target = document.activeElement ?? field
      target.scrollIntoView({ block: "nearest" })
      refused = { element: target, description: target.getAttribute("aria-description") }
      target.setAttribute("aria-description", text)
      // After the scroll event of scrollIntoView, which would hide it.
      timer = window.setTimeout(() => setHint({ text, anchor: target.getBoundingClientRect(), error: true }), 60)
    }

    const listeners: [string, (event: never) => void][] = [
      ["pointerover", over], ["pointerout", out], ["invalid", invalid],
      ["pointerdown", hide], ["keydown", hide], ["input", hide], ["scroll", () => { if (bubble.current) hide() }],
    ]
    for (const [name, listener] of listeners) document.addEventListener(name, listener as EventListener, true)
    window.addEventListener("resize", hide)
    return () => {
      hide()
      for (const [name, listener] of listeners) document.removeEventListener(name, listener as EventListener, true)
      window.removeEventListener("resize", hide)
    }
  }, [t])

  // Under the anchor, or above it when there is no room; never off screen.
  useLayoutEffect(() => {
    const element = bubble.current
    if (!element || !hint) return
    const { width, height } = element.getBoundingClientRect()
    const { anchor } = hint
    const below = anchor.bottom + GAP
    const left = hint.error ? anchor.left : anchor.left + anchor.width / 2 - width / 2
    element.style.top = `${below + height > window.innerHeight ? Math.max(GAP, anchor.top - height - GAP) : below}px`
    element.style.left = `${Math.max(GAP, Math.min(left, window.innerWidth - width - GAP))}px`
  }, [hint])

  if (!hint) return null
  return (
    <div
      ref={bubble}
      role={hint.error ? "alert" : "tooltip"}
      data-hint={hint.error ? "error" : "title"}
      className={cn(
        "pointer-events-none fixed left-0 top-0 z-[100] w-max max-w-xs whitespace-pre-line break-words rounded-md px-3 py-1.5 text-xs shadow-md animate-in fade-in-0",
        hint.error ? "border border-destructive bg-popover font-medium text-popover-foreground" : "bg-primary text-primary-foreground",
      )}
    >
      {hint.text}
    </div>
  )
}
