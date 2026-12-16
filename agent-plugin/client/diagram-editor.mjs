import { createRequestId } from './api.mjs'
import { mindTopicPath } from '../shared/mind-tree.mjs'

function descendants(graph, id) {
  const subtree = new Set([id])
  for (const parent of subtree) for (const edge of graph.edges) if (edge.from === parent) subtree.add(edge.to)
  return subtree
}

// There is one in-canvas action at a time. Keep its version, target and id
// together through confirmation and retries. Nothing is written before submit.
export function createCanvasActions(React, { Button }) {
  const { createElement:h, useLayoutEffect, useState, useRef } = React
  return function useCanvasActions({ session, save, reload, updateLayout, enabled }) {
    const [state, setState] = useState(null)
    const lock = useRef(false)
    const form = useRef(null)
    const action = state?.sessionId === session?.id ? state : null
    const graph = session?.graph
    const mind = session?.diagramType === 'mindmap'
    const revision = session?.revision
    const layoutRevision = session?.layout?.revision ?? 0
    const stale = action && (action.stale || action.expectedRevision !== revision || action.expectedLayoutRevision !== layoutRevision)
    const name = id => graph.nodes.find(n=>n.id===id)?.label || ''
    const path = id => mindTopicPath(graph,id)?.join(' › ') || name(id)
    const start = (type,details={}) => ({ type, sessionId:session.id, expectedRevision:revision,
      expectedLayoutRevision:layoutRevision, ...details })
    const change = patch => setState(current => current ? { ...current, ...patch } : current)
    useLayoutEffect(()=>{ setState(null) },[session?.id])
    async function refresh() {
      if (lock.current) return
      lock.current = true
      change({busy:true})
      try {
        if (await reload()) setState(null)
        else change({ busy:false, stale:true })
      } finally { lock.current=false }
    }
    function cancel() {
      if (lock.current) return
      if (stale || action?.retry) void refresh()
      else setState(null)
    }
    useLayoutEffect(()=>{
      if (!action) return
      const bar = form.current
      const input = bar?.querySelector('input,select,button:enabled')
      input?.focus({preventScroll:true})
      if (input?.tagName==='INPUT') input.select()
    },[action?.type])
    useLayoutEffect(()=>{
      if (!action) return
      function escape(e) {
        if (e.key!=='Escape' || e.isComposing || e.keyCode===229 || e.target.closest('dialog')) return
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }
      document.addEventListener('keydown',escape,true)
      return ()=>document.removeEventListener('keydown',escape,true)
    })
    async function submit(operations,connection) {
      if (lock.current || !enabled || stale) return
      const transaction = action?.retry || {
        sessionId:session.id, requestId:createRequestId(), expectedRevision:revision, operations,
        ...(connection && { connection,expectedLayoutRevision:layoutRevision }),
      }
      lock.current=true
      setState({ ...start('saving'),busy:true })
      try {
        const saved = await save(transaction)
        setState(null)
        return saved
      } catch (error) {
        const retry = !error.status || error.status>=500 || [408,429].includes(error.status) || error.code==='invalid-response'
        setState(start('error',{ message:retry?'保存结果尚未确认。':error.message,
          retry:retry?transaction:null, stale:error.status===409 && error.code!=='SESSION_BUSY' }))
      } finally {lock.current=false}
    }
    function connect(from,to,fromSide,toSide) {
      if (!enabled || action || from===to) return
      const matching=graph.edges.filter(e=>e.from===from && e.to===to)
      const edge=matching[0] || {from,to,kind:'normal',label:''}
      const connection={...edge,fromSide,toSide}
      if (matching.length>1) {
        setState(start('parallel',{matching,connection,index:0}))
      } else if (matching.length) {
        updateLayout({operation:'connect',connection,expectedRevision:revision,expectedLayoutRevision:layoutRevision})
      } else if (!mind) {
        void submit([{op:'addEdge',edge}],connection)
      } else if (to===graph.nodes[0].id) {
        setState(start('error',{message:'中心主题不能移到其他主题下。'}))
      } else if (descendants(graph,to).has(from)) {
        setState(start('error',{message:'不能把主题移到自己的子主题下。'}))
      } else {
        setState(start('move',{id:to,parent:from,connection}))
      }
    }
    function reconnect(edge, end, nodeId, fromSide, toSide) {
      if (mind || !enabled || action || !graph.edges.includes(edge)) return
      const replacement = { ...edge, [end]:nodeId }
      if (replacement.from === replacement.to) return
      const connection = { ...replacement, fromSide, toSide }
      if (edge[end] === nodeId) {
        // The selected edge is known, even if several conditions join the same nodes.
        updateLayout({ operation:'connect', connection, expectedRevision:revision, expectedLayoutRevision:layoutRevision })
        return
      }
      if (graph.edges.some(e => e.from === replacement.from && e.to === replacement.to
        && e.label === edge.label && e.kind === edge.kind)) {
        setState(start('error',{ message:'已有相同方向、条件和类型的连线，原连线已保留。' }))
        return
      }
      return submit([{ op:'updateEdge', edge, replacement }], connection)
    }
    function removeNode(id) {
      const center = mind && id===graph.nodes[0].id
      const count = mind ? descendants(graph,id).size-1 : graph.edges.filter(e=>e.from===id||e.to===id).length
      const extra = count ? '和'+count+'个子主题' : ''
      const linked = count ? '和相连的'+count+'条连线' : ''
      const note = session.nodeDetails?.[id]?.childId ? '子流程将一并归档。' : ''
      setState(start('remove',{ operations:[{op:mind?(center?'clearMap':'removeBranch'):'removeNode',id}],
        message:'删除「'+name(id)+'」'+(mind?extra:linked)+'？'+note }))
    }
    function edgeForm(index,from) {
      const old=graph.edges[index]
      const to=graph.nodes.find(n=>n.id!==from)?.id || from
      setState(start('edge',{old,edge:old || {from,to,label:'',kind:'normal'}}))
    }
    function button(label,onClick,options={}) { return h(Button,{label,onClick,...options}) }
    function render() {
      if (!action) return null
      if (action.busy) return h('div',{className:'sfa-canvas-bar',role:'status'},'正在保存…')
      const {type,id,edge,old}=action
      const names=()=>graph.nodes.map(n=>[n.id,mind?path(n.id):n.label])
      const select=(label,value,entries,update)=>h('label',null,label,
        h('select',{'aria-label':label,value,onChange:e=>update(e.target.value)},entries.map(([v,l])=>h('option',{key:v,value:v},l))))
      const input=(label,value,update)=>h('input',{'aria-label':label,placeholder:label,value,maxLength:120,onChange:e=>update(e.target.value)})
      let fields, accept, label='保存', disabled=false, danger=false
      if (stale || type==='error') {
        fields=h('span',{role:'alert',className:'sfa-error'},stale?'图已更新，请读取最新图后重试。':action.message)
        if (stale) { label='读取最新图'; accept=refresh }
        else if (action.retry) { label='重试保存'; accept=()=>submit() }
      } else if (type==='move' || type==='parent') {
        const dest=graph.edges.find(e=>e.to===id)?.from
        const branch=descendants(graph,id)
        const subject='「'+path(id)+'」'+(branch.size>1?'及其 '+(branch.size-1)+' 个子主题':'')
        fields=type==='move' ? '把'+subject+'移到「'+path(action.parent)+'」下？'
          : h(React.Fragment,null,h('span',null,subject),select('父主题',action.parent,names().filter(([key])=>!branch.has(key)),parent=>change({parent})))
        disabled=action.parent===dest
        label='确认移动'
        accept=()=>submit([{op:'moveBranch',id,parentId:action.parent}],action.connection)
      } else if (type==='parallel') {
        fields=select('要吸附的连线',action.index,action.matching.map((e,i)=>[i,name(e.from)+' → '+name(e.to)+' · '+(e.label||'无条件')+'（'+({normal:'普通',exception:'例外',return:'退回'})[e.kind]+'）']),index=>change({index}))
        label='应用方向'
        accept=()=>{
          const connection={...action.connection,...action.matching[action.index]}
          if (updateLayout({operation:'connect',connection,expectedRevision:revision,expectedLayoutRevision:layoutRevision})) setState(null)
        }
      } else if (type==='remove') {
        fields=action.message
        label='确认删除'
        danger=true
        accept=()=>submit(action.operations)
      } else if (type==='title') {
        fields=input('流程图标题',action.title,title=>change({title}))
        accept=()=>submit([{op:'setTitle',title:action.title.trim()}])
        disabled=graph.title===action.title.trim()
      } else if (type==='edge') {
        const update=patch=>change({edge:{...edge,...patch}})
        fields=h(React.Fragment,null,select('起点',edge.from,names(),from=>update({from})),
          select('终点',edge.to,names(),to=>update({to})),
          select('连线类型',edge.kind,[['normal','普通'],['exception','例外'],['return','退回']],kind=>update({kind})),
          input('条件文字',edge.label,label=>update({label})))
        const replacement={...edge,label:edge.label.trim()}
        disabled=old && Object.keys(replacement).every(k=>replacement[k]===old[k])
        label=old?'保存连线':'建立连线'
        accept=()=>submit([old?{op:'updateEdge',edge:old,replacement}:{op:'addEdge',edge:replacement}])
      }
      return h('form',{ref:form,className:'sfa-canvas-bar','data-canvas-action':type, 'aria-label':'图面操作',
        onKeyDown:e=>{if(e.key==='Enter' && (e.nativeEvent.isComposing || e.nativeEvent.keyCode===229)) e.preventDefault()},
        onSubmit:e=>{e.preventDefault(); if(accept && !disabled) void accept()}},
        h('div',{className:'sfa-action-fields'},fields),
        h('div',{className:'sfa-row-actions'},
          !stale && !action.retry && button(accept?'取消':'知道了',cancel),
          accept && button(label,undefined,{type:'submit',disabled:!!disabled,className:danger?'sfa-danger':'sfa-primary'})))
    }
    return { active:!!action, connect, reconnect, bar:render(), removeNode, edgeForm,
      title:()=>setState(start('title',{title:graph.title})),
      kind:(id,kind)=>submit([{op:'updateNode',id,kind}]),
      parent:id=>setState(start('parent',{id,parent:graph.edges.find(e=>e.to===id)?.from})),
      removeEdge:edge=>setState(start('remove',{message:'删除「'+name(edge.from)+' → '+name(edge.to)+'」这条连线？',operations:[{op:'removeEdge',edge}]})) }
  }
}
