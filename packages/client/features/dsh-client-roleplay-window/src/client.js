window.__ModuleLoader__.load({
  id: '@eleckoi/dsh-client-roleplay-window',
  factory(require) {
    const { createElement: h, Fragment, memo, useCallback, useLayoutEffect, useMemo, useRef, useState } = require('react')
    const empty = []
    const anchorSelector = ':scope > [data-chat-flow-key]:not([data-roleplay-window-placeholder])'

    function describeEntry(entry, node) {
      const location = node?.location
      const kind = node?.kind
      // A reasoning part has its own anchor. The response uses the original node key.
      const key = entry.groupPart && entry.groupPart !== 'response'
        ? JSON.stringify([entry.key, entry.groupPart]) : entry.key
      return {
        key,
        nodeKey: entry.key,
        turn: location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : undefined,
        kind,
        estimate: kind === 'user' ? 100 : kind === 'assistant-step' && entry.groupPart !== 'reasoning' ? 200 : 0,
      }
    }

    const Placeholders = memo(function Placeholders({ rows, from, to, sizes }) {
      const result = []
      for (let index = from; index < to; index++) {
        const row = rows[index]
        result.push(h('div', {
          key: row.key,
          'aria-hidden': 'true',
          'data-roleplay-window-placeholder': '',
          'data-chat-anchor-key': row.key,
          'data-chat-node-key': row.nodeKey,
          'data-chat-flow-key': row.key,
          'data-chat-flow-kind': row.kind,
          'data-chat-turn': row.turn,
          style: { height: sizes.get(row.key) ?? row.estimate, flexShrink: 0, marginBlock: 0, overflowAnchor: 'none' },
        }))
      }
      return result
    })

    // Direct children remain in scroll order, including the lightweight anchors.
    // Find each edge without measuring every mounted or hidden row on a scroll.
    function firstBeyond(elements, count, coordinate, edge) {
      let low = 0
      let high = count
      while (low < high) {
        const middle = (low + high) >>> 1
        if (elements[middle].getBoundingClientRect()[edge] <= coordinate) low = middle + 1
        else high = middle
      }
      return low
    }

    function indexAt(elements, count, start, step, indexes) {
      for (let index = start; index >= 0 && index < count; index += step) {
        const entry = indexes.get(elements[index].dataset.chatFlowKey)
        if (entry !== undefined) return entry
      }
      return undefined
    }

    function initialStart(rows, sizes) {
      let remaining = 2 * window.innerHeight
      let index = rows.length
      while (index > 0 && remaining > 0) {
        const row = rows[--index]
        remaining -= sizes.get(row.key) ?? row.estimate
      }
      return index
    }

    function hasReadingSelection(outlet) {
      const selection = outlet.ownerDocument.getSelection()
      return selection && !selection.isCollapsed
        && (outlet.contains(selection.anchorNode) || outlet.contains(selection.focusNode))
    }

    // RETIRE WHEN: the locked DSH ChatFlow windows the roleplay transcript and
    // Android long history, turn jumps, and streaming pass with the native flow.
    // Remove this plugin, its roleplay bridge and patch row, and the dedicated checks.
    // It only affects the mounted transcript while the built-in row is enabled.
    function WindowedFlow({ NativeFlow, ...props }) {
      const marker = useRef(null)
      const schedule = useRef(null)
      const observed = useRef(null)
      const sizes = useRef(new Map()).current
      const nodeStore = props.useChat(snapshot => snapshot.nodes)
      const canWindow = useMemo(() => typeof ResizeObserver === 'function'
        && props.entries.every(entry => entry.kind === 'node'), [props.entries])
      const rows = useMemo(() => canWindow
        ? props.entries.map(entry => describeEntry(entry, nodeStore.get(entry.key))) : empty,
      [canWindow, props.entries, nodeStore])
      const indexes = useMemo(() => new Map(rows.map((row, index) => [row.key, index])), [rows])
      const current = useRef({ rows, indexes })
      const [range, setRange] = useState(null)
      const [deleting, setDeleting] = useState(false)
      const start = range && indexes.get(range.first)
      const last = range && indexes.get(range.last)
      const validRange = start != null && last != null && start <= last
      const first = validRange ? start : initialStart(rows, sizes)
      const end = validRange ? last + 1 : rows.length
      const slice = useMemo(() => props.entries.slice(first, end), [props.entries, first, end])
      const renderWithoutOpening = useCallback((name, ...args) => name === 'conversation.chat.before'
        ? null : props.renderSlot(name, ...args), [props.renderSlot])

      useLayoutEffect(() => {
        current.current = { rows, indexes }
        for (const key of sizes.keys()) if (!indexes.has(key)) sizes.delete(key)
      }, [rows, indexes, sizes])

      useLayoutEffect(() => {
        const element = marker.current
        const outlet = element?.parentElement
        const panel = outlet?.closest('.chat-panel')
        const scroller = outlet?.closest('[data-conversation-scroll]')
        if (!outlet || !panel || !scroller || !canWindow) return
        const document = outlet.ownerDocument
        const view = document.defaultView
        let frame = 0

        function update() {
          frame = 0
          const isDeleting = panel.classList.contains('message-delete-mode')
          setDeleting(isDeleting)
          if (isDeleting || outlet.contains(document.activeElement) || hasReadingSelection(outlet)) return
          if (outlet.querySelector('.message-inline-editor, [data-slot="eleckoi.roleplay.message.editor"]:not(:empty)')) return
          const { rows, indexes } = current.current
          const children = outlet.children
          const count = children.length - 1 // The marker is the final child.
          const height = scroller.clientHeight
          if (rows.length === 0 || count === 0 || height === 0) return
          const top = scroller.getBoundingClientRect().top + scroller.clientTop
          const low = firstBeyond(children, count, top - height, 'bottom')
          const high = firstBeyond(children, count, top + 2 * height, 'top')
          const first = indexAt(children, count, low, 1, indexes) ?? indexAt(children, count, count - 1, -1, indexes)
          const last = indexAt(children, count, high - 1, -1, indexes) ?? first
          if (first === undefined || last === undefined || last < first) return
          const next = { first: rows[first].key, last: rows[last].key }
          setRange(value => value?.first === next.first && value.last === next.last ? value : next)
        }

        function queue() {
          if (!frame) frame = view.requestAnimationFrame(update)
        }

        const observer = new view.ResizeObserver(entries => {
          for (const { target } of entries) {
            const key = target.dataset.chatFlowKey
            if (key === undefined || !current.current.indexes.has(key)) continue
            const css = view.getComputedStyle(target)
            const margin = (parseFloat(css.marginTop) || 0) + (parseFloat(css.marginBottom) || 0)
            sizes.set(key, Math.max(0, target.getBoundingClientRect().height + margin))
          }
          queue()
        })
        const rowsObserved = new Set()
        observed.current = { observer, rowsObserved, outlet }
        observer.observe(scroller)
        const modeObserver = new view.MutationObserver(queue)
        modeObserver.observe(panel, { attributes: true, attributeFilter: ['class'] })
        schedule.current = queue
        scroller.addEventListener('scroll', queue, { passive: true })
        outlet.addEventListener('focusout', queue)
        document.addEventListener('selectionchange', queue)
        queue()
        return () => {
          if (frame) view.cancelAnimationFrame(frame)
          observer.disconnect()
          modeObserver.disconnect()
          scroller.removeEventListener('scroll', queue)
          outlet.removeEventListener('focusout', queue)
          document.removeEventListener('selectionchange', queue)
          schedule.current = null
          observed.current = null
        }
      }, [canWindow, sizes])

      useLayoutEffect(() => {
        const active = observed.current
        if (!active) return
        const { observer, rowsObserved, outlet } = active
        const next = new Set(outlet.querySelectorAll(anchorSelector))
        for (const row of rowsObserved) if (!next.has(row)) observer.unobserve(row)
        for (const row of next) if (!rowsObserved.has(row)) observer.observe(row)
        active.rowsObserved = next
        schedule.current?.()
      }, [rows, first, end, deleting])

      const windowing = canWindow && !deleting
      const hasTail = windowing && end < rows.length
      const hasTailControls = hasTail && (props.pendingInputs.length > 0 || props.runningStatusTarget)
      const native = !windowing ? props : hasTail ? { ...props, entries: slice, pendingInputs: empty, runningStatusTarget: null }
        : { ...props, entries: slice }
      // The rewind can remove the last grouped reply. Keep the opening slot
      // and native rows mounted when that switches the windowing mode.
      return h(Fragment, null,
        h(Fragment, { key: 'opening' }, props.renderSlot('conversation.chat.before', {})),
        windowing && h(Placeholders, { rows, from: 0, to: first, sizes }),
        h(NativeFlow, { ...native, renderSlot: renderWithoutOpening, key: 'visible' }),
        hasTail && h(Placeholders, { rows, from: end, to: hasTailControls ? rows.length - 1 : rows.length, sizes }),
        hasTailControls && h(NativeFlow, { ...props, entries: props.entries.slice(-1), key: 'pending',
          renderSlot: renderWithoutOpening,
        }),
        canWindow && h('span', { ref: marker, hidden: true, 'aria-hidden': 'true' }),
      )
    }

    return {
      apply(ctx) {
        ctx.provide('eleckoiRoleplayWindow', { Flow: WindowedFlow })
      },
    }
  },
})
