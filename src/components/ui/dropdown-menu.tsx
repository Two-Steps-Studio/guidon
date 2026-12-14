"use client"

import * as React from "react"
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu"
import { Check, ChevronRight, Circle } from "lucide-react"

import { SurfaceMotionProvider, SurfaceMotionTrigger, useSurfaceMotion, keepReopenedSurfaceFocus } from "@/components/ui/surface-motion"
import { dismissNestedSurface } from "@/components/ui/nested-surface"
import { cn } from "@/lib/utils"

// Radix opens the menu on `pointerdown`. On touch screens that fires at the
// start of every tap *and* every scroll gesture, and the follow-up
// pointerup/click lands on the freshly opened layer - so the menu flickers
// open and shut, or opens when the user only meant to scroll ("sometimes it
// shows, sometimes it doesn't"). For touch/pen we suppress Radix's
// pointerdown toggle and toggle on a stationary `pointerup` instead. WebKit
// can suppress the compatibility click after a cancelled touch pointerdown.
// Movement/cancellation discards the tap; mouse and keyboard stay with Radix.
const DropdownMenuToggleContext = React.createContext<
  ((open: boolean | ((prev: boolean) => boolean)) => void) | null
>(null)

function DropdownMenu({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  // Ordinary menus should not remove the page scrollbar or move fixed UI.
  // Callers can still opt into modal focus/scroll isolation explicitly.
  modal = false,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen)
  const isControlled = openProp !== undefined
  const open = isControlled ? openProp : uncontrolledOpen

  const setOpen = React.useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const value = typeof next === "function" ? next(open) : next
      if (value === open) return
      if (!isControlled) setUncontrolledOpen(value)
      onOpenChange?.(value)
    },
    [open, isControlled, onOpenChange]
  )

  return (
    <SurfaceMotionProvider>
      <DropdownMenuToggleContext.Provider value={setOpen}>
        <DropdownMenuPrimitive.Root
          data-slot="dropdown-menu"
          open={open}
          onOpenChange={setOpen}
          modal={modal}
          {...props}
        />
      </DropdownMenuToggleContext.Provider>
    </SurfaceMotionProvider>
  )
}

function DropdownMenuPortal({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return (
    <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
  )
}

function DropdownMenuTrigger({
  className,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onClick,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  const setOpen = React.useContext(DropdownMenuToggleContext)
  const tap = React.useRef<{ id: number; x: number; y: number } | null>(null)

  return (
    <SurfaceMotionTrigger>
      <DropdownMenuPrimitive.Trigger
        data-slot="dropdown-menu-trigger"
        className={cn("touch-manipulation", className)}
        onPointerDown={(event) => {
          onPointerDown?.(event)
          tap.current = null
          // preventDefault makes Radix skip its own pointerdown toggle.
          if (setOpen && !event.defaultPrevented && event.pointerType !== "mouse") {
            tap.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
            event.preventDefault()
          }
        }}
        onPointerMove={(event) => {
          onPointerMove?.(event)
          const start = tap.current
          if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) tap.current = null
        }}
        onPointerUp={(event) => {
          onPointerUp?.(event)
          const start = tap.current
          tap.current = null
          if (setOpen && start?.id === event.pointerId && !event.defaultPrevented && !props.disabled && Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 10) setOpen(previous => !previous)
        }}
        onPointerCancel={(event) => { onPointerCancel?.(event); tap.current = null }}
        onClick={onClick}
        {...props}
      />
    </SurfaceMotionTrigger>
  )
}

function DropdownMenuContent({
  className,
  sideOffset = 4,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onPointerDownOutside,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  const motion = useSurfaceMotion()
  return (
    <DropdownMenuPrimitive.Portal>
      <SurfaceMotionTrigger>
        <DropdownMenuPrimitive.Content
          data-slot="dropdown-menu-content"
          data-motion={motion}
          onEscapeKeyDown={event => {
            onEscapeKeyDown?.(event)
            dismissNestedSurface(event)
          }}
          onPointerDownOutside={event => {
            onPointerDownOutside?.(event)
            // A touch on the open menu's own trigger is not "outside": the
            // trigger's pointerup toggle closes it. Dismissing here too made
            // that toggle reopen it, so a second tap never closed the menu.
            const target = event.target instanceof Element ? event.target : null
            if (event.detail.originalEvent.pointerType !== "mouse" && target?.closest('[data-slot="dropdown-menu-trigger"][data-state="open"]')) event.preventDefault()
          }}
          onCloseAutoFocus={event => {
            onCloseAutoFocus?.(event)
            keepReopenedSurfaceFocus(event)
          }}
          sideOffset={sideOffset}
          className={cn(
            "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-lg border p-1 shadow-md overscroll-contain",
            className
          )}
          {...props}
        />
      </SurfaceMotionTrigger>
    </DropdownMenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return (
    <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "focus:bg-accent focus:text-accent-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:focus:text-destructive data-[variant=destructive]:*:[svg]:!text-destructive [&_svg:not([class*='text-'])]:text-muted-foreground relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      checked={checked}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <Check className="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <Circle className="size-2 fill-current" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(
        "px-2 py-1.5 text-sm font-medium data-[inset]:pl-8",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("bg-border -mx-1 my-1 h-px", className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "text-muted-foreground ml-auto text-xs tracking-widest",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSub({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        "focus:bg-accent focus:text-accent-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[inset]:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto size-4" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

function DropdownMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  const motion = useSurfaceMotion()
  return (
    <SurfaceMotionTrigger>
      <DropdownMenuPrimitive.SubContent
        data-slot="dropdown-menu-sub-content"
          data-motion={motion}
        className={cn(
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden rounded-lg border p-1 shadow-lg",
          className
        )}
        {...props}
      />
    </SurfaceMotionTrigger>
  )
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
