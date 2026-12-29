import { useRef, useState } from 'react'
import { Ban, CircleCheck, ScanSearch, TriangleAlert, X } from 'lucide-react'
import type { RunEntry } from './run-data'
import type { DecisionExample, DecisionFields } from './decision-data'
import { stateCode } from './state-code'
import './decision-inspector.css'

type Command = Extract<RunEntry, { source: 'controlled-command' }>
const missing = 'Not recorded'
function evidence(value: string[] | string | null | undefined, empty = 'Not evaluated') {
  if (value === undefined) return missing
  if (value === null) return empty
  if (typeof value === 'string') return <code>{value}</code>
  return value.length ? value.map(id => <code key={id}>{id}</code>) : 'None'
}

function Details({ decision: d, entry, example }: {
  decision: DecisionFields; entry?: Command; example?: DecisionExample
}) {
  const current = example?.input ?? entry!
  const Icon = {allow:CircleCheck, deny:Ban, invalid:TriangleAlert}[d.outcome]
  const evaluated = d.evaluatedTransitionId === undefined ? entry?.transitionId : d.evaluatedTransitionId
  const observed = !entry ? 'Not applicable' : entry.observedState ? stateCode(entry.observedState)
    : entry.readStatus === 'notRead' ? 'Not read' : entry.readStatus === 'unknown' ? 'Unknown' : missing
  const diagnostic = d.diagnostic
  return <>
    <div className="inspection-top">
      <code>{current.command}</code>
      <strong data-verdict={d.outcome}><Icon aria-hidden />{{allow:'Allowed', deny:'Denied', invalid:'Invalid'}[d.outcome]}</strong>
    </div>
    <p>{d.reason}</p>
    {d.reasonCode && <code className="inspection-reason">{d.reasonCode}</code>}
    {example?.policyComparison && <p className="inspection-warning">False denial · {example.policyComparison.reference} expected allow → <code>{stateCode(example.policyComparison.expectedState)}</code></p>}
    {entry?.failureReason && <p className="inspection-warning">Execution issue · {entry.failureReason}</p>}
    <div className="inspection-states" aria-label="Window, air conditioner, fan">
      <div>Before<code>{stateCode(current.stateBefore)}</code></div>
      <div>Predicted<code>{d.predictedState ? stateCode(d.predictedState) : d.outcome === 'allow' ? missing : 'None'}</code></div>
      <div>Observed<code>{observed}</code></div>
    </div>
    <h3>Decision evidence</h3>
    <dl>
      <dt>Evaluated transition</dt><dd>{evidence(evaluated, 'None')}</dd>
      <dt>Related transitions</dt><dd>{evidence(d.relatedTransitionIds)}</dd>
      <dt>Failed guards</dt><dd>{evidence(d.failedGuardIds)}</dd>
      <dt>Related rules</dt><dd>{evidence(d.relatedRuleIds ?? entry?.ruleId)}</dd>
      <dt>Violations before</dt><dd>{evidence(d.violatedBefore === undefined ? entry?.violatedRuleIds : d.violatedBefore)}</dd>
      <dt>Candidate violations</dt><dd>{evidence(d.candidateViolations)}</dd>
      <dt>Proposed reset</dt><dd>{evidence(d.proposedReset)}</dd>
      {diagnostic && <>
        <dt>Diagnostic path</dt><dd>{evidence(diagnostic.path)}</dd>
        {diagnostic.elementId && <><dt>Element</dt><dd>{evidence(diagnostic.elementId)}</dd></>}
        {diagnostic.relatedPaths && <><dt>Related paths</dt><dd>{evidence(diagnostic.relatedPaths)}</dd></>}
      </>}
    </dl>
    {example && <p className="inspection-note">Expected result · {example.definitionCaseId} · {example.input.evaluatedAt} ms
      {example.input.clocks.acRestMs !== undefined && ' · AC rest ' + example.input.clocks.acRestMs + ' ms'} · No device execution</p>}
    {entry && <>
      <h3>Execution</h3>
      <dl>
        <dt>Result</dt><dd>{entry.execution ?? missing}</dd>
        <dt>Device attempts</dt><dd>{entry.attemptCount ?? missing}</dd>
        <dt>Applied transition</dt><dd>{evidence(entry.appliedTransitionId, 'None')}</dd>
        <dt>Confirmed reset</dt><dd>{evidence(entry.confirmedReset)}</dd>
        <dt>State after</dt><dd>{entry.stateAfter ? stateCode(entry.stateAfter) : 'Unknown'}</dd>
      </dl>
    </>}
  </>
}

export function ExampleInspector({ example }: { example: DecisionExample }) {
  return <section className="inspection inspection-example" aria-label="Decision example">
    <h2>Decision inspector · {example.caseId}</h2>
    <Details decision={example.expectedDecision} example={example} />
  </section>
}

export function InspectButton({ entry, pin }: { entry: Command; pin?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState<Command | null>(null)
  return <>
    <button className="inspect-action" aria-haspopup="dialog" onClick={() => {
      pin?.()
      setSelected(entry)
      dialog.current?.showModal()
    }}><ScanSearch aria-hidden />Inspect decision</button>
    <dialog className="inspection" aria-label="Decision inspector" ref={dialog} onClose={() => setSelected(null)}>
      <header>
        <h2>Decision inspector · Step {entry.sequence}</h2>
        <button aria-label="Close inspector" className="plain" onClick={() => dialog.current?.close()}><X /></button>
      </header>
      {selected && <Details decision={selected} entry={selected} />}
    </dialog>
  </>
}
