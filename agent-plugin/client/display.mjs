// Shared by DSH workspaces. Keep appearance independent of journal and model data.
export function useDshDisplay(React, pluginId, firstTheme = 'glacier') {
  const create = React.createElement
  const themes = {
    cinnabar: '朱砂印', apricot: '杏陶', beeswax: '蜜蜡', moss: '苔笺',
    tide: '潮汐', glacier: '冰川', amethyst: '紫晶',
  }
  const storage = `dsh.${pluginId}.appearance.v1`
  const [prefs, setPrefs] = React.useState(() => {
    let saved
    try { saved = JSON.parse(localStorage.getItem(storage)) } catch { /* Local storage may be unavailable. */ }
    const fallback = Object.hasOwn(themes, firstTheme) ? firstTheme : 'glacier'
    return {
      theme: Object.hasOwn(themes, saved?.theme) ? saved.theme : fallback,
      mode: saved?.mode === 'project' ? 'project' : 'daily',
    }
  })
  const [temporary, setTemporary] = React.useState(false)

  function choose(change) {
    const next = { ...prefs, ...change }
    setPrefs(next)
    try {
      localStorage.setItem(storage, JSON.stringify(next))
      setTemporary(false)
    } catch { setTemporary(true) }
  }

  function modeButton(key, label) {
    return create('button', {
      type: 'button', 'aria-pressed': prefs.mode === key, 'aria-label': label + '模式',
      'data-dsh-mode-option': key, onClick: () => choose({ mode: key }),
    }, label)
  }

  return {
    rootProps: { 'data-dsh-theme': prefs.theme, 'data-dsh-mode': prefs.mode },
    controls: create('div', { 'data-dsh-part': 'display' },
      create('div', { role: 'group', 'aria-label': '显示模式', 'data-dsh-part': 'modes' },
        modeButton('daily', '日常'), modeButton('project', '投屏')),
      create('select', {
        'aria-label': '外观主题', title: '外观主题', value: prefs.theme,
        onChange: event => choose({ theme: event.target.value }),
      }, Object.entries(themes).map(([key, title]) => create('option', { key, value: key }, title))),
      temporary && create('span', { role: 'status', 'data-dsh-state': 'attention' }, '显示设置仅本次有效')),
  }
}

// Fullscreen is transient and belongs to this workspace, never the saved conversation.
// Keep a stable parent in the top layer so subflows and the native edit dialog still work.
export function useCanvasFullscreen(React, workspace) {
  const [mode, setMode] = React.useState('')
  const pending = React.useRef(false)
  const previous = React.useRef(null)

  async function leave() {
    const area = workspace.current
    if (!area || pending.current) return
    if (document.fullscreenElement === area) {
      pending.current = true
      try { await document.exitFullscreen() }
      catch { if (document.fullscreenElement === area) return }
      finally { pending.current = false }
    }
    setMode('')
  }

  async function enter() {
    const area = workspace.current
    if (!area || pending.current) return
    const stage = area.querySelector('.sfa-stage')
    const messages = area.querySelector('.sfa-messages')
    previous.current = { stage, x: stage.scrollLeft, y: stage.scrollTop, top: area.scrollTop,
      frame: stage.dataset.layoutFrame, layout: stage.dataset.layoutRevision,
      revision: area.closest('[data-revision]')?.dataset.revision,
      messages, chatY: messages.scrollTop, zoom: area.querySelector('.sfa-zoom-value').textContent }
    if (!document.fullscreenElement && document.fullscreenEnabled && area.requestFullscreen) {
      pending.current = true
      try {
        await area.requestFullscreen()
        if (document.fullscreenElement === area) {
          setMode('screen')
          return
        }
      } catch { /* Embedded DSH windows may decline native fullscreen. */ }
      finally { pending.current = false }
    }
    if (area === workspace.current) setMode('window')
  }

  React.useLayoutEffect(() => {
    const area = workspace.current
    if (!mode) {
      const saved = previous.current
      if (!saved) return
      previous.current = null
      area.scrollTop = saved.top
      const unchanged = area.closest('[data-revision]')?.dataset.revision === saved.revision
      if (unchanged && saved.messages.isConnected) saved.messages.scrollTop = saved.chatY
      // A drag can add a large working margin. Old offsets would land in that empty space.
      if (unchanged && saved.stage.isConnected && saved.stage.dataset.layoutFrame === saved.frame
          && saved.stage.dataset.layoutRevision === saved.layout
          && area.querySelector('.sfa-zoom-value').textContent === saved.zoom) {
        saved.stage.scrollLeft = saved.x
        saved.stage.scrollTop = saved.y
      }
      if (!area.querySelector('dialog[open]')) {
        const editor = area.querySelector('[data-inline-edit] textarea')
        ;(editor || area.querySelector('[data-canvas-expand]'))?.focus({ preventScroll: true })
      }
      return
    }
    // A manual popover escapes the host's clipped/translated sidebar containers.
    if (mode === 'window' && area.showPopover) {
      area.setAttribute('popover', 'manual')
      try { area.showPopover() } catch { area.removeAttribute('popover') }
    }
    area.scrollTop = 0
    const editor = area.querySelector('[data-inline-edit] textarea')
    ;(editor || area.querySelector('[data-canvas-expand]'))?.focus({ preventScroll: true })
    function changed() {
      if (mode === 'screen' && document.fullscreenElement !== area) setMode('')
    }
    function escape(event) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || area.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      void leave()
    }
    document.addEventListener('fullscreenchange', changed)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('keydown', escape)
      document.removeEventListener('fullscreenchange', changed)
      if (area.hasAttribute('popover')) area.removeAttribute('popover')
    }
  }, [mode, workspace])

  return { mode, toggle: mode ? leave : enter }
}
