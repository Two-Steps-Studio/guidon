import * as React from "react"

/**
 * What a custom control (Select, DatePicker) submits in a plain <form>. When
 * required it is a real, visually hidden field, so an empty one stops the
 * submission like any other; the browser's focus on it goes to `control`.
 */
export const FormValue = React.forwardRef<HTMLInputElement, {
  name?: string
  value: string
  required?: boolean
  disabled?: boolean
  control: React.RefObject<HTMLElement | null>
}>(({ name, value, required, disabled, control }, ref) => {
  if (!required) return name ? <input ref={ref} type="hidden" name={name} value={value} /> : null
  return (
    <input
      ref={ref}
      name={name}
      value={value}
      required
      disabled={disabled}
      onChange={() => {}}
      onFocus={() => control.current?.focus()}
      tabIndex={-1}
      aria-hidden
      className="sr-only"
    />
  )
})
FormValue.displayName = "FormValue"
