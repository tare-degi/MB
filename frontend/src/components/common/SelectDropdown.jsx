import { useEffect, useId, useMemo, useRef, useState } from 'react'
import './SelectDropdown.css'

const normalizeOption = option => {
  if (typeof option === 'string' || typeof option === 'number') {
    return { value: String(option), label: String(option), icon: null, disabled: false }
  }

  return {
    value: String(option.value ?? option.label ?? ''),
    label: String(option.label ?? option.value ?? ''),
    icon: option.icon ?? null,
    disabled: Boolean(option.disabled),
  }
}

function renderIcon(icon, size = 16) {
  if (!icon) return null
  if (typeof icon === 'function') {
    const Icon = icon
    return <Icon size={size} aria-hidden="true" />
  }
  return icon
}

export default function SelectDropdown({
  label,
  placeholder = 'Select an option',
  value = '',
  options = [],
  onChange,
  disabled = false,
  error = '',
  searchable,
  icon,
  required = false,
  clearable = false,
  className = '',
  name,
  id,
}) {
  const generatedId = useId()
  const controlId = id ?? `select-${generatedId}`
  const labelId = `${controlId}-label`
  const valueId = `${controlId}-value`
  const listboxId = `${controlId}-listbox`
  const errorId = `${controlId}-error`
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const searchRef = useRef(null)
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeValue, setActiveValue] = useState(null)
  const normalizedOptions = useMemo(() => options.map(normalizeOption), [options])
  const errorMessage = typeof error === 'string' ? error : error ? 'Please select a valid option.' : ''
  const selectedOption = normalizedOptions.find(option => option.value === String(value))
  const useSearch = searchable ?? normalizedOptions.length >= 10
  const filteredOptions = useMemo(() => {
    const searchTerm = query.trim().toLocaleLowerCase()
    if (!useSearch || !searchTerm) return normalizedOptions
    return normalizedOptions.filter(option => option.label.toLocaleLowerCase().includes(searchTerm))
  }, [normalizedOptions, query, useSearch])
  const activeIndex = useMemo(() => {
    const isEnabled = option => option && !option.disabled
    if (activeValue !== null) {
      const manualIndex = filteredOptions.findIndex(option => option.value === activeValue)
      if (manualIndex >= 0 && isEnabled(filteredOptions[manualIndex])) return manualIndex
    }
    const selectedIndex = filteredOptions.findIndex(option => option.value === String(value))
    if (selectedIndex >= 0 && isEnabled(filteredOptions[selectedIndex])) return selectedIndex
    return filteredOptions.findIndex(option => !option.disabled)
  }, [activeValue, filteredOptions, value])
  const activeOption = filteredOptions[activeIndex]
  const describedBy = errorMessage ? errorId : undefined

  useEffect(() => {
    if (!isOpen) return undefined
    const closeOnOutsidePointer = event => {
      if (!rootRef.current?.contains(event.target)) closeMenu()
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer)
  }, [isOpen])

  useEffect(() => {
    if (isOpen && useSearch) searchRef.current?.focus()
  }, [isOpen, useSearch])

  function closeMenu({ restoreFocus = false } = {}) {
    setIsOpen(false)
    setQuery('')
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus())
  }

  function openMenu(direction = 1) {
    if (disabled) return
    const selected = normalizedOptions.find(option => option.value === String(value))
    let seed = selected?.value ?? null
    if (!selected) {
      if (direction < 0) {
        for (let index = normalizedOptions.length - 1; index >= 0; index -= 1) {
          if (!normalizedOptions[index].disabled) {
            seed = normalizedOptions[index].value
            break
          }
        }
      } else {
        seed = normalizedOptions.find(option => !option.disabled)?.value ?? null
      }
    }
    setActiveValue(seed)
    setIsOpen(true)
  }

  function chooseOption(option) {
    if (!option || option.disabled) return
    onChange?.(option.value, option)
    closeMenu({ restoreFocus: true })
  }

  function moveActive(direction) {
    if (!filteredOptions.length) return
    let index = activeIndex
    for (let count = 0; count < filteredOptions.length; count += 1) {
      index = (index + direction + filteredOptions.length) % filteredOptions.length
      if (!filteredOptions[index].disabled) {
        setActiveValue(filteredOptions[index].value)
        return
      }
    }
  }

  function handleTriggerKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!isOpen) openMenu(event.key === 'ArrowUp' ? -1 : 1)
      else moveActive(event.key === 'ArrowUp' ? -1 : 1)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (isOpen) chooseOption(activeOption)
      else openMenu()
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault()
      closeMenu({ restoreFocus: true })
    }
  }

  function handleSearchKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveActive(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      chooseOption(activeOption)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeMenu({ restoreFocus: true })
    } else if (event.key === 'Tab') {
      closeMenu()
    }
  }

  return <div className={`select-dropdown ${className}`.trim()} ref={rootRef}>
    {label && <span className="select-dropdown-label" id={labelId}>{label}{required && <span aria-hidden="true"> *</span>}</span>}
      <div className={`select-dropdown-control${isOpen ? ' is-open' : ''}${disabled ? ' is-disabled' : ''}${errorMessage ? ' has-error' : ''}`}>
      {icon && <span className="select-dropdown-prefix" aria-hidden="true">{renderIcon(icon, 17)}</span>}
      <button
        ref={triggerRef}
        id={controlId}
        type="button"
        className="select-dropdown-trigger"
        role="combobox"
        aria-labelledby={label ? `${labelId} ${valueId}` : undefined}
        aria-label={!label ? placeholder : undefined}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-activedescendant={isOpen && activeOption ? `${controlId}-option-${activeIndex}` : undefined}
        aria-required={required || undefined}
        aria-invalid={Boolean(errorMessage) || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => isOpen ? closeMenu() : openMenu()}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className={`select-dropdown-value${selectedOption ? '' : ' is-placeholder'}`} id={valueId}>{selectedOption?.label ?? placeholder}</span>
        <svg className="select-dropdown-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {clearable && selectedOption && !disabled && <button className="select-dropdown-clear" type="button" aria-label={`Clear ${label ?? 'selection'}`} onClick={() => onChange?.('', null)}>×</button>}
      <div className="select-dropdown-menu" data-open={isOpen} aria-hidden={!isOpen} inert={!isOpen}>
        {useSearch && <div className="select-dropdown-search"><input ref={searchRef} type="search" value={query} onChange={event => { setQuery(event.target.value); setActiveValue(null) }} onKeyDown={handleSearchKeyDown} placeholder={`Search ${label?.toLowerCase() ?? 'options'}`} aria-label={`Search ${label?.toLowerCase() ?? 'options'}`} tabIndex={isOpen ? 0 : -1} /></div>}
        <div className="select-dropdown-options" id={listboxId} role="listbox" aria-labelledby={label ? labelId : undefined}>
          {filteredOptions.length ? filteredOptions.map((option, index) => <div
            className={`select-dropdown-option${index === activeIndex ? ' is-active' : ''}${option.disabled ? ' is-disabled' : ''}`}
            id={`${controlId}-option-${index}`}
            role="option"
            aria-selected={option.value === String(value)}
            aria-disabled={option.disabled || undefined}
            key={option.value}
            onMouseDown={event => event.preventDefault()}
            onMouseEnter={() => setActiveValue(option.value)}
            onClick={() => chooseOption(option)}
          >
            {option.icon && <span className="select-dropdown-option-icon" aria-hidden="true">{renderIcon(option.icon, 16)}</span>}
            <span>{option.label}</span>
            {option.value === String(value) && <svg className="select-dropdown-check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>}
          </div>) : <p className="select-dropdown-empty">No matching options</p>}
        </div>
      </div>
    </div>
    {errorMessage && <span className="select-dropdown-error" id={errorId} role="alert">{errorMessage}</span>}
    {name && <input type="hidden" name={name} value={value} />}
  </div>
}
