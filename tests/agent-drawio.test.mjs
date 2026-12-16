import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { renderFlow } from '../agent-plugin/client/diagram/flow.mjs'
import { flowDrawio } from '../agent-plugin/client/drawio.mjs'
import { diagramFilename } from '../agent-plugin/client/diagram-export.mjs'

function sample() {
  const graph = {
    nodes: ['提交', '资料齐全？', '审核', '审核', '长中文'.repeat(45) + '\n<&"\' >'].map((label,i) =>
      ({id:String(i),kind:i===1?'decision':'step',label,note:'机密备注'})),
    edges: [
      ['1','2','通过','normal'], ['0','1','','normal'], ['1','0','缺件','return'],
      ['1','2','A\n"B" <&>','normal'], ['1','3','例外','exception'],
    ].map(([from,to,label,kind])=>({from,to,label,kind})),
    child:{title:'其他层'},turns:['对话'],key:'密钥',
  }
  const {geometry}=renderFlow(graph,s=>s.length*16,{'0':{x:-340,y:-150}},
    [{...graph.edges[1],fromSide:'right',toSide:'top'}])
  return {graph,geometry}
}

function parse(xml) {
  return JSON.parse(execFileSync('python3',['-c',`
import json,sys,xml.etree.ElementTree as ET
root=ET.fromstring(sys.stdin.buffer.read())
assert root.tag=='mxfile' and len(root)==1
cells=root.findall('./diagram/mxGraphModel/root/mxCell')
print(json.dumps([{**c.attrib,'box':dict(c[0].attrib) if len(c) else {},
 'points':[p.attrib for p in c.findall('./mxGeometry/Array/mxPoint')]} for c in cells]))
`],{input:xml}))
}

test('draw.io preserves current-layer labels, independent parallel edges, pins and translated waypoints',()=>{
  const {graph,geometry}=sample()
  const original=structuredClone({graph,geometry})
  const xml=flowDrawio(graph,geometry)
  assert.deepEqual({graph,geometry},original)
  assert.doesNotMatch(xml,/机密备注|其他层|对话|密钥/)
  assert.equal(diagramFilename('提交/审核',2,'drawio'),'提交_审核-第2版.drawio')
  const all=parse(xml),nodes=all.filter(c=>c.vertex),edges=all.filter(c=>c.edge)
  assert.equal(new Set(all.map(c=>c.id)).size,2+graph.nodes.length+graph.edges.length)
  assert.deepEqual(nodes.map(c=>c.value),graph.nodes.map(n=>n.label))
  assert.match(nodes[1].style,/rhombus/)
  assert.equal(edges.length,graph.edges.length)
  const {x,y}=geometry.viewBox
  for(const [i,c] of nodes.entries()){
    const n=geometry.nodes.find(n=>n.id===graph.nodes[i].id)
    assert.deepEqual([+c.box.x,+c.box.y,+c.box.width,+c.box.height],[n.x-x,n.y-y,n.w,n.h])
  }
  for(const [i,c] of edges.entries()){
    const e=graph.edges[i]
    assert.deepEqual([c.source,c.target,c.value],[nodes[e.from].id,nodes[e.to].id,e.label])
    assert.deepEqual(c.points.map(p=>[+p.x,+p.y]),geometry.edges[i].points.slice(1,-1).map(p=>[p.x-x,p.y-y]))
  }
  assert.match(edges[1].style,/exitX=1;exitY=0.5;.*entryX=0.5;entryY=0;/)
  assert.match(edges[2].style,/dashed=1/)
  assert.match(edges[4].style,/strokeWidth=2/)
})

test('draw.io refuses incomplete or invalid geometry, duplicate IDs and invalid XML',()=>{
  const {graph,geometry}=sample()
  for(const change of [
    g=>g.nodes[1].id='0',g=>g.nodes[0].label='a\x00',g=>g.edges[0].to='unknown',
    (_,v)=>v.edges.reverse(),(_,v)=>v.nodes[0].x=NaN,(_,v)=>v.nodes[2].h=0,
    (_,v)=>v.viewBox.y=Infinity,(_,v)=>v.edges[2].points[0].y=NaN,(_,v)=>v.edges.pop(),
  ]){
    const [g,v]=structuredClone([graph,geometry])
    change(g,v)
    assert.throws(()=>flowDrawio(g,v),/不完整/)
  }
})
