param([string]$BaseUrl = 'http://127.0.0.1:3000')

$ErrorActionPreference='Stop'
$api = "$($BaseUrl.TrimEnd('/'))/api/v1/home"
function Reset-And-Open {
 $run=Invoke-RestMethod "$api/reset" -Method Post -ContentType 'application/json' -Body '{}'
 if($run.state.windowOpen -or !$run.state.acOn -or $run.state.fanOn -or $run.state.timeMs -ne 0){throw 'Bad reset state'}
 $opened=Invoke-RestMethod "$api/events" -Method Post -ContentType 'application/json' -Body '{"type":"window.open"}'
 if(!$opened.windowOpen -or !$opened.acOn -or $opened.fanOn){throw 'Bad window event state'}
 return $run.runId
}
function Send-Command($command){
 Invoke-RestMethod "$api/commands" -Method Post -ContentType 'application/json' -Body (@{command=$command}|ConvertTo-Json -Compress)
}
$run1=Reset-And-Open
$off=Send-Command 'ac.off'
$after=Invoke-RestMethod "$api/state"
if($off.outcome -ne 'allow' -or $after.acOn -or !$after.windowOpen -or $after.fanOn -or $off.ruleId -ne 'window-ac'){throw 'H1 failed'}
$run2=Reset-And-Open
if($run1 -eq $run2){throw 'Expected unique run ID'}
$fan=Send-Command 'fan.on'
$repeat=Send-Command 'fan.on'
$after=Invoke-RestMethod "$api/state"
if($fan.outcome -ne 'deny' -or $repeat.outcome -ne 'deny' -or !$after.windowOpen -or !$after.acOn -or $after.fanOn){throw 'H2/H4 failed'}
$run3=Reset-And-Open
$null=Send-Command 'ac.off'
$fanAfterRecovery=Send-Command 'fan.on'
$after=Invoke-RestMethod "$api/state"
if($fanAfterRecovery.outcome -ne 'allow' -or !$after.fanOn -or $after.acOn -or !$after.windowOpen){throw 'H3 failed'}
$trace=Invoke-RestMethod "$api/runs/$run2"
if(($trace.entries.sequence -join ',') -ne '1,2,3' -or $trace.entries[2].violatedRuleIds[0] -ne 'window-ac'){throw 'H4 trace failed'}
'PASS H1 ac.off: allow, AC off'
'PASS H2 fan.on: deny, fan off'
'PASS H3 fan.on after recovery: allow, fan on'
'PASS H4 repeated deny and old run trace: window-ac remains violated'
