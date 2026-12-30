"use client"

import * as React from "react"
import { ChevronDown, ChevronUp } from "lucide-react"
import { cn } from "@/lib/utils"
import { Input, type InputProps } from "@/components/ui/input"

/** A number field with Guidon's own arrows. `className` sizes the whole field. */
export function NumberInput({ className, disabled, ...props }: Omit<InputProps, "type">) {
  const ref = React.useRef<HTMLInputElement>(null)

  const step = (direction: 1 | -1) => {
    const input = ref.current
    if (!input) return
    // stepUp() refuses step="any"; whole steps then.
    const any = input.step === "any"
    if (any) input.step = "1"
    if (direction === 1) input.stepUp()
    else input.stepDown()
    if (any) input.step = "any"
    // Changed from code: tell React and the form, as typing would.
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }

  return (
    <span className={cn("relative block h-9 w-full", className)}>
      <Input ref={ref} type="number" disabled={disabled} className="h-full pr-7" {...props} />
      {/* Mouse only: the field itself already steps with the arrow keys. */}
      <span aria-hidden className="absolute inset-y-px right-px flex w-6 flex-col overflow-hidden rounded-r-[calc(var(--radius-lg)-1px)] border-l border-input">
        {([1, -1] as const).map((direction) => (
          <button
            key={direction}
            type="button"
            tabIndex={-1}
            disabled={disabled}
            onClick={() => step(direction)}
            className="flex flex-1 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          >
            {direction === 1 ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
          </button>
        ))}
      </span>
    </span>
  )
}
