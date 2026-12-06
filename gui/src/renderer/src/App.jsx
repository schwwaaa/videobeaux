import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useEdgesState,
  addEdge,
  Background,
  Controls,
  ControlButton,
  MiniMap,
  useReactFlow,
  useStoreApi,
  useStore,
  Panel,
  SelectionMode
} from '@xyflow/react'

import InputNode  from './components/nodes/InputNode'
import EffectNode from './components/nodes/EffectNode'
import OutputNode from './components/nodes/OutputNode'
import GroupNode  from './components/nodes/GroupNode'
import ClickConnectLine from './components/ClickConnectLine'
import Sidebar    from './components/Sidebar'
import LogPanel   from './components/LogPanel'
import SetupScreen from './components/SetupScreen'
import AppearanceMenu from './components/AppearanceMenu'
import TrialBanner from './components/TrialBanner'
import LicenseGate, { useLicense } from './license/LicenseGate'
import CanvasToolbar, { RunButton } from './components/CanvasToolbar'
import BrandedTooltips from './components/BrandedTooltips'
import { refreshArtOverrides } from './looks/output-art/art'
import HelpWindow from './components/HelpWindow'
import ConfirmDialog from './components/ConfirmDialog'
import ExamplesBrowser from './components/ExamplesBrowser'
import { ProgramsProvider, usePrograms } from './ProgramsContext'
import { SettingsProvider, useSettings } from './SettingsContext'
import { CanvasHistoryContext, useHistory } from './useCanvasHistory'
import { buildPipeline } from './pipeline'
import { useModalLocked, isModalLocked } from './useModalLock'
import { GroupContext, RealEdgesContext } from './GroupContext'
import { useGrouping, deriveGroupView } from './useGrouping'
import { autoLayout } from './autoLayout'
import { loadStartWorkspace, serializeWorkspace, saveWorkspaceText, maxNodeSuffix } from './workspaceStore'
import tvIcon from './assets/img/tv-icon.png'

const NODE_TYPES = {
  inputNode:  InputNode,
  effectNode: EffectNode,
  outputNode: OutputNode,
  groupNode:  GroupNode
}

// deletable:false keeps Input/Output safe from Backspace/Delete without
// needing to override deleteKeyCode or manually filter in onKeyDown.
const INITIAL_NODES = [
  {
    id: 'input-1',
    type: 'inputNode',
    position: { x: 80, y: 200 },
    data: { filePath: '' },
    deletable: false
  },
  {
    id: 'output-1',
    type: 'outputNode',
    position: { x: 680, y: 200 },
    data: { filePath: '', format: 'mp4' },
    deletable: false
  }
]

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Parse HH:MM:SS.xx → total seconds */
function parseHMS(h, m, s) {
  return parseInt(h, 10) * 3600 + parseInt(m, 10) * 60 + parseFloat(s)
}

/** Render one self-contained progress-bar line for the log console. */
function renderProgressLine(pct, speed) {
  const width = 28
  if (pct === null || pct === undefined) {
    return `⏳ working…${speed ? `  ${speed}` : ''}\n`
  }
  const filled = Math.round((pct / 100) * width)
  const bar = '█'.repeat(filled) + '░'.repeat(width - filled)
  return `⏳ [${bar}] ${pct}%${speed ? `  ${speed}` : ''}\n`
}

// ── Inner canvas (needs ReactFlow hooks) ────────────────────────────────────

let _nodeCounter = 2
let _restoredLogged = false      // React.StrictMode runs effects twice in dev; say it once

