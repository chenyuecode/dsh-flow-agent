const sections = { active: '进行中', archived: '已归档', deleted: '回收站' }

export function createSessionHistory(React, { Button, Dialog }) {
  const h = React.createElement
  const { useEffect, useRef, useState } = React
  return function SessionHistory({ api, currentId, onChange, onOpen, close }) {
    const [items, setItems] = useState(null)
    const [tab, setTab] = useState('active')
    const [query, setQuery] = useState('')
    const [edit, setEdit] = useState(null)
    const [message, setMessage] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const lock = useRef(false)
    async function refresh(signal) {
      const result = await api.request('listHistory', {}, signal ?? AbortSignal.timeout(10000))
      if (!signal?.aborted) {
        setItems(result.sessions)
        onChange(result)
      }
    }
    useEffect(() => {
      const controller = new AbortController()
      refresh(AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
      return () => controller.abort()
    }, [])
    async function manage(item, operation, title) {
      if (lock.current) return
      lock.current = true
      setBusy(true)
      setError('')
      try {
        const result = await api.request(
          'manageSession',
          { sessionId: item.id, expectedUpdatedAt: item.updatedAt, operation, title },
          AbortSignal.timeout(10000),
        )
        setItems(result.sessions)
        onChange(result)
        setEdit(null)
        setMessage(
          {
            rename: '已保存对话名称。',
            archive: '已归档，可在“已归档”中恢复。',
            restore: '已恢复到“进行中”。',
            delete: '已移入回收站。',
          }[operation],
        )
      } catch (e) {
        setError(e.message)
        // The response may have been lost after a commit. Read before retrying.
        try {
          await refresh()
        } catch {}
        setEdit(null)
      } finally {
        lock.current = false
        setBusy(false)
      }
    }
    function switchTab(status) {
      setTab(status)
      setEdit(null)
      setError('')
      setMessage('')
    }
    const visible = items?.filter(
      (item) => item.status === tab && item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    )
    function row(item) {
      const name = item.title || '新会话'
      const editing = edit?.id === item.id
      const button = (label, click, extra = {}) => h(Button, { label, onClick: click, disabled: busy, ...extra })
      return h(
        'li',
        { key: item.id, 'data-history-id': item.id, className: 'sfa-history-item' },
        h(
          'div',
          { className: 'sfa-history-info' },
          tab === 'active'
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'sfa-history-name',
                  title: name,
                  onClick: () => onOpen(item.id),
                  disabled: busy,
                },
                name,
              )
            : h('strong', { className: 'sfa-history-name', title: name }, name),
          h(
            'small',
            null,
            [
              item.diagramType === 'mindmap' ? '脑图' : '流程图',
              new Date(item.updatedAt).toLocaleString('zh-CN', {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              }),
              item.id === currentId && tab === 'active' ? '当前对话' : '',
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        ),
        editing
          ? edit.operation === 'rename'
            ? h(
                'form',
                {
                  className: 'sfa-history-edit',
                  onSubmit(e) {
                    e.preventDefault()
                    if (edit.name.trim()) void manage(item, 'rename', edit.name)
                  },
                },
                h('input', {
                  'aria-label': '对话名称',
                  autoFocus: true,
                  maxLength: 120,
                  value: edit.name,
                  onChange: (e) => setEdit({ ...edit, name: e.target.value }),
                }),
                h(Button, {
                  label: '保存名称',
                  type: 'submit',
                  disabled: busy || !edit.name.trim(),
                  className: 'sfa-primary',
                }),
                button('取消', () => setEdit(null)),
              )
            : h(
                'div',
                { className: 'sfa-history-confirm' },
                h('span', null, '将这段对话及其图移入回收站？'),
                button('确认删除', () => manage(item, 'delete'), { className: 'sfa-danger' }),
                button('取消', () => setEdit(null)),
              )
          : h(
              'div',
              { className: 'sfa-row-actions' },
              tab !== 'deleted' ? button('改名', () => setEdit({ id: item.id, operation: 'rename', name })) : null,
              tab === 'active'
                ? button('归档', () => manage(item, 'archive'))
                : button('恢复', () => manage(item, 'restore')),
              tab !== 'deleted' ? button('删除', () => setEdit({ id: item.id, operation: 'delete' })) : null,
            ),
      )
    }
    return h(
      Dialog,
      {
        title: '历史对话',
        close: () => {
          if (!lock.current) close()
        },
        marker: { 'data-history-dialog': '' },
      },
      h(
        'div',
        { className: 'sfa-dialog-body' },
        h(
          'div',
          { className: 'sfa-mode-strip', role: 'group', 'aria-label': '对话状态' },
          Object.entries(sections).map(([key, label]) =>
            h(Button, { key, label, 'aria-pressed': key === tab, onClick: () => switchTab(key), disabled: busy }),
          ),
        ),
        h('input', {
          type: 'search',
          'aria-label': '搜索对话名称',
          placeholder: '搜索对话名称',
          value: query,
          onChange: (e) => setQuery(e.target.value),
        }),
        visible?.length
          ? h('ul', { className: 'sfa-history-list' }, visible.map(row))
          : h(
              'p',
              { className: 'sfa-muted' },
              items ? (query.trim() ? '没有匹配的对话。' : '这里还没有对话。') : '正在读取历史对话…',
            ),
        error
          ? h(
              'div',
              { className: 'sfa-error', role: 'alert' },
              error,
              ' ',
              h(Button, {
                label: '刷新列表',
                onClick: () =>
                  refresh()
                    .then(() => setError(''))
                    .catch((e) => setError(e.message)),
              }),
            )
          : null,
        message ? h('p', { className: 'sfa-success', role: 'status' }, message) : null,
      ),
    )
  }
}
