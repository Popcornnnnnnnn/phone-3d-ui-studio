import { useEffect, useId, useRef, useState } from 'react'

export interface StudioSelectOption {
  value: string
  label: string
  meta?: string
}

interface StudioSelectProps {
  options: readonly StudioSelectOption[]
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  prefix?: string
  variant?: 'hud' | 'drawer' | 'dock'
  placement?: 'bottom' | 'top'
  align?: 'left' | 'right'
  className?: string
}

export function StudioSelect({
  options,
  value,
  onChange,
  ariaLabel,
  prefix,
  variant = 'drawer',
  placement = 'bottom',
  align = 'left',
  className = '',
}: StudioSelectProps) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLUListElement>(null)
  const listboxId = useId()

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  )
  const selectedOption = options[selectedIndex] ?? options[0]

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleFocusIn = (event: FocusEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('focusin', handleFocusIn)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('focusin', handleFocusIn)
    }
  }, [open])

  useEffect(() => {
    if (!open || variant !== 'drawer') return
    const frame = window.requestAnimationFrame(() => {
      menuRef.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, variant])

  const openMenu = (initialIndex = selectedIndex) => {
    setActiveIndex(Math.max(0, Math.min(options.length - 1, initialIndex)))
    setOpen(true)
  }

  const commitIndex = (index: number) => {
    const chosen = options[index]
    if (!chosen) return
    if (chosen.value !== value) onChange(chosen.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (options.length === 0) return

    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        openMenu(selectedIndex)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        openMenu(selectedIndex)
      }
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
      return
    }
    if (event.key === 'Tab') {
      setOpen(false)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((prev) => (prev + 1) % options.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((prev) => (prev - 1 + options.length) % options.length)
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      setActiveIndex(0)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      setActiveIndex(options.length - 1)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      commitIndex(activeIndex)
    }
  }

  const triggerClasses = [
    'studio-select-trigger',
    `is-${variant}`,
    variant === 'hud' ? 'igloo-bracket-btn' : '',
    open ? 'is-open' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const activeOptionId = open ? `${listboxId}-opt-${activeIndex}` : undefined

  return (
    <div
      ref={rootRef}
      className={
        'studio-select' +
        ` is-variant-${variant}` +
        (open ? ' is-open' : '') +
        (className ? ` ${className}` : '')
      }
    >
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        className={triggerClasses}
        onClick={() => {
          if (open) setOpen(false)
          else openMenu(selectedIndex)
        }}
        onKeyDown={handleKeyDown}
      >
        {prefix && <span className="studio-select-prefix">{prefix}</span>}
        <span className="studio-select-value">{selectedOption?.label ?? ''}</span>
        <svg
          className={'studio-select-chevron' + (open ? ' is-open' : '')}
          width="8"
          height="5"
          viewBox="0 0 8 5"
          fill="none"
          aria-hidden="true"
        >
          <path d="M1 1l3 3 3-3" stroke="currentColor" strokeWidth="1.35" strokeLinecap="square" />
        </svg>
      </button>

      {open && (
        <ul
          ref={menuRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          className={
            'studio-select-menu' +
            ` is-${variant}` +
            ` is-place-${placement}` +
            ` is-align-${align}`
          }
        >
          {options.map((opt, index) => {
            const isSelected = opt.value === value
            const isActive = index === activeIndex
            return (
              <li
                key={opt.value}
                id={`${listboxId}-opt-${index}`}
                role="option"
                aria-selected={isSelected}
                className={
                  'studio-select-option' +
                  (isSelected ? ' is-selected' : '') +
                  (isActive ? ' is-active' : '')
                }
                onMouseEnter={() => setActiveIndex(index)}
                onPointerDown={(event) => {
                  event.preventDefault()
                  commitIndex(index)
                }}
              >
                <span className="studio-select-mark" aria-hidden="true">
                  {isSelected ? '■' : '·'}
                </span>
                <span className="studio-select-option-label">{opt.label}</span>
                {opt.meta && <span className="studio-select-option-meta">{opt.meta}</span>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
