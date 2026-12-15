window.__ModuleLoader__.load({
  id: '@eleckoi/dsh-client-roleplay',
  factory(require) {
    const React = require('react')

    // User-event identities define chat rounds; execution Turn IDs remain untouched.
    function createInputRoundIndex(identities) {
      if (!Array.isArray(identities?.inputs)) return undefined
      const inputs = new Map()
      const turns = new Map()
      for (const input of [...identities.inputs].sort((a, b) => a.eventSeq - b.eventSeq)) {
        if (inputs.has(input.eventSeq)) continue
        const indexed = { ...input, round: inputs.size + 1 }
        inputs.set(input.eventSeq, indexed)
        if (input.turn > 0) turns.set(input.turn, indexed)
      }
      for (const link of identities.links ?? []) {
        const input = inputs.get(link.inputEventSeq)
        if (input?.messageId === link.inputMessageId) turns.set(link.turn, input)
      }
      return { inputs, turns }
    }

    function presentChatTurnNavigation(navigation, index) {
      if (!index) return navigation
      const rounds = new Map()
      for (const item of navigation.items) {
        const input = index.turns.get(item.turn)
        if (!input) continue
        const previous = rounds.get(input.round)
        // The original input Turn remains the official jump target. A newer
        // execution supplies its preview, not another mark or a replacement anchor.
        const target = !previous || item.turn === input.turn || item.turn < previous.target.turn
          ? item : previous.target
        const latest = !previous || item.turn > previous.latest.turn ? item : previous.latest
        rounds.set(input.round, { target, latest, prompt: item.turn === input.turn
          ? item.prompt : previous?.prompt || item.prompt })
      }
      const targetTurn = turn => {
        const input = index.turns.get(turn)
        return input ? rounds.get(input.round)?.target.turn ?? turn : turn
      }
      return {
        items: navigation.items.flatMap(item => {
          const input = index.turns.get(item.turn)
          if (!input) return [item]
          const group = rounds.get(input.round)
          return group.target === item ? [{
            ...item, labelTurn: input.round, prompt: group.prompt || '', response: group.latest.response,
          }] : []
        }),
        activeTurn: targetTurn(navigation.activeTurn), busyTurn: targetTurn(navigation.busyTurn),
      }
    }

    function adaptChatSessionStats(value, adjustment, index) {
      if (!value || typeof value !== 'object') return value
      return {
        ...value,
        steps: Math.max(0, value.steps - (Number(adjustment?.steps) || 0)),
        turns: index ? index.inputs.size : Math.max(0, value.turns - (Number(adjustment?.turns) || 0)),
      }
    }
    const bridgedChatChildren = Object.freeze({
      'conversation.chat.node': 'eleckoi.roleplay.chat.node',
      'conversation.chat.flow': 'eleckoi.roleplay.chat.flow',
      'conversation.chat.text-interaction': 'eleckoi.roleplay.chat.text-interaction',
      'conversation.chat.markdown.fence': 'eleckoi.roleplay.chat.markdown.fence',
      'conversation.chat.user.images': 'eleckoi.roleplay.chat.user.images',
      'conversation.chat.message.images': 'eleckoi.roleplay.chat.images',
      'conversation.chat.before': 'eleckoi.roleplay.chat.before',
      'conversation.chat.pending-input': 'eleckoi.roleplay.chat.pending-input'
    })
    const chatSeatName = name => bridgedChatChildren[name] ?? `eleckoi.roleplay.${name}`
    const bridgedComposerChildren = Object.freeze({
      'conversation.approval.detail': 'eleckoi.roleplay.conversation.approval.detail',
      'conversation.plan-review.actions': 'eleckoi.roleplay.conversation.plan-review.actions',
      'conversation.input.attachments': 'eleckoi.roleplay.conversation.input.attachments',
      'conversation.input.overlay': 'eleckoi.roleplay.conversation.input.overlay',
      'conversation.input.permission': 'eleckoi.roleplay.conversation.input.permission',
      'conversation.input.left': 'eleckoi.roleplay.conversation.input.left',
      'conversation.input.plan': 'eleckoi.roleplay.conversation.input.plan',
      'conversation.input.right': 'eleckoi.roleplay.conversation.input.right',
      'conversation.input.model': 'eleckoi.roleplay.conversation.input.model',
      'conversation.input.activity': 'eleckoi.roleplay.conversation.input.activity',
      'conversation.composer.dock': 'eleckoi.roleplay.conversation.composer.dock'
    })
    // A projected parent owns separate child declarations; components keep
    // using their declared names and the same list entry identities.
    const viewSeatName = name => name.startsWith('conversation.input.model.') ? `eleckoi.roleplay.${name}`
      : name === 'conversation.view' ? 'eleckoi.roleplay.session.view' : `eleckoi.roleplay.view.${name}`

    function sameSessionFields(left, right) {
      return left === right || Boolean(left && right)
        && Object.keys(left).length === Object.keys(right).length
        && Object.keys(left).every(key => Object.hasOwn(right, key) && Object.is(left[key], right[key]))
    }

    function RoleplayInputDock({ session, useInput, renderSlot }) {
      const input = useInput(snapshot => snapshot)
      return renderSlot('eleckoi.roleplay.conversation.input.dock', { session, input })
    }

    function RoleplaySessionView({
      matched, sessionId, useSession, useSessionStatus, useInput, renderSlot, renderSlotChain
    }) {
      // The official Session can publish a new snapshot on a transient chunk
      // without changing its fields. Chat's keyed nodes carry the actual delta.
      const session = useSession(snapshot => snapshot, sameSessionFields)
      const pendingInteraction = useSessionStatus(snapshot => snapshot.get(sessionId)?.pendingInteraction)
      const renderRoleplayMessage = React.useCallback((owner, content) => renderSlotChain(
        'eleckoi.roleplay.message.content', owner, {
          fallback: content
        }
      ), [renderSlotChain])
      const props = {
        ...matched.props,
        renderRoleplaySlot: renderSlot,
        renderRoleplaySlotChain: renderSlotChain,
        renderRoleplayMessage,
        dshComposerOwner: { sessionId, session, pendingInteraction },
        // Draft changes only reach dock extensions and the native composer.
        dshInputDock: React.createElement(RoleplayInputDock, { session, useInput, renderSlot })
      }
      return renderSlot('eleckoi.roleplay.session.header', {
        matched: { ...matched, props }
      }, { fallback: React.createElement(matched.component, props) })
    }

    function RoleplayConversationHeader({ matched, useConversationViews, useStore, selectView, useEntryPins, useEntryActions, setPinned, renderSlot }) {
      const tabs = useConversationViews(value => value)
      const unpinned = useEntryPins(value => value)
      const hasEntryActions = useEntryActions(value => value)
      const selectedId = useStore(state => state.view)
      const active = tabs.find(tab => tab.id === selectedId) ?? tabs.find(tab => tab.id === 'chat')
      return matched.props.renderRoleplaySlot('eleckoi.roleplay.session.body', {
        matched,
        navigation: {
          tabs: tabs.filter(tab => !unpinned.includes(tab.id)), activeView: active?.id, selectView,
          renderHeaderActions: () => renderSlot(viewSeatName('conversation.session.header.actions'), {}),
          renderEntryActions: hasEntryActions ? onDismiss => renderSlot(viewSeatName('conversation.session.header.views.actions'), {
            entries: tabs.filter(tab => unpinned.includes(tab.id)).map(tab => ({ id: tab.id, label: tab.label, pinned: false, active: tab.id === active?.id })),
            onOpen: selectView, onPinnedChange: setPinned, onDismiss
          }) : undefined
        }
      }, { fallback: React.createElement(matched.component, matched.props) })
    }

    function RoleplayConversationBody({ matched, navigation, useInspectCall, useStore, actions, openView, renderSlot }) {
      const inspectCall = useInspectCall(value => value)
      const viewRequest = useStore(state => state.viewRequest ?? null)
      const viewOwner = { inspectCall, viewRequest, openView, completeViewRequest: actions.completeViewRequest }
      return React.createElement(matched.component, {
        ...matched.props,
        dshConversation: {
          ...navigation,
          viewOwner,
          renderView: (id, owner = {}) => renderSlot(viewSeatName('conversation.view'), { ...viewOwner, ...owner }, { only: id })
        }
      })
    }

    function RoleplayView({ matched, conversations, sessions, openMainSession, SessionProvider, renderSlot, renderFactorySlot }) {
      const renderConversationContent = React.useCallback(presentation => renderFactorySlot('eleckoi.conversation.frame', { presentation }), [renderFactorySlot])
      matched = { ...matched, props: { ...matched.props, renderConversationContent } }
      const openSession = matched.openRoleplaySession ?? openMainSession
      const runtimeSessionId = matched.props.runtimeSessionId
      const ready = React.useSyncExternalStore(conversations.subscribeDetails,
        () => conversations.getSessionReference(runtimeSessionId))
      const retained = React.useRef(null)
      // The catalog publishes loaded messages only after its Session is ready.
      // Reuse that reference instead of opening a second asynchronous UI binding.
      React.useLayoutEffect(() => {
        if (!matched.props.conversationId) {
          retained.current?.reference.release()
          retained.current = null
          return
        }
        if (!ready) return
        const previous = retained.current
        if (previous && previous.reference.binding === ready.binding) return
        // Workspace navigation owns the single foreground mainView on every platform.
        // A second mainView leaves uiSession following the previous Workspace.
        openSession?.(ready.sessionId)
        retained.current = { conversationId: matched.props.conversationId,
          reference: sessions.retain(ready.sessionId, { source: openSession ? 'eleckoiRoleplayView' : 'mainView' }) }
        previous?.reference.release()
      }, [ready, sessions, openSession, matched.props.conversationId])
      React.useLayoutEffect(() => () => { retained.current?.reference.release(); retained.current = null }, [])
      // A same-chat rewind retires the catalog binding before its successor is
      // ready. Keep the displayed scope until the ready replacement commits.
      const reference = ready || (retained.current && retained.current.conversationId === matched.props.conversationId
        ? retained.current.reference : null)
      const active = Boolean(reference)
      const view = React.createElement(matched.component, {
        ...matched.props,
        renderRoleplaySlot: undefined,
        renderRoleplaySlotChain: undefined,
        renderRoleplayMessage: undefined,
        dshConversation: undefined,
        dshComposerOwner: undefined,
        dshInputDock: undefined
      })
      if (!active) return React.createElement(SessionProvider, { session: undefined, empty: () => view }, view)
      const scopedView = renderSlot('eleckoi.roleplay.session', { matched }, { fallback: view })
      return React.createElement(SessionProvider, { session: reference }, scopedView)
    }

    return {
      inject: ['slots', 'sessions', 'eleckoiConversations', 'uiWorkspace'],
      apply(ctx) {
        // RETIRE WHEN: DSH supplies the roleplay transcript's render window.
        // Watch only the optional renderer so disabling it restores native rows.
        let WindowedFlow
        const windowListeners = new Set()
        const subscribeWindow = listener => {
          windowListeners.add(listener)
          return () => windowListeners.delete(listener)
        }
        const readWindow = () => WindowedFlow
        ctx.inject?.(['eleckoiRoleplayWindow'], scope => scope.effect(() => {
          WindowedFlow = scope.eleckoiRoleplayWindow.Flow
          for (const listener of windowListeners) listener()
          return () => {
            WindowedFlow = undefined
            for (const listener of windowListeners) listener()
          }
        }, 'roleplay: optional transcript window'))
        const retainedStatsKeys = new Set(['sessionStats', 'tokenUsage', 'contextPressure', 'contextBreakdown'])
        function useDisplayStats(ownerProps) {
          const conversations = ctx.eleckoiConversations
          const { sessionId, useProjection } = ownerProps
          const conversationId = React.useSyncExternalStore(conversations.subscribeDetails, () => {
            const details = conversations.getDetailsSnapshot()
            return sessionId === details.runtimeSessionId ? details.id : null
          })
          const stats = React.useSyncExternalStore(conversations.subscribeStats, () => {
            const snapshot = conversations.getStatsSnapshot()
            return snapshot.id === conversationId ? snapshot.stats : null
          })
          const useDisplayedProjection = React.useCallback((key, selector, equal) => {
            const value = useProjection(key, selector, equal)
            const selected = React.useRef({ value, key })
            // The conversation owns the hand-off across a writer rewind.
            // A projection hook belongs to only one Session binding generation.
            const next = stats && retainedStatsKeys.has(key)
              ? typeof selector === 'function' ? selector(stats[key]) : stats[key]
              : value
            if (selected.current.key !== key || !(equal || Object.is)(selected.current.value, next)) {
              selected.current = { value: next, key }
            }
            return selected.current.value
          }, [stats, useProjection])
          return { stats, useProjection: useDisplayedProjection }
        }
        const projectedViewChildren = new Set()
        const projectConversationSeat = (source, target, options = {}) => {
          const childSeatName = name => options.childNamespace ? `${options.childNamespace}.${name}` : viewSeatName(name)
          ctx.slots.inject(target, () => {
            const projected = new Map()
            const adapt = entry => function ConversationSeatEntry(ownerProps) {
              if (options.component) return React.createElement(options.component, ownerProps)
              if (options.bridgeChildren && entry.children && Object.keys(entry.children).length > 0) {
                const renderSlot = React.useCallback((name, owner, renderOptions) => {
                  const renderNative = () => ownerProps.renderSlot(childSeatName(name), owner, renderOptions)
                  if (name === 'tool.call.toolview' && ownerProps.renderToolCall) {
                    const rendered = ownerProps.renderToolCall(owner, renderNative)
                    if (rendered !== undefined) return rendered
                  }
                  return renderNative()
                }, [ownerProps.renderSlot, ownerProps.renderToolCall])
                const renderSlotChain = React.useCallback((name, owner, renderOptions) =>
                  ownerProps.renderSlotChain(childSeatName(name), owner, renderOptions), [ownerProps.renderSlotChain])
                return React.createElement(entry.component, { ...ownerProps, renderSlot, renderSlotChain })
              }
              if (source === 'conversation.composer.dock' && ['activity', 'usage'].includes(entry.options.id)) {
                const { stats, useProjection: useDisplayedProjection } = useDisplayStats(ownerProps)
                const adjustment = ownerProps.useProjection('eleckoiHistoryStatsAdjustment')
                const identities = ownerProps.useProjection('eleckoiInputContinuations')
                const roundIndex = React.useMemo(() => createInputRoundIndex(identities), [identities])
                const useProjection = React.useCallback((key, selector, equal) => {
                  if (key !== 'sessionStats' || stats) return useDisplayedProjection(key, selector, equal)
                  return useDisplayedProjection(key, value => {
                    const adapted = adaptChatSessionStats(value, adjustment, roundIndex)
                    return typeof selector === 'function' ? selector(adapted) : adapted
                  }, equal)
                }, [stats, useDisplayedProjection, adjustment, roundIndex])
                if (ownerProps.generationStatsEnabled === false) return null
                return React.createElement(entry.component, { ...ownerProps, useProjection })
              }
              if (source === 'conversation.composer' || source === 'conversation.composer.bar') {
                const display = useDisplayStats(ownerProps)
                const { renderBridgeSlot, ...props } = ownerProps
                const renderSlot = React.useCallback((name, owner, renderOptions) => {
                  const bridged = bridgedComposerChildren[name]
                  return bridged && renderBridgeSlot
                    ? renderBridgeSlot(bridged, owner, renderOptions)
                    : null
                }, [renderBridgeSlot])
                const renderSlotChain = React.useCallback((name, owner, renderOptions) =>
                  props.renderSlotChain(`eleckoi.roleplay.${name}`, owner, renderOptions), [props.renderSlotChain])
                return React.createElement(entry.component, { ...props, useProjection: display.useProjection, renderSlot, renderSlotChain })
              }
              if (source !== 'conversation.view' && source !== 'conversation.chat.flow') return React.createElement(entry.component, ownerProps)
              if (options.entryId === 'chat' || source === 'conversation.chat.flow') {
                const { renderChatNode, renderPendingInput, before, ...props } = ownerProps
                const identities = props.useProjection('eleckoiInputContinuations')
                const roundIndex = React.useMemo(() => createInputRoundIndex(identities), [identities])
                const presentTurnNavigation = React.useCallback(navigation => presentChatTurnNavigation(navigation, roundIndex), [roundIndex])
                const nodeOrder = props.useChat(snapshot => snapshot.order)
                const renderIndices = React.useMemo(() => new Map(nodeOrder.map((key, index) => [key, index])), [nodeOrder])
                const renderSlot = React.useCallback((name, owner, renderOptions) => {
                  if (name === 'conversation.chat.flow') return props.renderSlot(bridgedChatChildren[name], { ...owner, renderChatNode, renderPendingInput, before }, renderOptions)
                  if (name === 'conversation.chat.before') return props.renderSlot(bridgedChatChildren[name], owner, {
                    ...renderOptions, fallback: before ?? null
                  })
                  if (name === 'conversation.chat.pending-input' && renderPendingInput) return props.renderSlot(bridgedChatChildren[name], owner, {
                    ...renderOptions, fallback: renderPendingInput(owner)
                  })
                  if (name === 'conversation.chat.node' && renderChatNode) {
                    const renderOfficial = overrides => props.renderSlot(bridgedChatChildren[name], { ...owner, ...overrides }, renderOptions)
                    const rendered = renderChatNode(owner, renderOfficial, renderIndices.get(owner.node.key))
                    if (rendered !== undefined) return rendered
                  }
                  return props.renderSlot(chatSeatName(name), owner, renderOptions)
                }, [props.renderSlot, before, renderChatNode, renderPendingInput, renderIndices])
                // Roleplay owns process disclosure in its trajectory dialog.
                // Keep the actual Turn seat visible throughout its lifecycle.
                const usePresentation = React.useCallback(selector => props.usePresentation(policy => selector({
                  ...policy, foldCompletedTurns: false, stepGrouping: 'none'
                })), [props.usePresentation])
                const flowProps = { ...props, flowSlotName: bridgedChatChildren['conversation.chat.flow'], renderSlot, usePresentation, presentTurnNavigation }
                if (source === 'conversation.chat.flow') {
                  const Window = React.useSyncExternalStore(subscribeWindow, readWindow)
                  if (Window && ctx.slots.entriesOfSlot(target).some(slot => slot.component === ConversationSeatEntry)) {
                    return React.createElement(Window, { ...flowProps, NativeFlow: entry.component, key: props.sessionId })
                  }
                }
                return React.createElement(entry.component, flowProps)
              }
              const { component, ...props } = ownerProps
              const renderSlot = React.useCallback((name, owner) => name === 'conversation.trajectory.images'
                ? ownerProps.renderSlot('eleckoi.roleplay.trajectory.images', owner) : null, [ownerProps.renderSlot])
              const renderNative = React.useCallback(overrides => React.createElement(entry.component, { ...props, ...overrides, renderSlot }), [props, renderSlot])
              return component ? React.createElement(component, { ...props, renderSlot, renderNative }) : renderNative()
            }
            const sync = () => {
              const sourceSpec = ctx.slots.spec(source)
              const targetSpec = ctx.slots.spec(target)
              const sourceEntries = sourceSpec && targetSpec && sourceSpec.scope === targetSpec.scope
                ? ctx.slots.entriesOfSlot(source)
                : []
              const entries = (options.winnerOnly ? sourceEntries.slice(0, 1) : sourceEntries)
                .filter(entry => {
                  if (options.entryId && entry.options.id !== options.entryId) return false
                  return options.include ? options.include(entry) : true
                })
              const current = new Set(entries)
              for (const [entry, dispose] of projected) {
                if (current.has(entry)) continue
                dispose()
                projected.delete(entry)
              }
              for (const entry of entries) {
                if (projected.has(entry)) continue
                const registrationOptions = {
                  name: target,
                  ...(['list', 'hoc'].includes(targetSpec.kind)
                    ? { id: options.bridgeChildren && !options.inputSeat ? entry.options.id : `dsh:${source}:${entry.options.id}`,
                        ...(targetSpec.kind === 'hoc' ? { key: entry.options.key } : {}) }
                    : targetSpec.kind === 'keyed' ? { key: entry.options.key } : {}),
                  ...(entry.options.order !== undefined ? { order: entry.options.order } : {}),
                  ...(entry.options.label !== undefined ? { label: entry.options.label } : {}),
                  ...(entry.options.priority !== undefined ? { priority: entry.options.priority } : {}),
                  ...(entry.select ? { select: entry.select } : {}),
                  ...(entry.inject ? { inject: source === 'conversation.session.header.actions' && entry.options.id === 'subagent-catalog'
                    ? owner => { const actions = entry.inject(owner); return { ...actions, openChild: actions.openChildAside } }
                    : entry.inject } : {}),
                  ...(entry.store ? { store: entry.store } : {}),
                  ...(entry.locale ? { locale: entry.locale } : {}),
                  ...(entry.registrant ? { registrant: entry.registrant } : {})
                }
                if (options.bridgeChildren && entry.children) {
                  registrationOptions.children = Object.fromEntries(Object.entries(entry.children)
                    .map(([name, spec]) => [childSeatName(name), spec]))
                  for (const name of Object.keys(entry.children)) {
                    const childName = childSeatName(name)
                    if (projectedViewChildren.has(childName)) continue
                    projectedViewChildren.add(childName)
                    projectConversationSeat(name, childName, { bridgeChildren: true, childNamespace: options.childNamespace })
                  }
                }
                if (!options.bridgeChildren && (options.entryId === 'chat' || source === 'conversation.chat.flow') && entry.children) {
                  registrationOptions.children = Object.fromEntries(Object.entries(entry.children).map(([name, spec]) => {
                    const seat = chatSeatName(name)
                    if (!Object.hasOwn(bridgedChatChildren, name) && !projectedViewChildren.has(seat)) {
                      projectedViewChildren.add(seat)
                      projectConversationSeat(name, seat, { bridgeChildren: true, childNamespace: seat })
                    }
                    return [seat, spec]
                  }))
                }
                if (source === 'conversation.composer.bar' && entry.children?.['conversation.input.placeholder']) {
                  registrationOptions.children = {
                    'eleckoi.roleplay.conversation.input.placeholder': entry.children['conversation.input.placeholder']
                  }
                }
                projected.set(entry, ctx.slots.register(registrationOptions, adapt(entry)))
              }
            }
            const unsubscribe = ctx.slots.subscribe(source, sync)
            sync()
            return () => {
              unsubscribe()
              for (const dispose of projected.values()) dispose()
            }
          })
        }

        ctx.slots.inject('eleckoi.roleplay', () => ctx.slots.register({
          name: 'eleckoi.roleplay',
          priority: 100,
          children: {
            'eleckoi.roleplay.session': { kind: 'single', scope: 'session' }
          },
          inject: () => ({ conversations: ctx.eleckoiConversations, sessions: ctx.sessions,
            openMainSession: id => ctx.get('uiWorkspace').openSession(id) }),
          select: owner => owner?.component ? owner : null
        }, RoleplayView))
        ctx.slots.inject('eleckoi.roleplay.session', () => ctx.slots.register({
          name: 'eleckoi.roleplay.session',
          children: {
            'eleckoi.roleplay.background': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.header.menu': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.session.header': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.session.body': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.message.content': { kind: 'chain', scope: 'session' },
            'eleckoi.roleplay.message.editor': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.chat.frontend': { kind: 'chain', scope: 'session' },
            'eleckoi.roleplay.message.actions': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.message.after': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.conversation.header.corner': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.conversation.input.menu.actions': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.conversation.input.left': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.conversation.input.right': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.conversation.input.overlay': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.conversation.input.dock': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.conversation.input.attachments': { kind: 'single', scope: 'session-maybe' },
            'eleckoi.roleplay.conversation.input.permission': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.conversation.input.plan': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.conversation.input.model': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.conversation.input.activity': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.conversation.composer.dock': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.conversation.composer': { kind: 'chain', scope: 'session' },
            'eleckoi.roleplay.conversation.composer.bar': { kind: 'single', scope: 'session-maybe' },
            'eleckoi.roleplay.conversation.approval.detail': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.conversation.plan-review.actions': { kind: 'list', scope: 'session' },
            'eleckoi.roleplay.trajectory.images': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.trajectory': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.chat': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.chat.images': { kind: 'single', scope: 'session' },
            'eleckoi.roleplay.chat.user.images': { kind: 'single', scope: 'session' }
          }
        }, RoleplaySessionView))
        projectConversationSeat('conversation.session.header', 'eleckoi.roleplay.session.header', {
          winnerOnly: true, component: RoleplayConversationHeader, bridgeChildren: true
        })
        projectConversationSeat('conversation.session', 'eleckoi.roleplay.session.body', {
          winnerOnly: true, component: RoleplayConversationBody, bridgeChildren: true
        })
        projectConversationSeat('conversation.session.header.corner', 'eleckoi.roleplay.conversation.header.corner', {
          winnerOnly: true
        })
        projectConversationSeat('conversation.composer', 'eleckoi.roleplay.conversation.composer')
        projectConversationSeat('conversation.composer.bar', 'eleckoi.roleplay.conversation.composer.bar', {
          winnerOnly: true
        })
        projectConversationSeat('conversation.input.placeholder', 'eleckoi.roleplay.conversation.input.placeholder', { bridgeChildren: true })
        const inputSeat = { bridgeChildren: true, inputSeat: true }
        projectConversationSeat('conversation.input.left', 'eleckoi.roleplay.conversation.input.left', inputSeat)
        projectConversationSeat('conversation.input.right', 'eleckoi.roleplay.conversation.input.right', inputSeat)
        projectConversationSeat('conversation.input.overlay', 'eleckoi.roleplay.conversation.input.overlay', inputSeat)
        projectConversationSeat('conversation.input.dock', 'eleckoi.roleplay.conversation.input.dock', inputSeat)
        projectConversationSeat('conversation.input.attachments', 'eleckoi.roleplay.conversation.input.attachments', inputSeat)
        projectConversationSeat('conversation.input.permission', 'eleckoi.roleplay.conversation.input.permission', inputSeat)
        projectConversationSeat('conversation.input.plan', 'eleckoi.roleplay.conversation.input.plan', inputSeat)
        projectConversationSeat('conversation.input.model', 'eleckoi.roleplay.conversation.input.model', { winnerOnly: true, bridgeChildren: true })
        projectConversationSeat('conversation.input.activity', 'eleckoi.roleplay.conversation.input.activity', inputSeat)
        projectConversationSeat('conversation.composer.dock', 'eleckoi.roleplay.conversation.composer.dock', inputSeat)
        projectConversationSeat('conversation.approval.detail', 'eleckoi.roleplay.conversation.approval.detail', inputSeat)
        projectConversationSeat('conversation.plan-review.actions', 'eleckoi.roleplay.conversation.plan-review.actions', inputSeat)
        projectConversationSeat('conversation.trajectory.images', 'eleckoi.roleplay.trajectory.images')
        projectConversationSeat('conversation.view', 'eleckoi.roleplay.trajectory', { entryId: 'trajectory' })
        projectConversationSeat('conversation.view', 'eleckoi.roleplay.chat', { entryId: 'chat' })
        projectConversationSeat('conversation.chat.node', 'eleckoi.roleplay.chat.node', {
          bridgeChildren: true, childNamespace: 'eleckoi.roleplay.chat.node'
        })
        projectConversationSeat('conversation.chat.flow', 'eleckoi.roleplay.chat.flow')
        projectConversationSeat('conversation.chat.text-interaction', 'eleckoi.roleplay.chat.text-interaction')
        projectConversationSeat('conversation.chat.markdown.fence', 'eleckoi.roleplay.chat.markdown.fence', { bridgeChildren: true })
        projectConversationSeat('conversation.chat.user.images', 'eleckoi.roleplay.chat.user.images')
        projectConversationSeat('conversation.chat.message.images', 'eleckoi.roleplay.chat.images')
        projectConversationSeat('conversation.chat.before', 'eleckoi.roleplay.chat.before')
        projectConversationSeat('conversation.chat.pending-input', 'eleckoi.roleplay.chat.pending-input')
      }
    }
  }
})
