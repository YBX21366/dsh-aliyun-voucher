window.__ModuleLoader__.load({
  id: 'dsh-aliyun-voucher',
  factory(require) {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    /*
     * 阿里云代金券面板（浏览器端），支持多账号。
     *
     * 两个入口：
     *   plugins.tab        →「插件」页顶部的「代金券」标签
     *   plugins.row.config → 插件条目里的「配置」
     *
     * 只 require 外壳种子词 react；数据全部来自宿主 /dsh-aliyun-voucher/api/*，
     * 路径按 document.baseURI 相对解析，宿主部署在子路径下也能用。
     */

    const React = require('react')
    const { useCallback, useEffect, useState } = React
    const h = React.createElement

    const API_RELATIVE = 'dsh-aliyun-voucher/api/'

    const COLOR = {
      text: 'var(--dsw-alias-label-primary)',
      muted: 'var(--dsw-alias-label-secondary)',
      border: 'var(--dsw-alias-border-l1)',
      borderStrong: 'var(--dsw-alias-border-l2)',
      surface: 'var(--dsw-alias-bg-layer-1)',
      surface2: 'var(--dsw-alias-bg-layer-2)',
      ok: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
      idle: 'var(--dsw-alias-state-idle-primary)',
    }

    /**
     * 把相对路径拼到当前的部署前缀上。
     * @param {string} path 相对路径。
     * @returns {string} 绝对地址。
     */
    function apiUrl(path) {
      return new URL(API_RELATIVE + path, document.baseURI).toString()
    }

    /** @param {unknown} value @returns {number} 金额数字。 */
    function amount(value) {
      const parsed = Number.parseFloat(String(value ?? '0'))
      return Number.isFinite(parsed) ? parsed : 0
    }

    /** @param {number} value @returns {string} 带千分位、两位小数。 */
    function money(value) {
      return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    }

    /**
     * 到期紧迫度：决定倒计时胶囊的颜色。
     * @param {number} daysLeft 剩余天数。
     * @param {string} status 券状态。
     * @returns {{ color: string, bg: string }} 配色。
     */
    function urgency(daysLeft, status) {
      if (status !== 'Available' || daysLeft < 0) return { color: COLOR.muted, bg: 'transparent' }
      if (daysLeft <= 7) return { color: COLOR.error, bg: 'color-mix(in srgb, currentColor 12%, transparent)' }
      if (daysLeft <= 30) return { color: COLOR.warn, bg: 'color-mix(in srgb, currentColor 12%, transparent)' }
      return { color: COLOR.muted, bg: 'transparent' }
    }

    /* ------------------------------ 样式 ------------------------------ */

    const styles = {
      root: { display: 'flex', flexDirection: 'column', gap: '14px', color: COLOR.text, fontSize: '13px', lineHeight: 1.5 },
      bar: { display: 'flex', alignItems: 'center', gap: '10px' },
      dot: (color) => ({ width: '7px', height: '7px', borderRadius: '50%', background: color, flex: 'none' }),
      barText: { color: COLOR.muted, fontSize: '12.5px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      button: (primary) => ({
        flex: 'none',
        padding: primary ? '7px 16px' : '5px 12px', borderRadius: '7px', cursor: 'pointer',
        fontSize: primary ? '13px' : '12.5px', fontFamily: 'inherit',
        fontWeight: primary ? 600 : 400,
        // 字色一律用 label-primary：自定义主题里 brand 与 bg-base 可能同浅，
        // 实心按钮会变成“浅底浅字”的假禁用状态。
        color: COLOR.text,
        background: primary
          ? 'color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, var(--dsw-alias-bg-layer-1))'
          : COLOR.surface2,
        border: primary
          ? '1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent)'
          : `1px solid ${COLOR.border}`,
        opacity: 1,
      }),
      danger: {
        flex: 'none', padding: '4px 10px', borderRadius: '7px', cursor: 'pointer',
        fontSize: '12px', fontFamily: 'inherit',
        color: COLOR.error,
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent)',
        border: `1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent)`,
      },
      accountHead: { display: 'flex', alignItems: 'center', gap: '10px' },
      accountName: { fontSize: '13.5px', fontWeight: 600, color: COLOR.text },
      chevron: {
        flex: 'none', width: '18px', height: '18px', padding: 0,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'transparent', border: 'none', cursor: 'pointer',
        color: COLOR.muted, fontSize: '11px', fontFamily: 'inherit',
      },
      expiredToggle: {
        alignSelf: 'flex-start', padding: '2px 0', background: 'transparent',
        border: 'none', cursor: 'pointer', fontFamily: 'inherit',
        color: COLOR.muted, fontSize: '11.5px',
      },
      section: {
        border: `1px solid ${COLOR.border}`, borderRadius: '11px',
        background: COLOR.surface, padding: '12px 14px',
        display: 'flex', flexDirection: 'column', gap: '10px',
      },
      kpiRow: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '10px' },
      kpi: {
        border: `1px solid ${COLOR.border}`, borderRadius: '10px',
        background: COLOR.surface2, padding: '9px 12px',
      },
      kpiLabel: { color: COLOR.muted, fontSize: '11.5px' },
      kpiValue: { fontSize: '18px', fontWeight: 600, fontVariantNumeric: 'tabular-nums', marginTop: '2px' },
      list: { display: 'flex', flexDirection: 'column', gap: '8px' },
      card: {
        display: 'grid', gridTemplateColumns: '104px minmax(0, 1fr) auto',
        alignItems: 'center', gap: '12px',
        border: `1px solid ${COLOR.border}`, borderRadius: '10px',
        background: COLOR.surface2, padding: '9px 12px',
      },
      cardAmount: { fontSize: '16px', fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
      cardSub: { color: COLOR.muted, fontSize: '11.5px', fontVariantNumeric: 'tabular-nums' },
      cardScope: { fontSize: '12.5px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      cardMeta: { color: COLOR.muted, fontSize: '11.5px', marginTop: '2px' },
      pill: (color, bg) => ({
        color, background: bg, border: `1px solid ${bg === 'transparent' ? COLOR.border : 'transparent'}`,
        borderRadius: '999px', padding: '2px 9px', fontSize: '11.5px', whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums',
      }),
      empty: {
        border: `1px dashed ${COLOR.borderStrong}`, borderRadius: '10px',
        padding: '16px', textAlign: 'center', color: COLOR.muted, fontSize: '12.5px',
      },
      banner: (color) => ({
        border: `1px solid ${color}`, borderRadius: '9px', padding: '8px 12px',
        fontSize: '12.5px', color, background: 'color-mix(in srgb, currentColor 10%, transparent)',
        whiteSpace: 'pre-wrap',
      }),
      form: {
        border: `1px solid ${COLOR.border}`, borderRadius: '11px',
        background: COLOR.surface, padding: '14px',
        display: 'flex', flexDirection: 'column', gap: '10px',
      },
      field: { display: 'flex', flexDirection: 'column', gap: '4px' },
      label: { fontSize: '12px', color: COLOR.muted },
      input: {
        fontFamily: 'inherit', fontSize: '12.5px', color: COLOR.text,
        background: COLOR.surface2, border: `1px solid ${COLOR.border}`,
        borderRadius: '7px', padding: '7px 10px', outline: 'none', width: '100%',
        boxSizing: 'border-box',
      },
      hint: { color: COLOR.muted, fontSize: '11.5px', lineHeight: 1.6 },
      footer: { display: 'flex', alignItems: 'center', gap: '10px' },
    }

    /* ------------------------------ 小组件 ------------------------------ */

    /** 一张代金券。 */
    function VoucherCard({ voucher }) {
      const tone = urgency(voucher.daysLeft, voucher.status)
      const countdown = voucher.daysLeft < 0 ? voucher.statusLabel : `${voucher.daysLeft} 天`
      const partial = voucher.balance !== voucher.faceValue
      return h('div', { style: styles.card },
        h('div', null,
          h('div', { style: styles.cardAmount }, '¥' + money(voucher.balance)),
          partial ? h('div', { style: styles.cardSub }, '面额 ¥' + money(voucher.faceValue)) : null,
        ),
        h('div', { style: { minWidth: 0 } },
          h('div', { style: styles.cardScope }, voucher.applicableProducts || voucher.applicableScenarios || '通用'),
          h('div', { style: styles.cardMeta }, `到期 ${voucher.expiryLocal}` + (voucher.no ? ` · ${voucher.no}` : '')),
        ),
        h('span', { style: styles.pill(tone.color, tone.bg) }, countdown),
      )
    }

    /**
     * 添加 / 更新账号的表单。
     * @param {{ onSaved: Function, withName: boolean }} props 回调与是否显示名字。
     */
    function AccountForm({ onSaved, withName }) {
      const [name, setName] = useState('')
      const [id, setId] = useState('')
      const [secret, setSecret] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)

      const submit = useCallback(async () => {
        setBusy(true)
        setError(null)
        try {
          const response = await fetch(apiUrl('accounts'), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name, accessKeyId: id, accessKeySecret: secret }),
          })
          const json = await response.json()
          if (!json.ok) throw new Error(json.error || '保存失败')
          setSecret('')
          onSaved()
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }, [name, id, secret, onSaved])

      return h('div', { style: styles.form },
        h('div', { style: { fontSize: '13.5px', fontWeight: 600 } }, withName ? '添加一个账号' : '先配一把只读 AccessKey'),
        h('div', { style: styles.hint },
          'RAM 用户挂 AliyunBSSReadOnlyAccess 即可（只读）。保存后立即生效，不用重启 DSH。',
        ),
        withName
          ? h('div', { style: styles.field },
            h('label', { style: styles.label }, '账号名（自己起，用来区分）'),
            h('input', {
              style: styles.input, value: name, spellCheck: false, autoComplete: 'off',
              placeholder: '比如：公司账号 / 个人账号',
              onChange: (event) => setName(event.target.value),
            }),
          )
          : null,
        h('div', { style: styles.field },
          h('label', { style: styles.label }, 'AccessKey ID'),
          h('input', {
            style: styles.input, value: id, spellCheck: false, autoComplete: 'off',
            placeholder: 'LTAI...', onChange: (event) => setId(event.target.value),
          }),
        ),
        h('div', { style: styles.field },
          h('label', { style: styles.label }, 'AccessKey Secret'),
          h('input', {
            style: styles.input, value: secret, type: 'password', spellCheck: false, autoComplete: 'off',
            placeholder: '••••••••••••',
            onChange: (event) => setSecret(event.target.value),
            onKeyDown: (event) => { if (event.key === 'Enter' && !busy) submit() },
          }),
        ),
        error === null ? null : h('div', { style: styles.banner(COLOR.error) }, error),
        h('div', { style: styles.footer },
          h('div', { style: styles.hint }, '写入 ~/.dsh/aliyun-voucher.json'),
          h('div', { style: { marginLeft: 'auto' } },
            h('button', {
              style: Object.assign({}, styles.button(true), busy ? { opacity: 0.6, cursor: 'default' } : {}),
              onClick: busy ? undefined : submit,
            }, busy ? '保存中…' : (withName ? '添加账号' : '保存并连接')),
          ),
        ),
      )
    }

    /** 一个账号的完整展示。 */
    function AccountSection({ account, onChanged }) {
      const [confirming, setConfirming] = useState(false)
      const [error, setError] = useState(null)
      // 折叠：折叠后只留标题行 + 一行摘要，多个账号时能少占屏幕。
      const [collapsed, setCollapsed] = useState(false)
      // 已过期/已作废默认收起来 —— 它们通常有一大堆，正是最该折叠的部分。
      const [showExpired, setShowExpired] = useState(false)
      const summary = account.summary || { availableCount: 0, expiringCount: 0, availableBalance: 0, withinDays: 30 }
      const vouchers = Array.isArray(account.vouchers) ? account.vouchers : []
      const usable = vouchers.filter((voucher) => voucher.status === 'Available')
      const others = vouchers.filter((voucher) => voucher.status !== 'Available')

      const remove = useCallback(async () => {
        if (!confirming) {
          setConfirming(true)
          return
        }
        setConfirming(false)
        try {
          const response = await fetch(apiUrl('accounts'), {
            method: 'DELETE',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: account.name }),
          })
          const json = await response.json()
          if (!json.ok) {
            setError(json.error || '移除失败')
            return
          }
          onChanged()
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }, [confirming, account.name, onChanged])

      return h('div', { style: styles.section },
        h('div', { style: styles.accountHead },
          h('button', {
            style: styles.chevron,
            title: collapsed ? '展开' : '折叠',
            onClick: () => setCollapsed(!collapsed),
          }, collapsed ? '▸' : '▾'),
          h('span', { style: styles.dot(account.error ? COLOR.error : COLOR.ok) }),
          h('span', { style: styles.accountName }, account.name),
          collapsed
            ? h('div', { style: Object.assign({}, styles.barText, { flex: '1' }) },
              account.error
                ? '查询失败'
                : `可用 ${summary.availableCount} 张 · ¥${money(summary.availableBalance)} · ${summary.withinDays} 天内到期 ${summary.expiringCount} 张`)
            : h('div', { style: Object.assign({}, styles.barText, { flex: '1' }) },
              `${account.keyHint || ''} · ${account.source}`),
          h('button', { style: styles.button(false), onClick: onChanged }, '刷新'),
          h('button', { style: styles.danger, onClick: remove }, confirming ? '确认移除？' : '移除'),
        ),
        error === null ? null : h('div', { style: styles.banner(COLOR.warn) }, error),
        account.error ? h('div', { style: styles.banner(COLOR.error) }, account.error) : null,
        collapsed ? null : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        account.error
          ? null
          : h('div', { style: styles.kpiRow },
            h('div', { style: styles.kpi },
              h('div', { style: styles.kpiLabel }, '可用代金券'),
              h('div', { style: styles.kpiValue }, String(summary.availableCount) + ' 张')),
            h('div', { style: styles.kpi },
              h('div', { style: styles.kpiLabel }, '剩余合计'),
              h('div', { style: styles.kpiValue }, '¥' + money(summary.availableBalance))),
            h('div', { style: styles.kpi },
              h('div', { style: styles.kpiLabel }, summary.withinDays + ' 天内到期'),
              h('div', { style: styles.kpiValue }, String(summary.expiringCount) + ' 张')),
          ),
        vouchers.length === 0
          ? h('div', { style: styles.empty }, account.error ? '查询失败，暂时没有数据' : '这个账号下没有查到代金券')
          : h('div', { style: styles.list }, usable.map((voucher) => h(VoucherCard, { key: voucher.id, voucher }))),
        others.length === 0
          ? null
          : h('div', null,
            h('button', {
              style: styles.expiredToggle,
              onClick: () => setShowExpired(!showExpired),
            }, `${showExpired ? '▾' : '▸'} 已过期 / 已作废（${others.length} 张）`),
            showExpired
              ? h('div', { style: Object.assign({}, styles.list, { marginTop: '8px' }) },
                others.map((voucher) => h(VoucherCard, { key: voucher.id, voucher })))
              : null,
          ),
        h('div', { style: styles.barText },
          (account.balance ? `账户可用 ${account.balance.currency} ${money(amount(account.balance.available))}` : '余额不可读')
          + ` · 更新于 ${account.fetchedAt}`),
        ),
      )
    }

    /* ------------------------------ 主面板 ------------------------------ */

    function VoucherPanel(props) {
      const view = props && props.view === 'summary' ? 'summary' : 'page'
      const [state, setState] = useState({ phase: 'loading' })
      const [adding, setAdding] = useState(false)

      const load = useCallback(async () => {
        setState({ phase: 'loading' })
        try {
          const response = await fetch(apiUrl('state'), {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const json = await response.json()
          if (!json.ok) throw new Error(json.error || '接口返回失败')
          setState({ phase: 'ready', data: json })
        } catch (failure) {
          setState({ phase: 'error', message: failure instanceof Error ? failure.message : String(failure) })
        }
      }, [])

      useEffect(() => { load() }, [load])

      if (view === 'summary') {
        if (state.phase === 'loading') return h('span', { style: styles.barText }, '阿里云代金券 · 读取中…')
        if (state.phase === 'error') return h('span', { style: styles.barText }, '阿里云代金券 · 接口不可用')
        const data = state.data
        if (!data.configured || (data.accounts || []).length === 0) {
          return h('span', { style: styles.barText }, '阿里云代金券 · 未配置账号')
        }
        const accounts = data.accounts
        const usable = accounts.reduce((sum, a) => sum + (a.summary?.availableCount ?? 0), 0)
        const balance = accounts.reduce((sum, a) => sum + (a.summary?.availableBalance ?? 0), 0)
        const bad = accounts.filter((a) => a.error).length
        return h('span', { style: styles.barText },
          `阿里云代金券 · ${accounts.length} 个账号 · 可用 ${usable} 张 · 剩余 ¥${money(balance)}`
          + (bad > 0 ? ` · ${bad} 个查询失败` : ''))
      }

      if (state.phase === 'loading') {
        return h('div', { style: styles.root }, h('div', { style: styles.barText }, '正在读取阿里云账号…'))
      }
      if (state.phase === 'error') {
        return h('div', { style: styles.root },
          h('div', { style: styles.banner(COLOR.error) }, '读取失败：' + state.message),
          h('div', { style: styles.footer },
            h('div', { style: styles.hint }, '宿主接口没有响应'),
            h('div', { style: { marginLeft: 'auto' } },
              h('button', { style: styles.button(false), onClick: load }, '重试'))),
        )
      }

      const data = state.data
      const accounts = data.accounts || []
      if (!data.configured || accounts.length === 0) {
        return h('div', { style: styles.root },
          h('div', { style: styles.bar },
            h('span', { style: styles.dot(COLOR.idle) }),
            h('div', { style: styles.barText }, '未配置 AccessKey')),
          h(AccountForm, { onSaved: load, withName: false }),
        )
      }

      return h('div', { style: styles.root },
        accounts.map((account) => h(AccountSection, { key: account.name, account, onChanged: load })),
        adding
          ? h(AccountForm, { onSaved: () => { setAdding(false); load() }, withName: true })
          : h('div', { style: styles.footer },
            h('div', { style: styles.hint }, `共 ${accounts.length} 个账号`),
            h('div', { style: { marginLeft: 'auto' } },
              h('button', { style: styles.button(false), onClick: () => setAdding(true) }, '添加账号'))),
      )
    }

    /* ------------------------------ 注册 ------------------------------ */

    const inject = ['slots']

    function apply(ctx) {
      // 「插件」页顶部标签
      ctx.effect(
        () => ctx.slots.inject('plugins.tab', () => ctx.slots.register(
          { name: 'plugins.tab', id: 'aliyun-voucher', order: 10, label: () => '代金券' },
          VoucherPanel,
        )),
        'dsh-aliyun-voucher: plugins tab',
      )
      // 插件条目里的「配置」
      ctx.effect(
        () => ctx.slots.inject('plugins.row.config', () => ctx.slots.register(
          { name: 'plugins.row.config', key: 'dsh-aliyun-voucher#aliyun-voucher' },
          VoucherPanel,
        )),
        'dsh-aliyun-voucher: plugin panel',
      )
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
})
