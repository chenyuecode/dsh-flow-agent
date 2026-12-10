export const step = (id, label = id, kind = 'step') => ({ id, label, kind })
export const connection = (from, to, label = '', kind = 'normal') => ({ from, to, label, kind })

export function parallelWorkflow(size) {
  return {
    title: `多条件放行（${size} 条）`,
    nodes: [step('source', '确认放行条件', 'decision'), step('target', '办理放行')],
    edges: Array.from({ length: size }, (_, index) => connection('source', 'target', `条件 ${index + 1}`)),
  }
}

export const parallel = parallelWorkflow(10)

export const branches = {
  title: '不等长分支与回退复核',
  nodes: [
    step('start', '申请复核'), step('dispatch', '判定核验方式', 'decision'),
    step('fast', '快速核验'), step('onsite', '现场采集'), step('doc', '调取材料'),
    step('onsiteReview', '补充现场记录'), step('docPrepare', '归档原始材料'), step('docReview', '交叉比对'),
    step('join', '汇总确认', 'decision'), step('done', '办结'), step('reviewAgain', '重新核验'),
  ],
  edges: [
    connection('start', 'dispatch'), connection('dispatch', 'fast', '快速核验'),
    connection('dispatch', 'onsite', '现场核验', 'exception'), connection('dispatch', 'doc', '书面核验', 'exception'),
    connection('fast', 'join', '完成快速核验'), connection('onsite', 'onsiteReview'),
    connection('onsiteReview', 'join', '送检现场记录'), connection('doc', 'docPrepare'),
    connection('docPrepare', 'docReview'), connection('docReview', 'join', '送检书面材料'),
    connection('join', 'done', '通过'), connection('join', 'reviewAgain', '未通过', 'exception'),
    connection('reviewAgain', 'join', '重新提交', 'return'),
  ],
}

export const selfLoop = {
  title: '节点自检后重试',
  nodes: [step('start', '开始'), step('review', '核查', 'decision'), step('done', '办结')],
  edges: [connection('start', 'review'), connection('review', 'done', '通过'),
    connection('review', 'review', '重试', 'return')],
}

const left = Array.from({ length: 3 }, (_, index) => step(`source${index}`, `来源 ${index + 1}`))
const right = Array.from({ length: 3 }, (_, index) => step(`target${index}`, `去向 ${index + 1}`))
export const nonPlanar = {
  title: '九条独立连线的非平面图',
  nodes: [...left, ...right],
  edges: left.flatMap((source) => right.map((target) => connection(source.id, target.id))),
}

export function denseWorkflow() {
  const nodes = Array.from({ length: 60 }, (_, index) => step(`node${index}`, `流程节点 ${index + 1}`))
  return {
    title: '宿主容量上限压力验证',
    nodes,
    edges: [
      ...nodes.slice(1).map((current, index) => connection(nodes[index].id, current.id, index % 6 ? '' : '按顺序执行')),
      ...nodes.slice(2).map((current, index) => connection(nodes[index].id, current.id, index % 6 ? '' : '并行条件')),
      ...[0, 20, 40].map((index) => connection(nodes.at(-1).id, nodes[index].id, `返回核验 ${index + 1}`, 'return')),
    ],
  }
}

// An invented community reading-club giveaway exercises replenishment and review.
export const bookmarkGiveaway = {
  title: '读书会书签赠发',
  nodes: [
    step('start', '发布读书会邀请'), step('intake', '登记报名'), step('consent', '确认领取意愿'),
    step('availability', '书签库存够用吗', 'decision'), step('reserve', '预留书签'),
    { ...step('replenish', '采购书签'), tone: 'exception' }, step('stocktake', '清点新书签'),
    step('pack', '装入领取袋'), step('verify', '领取信息正确吗', 'decision'),
    { ...step('amend', '更正领取信息'), tone: 'exception' }, step('notify', '发出领取提醒'), step('done', '完成赠发'),
  ],
  edges: [
    connection('start', 'intake'), connection('intake', 'consent'), connection('consent', 'availability'),
    connection('availability', 'reserve', '充足'), connection('availability', 'replenish', '不足', 'exception'),
    connection('replenish', 'stocktake', '到货后'), connection('stocktake', 'reserve', '入库后'),
    connection('reserve', 'pack'), connection('pack', 'verify'), connection('verify', 'notify', '一致'),
    connection('verify', 'amend', '不一致', 'exception'), connection('amend', 'verify', '复核', 'return'),
    connection('notify', 'done'),
  ],
}
