#Requires -Version 7.0
param([string]$BaseUrl = 'http://127.0.0.1:3001')

$ErrorActionPreference = 'Stop'
$api = "$($BaseUrl.TrimEnd('/'))/api/v1/home"

function Assert-HomeState($State, [bool]$WindowOpen) {
    if ($State.windowOpen -ne $WindowOpen -or $State.acOn -ne $true -or
        $State.fanOn -ne $false -or $null -eq $State.timeMs -or $State.timeMs -lt 0) {
        throw "Unexpected simulator state: $($State | ConvertTo-Json -Compress)"
    }
}

$first = Invoke-RestMethod "$api/reset" -Method Post -ContentType application/json -Body '{}'
Assert-HomeState $first.state $false
if (!$first.runId -or $first.state.timeMs -ne 0) {
    throw 'Reset must return a run ID and set simulation time to zero.'
}

$events = @('window.open', 'window.close')
$observed = foreach ($event in $events) {
    $payload = @{ type = $event } | ConvertTo-Json -Compress
    $updated = Invoke-RestMethod "$api/events" -Method Post -ContentType application/json -Body $payload
    $readBack = Invoke-RestMethod "$api/state"
    $windowOpen = $event -eq 'window.open'
    Assert-HomeState $updated $windowOpen
    Assert-HomeState $readBack $windowOpen
    if ($updated.timeMs -ne $readBack.timeMs) {
        throw 'Reading the state must preserve the last applied event time.'
    }
    $readBack
}

$invalid = Invoke-WebRequest "$api/events" -Method Post -ContentType application/json -Body '{"type":"fan.on"}' -SkipHttpErrorCheck
if ($invalid.StatusCode -ne 400) {
    throw "Invalid event returned $($invalid.StatusCode), expected 400."
}

$second = Invoke-RestMethod "$api/reset" -Method Post -ContentType application/json -Body '{}'
Assert-HomeState $second.state $false
if (!$second.runId -or $second.runId -eq $first.runId -or $second.state.timeMs -ne 0) {
    throw 'The next reset must return a new run ID and start at time zero.'
}

$history = Invoke-RestMethod "$api/runs/$($first.runId)"
Assert-HomeState $history.initialState $false
if ($history.runId -ne $first.runId -or $history.initialState.timeMs -ne 0 -or
    $history.entries.Count -ne $events.Count) {
    throw 'The previous run must remain available with its initial state and two events.'
}
for ($i = 0; $i -lt $events.Count; $i++) {
    $entry = $history.entries[$i]
    Assert-HomeState $entry.stateBefore ($i -ne 0)
    Assert-HomeState $entry.stateAfter ($i -eq 0)
    $timeMs = $observed[$i].timeMs
    if ($entry.sequence -ne ($i + 1) -or $entry.source -ne 'external-event' -or
        $entry.event -ne $events[$i] -or $entry.stateAfter.timeMs -ne $timeMs -or
        $entry.stateBefore.timeMs -ne $timeMs -or ($i -gt 0 -and $timeMs -lt $observed[$i - 1].timeMs)) {
        throw "History entry $($i + 1) does not match the observed event."
    }
}

$missing = Invoke-WebRequest "$api/runs/missing" -SkipHttpErrorCheck
if ($missing.StatusCode -ne 404) {
    throw "Unknown run returned $($missing.StatusCode), expected 404."
}

[ordered]@{
    result = 'pass'
    checkedAtUtc = [DateTime]::UtcNow.ToString('o')
    baseUrl = $BaseUrl
    testedRun = $first.runId
    resetRun = $second.runId
    initialState = $history.initialState
    entries = $history.entries
    invalidEventStatus = [int]$invalid.StatusCode
    unknownRunStatus = [int]$missing.StatusCode
} | ConvertTo-Json -Depth 8
