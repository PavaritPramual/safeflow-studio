#Requires -Version 7.0
param(
    [string]$OutputRoot = (Join-Path $PSScriptRoot '../artifacts/home-scenarios')
)

$ErrorActionPreference = 'Stop'
# Collect the reports before propagating a failed or blocked test.
$PSNativeCommandUseErrorActionPreference = $false
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$commit = git -C $repo rev-parse --verify HEAD
if ($LASTEXITCODE -ne 0) { throw 'Cannot identify the checkout.' }
$changed = git -C $repo status --porcelain -- Cargo.toml Cargo.lock apps/api packages/automata-core scripts/test-home-scenarios.ps1
if ($LASTEXITCODE -ne 0 -or $changed) {
    throw 'Commit or restore the scenario runner and API files before collecting versioned evidence.'
}

$started = [DateTime]::UtcNow
$stamp = $started.ToString('yyyyMMddTHHmmssfffZ', [Globalization.CultureInfo]::InvariantCulture)
$directory = Join-Path $OutputRoot "$stamp-$($commit.Substring(0, 8))"
$directory = (New-Item -ItemType Directory -Path $directory).FullName
Write-Host "Evidence directory: $directory"

$image = "safeflow-home-scenarios:$($commit.Substring(0, 12))"
docker build --file (Join-Path $repo 'apps/api/Dockerfile') --target scenario-tests --tag $image $repo
if ($LASTEXITCODE -ne 0) { throw 'Could not build the scenario test image.' }
$imageId = docker image inspect $image --format '{{.Id}}'
if ($LASTEXITCODE -ne 0) { throw 'Could not identify the test image.' }
$engine = docker version --format '{{.Server.Version}}'
if ($LASTEXITCODE -ne 0) { throw 'Could not identify the Docker server.' }

# The test process can only reach the loopback interface in its own disposable container.
$commands = @"
rustc --version > /evidence/rust-version.txt
cargo test --offline --release --locked -p safeflow-api --test home_scenarios
target/release/safeflow-api &
curl --silent --show-error --fail --retry 5 --retry-connrefused --noproxy '*' http://127.0.0.1:3000/api/v1/home/state >/dev/null
cargo test --offline --release --locked -p safeflow-api --test home_scenarios live_home_scenarios -- --ignored --exact > /evidence/live-test.log 2>&1
"@
$commands = $commands.Replace("`r", '')
docker run --rm --network none --env "SAFEFLOW_COMMIT=$commit" --env SAFEFLOW_EVIDENCE_DIR=/evidence `
    --env SAFEFLOW_TEST_PORT=3000 --mount "type=bind,source=$directory,target=/evidence" `
    $imageId sh -ec $commands
$code = $LASTEXITCODE

$files = @('controlled-adapter.json', 'controlled-core.json', 'live-http.json')
$hashes = [ordered]@{}
foreach ($name in $files) {
    $file = Join-Path $directory $name
    if (!(Test-Path -LiteralPath $file)) { throw "Missing $name. See $directory for partial evidence." }
    $hashes[$name] = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
    $report = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
    if ($report.codeCommit -ne $commit -or $report.mode -ne [IO.Path]::GetFileNameWithoutExtension($file)) {
        throw "Unexpected revision or mode in $name."
    }
    Write-Host "$($report.mode) $($report.status) — $($report.summary.decisionRows) decisions, $($report.summary.invalidRows) invalid, $($report.summary.unattemptedRows) not attempted."
    if ($report.mode -ne 'live-http' -and $report.status -ne 'passed') { exit 1 }
}
[ordered]@{
    startedUtc = $started.ToString('o', [Globalization.CultureInfo]::InvariantCulture)
    codeCommit = $commit
    oracleCommit = $report.oracleCommit
    coreTree = (git -C $repo rev-parse "$($commit):packages/automata-core")
    dockerServer = $engine
    rust = (Get-Content -Raw -LiteralPath (Join-Path $directory 'rust-version.txt')).Trim()
    imageId = $imageId
    sha256 = $hashes
    liveStatus = $report.status
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $directory 'manifest.json') -Encoding utf8

if ($report.status -eq 'blocked' -and $code -eq 101) {
    Write-Warning 'The server reported that Automata Core is not configured. No acceptance claim can be made.'
    exit 2
}
if ($code -ne 0 -or $report.status -ne 'passed') {
    Get-Content -LiteralPath (Join-Path $directory 'live-test.log')
    exit 1
}
exit 0
