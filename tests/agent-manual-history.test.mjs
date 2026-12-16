import assert from 'node:assert/strict'
import test from 'node:test'
import { chatRows, describeChange } from '../agent-plugin/client/change-history.mjs'
import { matchesSend } from '../agent-plugin/client/api.mjs'
import { diffGraph, emptyGraph } from '../agent-plugin/shared/graph.mjs'

const step = (id,label) => ({id,label,kind:'step'})
const edge = (from,to,label='') => ({from,to,label,kind:'normal'})
const graph = (nodes,edges=[],title='') => ({nodes,edges,title})
const submit = (id,before,after) => ({id,manual:true,status:'completed',edits:[{changes:diffGraph(before,after)}]})
const a = graph([step('a','收件')])
const b = graph([...a.nodes,step('b','复核')],[edge('a','b')])
const c = graph([a.nodes[0],step('b','技术复核')],b.edges)

test('only adjacent confirmed manual turns collapse; the original journal and actual conversation stay intact',()=>{
  const first=submit('1',emptyGraph(),a),second=submit('2',a,b)
  const typed={id:'user',text:'手动编辑流程图',status:'completed'}
  const next=submit('3',b,c),error={id:'err',status:'error',text:'请修改'}
  const pending={id:'4',status:'running'}
  const undo={id:'5',status:'completed',undoOf:'3',reply:'撤销第 3 版'}
  const turns=[first,second,typed,next,undo,error,pending]
  const snapshot=structuredClone(turns)
  assert.deepEqual(chatRows(turns),[{changes:[first,second]},{turn:typed},{changes:[next,undo]},{turn:error},{turn:pending}])
  assert.deepEqual(turns,snapshot)
  assert.equal(matchesSend({...first,text:typed.text},'flow',{text:typed.text,requestId:first.id}),false)
  assert.equal(describeChange(undo,true),undo.reply)
})

test('manual summaries read the original node and link labels at that revision',()=>{
  const change=(before,after,mind=false)=>describeChange(submit('id',before,after),mind)
  assert.match(change(a,b),/收件.*追加.*复核/)
  assert.match(change(b,c),/复核.*改为.*技术复核/)
  const when=graph(c.nodes,[edge('a','b','资料齐全')])
  assert.match(change(c,when),/收件.*技术复核.*条件.*资料齐全/)
  assert.match(change(when,c),/无条件/)
  assert.match(change(c,graph(c.nodes,[])),/断开.*收件.*技术复核/)
  assert.match(change(c,a),/删除.*技术复核/)
  assert.match(change(a,b,true),/收件.*下新增.*复核/)
  const nodes=[...c.nodes,step('d','资料')]
  assert.match(change(graph(nodes,[edge('a','b'),edge('a','d')]),graph(nodes,[edge('d','b'),edge('a','d')]),true),/技术复核.*移动?到.*资料/)
})
