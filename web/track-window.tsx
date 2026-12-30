import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

// Reserve the height of omitted rows so both the document scrollbar and a
// nested queue keep their positions. Only shift the window in blocks.
const block = 20
export function TrackWindow({
  count,
  row,
  current,
  jump = 0,
}: {
  count: number
  row: (i: number) => ReactNode
  current?: number
  jump?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState({ from: 0, to: 80 })
  const nested = current !== undefined
  useLayoutEffect(() => {
    const el = ref.current!
    const container = nested ? el.parentElement! : null
    const target = container ?? window
    const height = () =>
      parseInt(getComputedStyle(el).getPropertyValue('--row-height'))
    if (container && current !== undefined && current >= 0) {
      const top = current * height()
      if (
        top < container.scrollTop ||
        top + height() > container.scrollTop + container.clientHeight
      )
        container.scrollTop = Math.max(
          0,
          top - container.clientHeight / 2 + height() / 2,
        )
    }
    if (count <= 120) return
    function update() {
      const top = container
        ? container.scrollTop
        : -el.getBoundingClientRect().top
      const size = container ? container.clientHeight : window.innerHeight
      const group = height() * block
      const from = Math.max(0, Math.floor(top / group) - 1) * block
      const to = Math.max(1, Math.ceil((top + size) / group) + 1) * block
      setRange((prev) =>
        prev.from === from && prev.to === to ? prev : { from, to },
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(container ?? document.body)
    target.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      target.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [count, current, jump, nested])
  const from = count <= 120 ? 0 : Math.min(range.from, count)
  const to = count <= 120 ? count : Math.min(count, range.to)
  return (
    <div
      className="track-window"
      ref={ref}
      style={{
        paddingTop: 'calc(var(--row-height) * ' + from + ')',
        paddingBottom: 'calc(var(--row-height) * ' + (count - to) + ')',
      }}
    >
      {Array.from({ length: to - from }, (_, i) => row(i + from))}
    </div>
  )
}