function FlowCanvas({ isRunning, setIsRunning, setLogs, setLogCollapsed, progress, setProgress, setLastRun, registerCanvasActions }) {
  // The canvas is remembered (workspaceStore.js): read once, before the first render, so a reload comes back as it was.
  const startRef = useRef(undefined)
  if (startRef.current === undefined) {
    startRef.current = loadStartWorkspace()
    if (startRef.current) _nodeCounter = maxNodeSuffix(startRef.current.nodes, _nodeCounter)
  }
  const restored = startRef.current
  const [nodes, setNodes, onNodesChange] = useNodesState(restored ? restored.nodes : INITIAL_NODES)
  const [edges, setEdges, onEdgesChange] = useEdgesState(restored ? restored.edges : [])
  const { screenToFlowPosition, getViewport, setViewport, getNodes, getInternalNode, deleteElements } = useReactFlow()
  // React Flow is shown *display* edges (collapsed groups re-route their boundary edges); logic uses the real ones.
  const edgesRef = useRef(edges)
  edgesRef.current = edges
  const flowStore = useStoreApi()
  const { programMap } = usePrograms()
  const { theme, showSelectionBar, autoOverwrite, setAutoOverwrite,
          lineMode, canvasBg, canvasBgOpacity, canvasBgFit, rememberWorkspace } = useSettings()
  const { fitView } = useReactFlow()
  // BUG-REPORT: the bug report's picture shows every node, so the view fits them for a moment and goes back afterwards.
  useEffect(() => {
    const onCapture = e => {
      const before = getViewport()
      fitView({ padding: 0.08, duration: 0, minZoom: 0.05 })
      e.detail.restore = () => setViewport(before, { duration: 0 })
    }
    window.addEventListener('vb:fit-for-capture', onCapture)
    return () => window.removeEventListener('vb:fit-for-capture', onCapture)
  }, [fitView, getViewport, setViewport])   // BUG-REPORT
  const modalLocked = useModalLocked()
  const [runError, setRunError] = useState(null)
  const wrapperRef = useRef(null)
  // Width of the canvas area (not the window): the toolbar picks its layout from it.
  const [canvasWidth, setCanvasWidth] = useState(1200)
  useEffect(() => {
    const el = wrapperRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(entries => { const w = Math.round(entries[0].contentRect.width); if (w > 0) setCanvasWidth(w) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Autosave: debounced after every change, and flushed the moment the page is hidden / unloaded (which is when a laptop
  // going to sleep, or a reload, would otherwise lose the patch).
  const saveNow = useCallback(() => {
    if (rememberWorkspace === false) return
    saveWorkspaceText(serializeWorkspace({ nodes: getNodes(), edges: edgesRef.current, viewport: getViewport() }))
  }, [getNodes, getViewport, rememberWorkspace])
  const saveNowRef = useRef(saveNow)
  saveNowRef.current = saveNow
  useEffect(() => {
    const t = setTimeout(() => saveNowRef.current(), 500)
    return () => clearTimeout(t)
  }, [nodes, edges, rememberWorkspace])
  useEffect(() => {
    const flush = () => saveNowRef.current()
    const onVis = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])
  useEffect(() => {
    if (restored && !_restoredLogged) {
      _restoredLogged = true
      const n = restored.nodes.filter(x => x.type === 'effectNode').length
      setLogs(prev => [...prev, { text: `↩ Restored your last workspace (${n} program${n === 1 ? '' : 's'}).\n`, type: 'log' }])
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Undo / redo (⌘Z / ⇧⌘Z, or the buttons in the top-left panel)
  const getSnapshot = useCallback(() => ({ nodes: getNodes(), edges: edgesRef.current }), [getNodes])
  const restore = useCallback((snap) => {
    setNodes(snap.nodes.map(n => ({ ...n, selected: false })))
    setEdges(snap.edges.map(e => ({ ...e, selected: false })))
  }, [setNodes, setEdges])
  const { record, undo, redo, canUndo, canRedo } = useHistory({ getSnapshot, restore })

  // ── Copy / paste / duplicate ───────────────────────────────────────────────
  // ⌘C copies the selected programs (and extra Input nodes) together with the connections
  // between them; ⌘V pastes at the cursor (or offset, when pasted repeatedly); ⌘D duplicates
  // in place. The original Input/Output nodes are never copied. In-memory only.
  const clipboardRef = useRef(null)
  const mouseFlowRef = useRef(null)
  const pasteCountRef = useRef(0)

  const newId = useCallback((kind) => `${kind}-${++_nodeCounter}-${Date.now()}`, [])

  const copySelection = useCallback(() => {
    const all = getNodes()
    const byId = new Map(all.map(n => [n.id, n]))
    const chosen = new Map()
    for (const n of all.filter(n => n.selected && n.deletable !== false)) {
      chosen.set(n.id, n)
      if (n.type === 'groupNode') all.filter(m => m.parentId === n.id).forEach(m => chosen.set(m.id, m))   // a group brings its members
    }
    if (!chosen.size) return false
    const picked = [...chosen.values()].sort((a, b) => (a.type === 'groupNode' ? 0 : 1) - (b.type === 'groupNode' ? 0 : 1))   // parents first
    const ids = new Set(picked.map(n => n.id))
    clipboardRef.current = {
      nodes: picked.map(n => {
        const keepParent = n.parentId && ids.has(n.parentId)
        const parent = n.parentId ? byId.get(n.parentId) : null
        const position = n.parentId && !keepParent && parent
          ? { x: n.position.x + parent.position.x, y: n.position.y + parent.position.y }   // member copied without its group → absolute spot
          : n.position
        return structuredClone({
          oldId: n.id, type: n.type, position, data: n.data, width: n.width, height: n.height, style: n.style,
          parentId: keepParent ? n.parentId : undefined, hidden: n.hidden, draggable: n.draggable
        })
      }),
      edges: structuredClone(edgesRef.current.filter(e => ids.has(e.source) && ids.has(e.target))
        .map(e => ({ source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, type: e.type })))
    }
    pasteCountRef.current = 0
    return true
  }, [getNodes])

  const pasteClipboard = useCallback((place = 'cursor') => {
    const clip = clipboardRef.current
    if (!clip || !clip.nodes.length) return
    const top = clip.nodes.filter(n => !n.parentId)
    const minX = Math.min(...top.map(n => n.position.x))
    const minY = Math.min(...top.map(n => n.position.y))
    pasteCountRef.current += 1
    const nudge = (pasteCountRef.current - 1) * 30
    const target = place === 'cursor' && mouseFlowRef.current
      ? { x: mouseFlowRef.current.x + nudge, y: mouseFlowRef.current.y + nudge }
      : { x: minX + 40 * pasteCountRef.current, y: minY + 40 * pasteCountRef.current }
    const idMap = new Map()
    const fresh = clip.nodes.map(n => {
      const id = newId(n.type === 'inputNode' ? 'input' : n.type === 'groupNode' ? 'group' : 'effect')
      idMap.set(n.oldId, id)
      const isMember = !!n.parentId
      return {
        id, type: n.type, data: structuredClone(n.data), selected: !isMember,
        position: isMember ? n.position : { x: n.position.x - minX + target.x, y: n.position.y - minY + target.y },
        ...(n.width != null ? { width: n.width } : {}), ...(n.height != null ? { height: n.height } : {}),
        ...(n.style ? { style: n.style } : {}), ...(n.hidden ? { hidden: true } : {}),
        ...(n.draggable === false ? { draggable: false } : {}),
        ...(isMember ? { parentId: idMap.get(n.parentId), expandParent: true } : {}),
        ...(n.type === 'groupNode' ? { zIndex: -1 } : {})
      }
    })
    const freshEdges = clip.edges.map((e, i) => ({
      id: `e-paste-${Date.now()}-${i}`, source: idMap.get(e.source), target: idMap.get(e.target),
      sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, type: e.type || 'smoothstep'
    }))
    record()
    setNodes(nds => [...nds.map(n => (n.selected ? { ...n, selected: false } : n)), ...fresh])
    setEdges(eds => [...eds.map(e => (e.selected ? { ...e, selected: false } : e)), ...freshEdges])
  }, [record, setNodes, setEdges, newId])

  const duplicateSelection = useCallback(() => {
    if (copySelection()) pasteClipboard('offset')
  }, [copySelection, pasteClipboard])

  // ── Grouping ───────────────────────────────────────────────────────────────
  useEffect(() => { refreshArtOverrides() }, [])

  const grouping = useGrouping({ setNodes, getNodes, record, newId })
  const groupView = useMemo(() => deriveGroupView(nodes, edges, programMap), [nodes, edges, programMap])
  // Appearance → Lines → "By category": each connection takes the colour of the module it leaves.
  const displayEdges = useMemo(() => {
    if (lineMode !== 'category') return groupView.displayEdges
    const byId = new Map(nodes.map(n => [n.id, n]))
    return groupView.displayEdges.map(e => {
      const src = byId.get(e.source)
      const c = src?.type === 'inputNode' ? '#32b9df'
        : src?.type === 'effectNode' ? programMap[src.data?.program]?.categoryColor : null
      return c ? { ...e, style: { ...(e.style || {}), '--edge-color': c } } : e
    })
  }, [groupView.displayEdges, lineMode, nodes, programMap])

  // Fold / unfold every program at once (Controls). One undo step.
  const setAllCollapsed = useCallback((collapsed) => {
    record()
    setNodes(nds => nds.map(n => n.type === 'effectNode' ? { ...n, data: { ...n.data, collapsed } } : n))
  }, [record, setNodes])

  const groupCtx = useMemo(() => ({
    boundary: groupView.boundary, members: groupView.members,
    toggleCollapse: grouping.toggleCollapse, ungroup: grouping.ungroup,
    updateGroup: grouping.updateGroup, toggleLock: grouping.toggleLock
  }), [groupView, grouping.toggleCollapse, grouping.ungroup, grouping.updateGroup, grouping.toggleLock])
  // Edge changes on a re-routed (proxy) edge apply to the real edge underneath.
  const handleEdgesChange = useCallback((changes) => {
    onEdgesChange(changes.map(c => (typeof c.id === 'string' && c.id.startsWith('proxy:') ? { ...c, id: c.id.slice(6) } : c)))
  }, [onEdgesChange])

  // ── Clear workspace (confirmed, undoable) ──────────────────────────────────
  const [confirmClear, setConfirmClear] = useState(false)
  // The Input and Output nodes stay where they are (with their format) but their file names are cleared too.
  const clearWorkspace = useCallback(() => {
    record()
    const current = new Map(getNodes().map(n => [n.id, n]))
    setNodes(INITIAL_NODES.map(n => {
      const cur = current.get(n.id)
      if (!cur) return n
      return { ...n, position: cur.position, data: { ...cur.data, filePath: '' } }
    }))
    setEdges([])
    setRunError(null)
    setConfirmClear(false)
  }, [record, getNodes, setNodes, setEdges])

  const clearSelection = useCallback(() => {
    setNodes(ns => ns.some(n => n.selected) ? ns.map(n => (n.selected ? { ...n, selected: false } : n)) : ns)
    setEdges(es => es.some(e => e.selected) ? es.map(e => (e.selected ? { ...e, selected: false } : e)) : es)
  }, [setNodes, setEdges])

  // ✨ Tidy: arrange the programs (the selection only, when 2+ are selected). One undo step.
  // 'auto' follows the shape of the canvas on screen: a wide window flows left → right, a tall one top → bottom.
  const handleTidy = useCallback((direction = 'auto') => {
    // the sizes React Flow has measured (getNodes() does not carry them, so the layout would guess)
    const current = getNodes().map(n => {
      const measured = getInternalNode(n.id)?.measured
      return measured ? { ...n, measured } : n
    })
    const sel = current.filter(n => n.selected).map(n => n.id)
    const canvas = document.querySelector('.react-flow')
    const aspect = canvas && canvas.clientHeight ? canvas.clientWidth / canvas.clientHeight : 16 / 9
    const { positions } = autoLayout({ nodes: current, edges: edgesRef.current, only: sel.length > 1 ? sel : null, direction, aspect })
    if (!Object.keys(positions).length) return
    record()
    setNodes(ns => ns.map(n => (positions[n.id] ? { ...n, position: positions[n.id] } : n)))
    setTimeout(() => fitView({ padding: 0.15, duration: 300, minZoom: 0.05 }), 60)
  }, [getNodes, getInternalNode, record, setNodes, fitView])
  const handleTidyRef = useRef(handleTidy)
  handleTidyRef.current = handleTidy

  useEffect(() => {
    const onKey = (e) => {
      if (isModalLocked()) return          // a helper window is open: it owns the keyboard
      const t = e.target
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.key === 'Escape') {
        flowStore.setState({ connectionClickStartHandle: null })
        clearSelection()
        return
      }
      if (!(e.metaKey || e.ctrlKey)) return
      // ⇧⌘L tidies (auto); ⌥⇧⌘L tidies top → bottom. e.code, because Option changes e.key on macOS.
      if (e.shiftKey && e.code === 'KeyL') { e.preventDefault(); handleTidyRef.current(e.altKey ? 'vertical' : 'auto'); return }
      if (e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo() }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo() }
      else if (k === 'a') {
        e.preventDefault()
        setNodes(ns => ns.map(n => (n.selected ? n : { ...n, selected: true })))
      }
      else if (k === 'c') {
        // A highlighted piece of text (e.g. in the console) always wins: let the native copy happen.
        const picked = window.getSelection?.()?.toString() || ''
        if (picked.trim()) return
        if (copySelection()) e.preventDefault()
      }
      else if (k === 'v') { if (clipboardRef.current) { e.preventDefault(); pasteClipboard('cursor') } }
      else if (k === 'd') { e.preventDefault(); duplicateSelection() }
      else if (k === 'g') { e.preventDefault(); if (e.shiftKey) grouping.ungroupSelection(); else grouping.groupSelection() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo, clearSelection, setNodes, flowStore, copySelection, pasteClipboard, duplicateSelection, grouping])

  const connecting = useStore(st => !!st.connectionClickStartHandle)
  const selectedNodes = nodes.filter(n => n.selected)
  const selectedEdges = edges.filter(e => e.selected)
  const deletableSelected = selectedNodes.filter(n => n.deletable !== false)
  const canGroup = selectedNodes.filter(n => n.type === 'effectNode' && !n.parentId).length >= 2
  const canUngroup = selectedNodes.some(n => n.type === 'groupNode')
  const selectionCount = selectedNodes.length + selectedEdges.length
  const deleteSelection = useCallback(() => {
    deleteElements({ nodes: deletableSelected.map(n => ({ id: n.id })), edges: selectedEdges.map(e => ({ id: e.id })) })
  }, [deleteElements, deletableSelected, selectedEdges])

  // Synchronous mirror of `progress` (React state updates aren't readable
  // synchronously) and the index of the in-place-updating progress line
  // currently shown in the log console, if any.
  const progressRef = useRef(null)
  useEffect(() => { progressRef.current = progress }, [progress])
  const runStartRef = useRef(0)
  const { notifyOnFinish } = useSettings()
  const notifyRef = useRef(notifyOnFinish)
  notifyRef.current = notifyOnFinish

  // What happened, kept after the run so a minimised console can still show it (see LogPanel's result chip), plus an
  // optional system notification when the app isn't in front.
  const finishRun = useCallback((status, message) => {
    const p = progressRef.current
    const seconds = runStartRef.current ? Math.round((Date.now() - runStartRef.current) / 1000) : 0
    const info = { status, step: p?.step || 0, total: p?.total || 0, name: p?.name || '', seconds, message: message || '' }
    setLastRun(info)
    try {
      if (notifyRef.current !== false && typeof Notification !== 'undefined' && !document.hasFocus() && status !== 'cancelled') {
        const title = status === 'ok' ? 'Videobeaux — finished' : 'Videobeaux — failed'
        const body = status === 'ok'
          ? `${info.total} step${info.total === 1 ? '' : 's'} in ${seconds}s`
          : `Step ${info.step || '?'}${info.name ? ` (${info.name})` : ''}: ${String(message || '').split('\n')[0].slice(0, 120)}`
        new Notification(title, { body })
      }
    } catch { /* notifications unavailable — the in-app chip still shows the result */ }
  }, [setLastRun])
  const liveLineIndexRef = useRef(null)

  // One output socket may feed many downstream nodes (fan-out, for DAG
  // branches); one input socket may only ever receive a single connection.
  // So we dedupe by TARGET, not source — the inverse of a simple linear chain.
  const onConnect = useCallback(
    (params) => { record(); setEdges(eds => {
      const withoutOld = eds.filter(e =>
        !(e.target === params.target &&
          (e.targetHandle ?? null) === (params.targetHandle ?? null))
      )
      return addEdge({ ...params, type: 'smoothstep' }, withoutOld)
    }) },
    [setEdges, record]
  )

  const isValidConnection = useCallback(
    (conn) => conn.source !== conn.target,
    []
  )

  const onDragOver = useCallback(e => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    if (e.dataTransfer.types?.includes('Files')) setFileDragOver(true)
  }, [])

  // Shared by drag-drop (onDrop below) and double-click-to-add (Sidebar, via
  // registerCanvasActions) — the only difference between the two entry points
  // is how `position` gets computed.
  const addProgramNode = useCallback((programId, position) => {
    const id = `effect-${++_nodeCounter}-${Date.now()}`
    // Seed args with each field's default so the node's actual data matches
    // what its form fields visually show from the moment it's added —
    // otherwise a required arg with a default (e.g. a select the user never
    // touches) looks filled in but is silently missing until edited.
    const initialArgs = {}
    for (const a of (programMap[programId]?.args || [])) {
      if (a.default !== undefined) initialArgs[a.name] = a.default
    }
    record()
    setNodes(nds => [...nds, {
      id,
      type: 'effectNode',
      position,
      data: { program: programId, args: initialArgs }
    }])
  }, [setNodes, programMap, record])

  // Extra source videos are numbered "Input 2", "Input 3", … (the original
  // Input node is "Input 1" in spirit). Pick the lowest number not already
  // taken rather than counting nodes, so deleting Input 2 and adding another
  // yields Input 2 again instead of a duplicate "Input 3".
  const addInputNode = useCallback((position) => {
    const id = `input-${++_nodeCounter}-${Date.now()}`
    record()
    setNodes(nds => {
      const used = new Set([1])
      for (const n of nds) {
        if (n.type !== 'inputNode') continue
        const m = /^Input (\d+)$/.exec(n.data?.label || '')
        if (m) used.add(parseInt(m[1], 10))
      }
      let num = 2
      while (used.has(num)) num++
      return [...nds, {
        id,
        type: 'inputNode',
        position,
        data: { filePath: '', label: `Input ${num}` }
      }]
    })
  }, [setNodes, record])

  // Current visible center of the canvas in flow coordinates, with a small
  // jitter so repeated double-clicks don't stack nodes exactly on top of
  // each other.
  const viewportCenterPosition = useCallback(() => {
    const rect = wrapperRef.current?.getBoundingClientRect()
    const center = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    const jitter = () => (Math.random() - 0.5) * 60
    return screenToFlowPosition({ x: center.x + jitter(), y: center.y + jitter() })
  }, [screenToFlowPosition])

  useEffect(() => {
    registerCanvasActions?.({
      addProgram: (programId) => addProgramNode(programId, viewportCenterPosition()),
      addInput: () => addInputNode(viewportCenterPosition()),
      snapshot: () => serializeWorkspace({ nodes: getNodes(), edges: edgesRef.current, viewport: null })   // BUG-REPORT: the canvas as JSON
    })
  }, [registerCanvasActions, addProgramNode, addInputNode, viewportCenterPosition])

  // ── Files dropped from the OS ─────────────────────────────────────────────
  const [fileDragOver, setFileDragOver] = useState(false)
  const [dropNote, setDropNote] = useState('')
  const VIDEO_EXT = /\.(mp4|mov|m4v|avi|mkv|webm|mts|m2ts|mpg|mpeg|mxf|gif)$/i
  const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i
  const dropFiles = useCallback(async (files, position) => {
    const paths = files.map(f => window.electronAPI.pathForFile?.(f)).filter(Boolean)
    const videos = paths.filter(p => VIDEO_EXT.test(p))
    const others = paths.filter(p => !VIDEO_EXT.test(p))
    if (!videos.length) {
      setDropNote(others.some(p => AUDIO_EXT.test(p))
        ? 'Audio files go onto a program\'s audio field (e.g. Add Audio → Music file). Drop it on that field, or use its Browse button.'
        : 'Drop video files here to use them as inputs.')
      setTimeout(() => setDropNote(''), 5000)
      return
    }
    record()
    const all = getNodes()
    const firstInput = all.find(n => n.id === 'input-1' && n.type === 'inputNode')
    let list = [...videos]
    const changes = []
    if (firstInput && !firstInput.data?.filePath && !firstInput.data?.folderPath) {
      changes.push([firstInput.id, list.shift()])
    }
    setNodes(nds => nds.map(n => (changes.find(c => c[0] === n.id) ? { ...n, data: { ...n.data, filePath: changes.find(c => c[0] === n.id)[1] } } : n)))
    list.forEach((path, i) => {
      const id = newId('input')
      setNodes(nds => {
        const used = new Set([1])
        for (const n of nds) {
          const m = /^Input (\d+)$/.exec(n.data?.label || '')
          if (m) used.add(parseInt(m[1], 10))
        }
        let num = 2
        while (used.has(num)) num++
        return [...nds, { id, type: 'inputNode', position: { x: position.x + i * 30, y: position.y + i * 30 }, data: { filePath: path, label: `Input ${num}` } }]
      })
    })
  }, [getNodes, setNodes, record, newId])

  const onDrop = useCallback(e => {
    e.preventDefault()
    setFileDragOver(false)

    const nodeKind = e.dataTransfer.getData('application/videobeaux-node')
    if (nodeKind === 'inputNode') {
      addInputNode(screenToFlowPosition({ x: e.clientX, y: e.clientY }))
      return
    }

    const programId = e.dataTransfer.getData('application/videobeaux-program')
    if (programId) {
      addProgramNode(programId, screenToFlowPosition({ x: e.clientX, y: e.clientY }))
      return
    }

    // Files dragged in from Finder / Explorer: each video becomes an Input node at the drop point
    // (the first one fills the original Input if it is still empty).
    const files = Array.from(e.dataTransfer.files || [])
    if (files.length) dropFiles(files, screenToFlowPosition({ x: e.clientX, y: e.clientY }))
  }, [screenToFlowPosition, addInputNode, addProgramNode, dropFiles])

  // IPC event listeners
  useEffect(() => {
    const removeLog = window.electronAPI.onLogMessage(({ text, type }) => {

      // ── FFmpeg progress stat lines (pre-classified by main process) ───────
      // The main process buffers stderr, splits on \r/\n, and sends stat lines
      // (containing time=<HH:MM:SS>) as type:'progress'. These never go into
      // the log as normal entries — instead they update one dedicated
      // "live" line in place (see liveLineIndexRef below), so the console
      // shows a single progress bar that fills in place rather than a new,
      // ever-longer line per update.
      if (type === 'progress') {
        const timeM  = text.match(/time=\s*(\d+):(\d+):(\d+\.\d+)/)
        const speedM = text.match(/speed=\s*([\d.]+)x/)
        if (timeM) {
          const current  = parseHMS(timeM[1], timeM[2], timeM[3])
          const speed    = speedM ? `${speedM[1]}×` : ''
          const duration = progressRef.current?.duration ?? null
          const pct = duration
            ? Math.min(99, Math.round((current / duration) * 100))
            : null

          setProgress(prev => (prev ? { ...prev, current, pct, speed } : null))

          const barText = renderProgressLine(pct, speed)
          setLogs(prev => {
            const idx = liveLineIndexRef.current
            if (idx !== null && prev[idx]?.type === 'progress-line') {
              const next = prev.slice()
              next[idx] = { text: barText, type: 'progress-line' }
              return next
            }
            liveLineIndexRef.current = prev.length
            return [...prev, { text: barText, type: 'progress-line' }]
          })
        }
        return
      }

      // ── Normal output ──────────────────────────────────────────────────────

      // Parse our own step-start marker:  ── Step X / Y: program_name
      const stepM = text.match(/── Step (\d+) \/ (\d+): (.+)/)
      if (stepM) {
        // Previous step's final progress line stays behind as history;
        // the next progress update starts a fresh live line.
        liveLineIndexRef.current = null
        setProgress(prev => prev && ({
          ...prev,
          step:     parseInt(stepM[1], 10),
          total:    parseInt(stepM[2], 10),
          name:     stepM[3].trim(),
          pct:      null,
          speed:    '',
          duration: null,
          current:  0,
        }))
      }

      // Parse FFmpeg's own "Duration: HH:MM:SS.ss" banner, when present
      // (only shown if a program runs ffmpeg with its stderr visible).
      const durM = text.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/)
      if (durM) {
        const dur = parseHMS(durM[1], durM[2], durM[3])
        setProgress(prev => prev ? { ...prev, duration: dur } : null)
      }

      // Parse the videobeaux CLI's own "Input duration: N.NN seconds" line
      // (stdout, printed unconditionally by run_ffmpeg_with_progress before
      // it invokes ffmpeg) — this is the duration source that actually
      // fires in practice, since ffmpeg's own stderr banner above is
      // normally suppressed (stderr=DEVNULL) unless show_ffmpeg_output=True.
      const inputDurM = text.match(/Input duration:\s*([\d.]+)\s*seconds/)
      if (inputDurM) {
        const dur = parseFloat(inputDurM[1])
        setProgress(prev => prev ? { ...prev, duration: dur } : null)
      }

      setLogs(prev => [...prev, { text, type }])
    })

    const removeComplete = window.electronAPI.onPipelineComplete(() => {
      finishRun('ok')
      setIsRunning(false)
      setProgress(null)
    })

    const removeError = window.electronAPI.onPipelineError(({ message }) => {
      finishRun('failed', message)
      setIsRunning(false)
      setRunError(message)
      setProgress(null)
    })

    return () => { removeLog(); removeComplete(); removeError() }
  }, [setIsRunning, setLogs, setProgress, finishRun])

  const handleRun = async () => {
    setRunError(null)
    let pipeline
    try {
      pipeline = buildPipeline(nodes, edges, programMap)
    } catch (err) {
      setRunError(err.message)
      return
    }

    // Pre-flight: ask before silently overwriting an existing output file or
    // a non-empty batch output folder. A "Cancel" here just quietly aborts —
    // same as never having clicked Run.
    if (!autoOverwrite) {
      const { proceed } = await window.electronAPI.confirmOverwrite({
        outputPath: pipeline.outputPath,
        isBatch: pipeline.finalProducesBatch
      })
      if (!proceed) return
    }

    setLogs([])
    liveLineIndexRef.current = null
    setLogCollapsed(false)
    setLastRun(null)
    runStartRef.current = Date.now()
    setIsRunning(true)
    // Seed progress state with total step count; step details fill in as log arrives
    setProgress({
      step: 0, total: pipeline.tasks.length, name: '',
      pct: null, speed: '', duration: null, current: 0
    })
    window.electronAPI.runPipeline(pipeline)
  }

  const handleCancel = () => {
    window.electronAPI.cancelPipeline()
    finishRun('cancelled')
    setIsRunning(false)
    setProgress(null)
    setLogs(prev => [...prev, { text: '\nCancelled by user.\n', type: 'error' }])
  }

  // Only id/type/position/data(/deletable) are persisted — everything else on
  // a React Flow node (measured, selected, dragging, …) is transient render
  // state that gets recomputed on next render, not part of the pipeline.
  const handleSave = async () => {
    // Only what's needed to rebuild the canvas. Group membership (parentId), group size and the hidden flag of
    // collapsed members must be kept or a saved group would come back as loose, overlapping nodes.
    const cleanNodes = nodes.map(({ id, type, position, data, deletable, parentId, expandParent, width, height, style, hidden, draggable, zIndex }) => ({
      id, type, position, data,
      ...(deletable === false ? { deletable } : {}),
      ...(parentId ? { parentId, expandParent: true } : {}),
      ...(type === 'groupNode' ? { width, height, style, zIndex: -1 } : {}),
      ...(hidden ? { hidden: true } : {}),
      ...(draggable === false ? { draggable: false } : {})
    }))
    const cleanEdges = edges.map(({ id, source, target, sourceHandle, targetHandle, type }) => ({
      id, source, target,
      sourceHandle: sourceHandle ?? null,
      targetHandle: targetHandle ?? null,
      type
    }))
    try {
      const savedPath = await window.electronAPI.savePreset({
        presetFormatVersion: 1,
        savedAt: new Date().toISOString(),
        nodes: cleanNodes,
        edges: cleanEdges
      })
      if (savedPath) {
        setLogs(prev => [...prev, { text: `💾 Saved preset to ${savedPath}\n`, type: 'log' }])
      }
    } catch (err) {
      setLogs(prev => [...prev, { text: `❌ Could not save preset: ${err.message}\n`, type: 'error' }])
    }
  }

  // Snapshot: fit the whole patch in view, capture the canvas as a PNG and save it next to the preset JSON
  // (same base name) — the picture is the visual reference, the JSON is what you can load back.
  const handleSnapshot = async () => {
    const cleanPreset = () => ({
      presetFormatVersion: 1,
      savedAt: new Date().toISOString(),
      nodes: nodes.map(({ id, type, position, data, deletable, parentId, expandParent, width, height, style, hidden, draggable }) => ({
        id, type, position, data,
        ...(deletable === false ? { deletable } : {}),
        ...(parentId ? { parentId, expandParent: true } : {}),
        ...(type === 'groupNode' ? { width, height, style, zIndex: -1 } : {}),
        ...(hidden ? { hidden: true } : {}),
        ...(draggable === false ? { draggable: false } : {})
      })),
      edges: edges.map(({ id, source, target, sourceHandle, targetHandle, type }) => ({
        id, source, target, sourceHandle: sourceHandle ?? null, targetHandle: targetHandle ?? null, type
      }))
    })
    try {
      clearSelection()
      await fitView({ padding: 0.12, duration: 0, minZoom: 0.05 })
      await new Promise(r => setTimeout(r, 350))                  // let the viewport + edges settle before the capture
      const r = wrapperRef.current.getBoundingClientRect()
      const res = await window.electronAPI.saveSnapshot({
        rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
        preset: cleanPreset()
      })
      if (res?.ok) setLogs(prev => [...prev, { text: `📸 Saved ${res.png}\n   and ${res.json}\n`, type: 'log' }])
    } catch (err) {
      setLogs(prev => [...prev, { text: `❌ Could not save snapshot: ${err.message}\n`, type: 'error' }])
    }
  }

  // Replace the canvas with a preset. Shared by Load preset (a file the user picks) and the Examples library. Returns false when
  // nothing was loaded (the preset isn't usable, or the user kept the current canvas), so the Examples window can stay open.
  const applyPreset = async (data) => {
    if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
      setLogs(prev => [...prev, { text: '❌ Not a valid preset file.\n', type: 'error' }])
      return false
    }

    const canvasHasWork = nodes.length > 2 || edges.length > 0 ||
      nodes.some(n => n.type !== 'effectNode' && (n.data?.filePath || ''))
    if (canvasHasWork && !window.confirm('Loading a preset replaces the current canvas. Continue?')) {
      return false
    }

    const missing = [...new Set(
      data.nodes.filter(n => n.type === 'effectNode' && !programMap[n.data?.program])
        .map(n => n.data?.program)
    )]
    if (missing.length) {
      setLogs(prev => [...prev, {
        text: `⚠️  Preset references unknown program(s): ${missing.join(', ')} — those nodes will show as "Unknown" until fixed or removed.\n`,
        type: 'log'
      }])
    }

    record()
    const resolved = await window.electronAPI.resolvePresetTokens(data.nodes)
    setNodes(resolved)
    setEdges(data.edges)
    setRunError(null)

    // Keep newly-dropped node IDs from colliding with the loaded ones.
    const maxSuffix = data.nodes.reduce((max, n) => {
      const m = /-(\d+)(?:-\d+)?$/.exec(n.id)
      return m ? Math.max(max, parseInt(m[1], 10)) : max
    }, _nodeCounter)
    _nodeCounter = maxSuffix
    return true
  }

  const handleLoad = async () => {
    let result
    try {
      result = await window.electronAPI.loadPreset()
    } catch (err) {
      setLogs(prev => [...prev, { text: `❌ Could not read preset file: ${err.message}\n`, type: 'error' }])
      return
    }
    if (!result) return
    await applyPreset(result.data)
  }

  const openExample = async (example) => {
    let data
    try {
      data = await window.electronAPI.openExample(example.file)
    } catch (err) {
      setLogs(prev => [...prev, { text: `❌ Could not open example: ${err.message}\n`, type: 'error' }])
      return false
    }
    return applyPreset(data)
  }

  const [examplesOpen, setExamplesOpen] = useState(false)

  return (
    <CanvasHistoryContext.Provider value={{ record }}>
    <GroupContext.Provider value={groupCtx}>
    <RealEdgesContext.Provider value={edges}>
    <div
      ref={wrapperRef}
      className={canvasBg ? 'has-canvas-bg' : undefined}
      style={{ flex: 1, position: 'relative', overflow: 'hidden' }}
      onMouseMove={e => { mouseFlowRef.current = screenToFlowPosition({ x: e.clientX, y: e.clientY }) }}
      onMouseLeave={() => { mouseFlowRef.current = null }}
    >
      {examplesOpen && <ExamplesBrowser onClose={() => setExamplesOpen(false)} onOpen={openExample} />}
      {canvasBg && (
        <div
          className="canvas-bg-layer"
          style={{
            backgroundImage: `url("${window.electronAPI.mediaUrl(canvasBg)}")`,
            opacity: canvasBgOpacity,
            backgroundSize: canvasBgFit === 'tile' ? 'auto' : canvasBgFit,
            backgroundRepeat: canvasBgFit === 'tile' ? 'repeat' : 'no-repeat'
          }}
        />
      )}
      <ReactFlow
        nodes={nodes}
        edges={displayEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={handleEdgesChange}
        onConnect={onConnect}
        onNodeDragStart={() => record()}
        onPaneClick={() => flowStore.setState({ connectionClickStartHandle: null })}
        onBeforeDelete={async (d) => {
          const folded = d.nodes.filter(n => n.type === 'groupNode' && n.data?.collapsed)
          if (folded.length && !window.confirm(`Delete ${folded.length === 1 ? `the group “${folded[0].data.label}”` : `${folded.length} groups`} and all the programs inside?`)) return false
          record()
          return d
        }}
        isValidConnection={isValidConnection}
        onDrop={onDrop}
        onDragOver={onDragOver}
        nodeTypes={NODE_TYPES}
        deleteKeyCode={modalLocked ? null : ['Backspace', 'Delete']}
        fitView={!(restored && restored.viewport)}
        defaultViewport={restored && restored.viewport ? restored.viewport : undefined}
        onMoveEnd={() => saveNowRef.current()}
        fitViewOptions={{ padding: 0.2, minZoom: 0.05 }}
        minZoom={0.05}
        maxZoom={3}
        onDragLeave={() => setFileDragOver(false)}
        defaultEdgeOptions={{ type: 'smoothstep' }}
        colorMode={theme === 'dark' ? 'dark' : 'light'}
        selectionMode={SelectionMode.Partial}
        proOptions={{ hideAttribution: true }}
      >
        <ClickConnectLine />
        <Background color={theme === 'dark' ? '#34323c' : '#d8d4c2'} gap={24} size={1.5} />
        <Controls>
          <ControlButton onClick={() => setAllCollapsed(true)} title="Fold every program (header only)" aria-label="Collapse all programs">
            <span style={{ fontSize: 13, lineHeight: 1 }}>▤</span>
          </ControlButton>
          <ControlButton onClick={() => setAllCollapsed(false)} title="Unfold every program" aria-label="Expand all programs">
            <span style={{ fontSize: 13, lineHeight: 1 }}>▦</span>
          </ControlButton>
          <ControlButton
            onClick={() => setAutoOverwrite(!autoOverwrite)}
            title={autoOverwrite
              ? 'Overwrite is ON — Run replaces an existing output without asking. Click to turn it off.'
              : 'Overwrite is OFF — Run asks before replacing an existing output. Click to turn it on (one-step runs).'}
            aria-pressed={autoOverwrite}
            className={autoOverwrite ? 'overwrite-on' : ''}
          >
            <span style={{ fontSize: 14, lineHeight: 1, filter: autoOverwrite ? 'none' : 'grayscale(1) opacity(0.6)' }}>🔥</span>
          </ControlButton>
        </Controls>
        <MiniMap
          nodeColor={n => {
            if (n.type === 'inputNode')  return '#32b9df'
            if (n.type === 'outputNode') return '#ff6847'
            const prog = programMap[n.data?.program]
            return prog?.categoryColor || '#8a8a80'
          }}
          maskColor={theme === 'dark' ? 'rgba(243,241,231,0.25)' : 'rgba(8,8,8,0.35)'}
        />

        {/* Toolbar (Undo … Clear) and Run — they shrink with the canvas instead of covering it (CanvasToolbar.jsx) */}
        <Panel position="top-left">
          <CanvasToolbar
            width={canvasWidth}
            isRunning={isRunning}
            canUndo={canUndo} canRedo={canRedo} onUndo={undo} onRedo={redo}
            onSave={handleSave} onLoad={() => handleLoad()} onExamples={() => setExamplesOpen(true)} onSnapshot={handleSnapshot}
            onTidy={() => handleTidy('auto')} tidyLabel={selectionCount > 0 ? 'Tidy selection' : 'Tidy'}
            onClear={() => setConfirmClear(true)}
          />
        </Panel>

        <Panel position="top-right">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
            <RunButton width={canvasWidth} isRunning={isRunning} onRun={handleRun} onCancel={handleCancel} overwrite={autoOverwrite} />
            {runError && (
              <div style={{
                background: 'var(--paper)', border: '2px solid var(--coral)',
                borderRadius: 'var(--radius-sm)', padding: '7px 12px',
                fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--coral)',
                maxWidth: Math.max(160, Math.min(300, canvasWidth - 24)), lineHeight: 1.5, boxShadow: 'var(--shadow-sm)'
              }}>
                {runError}
              </div>
            )}
          </div>
        </Panel>

        {selectionCount > 0 && showSelectionBar && (
          <Panel position="bottom-left" style={{ marginLeft: 56, marginBottom: 12 }}>
            <div className="selection-pill">
              <span className="selection-pill__count" title={`${selectedNodes.length} program(s), ${selectedEdges.length} connection(s) selected`}>
                {selectionCount} selected
              </span>
              <button onClick={() => { copySelection() }} disabled={deletableSelected.length === 0}
                      title="Copy (⌘C) — then paste with ⌘V">⎘</button>
              <button onClick={duplicateSelection} disabled={isRunning || deletableSelected.length === 0}
                      title="Duplicate (⌘D)">⧉</button>
              {canGroup && (
                <button onClick={grouping.groupSelection} disabled={isRunning} title="Group the selected programs (⌘G)">▣ Group</button>
              )}
              {canUngroup && (
                <button onClick={grouping.ungroupSelection} disabled={isRunning} title="Ungroup (⇧⌘G)">⇱ Ungroup</button>
              )}
              <button className="selection-pill__delete" onClick={deleteSelection}
                      disabled={isRunning || (deletableSelected.length === 0 && selectedEdges.length === 0)}
                      title="Delete (Backspace / Delete)">⌫</button>
              <button onClick={clearSelection} title="Deselect (Esc)">✕</button>
            </div>
          </Panel>
        )}

      </ReactFlow>
      {fileDragOver && (
        <div style={{ position: 'absolute', inset: 8, zIndex: 20, pointerEvents: 'none', border: '4px dashed var(--select)', borderRadius: 16,
                      background: 'color-mix(in srgb, var(--select) 10%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ background: 'var(--select)', color: '#080808', border: '3px solid #080808', borderRadius: 10, padding: '8px 16px',
                         fontFamily: 'var(--font-display)', fontSize: 14 }}>Drop video files to add them as inputs</span>
        </div>
      )}
      {dropNote && (
        <div role="status" style={{ position: 'absolute', left: '50%', bottom: 60, transform: 'translateX(-50%)', zIndex: 30, maxWidth: 520,
                                    background: 'var(--paper)', color: 'var(--ink)', border: 'var(--border)', borderRadius: 10, boxShadow: 'var(--shadow-sm)',
                                    padding: '8px 12px', fontSize: 12 }}>{dropNote}</div>
      )}
      {confirmClear && (
        <ConfirmDialog
          title="Clear the workspace?"
          danger
          confirmLabel="Clear"
          message={<>
            This removes {nodes.filter(n => n.type === 'effectNode').length} program(s)
            {nodes.some(n => n.type === 'groupNode') ? `, ${nodes.filter(n => n.type === 'groupNode').length} group(s)` : ''}
            {nodes.filter(n => n.type === 'inputNode' && n.deletable !== false).length ? ', the extra inputs' : ''} and {edges.length} connection(s).
            The Input and Output file names are cleared too. You can undo it with ⌘Z.
          </>}
          onConfirm={clearWorkspace}
          onCancel={() => setConfirmClear(false)}
        />
      )}
    </div>
    </RealEdgesContext.Provider>
    </GroupContext.Provider>
    </CanvasHistoryContext.Provider>
  )
}

// ── App root ─────────────────────────────────────────────────────────────────

export default function App() {
  return (
    <SettingsProvider>
      <ProgramsProvider>
        <LicenseGate>
          <AppInner />
        </LicenseGate>
      </ProgramsProvider>
    </SettingsProvider>
  )
}

function AppInner() {
  const [logs, setLogs]                 = useState([])
  const [isRunning, setIsRunning]       = useState(false)
  // progress: null when idle, object while running
  // { step, total, name, pct (0-100|null), speed, duration (s|null), current (s) }
  const [progress, setProgress]         = useState(null)
  // result of the last run { status: 'ok'|'failed'|'cancelled', step, total, name, seconds, message } — null while running / before the first run
  const [lastRun, setLastRun]           = useState(null)
  const [showSetup, setShowSetup]       = useState(false)
  const [showHelp, setShowHelp]         = useState(false)
  const { sidebarCollapsed, setSidebarCollapsed, consoleCollapsed, setConsoleCollapsed, consoleHeight, setConsoleHeight } = useSettings()
  const logCollapsed = consoleCollapsed
  const setLogCollapsed = useCallback((v) => setConsoleCollapsed(typeof v === 'function' ? v(consoleCollapsed) : v), [consoleCollapsed, setConsoleCollapsed])
  // Set by FlowCanvas once it's mounted (it owns node state) — lets Sidebar
  // add a node via double-click without prop-drilling node state itself.
  const [canvasActions, setCanvasActions] = useState(null)
  const registerCanvasActions = useCallback(actions => setCanvasActions(actions), [])
  const license = useLicense()


  // App-level shortcuts: ⌘B programs list, ⌘J console, F1 / ? help.
  useEffect(() => {
    const onKey = (e) => {
      if (isModalLocked()) return
      const t = e.target
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (e.key === 'F1' || (e.key === '?' && !typing && !e.metaKey && !e.ctrlKey)) { e.preventDefault(); setShowHelp(true); return }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || typing) return
      const k = e.key.toLowerCase()
      if (k === 'b') { e.preventDefault(); setSidebarCollapsed(!sidebarCollapsed) }
      else if (k === 'j') { e.preventDefault(); setConsoleCollapsed(!consoleCollapsed) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sidebarCollapsed, consoleCollapsed, setSidebarCollapsed, setConsoleCollapsed])

  // Show Setup the first time the app runs (to offer the optional local-AI downloads) and any
  // time the core engine isn't ready (fresh clone, broken install) — it then repairs itself.
  const { ready: settingsReady, setupSeen } = useSettings()
  useEffect(() => {
    if (!settingsReady) return
    window.electronAPI.checkEnvironment().then(env => {
      if (!env.ready || !setupSeen) setShowSetup(true)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsReady])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden' }}>
      {/* Header — left padding clears the macOS traffic-light buttons, which
          float over the content area under titleBarStyle:'hiddenInset'. */}
      <header style={{
        height: 52, background: 'var(--paper)', borderBottom: 'var(--border)',
        display: 'flex', alignItems: 'center', padding: '0 16px 0 84px', gap: 10,
        flexShrink: 0, WebkitAppRegion: 'drag'
      }}>
        <img src={tvIcon} alt="" width={32} height={32} style={{ flexShrink: 0 }} />
        <span style={{
          fontFamily: 'var(--font-display)',
          fontSize: 17, letterSpacing: '0.01em', color: 'var(--ink)'
        }}>
          videobeaux
        </span>
        <span style={{
          fontFamily: 'var(--font-mono)', fontWeight: 600,
          fontSize: 10, letterSpacing: '0.06em', textTransform: 'uppercase',
          color: 'var(--paper)', background: 'var(--purple)',
          border: '2px solid var(--ink)', borderRadius: 5, padding: '2px 6px'
        }}>
          by schwwaaa
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, WebkitAppRegion: 'no-drag' }}>
          {license?.trial && <TrialBanner daysLeft={license.trialDaysLeft} canBuy={!!license.buyUrl} />}
          <AppearanceMenu />
          <button
            onClick={() => setShowSetup(true)}
            style={{
              background: 'var(--paper)', color: 'var(--ink)',
              height: 30, boxSizing: 'border-box', lineHeight: 1, padding: '0 10px', borderRadius: 'var(--radius-sm)',
              fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 11,
              border: '2px solid var(--ink)', cursor: 'pointer'
            }}
          >
            ⚙ Setup
          </button>
          <button
            onClick={() => setShowHelp(true)}
            title="Help (F1)"
            aria-label="Help"
            style={{
              background: 'var(--paper)', color: 'var(--ink)',
              width: 30, height: 30, boxSizing: 'border-box', lineHeight: 1, padding: 0, borderRadius: 'var(--radius-sm)',
              fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 13,
              border: '2px solid var(--ink)', cursor: 'pointer'
            }}
          >
            ?
          </button>
        </div>
      </header>

      <BrandedTooltips />
      {showSetup && <SetupScreen onClose={() => setShowSetup(false)} />}
      {showHelp && <HelpWindow onClose={() => setShowHelp(false)}                                              // BUG-REPORT
                              logText={logs.slice(-1000).map(l => l.text).join('')}                           // BUG-REPORT
                              canvasJson={canvasActions?.snapshot?.() ?? ''} />}{/* BUG-REPORT */}

      {/* Main body */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
        <Sidebar canvasActions={canvasActions} collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed(!sidebarCollapsed)} />

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0 }}>
          <ReactFlowProvider>
            <FlowCanvas
              registerCanvasActions={registerCanvasActions}
              isRunning={isRunning}
              setIsRunning={setIsRunning}
              setLogs={setLogs}
              setLogCollapsed={setLogCollapsed}
              progress={progress}
              setProgress={setProgress}
              setLastRun={setLastRun}
            />
          </ReactFlowProvider>

          <LogPanel
            logs={logs}
            isRunning={isRunning}
            progress={progress}
            lastRun={lastRun}
            onShowRun={() => { setConsoleCollapsed(false); setLastRun(null) }}
            collapsed={logCollapsed}
            height={consoleHeight}
            onResize={setConsoleHeight}
            onToggle={() => setConsoleCollapsed(!consoleCollapsed)}
            onClear={() => setLogs([])}
          />
        </div>
      </div>
    </div>
  )
}
