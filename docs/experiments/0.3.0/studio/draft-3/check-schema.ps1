#Requires -Version 7.4
# Validate the saved bytes first. Mutate only in-memory copies for negative tests.
$ErrorActionPreference = 'Stop'
$schema = Join-Path $PSScriptRoot 'decision.schema.json'
$samples = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'decisions') -Filter '*.json'
if ($samples.Count -ne 12) { throw 'Expected 12 Studio decisions' }
foreach ($file in $samples) {
    if (!(Test-Json -LiteralPath $file.FullName -SchemaFile $schema)) { throw $file.Name }
}
Write-Output "$($samples.Count) valid"

function Assert-InvalidDecision($name, [scriptblock]$change) {
    $path = Join-Path $PSScriptRoot "decisions/$name.json"
    $example = Get-Content -LiteralPath $path -Raw -Encoding utf8 | ConvertFrom-Json -AsHashtable
    & $change $example
    $raw = ConvertTo-Json $example -Depth 18 -Compress
    if (Test-Json -Json $raw -SchemaFile $schema -ErrorAction SilentlyContinue) {
        throw "Unexpectedly accepted $name"
    }
    Write-Output "$name rejected"
}

Assert-InvalidDecision 'CE10' {param($o) $o.expectedDecision.failedGuardIds=@()}
Assert-InvalidDecision 'CE15' {param($o) $o.expectedDecision.diagnostic.elementId=''}
Assert-InvalidDecision 'SOURCE' {param($o) $o.expectedDecision.failedGuardIds=@()}
Assert-InvalidDecision 'CE09-MISSING' {param($o) $o.expectedDecision.failedGuardIds=$null}
Assert-InvalidDecision 'CE16' {param($o) $o.expectedDecision.evaluatedTransitionId='fan-a'}
Assert-InvalidDecision 'CE16-SWAP' {param($o) $o.expectedDecision.failedGuardIds=@('w1','w1')}
Assert-InvalidDecision 'CE09-W' {param($o) $o.input.clocks.acRestMs=-1}
Assert-InvalidDecision 'POST' {param($o) $o.expectedDecision.candidateViolations=@()}
Assert-InvalidDecision 'THRESHOLD' {param($o) $o.policyComparison=$null}
Assert-InvalidDecision 'ALLOW' {param($o) $o.rules+=@{id='other';revision=1}}
Assert-InvalidDecision 'RECOVER' {param($o) $o.input.evaluatedAt=9007199254740992}
Assert-InvalidDecision 'BOUNDARY' {param($o) $o.expectedDecision.appliedTransitionId='switch-ac-on'}
Assert-InvalidDecision 'CE10' {param($o) $o.expectedDecision.diagnostic.code='AMBIGUOUS_TRANSITION'}
Assert-InvalidDecision 'CE15' {param($o) $o.expectedDecision.diagnostic.code='INVALID_CLOCK'}
Assert-InvalidDecision 'CE15' {param($o) $o.expectedDecision.diagnostic.Remove('elementId')}
Assert-InvalidDecision 'CE15' {param($o) $o.expectedDecision.diagnostic.Remove('relatedPaths')}
Assert-InvalidDecision 'CE15' {param($o) $o.expectedDecision.diagnostic.relatedPaths=@()}
