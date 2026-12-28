import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, History, PenLine, Plus, Trash2, Upload, X } from 'lucide-react'
import { empty, importDraft, snapshot, versionLimit, type Draft, type Entry, type Library } from './rule-draft'
import { RuleComparison } from './rule-comparison'

type Props = {
  experimental: boolean
  current: Draft
  library?: Library
  close: () => void
  exportDraft: () => void
  edit: (draft: Draft) => void
  store: (next: Entry, others: Entry[], switching: boolean) => string
}

export function RuleLibrary({ current, library, experimental, close, exportDraft, edit, store }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'list' | 'rename' | 'delete'>('list')
  const [issue, setIssue] = useState('')
  const [busy, setBusy] = useState(false)
  const [comparison, setComparison] = useState<number | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const { versions = [], others = [] } = library ?? {}
  const active = { draft: current, versions }
  const name = current.definition.name
  const label = name.trim() || 'Unnamed rule'
  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  function activate(next: Entry, rest: Entry[]) {
    const error = store(next, rest, true)
    if (error) setIssue(error)
    else close()
  }

  function create(draft: Draft) {
    const base = draft.definition.name.trim() || empty.name
    const names = new Set([active, ...others].map(item => item.draft.definition.name.trim().toLowerCase()))
    let proposed = base
    for (let i = 2; names.has(proposed.toLowerCase()); i++) proposed = base + ' ' + i
    activate({ draft: { ...draft, definition: { ...draft.definition, name: proposed } }, versions: [] }, [active, ...others])
  }

  async function readFile(file: File) {
    if (file.size > 2 * 1024 * 1024) return setIssue('Choose a JSON file up to 2 MB.')
    setBusy(true)
    try {
      const draft = importDraft(await file.text())
      if (dialog.current?.open) create(draft)
    } catch {
      setIssue('Invalid draft. Choose a SafeFlow draft JSON with a valid layout, up to 500 states and 1,000 transitions.')
    } finally {
      setBusy(false)
    }
  }

  function back() {
    setComparison(null)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  const unchanged = versions.length > 0 && JSON.stringify(versions[0].draft) === JSON.stringify(current)
  return (
    <dialog ref={dialog} className="rule-library" aria-label="Rule drafts"
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => {
        event.preventDefault()
        if (comparison !== null) back()
        else if (mode === 'list') close()
        else setMode('list')
      }}>
      {comparison !== null && <RuleComparison versions={versions} current={current} start={comparison} back={back} />}
      <div hidden={comparison !== null}>
        <header>
          <h2>Rule drafts</h2>
          <button aria-label="Close drafts" className="plain" onClick={close}><X /></button>
        </header>
        <p>{experimental ? 'Experimental' : 'Standard'} Home · Saved in this browser only</p>
        {issue && <p role="alert">{issue}</p>}
        <fieldset disabled={busy}>
          <div className="draft-actions">
            <button className="primary" onClick={() => create(snapshot(empty))}><Plus /> New draft</button>
            <button onClick={() => picker.current?.click()}><Upload /> Import JSON</button>
            <input hidden ref={picker} type="file" accept="application/json,.json" aria-label="Draft file"
              onChange={event => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void readFile(file)
              }} />
          </div>
          <div className="draft-list">
            {[active, ...others].map(({ draft, versions }, index) => (
              <button key={index} aria-current={index === 0} disabled={!index}
                onClick={() => activate({ draft, versions }, [active, ...others.filter((_, i) => i !== index - 1)])}>
                <span>
                  <strong>{draft.definition.name.trim() || 'Unnamed rule'}</strong>
                  <small>States {draft.definition.states.length} · Transitions {draft.definition.transitions.length}</small>
                </span>
                {index === 0 && <><Check /> Open</>}
              </button>
            ))}
          </div>
          <section>
            <h3>{label}</h3>
            {mode === 'rename' ? (
              <form onSubmit={event => {
                event.preventDefault()
                const value = String(new FormData(event.currentTarget).get('name')).trim()
                if (!value) return setIssue('Enter a draft name.')
                edit({ ...current, definition: { ...current.definition, name: value } })
                close()
              }}>
                <input aria-label="Draft name" name="name" autoFocus defaultValue={name} required />
                <button className="primary">Save name</button>
                <button type="button" onClick={() => setMode('list')}>Cancel</button>
              </form>
            ) : mode === 'delete' ? (
              <>
                <p>Delete this draft and all its versions? This cannot be undone.</p>
                <div className="draft-actions">
                  <button autoFocus onClick={() => setMode('list')}>Cancel</button>
                  <button className="remove-draft" onClick={() =>
                    activate(others[0] ?? { draft: snapshot(empty), versions: [] }, others.slice(1))
                  }>Confirm delete</button>
                </div>
              </>
            ) : (
              <div className="draft-actions">
                <button onClick={() => setMode('rename')}><PenLine /> Rename</button>
                <button onClick={() => create({ ...current, definition: { ...current.definition, name: label + ' copy' } })}>
                  <Copy /> Duplicate
                </button>
                <button onClick={exportDraft}><Download /> Export JSON</button>
                <button className="remove-draft" onClick={() => setMode('delete')}><Trash2 /> Delete draft</button>
              </div>
            )}
          </section>
          <section>
            <header>
              <h3><History /> Version history</h3>
              <button disabled={unchanged} onClick={() => {
                const next = [{ savedAt: Date.now(), draft: current }, ...versions].slice(0, versionLimit)
                setIssue(store({ draft: current, versions: next }, others, false))
              }}>Save version</button>
            </header>
            <p>Keep the last {versionLimit} manual saves for this draft. Undo can reverse a restore.</p>
            {versions.map(({ savedAt, draft }, i) => (
              <div className="revision" key={i}>
                <span>
                  <strong>{draft.definition.name || 'Unnamed rule'}</strong>
                  <small>{new Date(savedAt).toLocaleString('en-GB')} · {draft.layout.length} states</small>
                </span>
                <button onClick={event => {
                  trigger.current = event.currentTarget
                  setComparison(i)
                  dialog.current?.scrollTo(0, 0)
                }}>Compare</button>
                <button disabled={i === 0 && unchanged} onClick={() => { edit(draft); close() }}>Restore</button>
              </div>
            ))}
          </section>
        </fieldset>
      </div>
    </dialog>
  )
}
