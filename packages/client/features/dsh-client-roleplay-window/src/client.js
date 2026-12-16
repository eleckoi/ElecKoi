window.__ModuleLoader__.load({
  id: '@eleckoi/dsh-client-roleplay-window',
  factory(require) {
    const { createElement: h, Fragment, memo, useCallback, useLayoutEffect, useMemo, useRef, useState } = require('react')
    const empty = []
    const anchorSelector = ':scope > [data-chat-flow-key]:not([data-roleplay-window-placeholder])'

    // The official ChatNodeSeat gives split reasoning its own position and keeps
    // the original Node key for the response.
    function nodeAnchor(entry) {
      return entry.groupPart && entry.groupPart !== 'response'
        ? JSON.stringify([entry.key, entry.groupPart]) : entry.key
    }

    function describeEntry(entry, nodes) {
      if (entry.kind === 'group') {
        return { key: entry.key, group: true, estimate: 200 }
      }
      const node = nodes.get(entry.key)
      const location = node?.location
      const kind = node?.kind
      const key = nodeAnchor(entry)
      return {
        key,
        nodeKey: entry.key,
        turn: location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : undefined,
        kind,
        estimate: kind === 'user' ? 100 : kind === 'assistant-step' && entry.groupPart !== 'reasoning' ? 200 : 0,
      }
    }

    function placeholder({ key, anchor, group, nodeKey, kind, turn, height }, children) {
      return h('div', { key,
        'aria-hidden': 'true',
        'data-roleplay-window-placeholder': '',
        'data-chat-anchor-key': anchor,
        'data-chat-group-key': group,
        'data-chat-node-key': nodeKey,
        'data-chat-flow-key': key,
        'data-chat-flow-kind': kind,
        'data-chat-turn': turn,
        style: { height, position: 'relative', flexShrink: 0, marginBlock: 0, overflowAnchor: 'none' },
      }, children)
    }

    const GroupPlaceholder = memo(function GroupPlaceholder({ groupKey, height, useChatGroup }) {
      // Only watch the official anchors. Group summary and streaming body
      // updates do not change the position of this offscreen row.
      const members = useChatGroup(groupKey, group => group?.members)
      const turn = useChatGroup(groupKey, group => group?.data.turn)
      const anchors = members?.map(member => {
        const anchor = nodeAnchor(member)
        return h('span', { key: anchor, 'data-chat-anchor-key': anchor, 'data-chat-node-key': member.key,
          style: { position: 'absolute', top: 0, width: 0, height: 0, pointerEvents: 'none' } })
      })
      return placeholder({ key: groupKey, anchor: `group:${groupKey}`, group: groupKey, turn, height }, anchors)
    })

    const Placeholders = memo(function Placeholders({ rows, from, to, sizes, useChatGroup }) {
      const result = []
      for (let index = from; index < to; index++) {
        const row = rows[index]
        const height = sizes.get(row.key) ?? row.estimate
        result.push(row.group
          ? h(GroupPlaceholder, { key: row.key, groupKey: row.key, height, useChatGroup })
          : placeholder({ ...row, anchor: row.key, height }))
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

    // The reply and its process portal can sit many screens apart. Only walk
    // siblings of the boundary turn, using DSH's turn even on group placeholders.
    // No extra layout reads or history scan on scroll/streaming resize.
    function turnEdge(element, step, indexes) {
      let entry = indexes.get(element?.dataset.chatFlowKey)
      const turn = element?.dataset.chatTurn
      if (entry === undefined || turn === undefined) return entry
      const sibling = step < 0 ? 'previousElementSibling' : 'nextElementSibling'
      for (let row = element[sibling]; row?.dataset.chatTurn === turn; row = row[sibling]) {
        const index = indexes.get(row.dataset.chatFlowKey)
        if (index !== undefined) entry = index
      }
      return entry
    }

    function indexAt(elements, count, start, step, indexes) {
      for (let index = start; index >= 0 && index < count; index += step) {
        const entry = turnEdge(elements[index], -step, indexes)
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

    function flowRow(outlet, node) {
      if (!node || node === outlet || !outlet.contains(node)) return null
      while (node.parentNode !== outlet) node = node.parentNode
      return node.nodeType === 1 ? node : null
    }

    // Observe only rows being restored, only until the last pending document
    // settles. No per-scroll measurement or long-lived document subscription.
    function releaseRow(row, reservations) {
      const pending = reservations.get(row)
      if (!pending) return
      pending.disconnect()
      reservations.delete(row)
      row.removeAttribute('data-roleplay-reserved')
      row.style.removeProperty('--roleplay-reserved-height')
    }

    function reserveRow(row, size, active) {
      const { scroller, reservations, outlet } = active
      const view = row.ownerDocument.defaultView
      row.style.setProperty('--roleplay-reserved-height', size + 'px')
      row.setAttribute('data-roleplay-reserved', '')
      const pending = new view.MutationObserver(() => {
        if (row.querySelector('[data-rich-pending]')) return
        // Compare with the very next row in the same layout pass. Chromium
        // sometimes already anchors it. Never restore an old scrollTop or
        // compete with official navigation, tail following or a visible card.
        const next = row.nextElementSibling
        const canAnchor = next?.dataset.chatFlowKey != null && row.parentElement === outlet
          && !row.closest('[data-conversation-scroll-anchor="none"]')
          && scroller.style.overflowAnchor !== 'none'
        const before = canAnchor ? next.getBoundingClientRect().top : null
        const above = before != null && before <= scroller.getBoundingClientRect().top + scroller.clientTop
        releaseRow(row, reservations)
        if (above) {
          const delta = next.getBoundingClientRect().top - before
          if (Math.abs(delta) >= 1) scroller.scrollTop += delta
        }
      })
      reservations.set(row, pending)
      pending.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-rich-pending'] })
    }

    // RETIRE WHEN: official ChatFlow windows grouped and individual roleplay
    // rows, and Android standard/compat pass long history, jumps, streaming,
    // long-reply process disclosure and scrolling after dialog focus restoration.
    // This wraps the active roleplay transcript when the built-in plugin is on.
    // Verify reloading rich rows retains the reader's position. Remove the
    // plugin, bridge, profile row, data-roleplay-reserved CSS, data-rich-pending
    // markers and dedicated windowing checks together.
    function WindowedFlow({ NativeFlow, ...props }) {
      const marker = useRef(null)
      const schedule = useRef(null)
      const observed = useRef(null)
      const sizes = useRef(new Map()).current
      const nodeStore = props.useChat(snapshot => snapshot.nodes)
      const canWindow = typeof ResizeObserver === 'function'
      // Live fragments change Node bodies and group details. The root entry list
      // changes when positions enter, leave, or regroup. Keep indexing off the
      // scroll/resize path and reuse it while the root positions stay stable.
      const rows = useMemo(() => canWindow
        ? props.entries.map(entry => describeEntry(entry, nodeStore)) : empty,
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
          if (isDeleting) return
          const { rows, indexes } = current.current
          const children = outlet.children
          const count = children.length - 1 // The marker is the final child.
          const height = scroller.clientHeight
          if (rows.length === 0 || count === 0 || height === 0) return
          const top = scroller.getBoundingClientRect().top + scroller.clientTop
          const low = firstBeyond(children, count, top - height, 'bottom')
          const high = firstBeyond(children, count, top + 2 * height, 'top')
          let first = indexAt(children, count, low, 1, indexes) ?? indexAt(children, count, count - 1, -1, indexes)
          let last = indexAt(children, count, high - 1, -1, indexes) ?? first
          if (first === undefined || last === undefined || last < first) return
          // Closing the process dialog focuses its button. That must not freeze
          // the viewport. Keep editing and selection endpoints mounted as it moves.
          function retain(node) {
            const row = flowRow(outlet, node)
            if (!row) return
            first = Math.min(first, turnEdge(row, -1, indexes) ?? first)
            last = Math.max(last, turnEdge(row, 1, indexes) ?? last)
          }
          const selection = document.getSelection()
          if (selection && !selection.isCollapsed) {
            retain(selection.anchorNode)
            retain(selection.focusNode)
          }
          retain(outlet.querySelector('.message-inline-editor, [data-slot="eleckoi.roleplay.message.editor"]:not(:empty)'))
          const focused = document.activeElement
          if (focused?.isContentEditable || focused?.matches('input,textarea,select')) retain(focused)
          const next = { first: rows[first].key, last: rows[last].key }
          setRange(value => value?.first === next.first && value.last === next.last ? value : next)
        }

        function queue() {
          if (!frame) frame = view.requestAnimationFrame(update)
        }

        const observer = new view.ResizeObserver(entries => {
          let geometryChanged = false
          for (const { target, borderBoxSize } of entries) {
            if (target === scroller) {
              geometryChanged = true
              continue
            }
            const key = target.dataset.chatFlowKey
            if (key === undefined || !current.current.indexes.has(key)) continue
            // Streaming can resize the active row on every frame. Use the
            // observer's measurement and update the range only on a size change.
            const height = borderBoxSize?.[0]?.blockSize ?? target.getBoundingClientRect().height
            const css = view.getComputedStyle(target)
            const margin = (parseFloat(css.marginTop) || 0) + (parseFloat(css.marginBottom) || 0)
            const size = Math.max(0, height + margin)
            if (sizes.get(key) === size) continue
            sizes.set(key, size)
            geometryChanged = true
          }
          if (geometryChanged) queue()
        })
        const rowsObserved = new Set()
        const reservations = new Map()
        observed.current = { observer, rowsObserved, outlet, scroller, reservations }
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
          for (const row of reservations.keys()) releaseRow(row, reservations)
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
        const { observer, rowsObserved, outlet, reservations } = active
        const next = new Set(outlet.querySelectorAll(anchorSelector))
        for (const row of rowsObserved) if (!next.has(row)) {
          observer.unobserve(row)
          releaseRow(row, reservations)
        }
        for (const row of next) {
          if (rowsObserved.has(row)) continue
          // Reuse the placeholder's exact footprint before the first paint. Only
          // inspect returning rows, never walk rich content on scroll or resize.
          const size = sizes.get(row.dataset.chatFlowKey)
          if (size > 0 && row.querySelector('[data-rich-pending]')) {
            reserveRow(row, size, active)
          }
          observer.observe(row, { box: 'border-box' })
        }
        active.rowsObserved = next
        schedule.current?.()
      }, [rows, first, end, deleting])

      const windowing = canWindow && !deleting
      const hasTail = windowing && end < rows.length
      const native = !windowing ? props : hasTail ? { ...props, entries: slice, pendingInputs: empty, runningStatusTarget: null }
        : { ...props, entries: slice }
      // Keep the opening and native flow seats stable across rewind, paging,
      // and temporary full mounting for message selection.
      return h(Fragment, null,
        h(Fragment, { key: 'opening' }, props.renderSlot('conversation.chat.before', {})),
        windowing && h(Placeholders, { rows, from: 0, to: first, sizes, useChatGroup: props.useChatGroup }),
        h(NativeFlow, { ...native, renderSlot: renderWithoutOpening, key: 'visible' }),
        hasTail && h(Placeholders, { rows, from: end, to: rows.length - 1, sizes, useChatGroup: props.useChatGroup }),
        // Let the native flow place its status and pending inputs beside the
        // latest turn even while the reader is looking at older messages.
        hasTail && h(NativeFlow, { ...props, entries: props.entries.slice(-1), key: 'pending',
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
