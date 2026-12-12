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

$first = Invoke-RestMethod "$api/reset" -Method Post -ContentType application/json -Body '{"requireRequestIds":true}'
Assert-HomeState $first.state $false
if (!$first.runId -or $first.state.timeMs -ne 0) {
    throw 'Reset must return a run ID and set simulation time to zero.'
}

$events = @('window.open', 'window.close')
$observed = foreach ($event in $events) {
    $payload = @{ type = $event; expectedRunId = $first.runId; requestId = $event } | ConvertTo-Json -Compress
    $updated = Invoke-RestMethod "$api/events" -Method Post -ContentType application/json -Body $payload
    $retry = Invoke-RestMethod "$api/events" -Method Post -ContentType application/json -Body $payload
    if ($retry.timeMs -ne $updated.timeMs -or $retry.windowOpen -ne $updated.windowOpen) {
        throw 'A retry must return the recorded event.'
    }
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

$stale = foreach ($route in @('events', 'commands')) {
    $body = @{ expectedRunId = $first.runId; requestId = "stale-$route" }
    if ($route -eq 'events') { $body.type = 'window.open' } else { $body.command = 'ac.off' }
    $response = Invoke-WebRequest "$api/$route" -Method Post -ContentType application/json -Body ($body | ConvertTo-Json -Compress) -SkipHttpErrorCheck
    if ($response.StatusCode -ne 409) { throw "Stale $route request must return HTTP 409." }
    [int]$response.StatusCode
}
$untouched = Invoke-RestMethod "$api/runs/$($second.runId)"
$afterConflicts = Invoke-RestMethod "$api/state"
Assert-HomeState $afterConflicts $false
if ($untouched.entries.Count -ne 0 -or $afterConflicts.timeMs -ne 0) {
    throw 'Stale writes must not change the new run.'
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
        $entry.event -ne $events[$i] -or $entry.requestId -ne $events[$i] -or $entry.stateAfter.timeMs -ne $timeMs -or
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
    staleWriteStatuses = $stale
    invalidEventStatus = [int]$invalid.StatusCode
    unknownRunStatus = [int]$missing.StatusCode
} | ConvertTo-Json -Depth 8
