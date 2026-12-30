import type { ComponentProps, CSSProperties } from "react"

/** A range input with the part before the thumb filled in (controls.css). */
export function Slider({ value, min = 0, max = 100, style, ...props }: Omit<ComponentProps<"input">, "type" | "value" | "min" | "max"> & { value: number; min?: number; max?: number }) {
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0
  return <input type="range" value={value} min={min} max={max} style={{ "--fill": `${fill}%`, ...style } as CSSProperties} {...props} />
}
